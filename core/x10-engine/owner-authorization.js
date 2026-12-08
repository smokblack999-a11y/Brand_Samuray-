"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { verifyEnvelopeSignature } = require("./device-signatures");

const SCHEMA = "samurai-owner-request/v1";
const AUDIENCE = "samurai-core-owner-auth/v1";
const MAX_TTL_MS = 30_000;
const CLOCK_SKEW_MS = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function publicKeyInfo(pem) {
  if (typeof pem !== "string" || pem.length < 1 || pem.length > 8192 || !/^-----BEGIN PUBLIC KEY-----[\\s\\S]+-----END PUBLIC KEY-----$/.test(pem.trim())) fail("OWNER_PUBLIC_KEY_INVALID");
  let key;
  try { key = crypto.createPublicKey(pem); } catch { fail("OWNER_PUBLIC_KEY_INVALID"); }
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") fail("OWNER_KEY_ALGORITHM_INVALID");
  const der = key.export({type:"spki",format:"der"});
  return { pem:key.export({type:"spki",format:"pem"}), keyId:crypto.createHash("sha256").update(der).digest("hex") };
}
function createOwnerAuthorization(options) {
  if (!options || typeof options !== "object") fail("OWNER_AUTH_CONFIG_INVALID");
  const info = publicKeyInfo(options.ownerPublicKeyPem);
  if (options.expectedOwnerKeyId !== undefined &&
      (typeof options.expectedOwnerKeyId !== "string" || !/^[a-f0-9]{64}$/.test(options.expectedOwnerKeyId) ||
       options.expectedOwnerKeyId !== info.keyId)) fail("OWNER_KEY_FINGERPRINT_MISMATCH");
  const maxLedgerRows = options.maxLedgerRows === undefined ? 250_000 : options.maxLedgerRows;
  if (!Number.isSafeInteger(maxLedgerRows) || maxLedgerRows < 1 || maxLedgerRows > 1_000_000) fail("OWNER_LEDGER_LIMIT_INVALID");
  if (typeof options.dbPath !== "string" || !options.dbPath) fail("OWNER_AUTH_DB_PATH_INVALID");
  const file = path.resolve(options.dbPath);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;");
  db.exec("CREATE TABLE IF NOT EXISTS owner_request_ledger (request_id TEXT PRIMARY KEY, owner_key_id TEXT NOT NULL, method TEXT NOT NULL, path TEXT NOT NULL, body_sha256 TEXT NOT NULL, issued_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, consumed_at_ms INTEGER NOT NULL);");
  db.exec("CREATE INDEX IF NOT EXISTS owner_request_ledger_expiry_idx ON owner_request_ledger(expires_at_ms);");
  try { fs.chmodSync(file,0o600); } catch {}
  const now = typeof options.now === "function" ? options.now : () => Date.now();

  function authorize(input) {
    if (!input || typeof input !== "object") fail("OWNER_REQUEST_INVALID");
    const { envelope, signature, method, path:requestPath, rawBody } = input;
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) fail("OWNER_ENVELOPE_INVALID");
    const allowed = ["schema","audience","ownerKeyId","requestId","method","path","bodySha256","issuedAtMs","expiresAtMs"];
    const keys = Object.keys(envelope).sort();
    if (keys.length !== allowed.length || keys.some((key,i)=>key!==allowed.slice().sort()[i])) fail("OWNER_ENVELOPE_FIELDS_INVALID");
    if (envelope.schema !== SCHEMA || envelope.audience !== AUDIENCE || envelope.ownerKeyId !== info.keyId) fail("OWNER_ENVELOPE_BINDING_INVALID");
    if (typeof envelope.requestId !== "string" || !UUID.test(envelope.requestId)) fail("OWNER_REQUEST_ID_INVALID");
    if (typeof envelope.method !== "string" || !/^[A-Z]{3,10}$/.test(envelope.method)) fail("OWNER_METHOD_INVALID");
    if (typeof envelope.path !== "string" || !/^\/[A-Za-z0-9/_-]{1,240}$/.test(envelope.path)) fail("OWNER_PATH_INVALID");
    if (typeof envelope.bodySha256 !== "string" || !/^[a-f0-9]{64}$/.test(envelope.bodySha256)) fail("OWNER_BODY_DIGEST_INVALID");
    if (!Number.isSafeInteger(envelope.issuedAtMs) || !Number.isSafeInteger(envelope.expiresAtMs)) fail("OWNER_TIME_INVALID");
    const current = Number.isSafeInteger(input.nowMs) ? input.nowMs : now();
    if (envelope.issuedAtMs > current + CLOCK_SKEW_MS || envelope.issuedAtMs < current - MAX_TTL_MS - CLOCK_SKEW_MS ||
        envelope.expiresAtMs <= current || envelope.expiresAtMs <= envelope.issuedAtMs ||
        envelope.expiresAtMs - envelope.issuedAtMs > MAX_TTL_MS) fail("OWNER_REQUEST_EXPIRED_OR_INVALID");
    if (!Buffer.isBuffer(rawBody) || rawBody.length > 16 * 1024 * 1024) fail("OWNER_RAW_BODY_INVALID");
    const actualBodySha256 = crypto.createHash("sha256").update(rawBody).digest("hex");
    if (method !== envelope.method || requestPath !== envelope.path || actualBodySha256 !== envelope.bodySha256) fail("OWNER_REQUEST_BINDING_MISMATCH");
    if (!verifyEnvelopeSignature(envelope,signature,info.pem,"OWNER_AUTH")) fail("OWNER_SIGNATURE_INVALID");

    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM owner_request_ledger WHERE expires_at_ms <= ?").run(current - CLOCK_SKEW_MS);
      const ledgerCount = Number(db.prepare("SELECT COUNT(*) AS count FROM owner_request_ledger").get().count);
      if (ledgerCount >= maxLedgerRows) fail("OWNER_LEDGER_CAPACITY");
      db.prepare("INSERT INTO owner_request_ledger(request_id,owner_key_id,method,path,body_sha256,issued_at_ms,expires_at_ms,consumed_at_ms) VALUES(?,?,?,?,?,?,?,?)")
        .run(envelope.requestId,info.keyId,envelope.method,envelope.path,envelope.bodySha256,envelope.issuedAtMs,envelope.expiresAtMs,current);
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      if (String(error.message).includes("UNIQUE")) fail("OWNER_REQUEST_REPLAY");
      throw error;
    }
    return { authorized:true, ownerId:"ed25519:"+info.keyId, ownerKeyId:info.keyId, requestId:envelope.requestId };
  }
  function health() { return {ok:true,backend:"sqlite",ownerKeyId:info.keyId,ledger:"durable-one-time",maxLedgerRows}; }
  return { authorize, health, close:()=>db.close(), file };
}
function createOwnerRequestEnvelope({ ownerPublicKeyPem, requestId=crypto.randomUUID(), method, path:requestPath, bodySha256, issuedAtMs, expiresAtMs }) {
  const info = publicKeyInfo(ownerPublicKeyPem);
  return { schema:SCHEMA,audience:AUDIENCE,ownerKeyId:info.keyId,requestId,method,path:requestPath,bodySha256,issuedAtMs,expiresAtMs };
}
module.exports = { SCHEMA, AUDIENCE, MAX_TTL_MS, CLOCK_SKEW_MS, createOwnerAuthorization, createOwnerRequestEnvelope, publicKeyInfo };
