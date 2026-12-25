"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { canonical } = require("./evidence-trust-store");
const { createRecoveryDecisionVerifier } = require("./recovery-decision-attestation");

const SCHEMA = "samurai-x10-owner-permit/v1";
const LEDGER_SCHEMA = "samurai-x10-owner-permit-ledger/v1";
const ACTION_CLASSES = new Set(["read_only_reconcile", "resume_read_only"]);
const MAX_LEDGER_BYTES = 16 * 1024 * 1024;

function fail(code) { throw Object.assign(new Error(code), { code }); }
function text(value, code, max = 256) {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > max) fail(code);
  return value;
}
function iso(value, code) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) ||
      new Date(Date.parse(value)).toISOString() !== value) fail(code);
  return Date.parse(value);
}
function digest(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}
function readLedger(file) {
  let stat;
  try { stat = fs.lstatSync(file); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LEDGER_BYTES) fail("OWNER_PERMIT_LEDGER_UNSAFE");
  const raw = fs.readFileSync(file, "utf8");
  if (!raw.endsWith("\n")) fail("OWNER_PERMIT_LEDGER_TORN_WRITE");
  const lines = raw.slice(0, -1).split("\n");
  let previous = "0".repeat(64);
  return lines.map((line, index) => {
    let record;
    try { record = JSON.parse(line); } catch { fail("OWNER_PERMIT_LEDGER_CORRUPT"); }
    if (!record || record.schema !== LEDGER_SCHEMA || record.sequence !== index + 1 ||
        record.previousHash !== previous || !record.entry || typeof record.hash !== "string") {
      fail("OWNER_PERMIT_LEDGER_CHAIN_INVALID");
    }
    const body = { schema: record.schema, sequence: record.sequence, previousHash: record.previousHash, entry: record.entry };
    if (digest(canonical(body)) !== record.hash) fail("OWNER_PERMIT_LEDGER_CHAIN_INVALID");
    previous = record.hash;
    return record;
  });
}
function withLock(lockDir, fn) {
  const started = Date.now();
  let identity, token;
  while (true) {
    try {
      fs.mkdirSync(lockDir, { mode: 0o700 });
      identity = fs.statSync(lockDir);
      token = crypto.randomUUID();
      fs.writeFileSync(path.join(lockDir, "owner.json"), JSON.stringify({ token, pid: process.pid }), { flag: "wx", mode: 0o600 });
      break;
    } catch (e) {
      if (e.code !== "EEXIST" && e.code !== "ENOTEMPTY") throw e;
      if (Date.now() - started > 5000) fail("OWNER_PERMIT_LOCK_TIMEOUT");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return fn(); }
  finally {
    try {
      const current = fs.statSync(lockDir);
      const owner = JSON.parse(fs.readFileSync(path.join(lockDir, "owner.json"), "utf8"));
      if (current.dev === identity.dev && current.ino === identity.ino && owner.token === token) {
        fs.rmSync(lockDir, { recursive: true, force: true });
      }
    } catch {}
  }
}

/**
 * Validates a one-operation owner permit and durably consumes its nonce and
 * idempotency key. It authorizes a narrowly scoped review permit only; it does
 * not execute, retry, replay a browser, or perform provider writes.
 */
function createOwnerAuthorizationStore({ publicKeyPem, keyId, ledgerPath, recoveryDecisionPublicKeyPem, recoveryDecisionKeyId, clock = Date.now } = {}) {
  text(keyId, "OWNER_PERMIT_KEY_ID_INVALID", 128);
  text(ledgerPath, "OWNER_PERMIT_LEDGER_PATH_INVALID", 4096);
  if (typeof publicKeyPem !== "string" || !publicKeyPem.trim() || publicKeyPem.length > 8192) fail("OWNER_PERMIT_KEY_INVALID");
  let publicKey;
  try { publicKey = crypto.createPublicKey(publicKeyPem); } catch { fail("OWNER_PERMIT_KEY_INVALID"); }
  if (publicKey.asymmetricKeyType !== "ed25519") fail("OWNER_PERMIT_KEY_INVALID");
  const decisionVerifier = createRecoveryDecisionVerifier({
    publicKeyPem: recoveryDecisionPublicKeyPem,
    keyId: recoveryDecisionKeyId,
    clock
  });
  const file = path.resolve(ledgerPath);
  const lockDir = file + ".lock";

  function consume({ job, decisionAttestation, permit, expectedLedgerHead } = {}) {
    if (!job || job.status !== "outcome_unknown" || !job.recoveryContext) fail("OWNER_PERMIT_JOB_STATE_INVALID");
    // Never trust a caller-supplied plain decision object. Verify the P0.5
    // Ed25519 attestation against a separately provisioned public key.
    const decision = decisionVerifier.verify(decisionAttestation);
    if (expectedLedgerHead !== undefined && (
        !expectedLedgerHead || !Number.isSafeInteger(expectedLedgerHead.sequence) ||
        !/^[a-f0-9]{64}$/.test(expectedLedgerHead.hash || "") ||
        decision.ledgerHead.sequence !== expectedLedgerHead.sequence ||
        decision.ledgerHead.hash !== expectedLedgerHead.hash)) {
      fail("OWNER_PERMIT_RECOVERY_DECISION_STALE");
    }
    if (decision.jobId !== job.id ||
        decision.operationFingerprint !== job.recoveryContext.operationFingerprint ||
        decision.targetFingerprint !== job.recoveryContext.targetFingerprint ||
        decision.decision !== "confirmed_not_applied" ||
        decision.action !== "owner_review_required" ||
        decision.retryAuthorized !== false || decision.externalWritesAllowed !== false ||
        decision.browserReplayAllowed !== false ||
        !decision.ledgerHead || !Number.isSafeInteger(decision.ledgerHead.sequence) ||
        decision.ledgerHead.sequence < 2 || !/^[a-f0-9]{64}$/.test(decision.ledgerHead.hash || "")) {
      fail("OWNER_PERMIT_RECOVERY_DECISION_REQUIRED");
    }
    if (!permit || typeof permit !== "object" || Array.isArray(permit)) fail("OWNER_PERMIT_INVALID");
    const required = ["schema", "keyId", "permitId", "nonce", "jobId", "operationFingerprint",
      "targetFingerprint", "actionClass", "idempotencyKey", "issuedAt", "expiresAt", "signature"];
    if (Object.keys(permit).length !== required.length || required.some(k => !Object.hasOwn(permit, k))) {
      fail("OWNER_PERMIT_FIELDS_INVALID");
    }
    if (permit.schema !== SCHEMA || permit.keyId !== keyId) fail("OWNER_PERMIT_KEY_MISMATCH");
    text(permit.permitId, "OWNER_PERMIT_INVALID", 128);
    text(permit.nonce, "OWNER_PERMIT_INVALID", 128);
    text(permit.idempotencyKey, "OWNER_PERMIT_INVALID", 128);
    if (!/^[a-f0-9]{32,128}$/.test(permit.nonce) ||
        !/^[A-Za-z0-9._:-]{8,128}$/.test(permit.idempotencyKey)) fail("OWNER_PERMIT_INVALID");
    if (!ACTION_CLASSES.has(permit.actionClass)) fail("OWNER_PERMIT_ACTION_NOT_ALLOWED");
    if (permit.jobId !== job.id ||
        permit.operationFingerprint !== job.recoveryContext.operationFingerprint ||
        permit.targetFingerprint !== job.recoveryContext.targetFingerprint) fail("OWNER_PERMIT_SCOPE_MISMATCH");
    const issued = iso(permit.issuedAt, "OWNER_PERMIT_TIME_INVALID");
    const expires = iso(permit.expiresAt, "OWNER_PERMIT_TIME_INVALID");
    const now = Number(clock());
    if (!Number.isSafeInteger(now) || issued > now || expires <= now || expires <= issued ||
        expires - issued > 5 * 60 * 1000) fail("OWNER_PERMIT_EXPIRED_OR_INVALID_WINDOW");
    const payload = {};
    for (const key of required) if (key !== "signature") payload[key] = permit[key];
    if (typeof permit.signature !== "string" || !/^[A-Za-z0-9_-]+$/.test(permit.signature)) fail("OWNER_PERMIT_SIGNATURE_INVALID");
    const signature = Buffer.from(permit.signature, "base64url");
    if (signature.length !== 64 || signature.toString("base64url") !== permit.signature ||
        !crypto.verify(null, Buffer.from(canonical(payload)), publicKey, signature)) {
      fail("OWNER_PERMIT_SIGNATURE_INVALID");
    }

    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    return withLock(lockDir, () => {
      const records = readLedger(file);
      if (records.some(r => r.entry.nonce === permit.nonce || r.entry.permitId === permit.permitId)) {
        fail("OWNER_PERMIT_REPLAY_DETECTED");
      }
      if (records.some(r => r.entry.idempotencyKey === permit.idempotencyKey)) {
        fail("OWNER_PERMIT_IDEMPOTENCY_CONFLICT");
      }
      if (records.some(r => r.entry.recoveryAttestationId === decisionAttestation.attestationId)) {
        fail("OWNER_PERMIT_RECOVERY_ATTESTATION_REPLAY");
      }
      const entry = {
        permitId: permit.permitId, nonce: permit.nonce,
        recoveryAttestationId: decisionAttestation.attestationId, jobId: job.id,
        operationFingerprint: permit.operationFingerprint, targetFingerprint: permit.targetFingerprint,
        actionClass: permit.actionClass, idempotencyKey: permit.idempotencyKey,
        consumedAt: new Date(now).toISOString()
      };
      const body = {
        schema: LEDGER_SCHEMA, sequence: records.length + 1,
        previousHash: records.length ? records[records.length - 1].hash : "0".repeat(64), entry
      };
      const record = { ...body, hash: digest(canonical(body)) };
      const line = canonical(record) + "\n";
      const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND |
        fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0), 0o600);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size + Buffer.byteLength(line) > MAX_LEDGER_BYTES) fail("OWNER_PERMIT_LEDGER_LIMIT");
        if (Number(clock()) >= expires) fail("OWNER_PERMIT_EXPIRED_OR_INVALID_WINDOW");
        if (fs.writeSync(fd, line, null, "utf8") !== Buffer.byteLength(line)) fail("OWNER_PERMIT_LEDGER_TORN_WRITE");
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      const dirFd = fs.openSync(path.dirname(file), "r");
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      return Object.freeze({
        schema: "samurai-x10-owner-authorization-receipt/v1",
        permitId: permit.permitId, jobId: job.id, actionClass: permit.actionClass,
        idempotencyKey: permit.idempotencyKey, ledgerSequence: record.sequence,
        ledgerHash: record.hash, executionAuthorized: false,
        retryAuthorized: false, externalWritesAllowed: false
      });
    });
  }

  function inspect() {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    return withLock(lockDir, () => {
      const records = readLedger(file);
      return Object.freeze({ ok: true, entries: records.length,
        headSequence: records.length, headHash: records.length ? records[records.length - 1].hash : "0".repeat(64) });
    });
  }
  return Object.freeze({ consume, inspect });
}

module.exports = { createOwnerAuthorizationStore, SCHEMA, LEDGER_SCHEMA };
