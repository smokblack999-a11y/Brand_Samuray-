"use strict";

const crypto = require("node:crypto");
const { canonical } = require("./evidence-trust-store");
const { KEYSET_SCHEMA, RESPONSE_SCHEMA, CHECKPOINT_SCHEMA } = require("./checkpoint-authority-client");

const ZERO_HASH = "0".repeat(64);
function fail(code) { throw Object.assign(new Error(code), { code }); }
function text(value, max, code) {
  if (typeof value !== "string" || !value.trim() || value.length > max || value !== value.trim()) fail(code);
  return value;
}
function edPrivate(pem) {
  let key;
  try { key = crypto.createPrivateKey(pem); } catch { fail("CHECKPOINT_AUTHORITY_SIGNING_KEY_INVALID"); }
  if (key.asymmetricKeyType !== "ed25519") fail("CHECKPOINT_AUTHORITY_SIGNING_KEY_INVALID");
  return key;
}
function digest(value) { return crypto.createHash("sha256").update(canonical(value)).digest("hex"); }

function createCheckpointAuthority({
  authorityId, keyId, signingPrivateKeyPem, rootPrivateKeyPem, keysetVersion = 1,
  store, clock = Date.now, keysetTtlMs = 30 * 24 * 60 * 60 * 1000
} = {}) {
  text(authorityId, 128, "CHECKPOINT_AUTHORITY_CONFIG_INVALID");
  text(keyId, 128, "CHECKPOINT_AUTHORITY_CONFIG_INVALID");
  if (!store || typeof store.getLatest !== "function" || typeof store.appendIfCurrent !== "function" ||
      !Number.isSafeInteger(keysetVersion) || keysetVersion < 1) fail("CHECKPOINT_AUTHORITY_STORE_INVALID");
  const signingKey = edPrivate(signingPrivateKeyPem);
  const rootKey = edPrivate(rootPrivateKeyPem);
  if (!Number.isSafeInteger(keysetTtlMs) || keysetTtlMs < 60_000 || keysetTtlMs > 90 * 24 * 60 * 60 * 1000) fail("CHECKPOINT_AUTHORITY_KEYSET_TTL_INVALID");

  function createKeyset({ publicKeyPem, notBefore, notAfter, revokedAt = null, keys } = {}) {
    const issuedAt = new Date(Number(clock())).toISOString();
    const normalizedKeys = Array.isArray(keys) ? keys : [{
      keyId, publicKeyPem: text(publicKeyPem, 8192, "CHECKPOINT_AUTHORITY_KEY_INVALID"),
      notBefore, notAfter, revokedAt
    }];
    if (normalizedKeys.length < 1 || normalizedKeys.length > 32) fail("CHECKPOINT_AUTHORITY_KEYSET_INVALID");
    const payload = {
      schema: KEYSET_SCHEMA, authorityId, version: keysetVersion, issuedAt,
      expiresAt: new Date(Number(clock()) + keysetTtlMs).toISOString(),
      keys: normalizedKeys.map(item => ({
        keyId: text(item.keyId, 128, "CHECKPOINT_AUTHORITY_KEY_INVALID"),
        publicKeyPem: text(item.publicKeyPem, 8192, "CHECKPOINT_AUTHORITY_KEY_INVALID"),
        notBefore: item.notBefore, notAfter: item.notAfter, revokedAt: item.revokedAt == null ? null : item.revokedAt
      }))
    };
    const signature = crypto.sign(null, Buffer.from(canonical(payload)), rootKey).toString("base64url");
    return Object.freeze({ ...payload, signature });
  }

  function publish({ ledgerId, ledgerSequence, ledgerHeadHash } = {}) {
    text(ledgerId, 128, "CHECKPOINT_AUTHORITY_LEDGER_ID_INVALID");
    if (!Number.isSafeInteger(ledgerSequence) || ledgerSequence < 0 ||
        !/^[a-f0-9]{64}$/.test(ledgerHeadHash || "")) fail("CHECKPOINT_AUTHORITY_LEDGER_HEAD_INVALID");
    const current = store.getLatest(ledgerId);
    const previous = current ? current.checkpoint : null;
    if (previous && ledgerSequence < previous.ledgerSequence) fail("CHECKPOINT_AUTHORITY_ROLLBACK_REJECTED");
    if (previous && ledgerSequence === previous.ledgerSequence) {
      if (ledgerHeadHash !== previous.ledgerHeadHash) fail("CHECKPOINT_AUTHORITY_SEQUENCE_CONFLICT");
      return Object.freeze({ checkpoint: previous, checkpointHash: current.checkpointHash, idempotent: true });
    }
    const now = new Date(Number(clock())).toISOString();
    const payload = {
      schema: CHECKPOINT_SCHEMA, authorityId, ledgerId,
      authoritySequence: previous ? previous.authoritySequence + 1 : 1,
      previousCheckpointHash: current ? current.checkpointHash : ZERO_HASH,
      ledgerSequence, ledgerHeadHash, createdAt: now, keyId
    };
    const checkpoint = Object.freeze({ ...payload,
      signature: crypto.sign(null, Buffer.from(canonical(payload)), signingKey).toString("base64url") });
    const record = Object.freeze({ checkpoint, checkpointHash: digest(checkpoint) });
    const result = store.appendIfCurrent({ ledgerId, expectedAuthoritySequence: previous ? previous.authoritySequence : 0, record });
    if (!result || result.ok !== true) fail("CHECKPOINT_AUTHORITY_CONCURRENT_UPDATE");
    return Object.freeze({ ...record, idempotent: false });
  }

  function getCurrent({ ledgerId, nonce, servedAt = new Date(Number(clock())).toISOString() } = {}) {
    text(ledgerId, 128, "CHECKPOINT_AUTHORITY_LEDGER_ID_INVALID");
    if (typeof nonce !== "string" || !/^[a-f0-9]{48}$/.test(nonce)) fail("CHECKPOINT_AUTHORITY_NONCE_INVALID");
    const latest = store.getLatest(ledgerId);
    if (!latest) fail("CHECKPOINT_AUTHORITY_CHECKPOINT_NOT_FOUND");
    const payload = { schema: RESPONSE_SCHEMA, authorityId, ledgerId, nonce,
      checkpoint: latest.checkpoint, servedAt, keyId };
    return Object.freeze({ ...payload,
      signature: crypto.sign(null, Buffer.from(canonical(payload)), signingKey).toString("base64url") });
  }

  return Object.freeze({ createKeyset, publish, getCurrent });
}

module.exports = { createCheckpointAuthority };
