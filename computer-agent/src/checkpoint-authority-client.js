"use strict";

const crypto = require("node:crypto");
const { canonical } = require("./evidence-trust-store");

const KEYSET_SCHEMA = "samurai-x10-checkpoint-authority-keyset/v1";
const RESPONSE_SCHEMA = "samurai-x10-checkpoint-authority-response/v1";
const CHECKPOINT_SCHEMA = "samurai-x10-authority-checkpoint/v1";
const ZERO_HASH = "0".repeat(64);

function fail(code) { throw Object.assign(new Error(code), { code }); }
function parseTime(value, code) {
  if (typeof value !== "string") fail(code);
  const n = Date.parse(value);
  if (!Number.isFinite(n) || new Date(n).toISOString() !== value) fail(code);
  return n;
}
function object(value, code) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(code);
  return value;
}
function signatureBytes(value, code) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) fail(code);
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== 64 || bytes.toString("base64url") !== value) fail(code);
  return bytes;
}
function publicEd25519(pem, code) {
  let key;
  try { key = crypto.createPublicKey(pem); } catch { fail(code); }
  if (key.asymmetricKeyType !== "ed25519") fail(code);
  return key;
}
function verifySigned(payload, signature, key, code) {
  if (!crypto.verify(null, Buffer.from(canonical(payload)), key, signatureBytes(signature, code))) fail(code);
}
function digest(value) {
  return crypto.createHash("sha256").update(canonical(value)).digest("hex");
}

function verifyAuthorityKeyset(keyset, rootPublicKeyPem, { authorityId, minVersion = 1, now = Date.now() } = {}) {
  object(keyset, "CHECKPOINT_AUTHORITY_KEYSET_INVALID");
  const required = ["schema", "authorityId", "version", "issuedAt", "expiresAt", "keys", "signature"];
  if (Object.keys(keyset).length !== required.length || required.some(k => !Object.hasOwn(keyset, k))) fail("CHECKPOINT_AUTHORITY_KEYSET_FIELDS_INVALID");
  if (keyset.schema !== KEYSET_SCHEMA || keyset.authorityId !== authorityId ||
      !Number.isSafeInteger(keyset.version) || keyset.version < minVersion ||
      !Array.isArray(keyset.keys) || keyset.keys.length < 1 || keyset.keys.length > 32) {
    fail("CHECKPOINT_AUTHORITY_KEYSET_INVALID");
  }
  const issued = parseTime(keyset.issuedAt, "CHECKPOINT_AUTHORITY_KEYSET_TIME_INVALID");
  const expires = parseTime(keyset.expiresAt, "CHECKPOINT_AUTHORITY_KEYSET_TIME_INVALID");
  if (issued > now || expires <= now || expires <= issued) fail("CHECKPOINT_AUTHORITY_KEYSET_EXPIRED");
  const root = publicEd25519(rootPublicKeyPem, "CHECKPOINT_AUTHORITY_ROOT_KEY_INVALID");
  const payload = { schema: keyset.schema, authorityId: keyset.authorityId, version: keyset.version,
    issuedAt: keyset.issuedAt, expiresAt: keyset.expiresAt, keys: keyset.keys };
  verifySigned(payload, keyset.signature, root, "CHECKPOINT_AUTHORITY_KEYSET_SIGNATURE_INVALID");
  const keys = new Map();
  for (const item of keyset.keys) {
    object(item, "CHECKPOINT_AUTHORITY_KEYSET_KEY_INVALID");
    if (typeof item.keyId !== "string" || !item.keyId.trim() || item.keyId.length > 128 ||
        keys.has(item.keyId)) fail("CHECKPOINT_AUTHORITY_KEYSET_KEY_INVALID");
    const publicKey = publicEd25519(item.publicKeyPem, "CHECKPOINT_AUTHORITY_KEY_INVALID");
    const notBefore = parseTime(item.notBefore, "CHECKPOINT_AUTHORITY_KEYSET_KEY_TIME_INVALID");
    const notAfter = parseTime(item.notAfter, "CHECKPOINT_AUTHORITY_KEYSET_KEY_TIME_INVALID");
    const revokedAt = item.revokedAt == null ? null : parseTime(item.revokedAt, "CHECKPOINT_AUTHORITY_KEYSET_KEY_TIME_INVALID");
    if (notAfter <= notBefore) fail("CHECKPOINT_AUTHORITY_KEYSET_KEY_TIME_INVALID");
    keys.set(item.keyId, { publicKey, notBefore, notAfter, revokedAt });
  }
  return Object.freeze({ version: keyset.version, keys });
}

function createCheckpointAuthorityClient({
  baseUrl, authorityId, ledgerId, rootPublicKeyPem, minKeysetVersion = 1,
  fetchImpl = globalThis.fetch, timeoutMs = 5000, clock = Date.now
} = {}) {
  let parsed;
  try { parsed = new URL(baseUrl); } catch { fail("CHECKPOINT_AUTHORITY_URL_INVALID"); }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password || parsed.hash) {
    fail("CHECKPOINT_AUTHORITY_HTTPS_REQUIRED");
  }
  if (typeof authorityId !== "string" || !authorityId.trim() || authorityId.length > 128 ||
      typeof ledgerId !== "string" || !ledgerId.trim() || ledgerId.length > 128 ||
      typeof rootPublicKeyPem !== "string" || !rootPublicKeyPem.trim() ||
      !Number.isSafeInteger(minKeysetVersion) || minKeysetVersion < 1 ||
      typeof fetchImpl !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 30000) {
    fail("CHECKPOINT_AUTHORITY_CONFIG_INVALID");
  }
  publicEd25519(rootPublicKeyPem, "CHECKPOINT_AUTHORITY_ROOT_KEY_INVALID");

  async function getJson(pathname, params) {
    const url = new URL(pathname, parsed);
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    let response;
    try {
      response = await fetchImpl(url.toString(), { method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
    } catch { fail("CHECKPOINT_AUTHORITY_UNAVAILABLE"); }
    if (!response || !response.ok) fail("CHECKPOINT_AUTHORITY_HTTP_ERROR");
    let raw;
    try { raw = await response.text(); } catch { fail("CHECKPOINT_AUTHORITY_RESPONSE_INVALID"); }
    if (typeof raw !== "string" || raw.length > 2 * 1024 * 1024) fail("CHECKPOINT_AUTHORITY_RESPONSE_LIMIT");
    try { return JSON.parse(raw); } catch { fail("CHECKPOINT_AUTHORITY_RESPONSE_INVALID"); }
  }

  async function fetchHistory() {
    const keyset = await getJson("/v1/keys", {});
    const verifiedKeys = verifyAuthorityKeyset(keyset, rootPublicKeyPem, {
      authorityId, minVersion: minKeysetVersion, now: Number(clock())
    });
    const nonce = crypto.randomBytes(24).toString("hex");
    const response = object(await getJson("/v1/checkpoints/history", { ledgerId, nonce }),
      "CHECKPOINT_AUTHORITY_HISTORY_INVALID");
    const required = ["schema", "authorityId", "ledgerId", "nonce", "records", "servedAt", "keyId", "signature"];
    if (Object.keys(response).length !== required.length || required.some(k => !Object.hasOwn(response, k)) ||
        response.schema !== "samurai-x10-checkpoint-authority-history/v1" ||
        response.authorityId !== authorityId || response.ledgerId !== ledgerId ||
        response.nonce !== nonce || !Array.isArray(response.records) || response.records.length > 1000) {
      fail("CHECKPOINT_AUTHORITY_HISTORY_INVALID");
    }
    const servedAt = parseTime(response.servedAt, "CHECKPOINT_AUTHORITY_HISTORY_TIME_INVALID");
    const now = Number(clock());
    if (!Number.isSafeInteger(now) || Math.abs(now - servedAt) > 60_000) fail("CHECKPOINT_AUTHORITY_HISTORY_STALE");
    const responseKey = verifiedKeys.keys.get(response.keyId);
    if (!responseKey || servedAt < responseKey.notBefore || servedAt >= responseKey.notAfter ||
        (responseKey.revokedAt !== null && servedAt >= responseKey.revokedAt)) {
      fail("CHECKPOINT_AUTHORITY_HISTORY_KEY_INVALID");
    }
    const responsePayload = { schema: response.schema, authorityId: response.authorityId,
      ledgerId: response.ledgerId, nonce: response.nonce, records: response.records,
      servedAt: response.servedAt, keyId: response.keyId };
    verifySigned(responsePayload, response.signature, responseKey.publicKey,
      "CHECKPOINT_AUTHORITY_HISTORY_SIGNATURE_INVALID");

    let previousHash = ZERO_HASH;
    let previousLedgerSequence = -1;
    const verified = [];
    for (let i = 0; i < response.records.length; i++) {
      const record = object(response.records[i], "CHECKPOINT_AUTHORITY_HISTORY_RECORD_INVALID");
      if (Object.keys(record).length !== 2 || !Object.hasOwn(record, "checkpoint") ||
          !Object.hasOwn(record, "checkpointHash") || !/^[a-f0-9]{64}$/.test(record.checkpointHash || "")) {
        fail("CHECKPOINT_AUTHORITY_HISTORY_RECORD_INVALID");
      }
      const cp = object(record.checkpoint, "CHECKPOINT_AUTHORITY_CHECKPOINT_INVALID");
      const cpRequired = ["schema", "authorityId", "ledgerId", "authoritySequence", "previousCheckpointHash",
        "ledgerSequence", "ledgerHeadHash", "createdAt", "keyId", "signature"];
      if (Object.keys(cp).length !== cpRequired.length || cpRequired.some(k => !Object.hasOwn(cp, k)) ||
          cp.schema !== CHECKPOINT_SCHEMA || cp.authorityId !== authorityId || cp.ledgerId !== ledgerId ||
          cp.authoritySequence !== i + 1 || cp.previousCheckpointHash !== previousHash ||
          !Number.isSafeInteger(cp.ledgerSequence) || cp.ledgerSequence <= previousLedgerSequence ||
          !/^[a-f0-9]{64}$/.test(cp.ledgerHeadHash || "")) fail("CHECKPOINT_AUTHORITY_HISTORY_CHAIN_INVALID");
      const createdAt = parseTime(cp.createdAt, "CHECKPOINT_AUTHORITY_CHECKPOINT_TIME_INVALID");
      const signingKey = verifiedKeys.keys.get(cp.keyId);
      if (!signingKey || createdAt < signingKey.notBefore || createdAt >= signingKey.notAfter ||
          (signingKey.revokedAt !== null && createdAt >= signingKey.revokedAt)) {
        fail("CHECKPOINT_AUTHORITY_HISTORY_KEY_INVALID");
      }
      const payload = { schema: cp.schema, authorityId: cp.authorityId, ledgerId: cp.ledgerId,
        authoritySequence: cp.authoritySequence, previousCheckpointHash: cp.previousCheckpointHash,
        ledgerSequence: cp.ledgerSequence, ledgerHeadHash: cp.ledgerHeadHash,
        createdAt: cp.createdAt, keyId: cp.keyId };
      verifySigned(payload, cp.signature, signingKey.publicKey, "CHECKPOINT_AUTHORITY_CHECKPOINT_SIGNATURE_INVALID");
      const calculated = digest(cp);
      if (calculated !== record.checkpointHash) fail("CHECKPOINT_AUTHORITY_HISTORY_HASH_INVALID");
      previousHash = calculated;
      previousLedgerSequence = cp.ledgerSequence;
      verified.push(Object.freeze({ authoritySequence: cp.authoritySequence, sequence: cp.ledgerSequence,
        headHash: cp.ledgerHeadHash, checkpointHash: calculated, keyId: cp.keyId }));
    }
    return Object.freeze({ keysetVersion: verifiedKeys.version, records: Object.freeze(verified) });
  }

  async function fetchCurrent(expectedHead) {
    const keyset = await getJson("/v1/keys", {});
    const verifiedKeys = verifyAuthorityKeyset(keyset, rootPublicKeyPem, {
      authorityId, minVersion: minKeysetVersion, now: Number(clock())
    });
    const nonce = crypto.randomBytes(24).toString("hex");
    const response = object(await getJson("/v1/checkpoints/current", { ledgerId, nonce }), "CHECKPOINT_AUTHORITY_RESPONSE_INVALID");
    const required = ["schema", "authorityId", "ledgerId", "nonce", "checkpoint", "servedAt", "keyId", "signature"];
    if (Object.keys(response).length !== required.length || required.some(k => !Object.hasOwn(response, k)) ||
        response.schema !== RESPONSE_SCHEMA || response.authorityId !== authorityId ||
        response.ledgerId !== ledgerId || response.nonce !== nonce) fail("CHECKPOINT_AUTHORITY_CHALLENGE_INVALID");
    const servedAt = parseTime(response.servedAt, "CHECKPOINT_AUTHORITY_RESPONSE_TIME_INVALID");
    const now = Number(clock());
    if (!Number.isSafeInteger(now) || Math.abs(now - servedAt) > 60_000) fail("CHECKPOINT_AUTHORITY_RESPONSE_STALE");
    const key = verifiedKeys.keys.get(response.keyId);
    if (!key || servedAt < key.notBefore || servedAt >= key.notAfter ||
        (key.revokedAt !== null && servedAt >= key.revokedAt)) fail("CHECKPOINT_AUTHORITY_KEY_REVOKED_OR_INVALID");
    const checkpoint = object(response.checkpoint, "CHECKPOINT_AUTHORITY_CHECKPOINT_INVALID");
    const cpRequired = ["schema", "authorityId", "ledgerId", "authoritySequence", "previousCheckpointHash",
      "ledgerSequence", "ledgerHeadHash", "createdAt", "keyId", "signature"];
    if (Object.keys(checkpoint).length !== cpRequired.length || cpRequired.some(k => !Object.hasOwn(checkpoint, k)) ||
        checkpoint.schema !== CHECKPOINT_SCHEMA || checkpoint.authorityId !== authorityId ||
        checkpoint.ledgerId !== ledgerId || checkpoint.keyId !== response.keyId ||
        !Number.isSafeInteger(checkpoint.authoritySequence) || checkpoint.authoritySequence < 1 ||
        !Number.isSafeInteger(checkpoint.ledgerSequence) || checkpoint.ledgerSequence < 0 ||
        !/^[a-f0-9]{64}$/.test(checkpoint.previousCheckpointHash || "") ||
        !/^[a-f0-9]{64}$/.test(checkpoint.ledgerHeadHash || "")) fail("CHECKPOINT_AUTHORITY_CHECKPOINT_INVALID");
    const createdAt = parseTime(checkpoint.createdAt, "CHECKPOINT_AUTHORITY_CHECKPOINT_TIME_INVALID");
    if (createdAt > servedAt || servedAt - createdAt > 5 * 60_000) fail("CHECKPOINT_AUTHORITY_CHECKPOINT_STALE");
    const cpPayload = { schema: checkpoint.schema, authorityId: checkpoint.authorityId, ledgerId: checkpoint.ledgerId,
      authoritySequence: checkpoint.authoritySequence, previousCheckpointHash: checkpoint.previousCheckpointHash,
      ledgerSequence: checkpoint.ledgerSequence, ledgerHeadHash: checkpoint.ledgerHeadHash,
      createdAt: checkpoint.createdAt, keyId: checkpoint.keyId };
    verifySigned(cpPayload, checkpoint.signature, key.publicKey, "CHECKPOINT_AUTHORITY_CHECKPOINT_SIGNATURE_INVALID");
    const responsePayload = { schema: response.schema, authorityId: response.authorityId, ledgerId: response.ledgerId,
      nonce: response.nonce, checkpoint, servedAt: response.servedAt, keyId: response.keyId };
    verifySigned(responsePayload, response.signature, key.publicKey, "CHECKPOINT_AUTHORITY_RESPONSE_SIGNATURE_INVALID");
    if (expectedHead && (checkpoint.ledgerSequence !== expectedHead.sequence ||
        checkpoint.ledgerHeadHash !== expectedHead.headHash)) fail("CHECKPOINT_AUTHORITY_LEDGER_HEAD_MISMATCH");
    return Object.freeze({ authoritySequence: checkpoint.authoritySequence,
      sequence: checkpoint.ledgerSequence, headHash: checkpoint.ledgerHeadHash,
      checkpointHash: digest(checkpoint), keysetVersion: verifiedKeys.version, keyId: response.keyId });
  }

  return Object.freeze({ fetchCurrent, fetchHistory });
}

module.exports = { KEYSET_SCHEMA, RESPONSE_SCHEMA, CHECKPOINT_SCHEMA, verifyAuthorityKeyset, createCheckpointAuthorityClient };
