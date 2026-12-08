"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { verifyEnvelopeSignature } = require("./device-signatures");

const SCHEMA = "samurai-owner-request/v1";
const AUDIENCE = "samurai-core-owner-auth/v1";
const ROTATION_SCHEMA = "samurai-owner-key-rotation/v1";
const ROTATION_AUDIENCE = "samurai-core-owner-key-rotation/v1";
const ACTIVATION_SCHEMA = "samurai-owner-key-activation/v1";
const MAX_TTL_MS = 30_000;
const MAX_ROTATION_TTL_MS = 300_000;
const CLOCK_SKEW_MS = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function publicKeyInfo(pem) {
  if (typeof pem !== "string" || pem.length < 1 || pem.length > 8192 || !/^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----$/.test(pem.trim())) fail("OWNER_PUBLIC_KEY_INVALID");
  let key;
  try { key = crypto.createPublicKey(pem); } catch { fail("OWNER_PUBLIC_KEY_INVALID"); }
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") fail("OWNER_KEY_ALGORITHM_INVALID");
  const der = key.export({type:"spki",format:"der"});
  return { pem:key.export({type:"spki",format:"pem"}), keyId:crypto.createHash("sha256").update(der).digest("hex") };
}
function exactFields(value, expected, code) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(code);
  const keys = Object.keys(value).sort(), wanted = [...expected].sort();
  if (keys.length !== wanted.length || keys.some((key,index)=>key!==wanted[index])) fail(code);
}
function validateWindow(envelope,current,maxTtl) {
  if (!Number.isSafeInteger(envelope.issuedAtMs) || !Number.isSafeInteger(envelope.expiresAtMs)) fail("OWNER_TIME_INVALID");
  if (envelope.issuedAtMs > current + CLOCK_SKEW_MS || envelope.issuedAtMs < current - maxTtl - CLOCK_SKEW_MS ||
      envelope.expiresAtMs <= current || envelope.expiresAtMs <= envelope.issuedAtMs ||
      envelope.expiresAtMs - envelope.issuedAtMs > maxTtl) fail("OWNER_REQUEST_EXPIRED_OR_INVALID");
}
function createOwnerAuthorization(options) {
  if (!options || typeof options !== "object") fail("OWNER_AUTH_CONFIG_INVALID");
  const bootstrap = publicKeyInfo(options.ownerPublicKeyPem);
  if (options.expectedOwnerKeyId !== undefined &&
      (typeof options.expectedOwnerKeyId !== "string" || !/^[a-f0-9]{64}$/.test(options.expectedOwnerKeyId) ||
       options.expectedOwnerKeyId !== bootstrap.keyId)) fail("OWNER_KEY_FINGERPRINT_MISMATCH");
  const maxLedgerRows = options.maxLedgerRows === undefined ? 250_000 : options.maxLedgerRows;
  if (!Number.isSafeInteger(maxLedgerRows) || maxLedgerRows < 1 || maxLedgerRows > 1_000_000) fail("OWNER_LEDGER_LIMIT_INVALID");
  if (typeof options.dbPath !== "string" || !options.dbPath) fail("OWNER_AUTH_DB_PATH_INVALID");
  const file = path.resolve(options.dbPath);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  let fd;
  try {
    fd = fs.openSync(file,"a",0o600);
    fs.closeSync(fd);
    fd = undefined;
    fs.chmodSync(file,0o600);
  } catch {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    fail("OWNER_AUTH_DB_PERMISSIONS_FAILED");
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;");
  db.exec("CREATE TABLE IF NOT EXISTS owner_request_ledger (request_id TEXT PRIMARY KEY, owner_key_id TEXT NOT NULL, method TEXT NOT NULL, path TEXT NOT NULL, body_sha256 TEXT NOT NULL, issued_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, consumed_at_ms INTEGER NOT NULL);");
  db.exec("CREATE INDEX IF NOT EXISTS owner_request_ledger_expiry_idx ON owner_request_ledger(expires_at_ms);");
  db.exec("CREATE TABLE IF NOT EXISTS owner_keys (key_id TEXT PRIMARY KEY, public_key_pem TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('ACTIVE','PENDING','REVOKED')), created_at_ms INTEGER NOT NULL, activated_at_ms INTEGER, revoked_at_ms INTEGER);");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS owner_keys_one_active_idx ON owner_keys(status) WHERE status='ACTIVE';");
  db.exec("CREATE TABLE IF NOT EXISTS owner_key_rotations (rotation_id TEXT PRIMARY KEY, current_key_id TEXT NOT NULL, new_key_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('PENDING','ACTIVATED','EXPIRED')), issued_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, created_at_ms INTEGER NOT NULL, activated_at_ms INTEGER);");
  db.exec("CREATE INDEX IF NOT EXISTS owner_key_rotations_expiry_idx ON owner_key_rotations(expires_at_ms);");
  const keyCount = Number(db.prepare("SELECT COUNT(*) AS count FROM owner_keys").get().count);
  if (keyCount === 0) {
    db.prepare("INSERT INTO owner_keys(key_id,public_key_pem,status,created_at_ms,activated_at_ms) VALUES(?,?,'ACTIVE',?,?)")
      .run(bootstrap.keyId,bootstrap.pem,Date.now(),Date.now());
  }
  const activeCount = Number(db.prepare("SELECT COUNT(*) AS count FROM owner_keys WHERE status='ACTIVE'").get().count);
  if (activeCount !== 1) { db.close(); fail("OWNER_KEY_REGISTRY_STATE_INVALID"); }
  const configuredKey = db.prepare("SELECT key_id FROM owner_keys WHERE key_id=?").get(bootstrap.keyId);
  if (!configuredKey) { db.close(); fail("OWNER_BOOTSTRAP_KEY_UNKNOWN"); }
  const now = typeof options.now === "function" ? options.now : () => Date.now();

  function getKey(keyId) {
    return db.prepare("SELECT key_id,public_key_pem,status FROM owner_keys WHERE key_id=?").get(keyId) || null;
  }
  function activeKey() {
    const row = db.prepare("SELECT key_id,public_key_pem FROM owner_keys WHERE status='ACTIVE'").get();
    if (!row) fail("OWNER_KEY_REGISTRY_STATE_INVALID");
    return row;
  }
  function verifyOwnerSignature(envelope,signature,keyId) {
    const row = getKey(keyId);
    if (!row || row.status !== "ACTIVE") fail("OWNER_KEY_NOT_ACTIVE");
    if (!verifyEnvelopeSignature(envelope,signature,row.public_key_pem,"OWNER_KEY_ROTATION")) fail("OWNER_ROTATION_SIGNATURE_INVALID");
    return row;
  }
  function authorize(input) {
    if (!input || typeof input !== "object") fail("OWNER_REQUEST_INVALID");
    const { envelope, signature, method, path:requestPath, rawBody } = input;
    exactFields(envelope,["schema","audience","ownerKeyId","requestId","method","path","bodySha256","issuedAtMs","expiresAtMs"],"OWNER_ENVELOPE_FIELDS_INVALID");
    if (envelope.schema !== SCHEMA || envelope.audience !== AUDIENCE) fail("OWNER_ENVELOPE_BINDING_INVALID");
    if (typeof envelope.ownerKeyId !== "string" || !/^[a-f0-9]{64}$/.test(envelope.ownerKeyId)) fail("OWNER_ENVELOPE_BINDING_INVALID");
    if (typeof envelope.requestId !== "string" || !UUID.test(envelope.requestId)) fail("OWNER_REQUEST_ID_INVALID");
    if (typeof envelope.method !== "string" || !/^[A-Z]{3,10}$/.test(envelope.method)) fail("OWNER_METHOD_INVALID");
    if (typeof envelope.path !== "string" || !/^\/[A-Za-z0-9/_-]{1,240}$/.test(envelope.path)) fail("OWNER_PATH_INVALID");
    if (typeof envelope.bodySha256 !== "string" || !/^[a-f0-9]{64}$/.test(envelope.bodySha256)) fail("OWNER_BODY_DIGEST_INVALID");
    const current = Number.isSafeInteger(input.nowMs) ? input.nowMs : now();
    validateWindow(envelope,current,MAX_TTL_MS);
    if (!Buffer.isBuffer(rawBody) || rawBody.length > 16 * 1024 * 1024) fail("OWNER_RAW_BODY_INVALID");
    const actualBodySha256 = crypto.createHash("sha256").update(rawBody).digest("hex");
    if (method !== envelope.method || requestPath !== envelope.path || actualBodySha256 !== envelope.bodySha256) fail("OWNER_REQUEST_BINDING_MISMATCH");
    const row = getKey(envelope.ownerKeyId);
    if (!row || row.status !== "ACTIVE") fail("OWNER_KEY_NOT_ACTIVE");
    if (!verifyEnvelopeSignature(envelope,signature,row.public_key_pem,"OWNER_AUTH")) fail("OWNER_SIGNATURE_INVALID");
    db.exec("BEGIN IMMEDIATE");
    try {
      const stillActive = getKey(row.key_id);
      if (!stillActive || stillActive.status !== "ACTIVE") fail("OWNER_KEY_NOT_ACTIVE");
      db.prepare("DELETE FROM owner_request_ledger WHERE expires_at_ms <= ?").run(current - CLOCK_SKEW_MS);
      const ledgerCount = Number(db.prepare("SELECT COUNT(*) AS count FROM owner_request_ledger").get().count);
      if (ledgerCount >= maxLedgerRows) fail("OWNER_LEDGER_CAPACITY");
      db.prepare("INSERT INTO owner_request_ledger(request_id,owner_key_id,method,path,body_sha256,issued_at_ms,expires_at_ms,consumed_at_ms) VALUES(?,?,?,?,?,?,?,?)")
        .run(envelope.requestId,row.key_id,envelope.method,envelope.path,envelope.bodySha256,envelope.issuedAtMs,envelope.expiresAtMs,current);
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      if (String(error.message).includes("UNIQUE")) fail("OWNER_REQUEST_REPLAY");
      throw error;
    }
    return { authorized:true, ownerId:"ed25519:"+row.key_id, ownerKeyId:row.key_id, requestId:envelope.requestId };
  }
  function stageKeyRotation({ envelope, currentOwnerSignature, newOwnerPublicKeyPem, newOwnerProofSignature, nowMs } = {}) {
    const current = Number.isSafeInteger(nowMs) ? nowMs : now();
    exactFields(envelope,["schema","audience","rotationId","currentOwnerKeyId","newOwnerKeyId","issuedAtMs","expiresAtMs"],"OWNER_ROTATION_ENVELOPE_INVALID");
    if (envelope.schema !== ROTATION_SCHEMA || envelope.audience !== ROTATION_AUDIENCE ||
        typeof envelope.rotationId !== "string" || !UUID.test(envelope.rotationId)) fail("OWNER_ROTATION_ENVELOPE_INVALID");
    validateWindow(envelope,current,MAX_ROTATION_TTL_MS);
    const newInfo = publicKeyInfo(newOwnerPublicKeyPem);
    if (envelope.newOwnerKeyId !== newInfo.keyId || envelope.currentOwnerKeyId === envelope.newOwnerKeyId) fail("OWNER_ROTATION_KEY_BINDING_INVALID");
    verifyOwnerSignature(envelope,currentOwnerSignature,envelope.currentOwnerKeyId);
    if (!verifyEnvelopeSignature(envelope,newOwnerProofSignature,newInfo.pem,"OWNER_KEY_ROTATION")) fail("OWNER_ROTATION_PROOF_INVALID");
    db.exec("BEGIN IMMEDIATE");
    try {
      const active = activeKey();
      if (active.key_id !== envelope.currentOwnerKeyId) fail("OWNER_KEY_NOT_ACTIVE");
      db.prepare("UPDATE owner_keys SET status='REVOKED',revoked_at_ms=? WHERE status='PENDING' AND key_id IN (SELECT new_key_id FROM owner_key_rotations WHERE state='PENDING' AND expires_at_ms <= ?)").run(current,current);
      db.prepare("UPDATE owner_key_rotations SET state='EXPIRED' WHERE state='PENDING' AND expires_at_ms <= ?").run(current);
      db.prepare("INSERT INTO owner_keys(key_id,public_key_pem,status,created_at_ms) VALUES(?,?,'PENDING',?)").run(newInfo.keyId,newInfo.pem,current);
      db.prepare("INSERT INTO owner_key_rotations(rotation_id,current_key_id,new_key_id,state,issued_at_ms,expires_at_ms,created_at_ms) VALUES(?,?,?,'PENDING',?,?,?)")
        .run(envelope.rotationId,envelope.currentOwnerKeyId,newInfo.keyId,envelope.issuedAtMs,envelope.expiresAtMs,current);
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      if (String(error.message).includes("UNIQUE")) fail("OWNER_ROTATION_ALREADY_EXISTS");
      throw error;
    }
    return { rotationId:envelope.rotationId,currentOwnerKeyId:envelope.currentOwnerKeyId,newOwnerKeyId:newInfo.keyId,state:"PENDING",expiresAtMs:envelope.expiresAtMs };
  }
  function activateKeyRotation({ envelope, ownerSignature, nowMs } = {}) {
    const current = Number.isSafeInteger(nowMs) ? nowMs : now();
    exactFields(envelope,["schema","audience","rotationId","currentOwnerKeyId","newOwnerKeyId","issuedAtMs","expiresAtMs"],"OWNER_ACTIVATION_ENVELOPE_INVALID");
    if (envelope.schema !== ACTIVATION_SCHEMA || envelope.audience !== ROTATION_AUDIENCE ||
        typeof envelope.rotationId !== "string" || !UUID.test(envelope.rotationId)) fail("OWNER_ACTIVATION_ENVELOPE_INVALID");
    validateWindow(envelope,current,MAX_ROTATION_TTL_MS);
    verifyOwnerSignature(envelope,ownerSignature,envelope.currentOwnerKeyId);
    db.exec("BEGIN IMMEDIATE");
    try {
      const active = activeKey();
      if (active.key_id !== envelope.currentOwnerKeyId) fail("OWNER_KEY_NOT_ACTIVE");
      const rotation = db.prepare("SELECT * FROM owner_key_rotations WHERE rotation_id=?").get(envelope.rotationId);
      if (!rotation || rotation.state !== "PENDING" || rotation.current_key_id !== envelope.currentOwnerKeyId ||
          rotation.new_key_id !== envelope.newOwnerKeyId) fail("OWNER_ROTATION_NOT_PENDING");
      if (rotation.expires_at_ms <= current) fail("OWNER_ROTATION_EXPIRED");
      const revoked = db.prepare("UPDATE owner_keys SET status='REVOKED',revoked_at_ms=? WHERE key_id=? AND status='ACTIVE'").run(current,envelope.currentOwnerKeyId);
      const activated = db.prepare("UPDATE owner_keys SET status='ACTIVE',activated_at_ms=? WHERE key_id=? AND status='PENDING'").run(current,envelope.newOwnerKeyId);
      if (Number(revoked.changes)!==1 || Number(activated.changes)!==1) fail("OWNER_ROTATION_STATE_CONFLICT");
      db.prepare("UPDATE owner_key_rotations SET state='ACTIVATED',activated_at_ms=? WHERE rotation_id=? AND state='PENDING'").run(current,envelope.rotationId);
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
    return { rotationId:envelope.rotationId,currentOwnerKeyId:envelope.currentOwnerKeyId,newOwnerKeyId:envelope.newOwnerKeyId,state:"ACTIVATED",activatedAtMs:current };
  }
  function health() {
    const active = activeKey();
    return {ok:true,backend:"sqlite",ownerKeyId:active.key_id,ledger:"durable-one-time",maxLedgerRows};
  }
  return { authorize, stageKeyRotation, activateKeyRotation, health, close:()=>db.close(), file };
}
function createOwnerRequestEnvelope({ ownerPublicKeyPem, requestId=crypto.randomUUID(), method, path:requestPath, bodySha256, issuedAtMs, expiresAtMs }) {
  const info = publicKeyInfo(ownerPublicKeyPem);
  return { schema:SCHEMA,audience:AUDIENCE,ownerKeyId:info.keyId,requestId,method,path:requestPath,bodySha256,issuedAtMs,expiresAtMs };
}
module.exports = { SCHEMA, AUDIENCE, ROTATION_SCHEMA, ROTATION_AUDIENCE, ACTIVATION_SCHEMA, MAX_TTL_MS, MAX_ROTATION_TTL_MS, CLOCK_SKEW_MS, createOwnerAuthorization, createOwnerRequestEnvelope, publicKeyInfo };
