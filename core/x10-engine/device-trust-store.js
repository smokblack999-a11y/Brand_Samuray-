"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { verifyEnvelopeSignature } = require("./device-signatures");

function fail(code) { const error = new Error(code); error.code = code; throw error; }
function validateId(value, code) {
  if (typeof value !== "string" || value.length < 1 || value.length > 128 || /[\u0000-\u001f]/.test(value)) fail(code);
}
function publicKeyInfo(publicKeyPem) {
  if (typeof publicKeyPem !== "string" || publicKeyPem.length < 1 || publicKeyPem.length > 8192) fail("DEVICE_PUBLIC_KEY_INVALID");
  let key;
  try { key = crypto.createPublicKey(publicKeyPem); } catch { fail("DEVICE_PUBLIC_KEY_INVALID"); }
  if (key.asymmetricKeyType !== "ed25519" || key.type !== "public") fail("DEVICE_PUBLIC_KEY_ALGORITHM_INVALID");
  const der = key.export({ type: "spki", format: "der" });
  return { pem: key.export({ type: "spki", format: "pem" }), keyId: crypto.createHash("sha256").update(der).digest("hex") };
}

function createDeviceTrustStore(filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) fail("DEVICE_STORE_PATH_INVALID");
  const file = path.resolve(filePath);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;");
  db.exec("CREATE TABLE IF NOT EXISTS devices (device_id TEXT PRIMARY KEY, key_id TEXT NOT NULL UNIQUE, public_key_pem TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')), approved_by TEXT NOT NULL, created_at_ms INTEGER NOT NULL, revoked_at_ms INTEGER, last_sequence INTEGER NOT NULL DEFAULT 0 CHECK(last_sequence>=0));");
  db.exec("CREATE TABLE IF NOT EXISTS consumed_commands (command_id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(device_id), task_id TEXT NOT NULL, sequence INTEGER NOT NULL CHECK(sequence>0), expires_at_ms INTEGER NOT NULL, consumed_at_ms INTEGER NOT NULL, UNIQUE(device_id,sequence));");
  db.exec("CREATE INDEX IF NOT EXISTS consumed_commands_expiry_idx ON consumed_commands(expires_at_ms);");
  db.exec("CREATE TABLE IF NOT EXISTS pairing_challenges (challenge_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, nonce TEXT NOT NULL, expires_at_ms INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('PENDING','PROOF_VERIFIED','CONSUMED','EXPIRED')), device_id TEXT, public_key_pem TEXT, key_id TEXT, created_at_ms INTEGER NOT NULL, proof_at_ms INTEGER, approved_at_ms INTEGER);");
  try { fs.chmodSync(file, 0o600); } catch {}

  const selectDevice = db.prepare("SELECT device_id,key_id,public_key_pem,status,approved_by,created_at_ms,revoked_at_ms,last_sequence FROM devices WHERE device_id=?");
  const insertDevice = db.prepare("INSERT INTO devices(device_id,key_id,public_key_pem,status,approved_by,created_at_ms,last_sequence) VALUES(?,?,?,'ACTIVE',?,?,0)");
  const updateRevoke = db.prepare("UPDATE devices SET status='REVOKED',revoked_at_ms=? WHERE device_id=? AND status='ACTIVE'");

  function registerDevice(input) {
    if (!input || typeof input !== "object") fail("DEVICE_REGISTRATION_INVALID");
    validateId(input.deviceId, "DEVICE_ID_INVALID");
    validateId(input.approvedBy, "DEVICE_APPROVER_INVALID");
    const nowMs = Number.isSafeInteger(input.nowMs) ? input.nowMs : Date.now();
    const key = publicKeyInfo(input.publicKeyPem);
    try { insertDevice.run(input.deviceId,key.keyId,key.pem,input.approvedBy,nowMs); }
    catch (error) { if (String(error.message).includes("UNIQUE")) fail("DEVICE_ALREADY_REGISTERED"); throw error; }
    return { deviceId: input.deviceId, keyId: key.keyId, status: "ACTIVE", approvedBy: input.approvedBy, createdAtMs: nowMs };
  }
  function revokeDevice(deviceId, nowMs = Date.now()) {
    validateId(deviceId, "DEVICE_ID_INVALID");
    if (!Number.isSafeInteger(nowMs)) fail("DEVICE_TIME_INVALID");
    const result = updateRevoke.run(nowMs,deviceId);
    if (Number(result.changes) !== 1) fail("DEVICE_NOT_ACTIVE");
    return { deviceId, status: "REVOKED", revokedAtMs: nowMs };
  }
  function getDevice(deviceId) {
    validateId(deviceId, "DEVICE_ID_INVALID");
    const row = selectDevice.get(deviceId);
    return row ? { ...row } : null;
  }
  function consumeCommand(input) {
    if (!input || typeof input !== "object") fail("COMMAND_LEDGER_INPUT_INVALID");
    validateId(input.deviceId, "DEVICE_ID_INVALID");
    validateId(input.commandId, "COMMAND_ID_INVALID");
    validateId(input.taskId, "TASK_ID_INVALID");
    if (!Number.isSafeInteger(input.sequence) || input.sequence < 1 || !Number.isSafeInteger(input.expiresAtMs) || !Number.isSafeInteger(input.nowMs)) fail("COMMAND_LEDGER_FIELDS_INVALID");
    if (input.expiresAtMs <= input.nowMs) fail("COMMAND_EXPIRED");
    db.exec("BEGIN IMMEDIATE");
    try {
      const device = selectDevice.get(input.deviceId);
      if (!device) fail("DEVICE_NOT_REGISTERED");
      if (device.status !== "ACTIVE") fail("DEVICE_REVOKED");
      if (input.sequence <= device.last_sequence) fail("COMMAND_SEQUENCE_REPLAY");
      try { db.prepare("INSERT INTO consumed_commands(command_id,device_id,task_id,sequence,expires_at_ms,consumed_at_ms) VALUES(?,?,?,?,?,?)").run(input.commandId,input.deviceId,input.taskId,input.sequence,input.expiresAtMs,input.nowMs); }
      catch (error) { if (String(error.message).includes("UNIQUE")) fail("COMMAND_REPLAY"); throw error; }
      const updated = db.prepare("UPDATE devices SET last_sequence=? WHERE device_id=? AND status='ACTIVE' AND last_sequence<?").run(input.sequence,input.deviceId,input.sequence);
      if (Number(updated.changes) !== 1) fail("COMMAND_SEQUENCE_REPLAY");
      db.exec("COMMIT");
      return { accepted: true, deviceId: input.deviceId, commandId: input.commandId, sequence: input.sequence };
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
  }

  // Must be called only behind authenticated owner UI/API middleware.
  function createPairingChallenge(input) {
    if (!input || typeof input !== "object") fail("PAIRING_INPUT_INVALID");
    validateId(input.ownerId,"PAIRING_OWNER_INVALID");
    const nowMs = Number.isSafeInteger(input.nowMs) ? input.nowMs : Date.now();
    const ttlMs = Number.isSafeInteger(input.ttlMs) ? input.ttlMs : 120_000;
    if (ttlMs < 30_000 || ttlMs > 300_000) fail("PAIRING_TTL_INVALID");
    const challengeId = crypto.randomUUID();
    const nonce = crypto.randomBytes(32).toString("base64url");
    const expiresAtMs = nowMs + ttlMs;
    db.prepare("INSERT INTO pairing_challenges(challenge_id,owner_id,nonce,expires_at_ms,status,created_at_ms) VALUES(?,?,?,?,'PENDING',?)")
      .run(challengeId,input.ownerId,nonce,expiresAtMs,nowMs);
    return { schema:"samurai-device-pairing/v1", challengeId, nonce, ownerId:input.ownerId, expiresAtMs };
  }

  function submitPairingProof(input) {
    if (!input || typeof input !== "object") fail("PAIRING_INPUT_INVALID");
    validateId(input.challengeId,"PAIRING_CHALLENGE_INVALID");
    validateId(input.deviceId,"DEVICE_ID_INVALID");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.deviceId)) fail("DEVICE_ID_INVALID");
    if (!Number.isSafeInteger(input.nowMs)) fail("PAIRING_TIME_INVALID");
    const key = publicKeyInfo(input.publicKeyPem);
    db.exec("BEGIN IMMEDIATE");
    try {
      const challenge = db.prepare("SELECT * FROM pairing_challenges WHERE challenge_id=?").get(input.challengeId);
      if (!challenge) fail("PAIRING_CHALLENGE_NOT_FOUND");
      if (challenge.status !== "PENDING") fail("PAIRING_CHALLENGE_NOT_PENDING");
      if (challenge.expires_at_ms <= input.nowMs) {
        db.prepare("UPDATE pairing_challenges SET status='EXPIRED' WHERE challenge_id=? AND status='PENDING'").run(input.challengeId);
        fail("PAIRING_CHALLENGE_EXPIRED");
      }
      const signedChallenge = { schema:"samurai-device-pairing/v1", challengeId:challenge.challenge_id, nonce:challenge.nonce, ownerId:challenge.owner_id, expiresAtMs:challenge.expires_at_ms, deviceId:input.deviceId };
      if (!verifyEnvelopeSignature(signedChallenge,input.signature,key.pem,"DEVICE_PAIRING")) fail("PAIRING_PROOF_INVALID");
      db.prepare("UPDATE pairing_challenges SET status='PROOF_VERIFIED',device_id=?,public_key_pem=?,key_id=?,proof_at_ms=? WHERE challenge_id=? AND status='PENDING'")
        .run(input.deviceId,key.pem,key.keyId,input.nowMs,input.challengeId);
      db.exec("COMMIT");
      return { challengeId:input.challengeId, deviceId:input.deviceId, keyId:key.keyId, status:"PROOF_VERIFIED" };
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
  }

  // ownerId must be derived from the authenticated server session, never request JSON.
  function approvePairingChallenge(input) {
    if (!input || typeof input !== "object") fail("PAIRING_INPUT_INVALID");
    validateId(input.challengeId,"PAIRING_CHALLENGE_INVALID");
    validateId(input.ownerId,"PAIRING_OWNER_INVALID");
    if (!Number.isSafeInteger(input.nowMs)) fail("PAIRING_TIME_INVALID");
    db.exec("BEGIN IMMEDIATE");
    try {
      const challenge = db.prepare("SELECT * FROM pairing_challenges WHERE challenge_id=?").get(input.challengeId);
      if (!challenge) fail("PAIRING_CHALLENGE_NOT_FOUND");
      if (challenge.owner_id !== input.ownerId) fail("PAIRING_OWNER_MISMATCH");
      if (challenge.status !== "PROOF_VERIFIED") fail("PAIRING_PROOF_REQUIRED");
      if (challenge.expires_at_ms <= input.nowMs) fail("PAIRING_CHALLENGE_EXPIRED");
      const result = insertDevice.run(challenge.device_id,challenge.key_id,challenge.public_key_pem,input.ownerId,input.nowMs);
      if (Number(result.changes) !== 1) fail("DEVICE_REGISTRATION_FAILED");
      db.prepare("UPDATE pairing_challenges SET status='CONSUMED',approved_at_ms=? WHERE challenge_id=? AND status='PROOF_VERIFIED'").run(input.nowMs,input.challengeId);
      db.exec("COMMIT");
      return { challengeId:input.challengeId,deviceId:challenge.device_id,keyId:challenge.key_id,status:"ACTIVE",approvedBy:input.ownerId };
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      if (String(error.message).includes("UNIQUE")) fail("DEVICE_ALREADY_REGISTERED");
      throw error;
    }
  }

  function getPairingChallenge(challengeId) {
    validateId(challengeId,"PAIRING_CHALLENGE_INVALID");
    const row = db.prepare("SELECT challenge_id,owner_id,expires_at_ms,status,device_id,key_id,created_at_ms,proof_at_ms,approved_at_ms FROM pairing_challenges WHERE challenge_id=?").get(challengeId);
    return row ? { ...row } : null;
  }
  function health() {
    return { ok:true,backend:"sqlite",transactional:true,fileMode:(fs.statSync(file).mode & 0o777).toString(8) };
  }
  return { registerDevice,revokeDevice,getDevice,consumeCommand,createPairingChallenge,submitPairingProof,approvePairingChallenge,getPairingChallenge,health,close:()=>db.close(),file };
}
module.exports = { createDeviceTrustStore, publicKeyInfo };
