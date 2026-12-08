"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { publicKeyInfo } = require("./owner-authorization");
const { signEnvelope, verifyEnvelopeSignature } = require("./device-signatures");

const SET_SCHEMA = "samurai-owner-recovery-set/v1";
const CHALLENGE_SCHEMA = "samurai-owner-recovery-challenge/v1";
const PROOF_SCHEMA = "samurai-owner-recovery-proof/v1";
const AUDIENCE = "samurai-core-owner-recovery/v1";
const PURPOSE = "OWNER_RECOVERY";
const CHALLENGE_REQUEST_SCHEMA = "samurai-owner-recovery-challenge-request/v1";
const CHALLENGE_REQUEST_PURPOSE = "OWNER_RECOVERY_CHALLENGE_REQUEST";
const MAX_TTL_MS = 300_000;
const CHALLENGE_WINDOW_MS = 900_000;
const MAX_CHALLENGES_PER_WINDOW = 3;
const MAX_PENDING_CHALLENGES = 3;
const CLOCK_SKEW_MS = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function exact(value, fields) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("OWNER_RECOVERY_ENVELOPE_INVALID");
  const actual = Object.keys(value).sort(), expected = [...fields].sort();
  if (actual.length !== expected.length || actual.some((key, i) => key !== expected[i])) fail("OWNER_RECOVERY_ENVELOPE_INVALID");
}
function windowCheck(envelope, now, maxTtl = MAX_TTL_MS) {
  if (!Number.isSafeInteger(envelope.issuedAtMs) || !Number.isSafeInteger(envelope.expiresAtMs) ||
      envelope.issuedAtMs > now + CLOCK_SKEW_MS || envelope.issuedAtMs < now - maxTtl - CLOCK_SKEW_MS ||
      envelope.expiresAtMs <= now || envelope.expiresAtMs <= envelope.issuedAtMs ||
      envelope.expiresAtMs - envelope.issuedAtMs > maxTtl) fail("OWNER_RECOVERY_EXPIRED");
}
function createOwnerRecovery({ dbPath, now = () => Date.now() } = {}) {
  if (typeof dbPath !== "string" || !dbPath) fail("OWNER_RECOVERY_DB_PATH_INVALID");
  const file = path.resolve(dbPath);
  if (!fs.existsSync(file)) fail("OWNER_RECOVERY_OWNER_DB_MISSING");
  try { fs.chmodSync(file, 0o600); } catch { fail("OWNER_RECOVERY_DB_PERMISSIONS_FAILED"); }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner_recovery_keys (
      key_id TEXT PRIMARY KEY, public_key_pem TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
      created_at_ms INTEGER NOT NULL, revoked_at_ms INTEGER
    );
    CREATE TABLE IF NOT EXISTS owner_recovery_challenges (
      challenge_id TEXT PRIMARY KEY, nonce TEXT NOT NULL UNIQUE,
      owner_key_id TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('PENDING','CONSUMED','EXPIRED')),
      created_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, consumed_at_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS owner_recovery_challenge_expiry_idx ON owner_recovery_challenges(state,expires_at_ms);
    CREATE TABLE IF NOT EXISTS owner_recovery_challenge_limits (
      owner_key_id TEXT PRIMARY KEY, window_started_at_ms INTEGER NOT NULL,
      issued_count INTEGER NOT NULL CHECK(issued_count >= 0)
    );
    CREATE TABLE IF NOT EXISTS owner_recovery_request_ledger (
      request_id TEXT PRIMARY KEY, recovery_key_id TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL, consumed_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS owner_recovery_request_ledger_expiry_idx ON owner_recovery_request_ledger(expires_at_ms);
    CREATE TABLE IF NOT EXISTS owner_recovery_audit (
      event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL, old_owner_key_id TEXT NOT NULL,
      new_owner_key_id TEXT NOT NULL, recovery_key_ids_json TEXT NOT NULL,
      challenge_id TEXT NOT NULL UNIQUE, created_at_ms INTEGER NOT NULL
    );
  `);
  function activeOwner() {
    const row = db.prepare("SELECT key_id,public_key_pem FROM owner_keys WHERE status='ACTIVE'").get();
    if (!row) fail("OWNER_KEY_REGISTRY_STATE_INVALID");
    return row;
  }
  function close() { db.close(); }

  // Recovery-set enrollment is deliberately owner-authorized. It must be done while the
  // current owner key is still available; there is no unauthenticated bootstrap path.
  function enroll({ envelope, ownerSignature, recoveryPublicKeys } = {}) {
    const current = Number(now());
    exact(envelope, ["schema","audience","ownerKeyId","keyIds","issuedAtMs","expiresAtMs"]);
    if (envelope.schema !== SET_SCHEMA || envelope.audience !== AUDIENCE ||
        !Array.isArray(recoveryPublicKeys) || recoveryPublicKeys.length !== 3 ||
        !Array.isArray(envelope.keyIds) || envelope.keyIds.length !== 3) fail("OWNER_RECOVERY_SET_INVALID");
    windowCheck(envelope, current);
    const owner = activeOwner();
    if (envelope.ownerKeyId !== owner.key_id ||
        !verifyEnvelopeSignature(envelope, ownerSignature, owner.public_key_pem, PURPOSE)) fail("OWNER_RECOVERY_OWNER_AUTH_REQUIRED");
    const infos = recoveryPublicKeys.map(publicKeyInfo).sort((a,b)=>a.keyId.localeCompare(b.keyId));
    const ids = infos.map(item=>item.keyId);
    if (new Set(ids).size !== 3 || JSON.stringify(ids) !== JSON.stringify([...envelope.keyIds].sort())) fail("OWNER_RECOVERY_SET_BINDING_MISMATCH");
    db.exec("BEGIN IMMEDIATE");
    try {
      const stillActive = activeOwner();
      if (stillActive.key_id !== owner.key_id) fail("OWNER_KEY_NOT_ACTIVE");
      const existing = Number(db.prepare("SELECT COUNT(*) AS count FROM owner_recovery_keys WHERE status='ACTIVE'").get().count);
      if (existing !== 0) fail("OWNER_RECOVERY_SET_ALREADY_ENROLLED");
      const insert = db.prepare("INSERT INTO owner_recovery_keys(key_id,public_key_pem,status,created_at_ms) VALUES(?,?,'ACTIVE',?)");
      for (const item of infos) insert.run(item.keyId,item.pem,current);
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    return { enrolled: true, threshold: 2, total: 3, keyIds: ids };
  }

  // Challenge issuance is public only to a holder of one active recovery key.
  // This prevents unauthenticated callers from exhausting the owner's pending-challenge quota.
  function createAuthenticatedChallenge({ requestEnvelope, recoverySignature, nowMs } = {}) {
    const current = Number.isSafeInteger(nowMs) ? nowMs : Number(now());
    exact(requestEnvelope, ["schema","audience","recoveryKeyId","requestId","issuedAtMs","expiresAtMs"]);
    if (requestEnvelope.schema !== CHALLENGE_REQUEST_SCHEMA ||
        requestEnvelope.audience !== AUDIENCE ||
        typeof requestEnvelope.recoveryKeyId !== "string" ||
        !/^[a-f0-9]{64}$/.test(requestEnvelope.recoveryKeyId) ||
        typeof requestEnvelope.requestId !== "string" || !UUID.test(requestEnvelope.requestId)) {
      fail("OWNER_RECOVERY_CHALLENGE_REQUEST_INVALID");
    }
    windowCheck(requestEnvelope, current);
    const recoveryKey = db.prepare("SELECT public_key_pem,status FROM owner_recovery_keys WHERE key_id=?")
      .get(requestEnvelope.recoveryKeyId);
    if (!recoveryKey || recoveryKey.status !== "ACTIVE" ||
        !verifyEnvelopeSignature(requestEnvelope, recoverySignature, recoveryKey.public_key_pem, CHALLENGE_REQUEST_PURPOSE)) {
      fail("OWNER_RECOVERY_CHALLENGE_REQUEST_SIGNATURE_INVALID");
    }
    // Re-check key status immediately before issuance; challenge creation itself is atomic.
    const stillActive = db.prepare("SELECT status FROM owner_recovery_keys WHERE key_id=?")
      .get(requestEnvelope.recoveryKeyId);
    if (!stillActive || stillActive.status !== "ACTIVE") fail("OWNER_RECOVERY_CHALLENGE_REQUEST_SIGNATURE_INVALID");
    const challenge = createChallenge({ nowMs: current, requestId: requestEnvelope.requestId, recoveryKeyId: requestEnvelope.recoveryKeyId, requestExpiresAtMs: requestEnvelope.expiresAtMs });
    return { ...challenge, requestId: requestEnvelope.requestId };
  }

  function createChallenge({ nowMs, requestId, recoveryKeyId, requestExpiresAtMs } = {}) {
    const current = Number.isSafeInteger(nowMs) ? nowMs : Number(now());
    const challengeId = crypto.randomUUID(), nonce = crypto.randomBytes(32).toString("base64url");
    const expiresAtMs = current + MAX_TTL_MS;
    db.exec("BEGIN IMMEDIATE");
    try {
      const owner = activeOwner();
      if (requestId !== undefined) {
        if (typeof requestId !== "string" || !UUID.test(requestId) || typeof recoveryKeyId !== "string" ||
            !Number.isSafeInteger(requestExpiresAtMs) || requestExpiresAtMs <= current) fail("OWNER_RECOVERY_CHALLENGE_REQUEST_INVALID");
        const requestKey = db.prepare("SELECT status FROM owner_recovery_keys WHERE key_id=?").get(recoveryKeyId);
        if (!requestKey || requestKey.status !== "ACTIVE") fail("OWNER_RECOVERY_CHALLENGE_REQUEST_SIGNATURE_INVALID");
        db.prepare("DELETE FROM owner_recovery_request_ledger WHERE expires_at_ms <= ?").run(current - CLOCK_SKEW_MS);
        db.prepare("INSERT INTO owner_recovery_request_ledger(request_id,recovery_key_id,expires_at_ms,consumed_at_ms) VALUES(?,?,?,?)")
          .run(requestId,recoveryKeyId,requestExpiresAtMs,current);
      }
      const activeCount = Number(db.prepare("SELECT COUNT(*) AS count FROM owner_recovery_keys WHERE status='ACTIVE'").get().count);
      if (activeCount !== 3) fail("OWNER_RECOVERY_SET_NOT_READY");
      db.prepare("UPDATE owner_recovery_challenges SET state='EXPIRED' WHERE state='PENDING' AND expires_at_ms<=?").run(current);
      const pending = Number(db.prepare("SELECT COUNT(*) AS count FROM owner_recovery_challenges WHERE state='PENDING' AND expires_at_ms>?").get(current).count);
      if (pending >= MAX_PENDING_CHALLENGES) fail("OWNER_RECOVERY_PENDING_LIMIT");
      const limit = db.prepare("SELECT window_started_at_ms,issued_count FROM owner_recovery_challenge_limits WHERE owner_key_id=?").get(owner.key_id);
      let windowStartedAtMs = limit?.window_started_at_ms ?? current;
      let issuedCount = limit?.issued_count ?? 0;
      if (current < windowStartedAtMs) fail("OWNER_RECOVERY_CLOCK_ROLLBACK");
      if (current - windowStartedAtMs >= CHALLENGE_WINDOW_MS) {
        windowStartedAtMs = current;
        issuedCount = 0;
      }
      if (issuedCount >= MAX_CHALLENGES_PER_WINDOW) fail("OWNER_RECOVERY_CHALLENGE_RATE_LIMITED");
      db.prepare("INSERT INTO owner_recovery_challenges(challenge_id,nonce,owner_key_id,state,created_at_ms,expires_at_ms) VALUES(?,?,?,'PENDING',?,?)")
        .run(challengeId,nonce,owner.key_id,current,expiresAtMs);
      db.prepare("INSERT INTO owner_recovery_challenge_limits(owner_key_id,window_started_at_ms,issued_count) VALUES(?,?,?) ON CONFLICT(owner_key_id) DO UPDATE SET window_started_at_ms=excluded.window_started_at_ms,issued_count=excluded.issued_count")
        .run(owner.key_id,windowStartedAtMs,issuedCount + 1);
      db.exec("COMMIT");
      return { schema: CHALLENGE_SCHEMA, audience: AUDIENCE, challengeId, nonce, ownerKeyId: owner.key_id, issuedAtMs: current, expiresAtMs };
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      if (String(error.message).includes("UNIQUE")) fail("OWNER_RECOVERY_CHALLENGE_REQUEST_REPLAY");
      throw error;
    }
  }

  // Two distinct recovery keys plus proof-of-possession from the replacement owner key.
  // The owner-key switch and challenge consumption occur in one SQLite transaction.
  function recover({ challenge, proofEnvelope, recoverySignatures, newOwnerPublicKeyPem, newOwnerProofSignature, nowMs } = {}) {
    const current = Number.isSafeInteger(nowMs) ? nowMs : Number(now());
    exact(challenge, ["schema","audience","challengeId","nonce","ownerKeyId","issuedAtMs","expiresAtMs"]);
    exact(proofEnvelope, ["schema","audience","challengeId","nonce","ownerKeyId","newOwnerKeyId","issuedAtMs","expiresAtMs"]);
    if (challenge.schema !== CHALLENGE_SCHEMA || challenge.audience !== AUDIENCE ||
        proofEnvelope.schema !== PROOF_SCHEMA || proofEnvelope.audience !== AUDIENCE ||
        !UUID.test(challenge.challengeId) || proofEnvelope.challengeId !== challenge.challengeId ||
        proofEnvelope.nonce !== challenge.nonce || proofEnvelope.ownerKeyId !== challenge.ownerKeyId) fail("OWNER_RECOVERY_CHALLENGE_BINDING_INVALID");
    windowCheck(challenge,current); windowCheck(proofEnvelope,current);
    const newInfo = publicKeyInfo(newOwnerPublicKeyPem);
    if (proofEnvelope.newOwnerKeyId !== newInfo.keyId || !Array.isArray(recoverySignatures) ||
        recoverySignatures.length !== 2) fail("OWNER_RECOVERY_PROOF_INVALID");
    if (!verifyEnvelopeSignature(proofEnvelope,newOwnerProofSignature,newInfo.pem,PURPOSE)) fail("OWNER_RECOVERY_NEW_KEY_PROOF_INVALID");
    const verified = new Set();
    for (const item of recoverySignatures) {
      if (!item || typeof item.keyId !== "string" || typeof item.signature !== "string" || verified.has(item.keyId)) fail("OWNER_RECOVERY_THRESHOLD_NOT_MET");
      const row = db.prepare("SELECT public_key_pem,status FROM owner_recovery_keys WHERE key_id=?").get(item.keyId);
      if (!row || row.status !== "ACTIVE" || !verifyEnvelopeSignature(proofEnvelope,item.signature,row.public_key_pem,PURPOSE)) fail("OWNER_RECOVERY_SIGNATURE_INVALID");
      verified.add(item.keyId);
    }
    if (verified.size !== 2) fail("OWNER_RECOVERY_THRESHOLD_NOT_MET");
    db.exec("BEGIN IMMEDIATE");
    try {
      const owner = activeOwner();
      const saved = db.prepare("SELECT * FROM owner_recovery_challenges WHERE challenge_id=?").get(challenge.challengeId);
      if (!saved || saved.state !== "PENDING" || saved.nonce !== challenge.nonce ||
          saved.owner_key_id !== owner.key_id || owner.key_id !== challenge.ownerKeyId ||
          saved.expires_at_ms <= current) fail("OWNER_RECOVERY_CHALLENGE_USED_OR_EXPIRED");
      if (db.prepare("SELECT 1 AS found FROM owner_keys WHERE key_id=?").get(newInfo.keyId)) fail("OWNER_RECOVERY_NEW_KEY_EXISTS");
      db.prepare("INSERT INTO owner_keys(key_id,public_key_pem,status,created_at_ms,activated_at_ms) VALUES(?,?,'PENDING',?,NULL)")
        .run(newInfo.keyId,newInfo.pem,current);
      const revoked = db.prepare("UPDATE owner_keys SET status='REVOKED',revoked_at_ms=? WHERE key_id=? AND status='ACTIVE'").run(current,owner.key_id);
      const activated = db.prepare("UPDATE owner_keys SET status='ACTIVE',activated_at_ms=? WHERE key_id=? AND status='PENDING'").run(current,newInfo.keyId);
      if (Number(revoked.changes)!==1 || Number(activated.changes)!==1) fail("OWNER_RECOVERY_STATE_CONFLICT");
      db.prepare("UPDATE owner_recovery_challenges SET state='CONSUMED',consumed_at_ms=? WHERE challenge_id=? AND state='PENDING'").run(current,challenge.challengeId);
      db.prepare("UPDATE owner_recovery_challenges SET state='EXPIRED' WHERE owner_key_id=? AND state='PENDING' AND challenge_id<>?").run(owner.key_id,challenge.challengeId);
      db.prepare("INSERT INTO owner_recovery_audit(event_id,event_type,old_owner_key_id,new_owner_key_id,recovery_key_ids_json,challenge_id,created_at_ms) VALUES(?,'THRESHOLD_RECOVERY',?,?,?,?,?)")
        .run(crypto.randomUUID(),owner.key_id,newInfo.keyId,JSON.stringify([...verified].sort()),challenge.challengeId,current);
      db.exec("COMMIT");
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
    return { recovered: true, threshold: "2-of-3", oldOwnerKeyId: challenge.ownerKeyId, newOwnerKeyId: newInfo.keyId, challengeId: challenge.challengeId };
  }

  function health() {
    return { ok:true, threshold:"2-of-3", enrolledKeys:Number(db.prepare("SELECT COUNT(*) AS count FROM owner_recovery_keys WHERE status='ACTIVE'").get().count), pendingChallenges:Number(db.prepare("SELECT COUNT(*) AS count FROM owner_recovery_challenges WHERE state='PENDING' AND expires_at_ms>?").get(Number(now())).count) };
  }
  return { enroll, createChallenge, createAuthenticatedChallenge, recover, health, close };
}

function createRecoverySetEnvelope({ ownerKeyId, recoveryPublicKeys, issuedAtMs, expiresAtMs }) {
  const ids = recoveryPublicKeys.map(publicKeyInfo).map(item=>item.keyId).sort();
  return { schema:SET_SCHEMA, audience:AUDIENCE, ownerKeyId, keyIds:ids, issuedAtMs, expiresAtMs };
}
function createRecoveryChallengeRequestEnvelope({ recoveryKeyId, requestId = crypto.randomUUID(), issuedAtMs, expiresAtMs }) {
  return { schema: CHALLENGE_REQUEST_SCHEMA, audience: AUDIENCE, recoveryKeyId, requestId, issuedAtMs, expiresAtMs };
}
function createRecoveryProofEnvelope({ challenge, newOwnerPublicKeyPem, issuedAtMs, expiresAtMs }) {
  return { schema:PROOF_SCHEMA, audience:AUDIENCE, challengeId:challenge.challengeId, nonce:challenge.nonce, ownerKeyId:challenge.ownerKeyId, newOwnerKeyId:publicKeyInfo(newOwnerPublicKeyPem).keyId, issuedAtMs, expiresAtMs };
}
module.exports = { SET_SCHEMA, CHALLENGE_SCHEMA, PROOF_SCHEMA, CHALLENGE_REQUEST_SCHEMA, CHALLENGE_REQUEST_PURPOSE, AUDIENCE, PURPOSE, MAX_TTL_MS, CHALLENGE_WINDOW_MS, MAX_CHALLENGES_PER_WINDOW, MAX_PENDING_CHALLENGES, createOwnerRecovery, createRecoverySetEnvelope, createRecoveryChallengeRequestEnvelope, createRecoveryProofEnvelope };
