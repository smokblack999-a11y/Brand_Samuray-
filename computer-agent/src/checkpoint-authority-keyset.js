"use strict";

const crypto = require("node:crypto");
const { canonical } = require("./evidence-trust-store");
const { KEYSET_SCHEMA } = require("./checkpoint-authority-client");

function fail(code) { throw Object.assign(new Error(code), { code }); }

function createSignedAuthorityKeyset({
  authorityId, version, keys, rootPrivateKeyPem, clock = Date.now,
  ttlMs = 30 * 24 * 60 * 60 * 1000
} = {}) {
  if (typeof authorityId !== "string" || !authorityId.trim() || authorityId.length > 128 ||
      !Number.isSafeInteger(version) || version < 1 || !Array.isArray(keys) ||
      keys.length < 1 || keys.length > 32 || typeof rootPrivateKeyPem !== "string" ||
      !rootPrivateKeyPem.trim() || !Number.isSafeInteger(ttlMs) ||
      ttlMs < 60_000 || ttlMs > 90 * 24 * 60 * 60 * 1000) {
    fail("CHECKPOINT_AUTHORITY_KEYSET_SIGNING_CONFIG_INVALID");
  }
  let root;
  try { root = crypto.createPrivateKey(rootPrivateKeyPem); } catch { fail("CHECKPOINT_AUTHORITY_ROOT_PRIVATE_KEY_INVALID"); }
  if (root.asymmetricKeyType !== "ed25519") fail("CHECKPOINT_AUTHORITY_ROOT_PRIVATE_KEY_INVALID");
  const issuedAt = new Date(Number(clock())).toISOString();
  const normalized = keys.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.keyId !== "string" || !item.keyId.trim() || item.keyId.length > 128 ||
        typeof item.publicKeyPem !== "string" || !item.publicKeyPem.trim() || item.publicKeyPem.length > 8192 ||
        typeof item.notBefore !== "string" || typeof item.notAfter !== "string" ||
        (item.revokedAt != null && typeof item.revokedAt !== "string")) {
      fail("CHECKPOINT_AUTHORITY_KEYSET_KEY_INVALID");
    }
    let pub;
    try { pub = crypto.createPublicKey(item.publicKeyPem); } catch { fail("CHECKPOINT_AUTHORITY_KEY_INVALID"); }
    if (pub.asymmetricKeyType !== "ed25519") fail("CHECKPOINT_AUTHORITY_KEY_INVALID");
    return { keyId: item.keyId, publicKeyPem: item.publicKeyPem,
      notBefore: item.notBefore, notAfter: item.notAfter, revokedAt: item.revokedAt == null ? null : item.revokedAt };
  });
  if (new Set(normalized.map(k => k.keyId)).size !== normalized.length) fail("CHECKPOINT_AUTHORITY_KEYSET_DUPLICATE_KEY");
  const payload = { schema: KEYSET_SCHEMA, authorityId, version, issuedAt,
    expiresAt: new Date(Number(clock()) + ttlMs).toISOString(), keys: normalized };
  const signature = crypto.sign(null, Buffer.from(canonical(payload)), root).toString("base64url");
  return Object.freeze({ ...payload, signature });
}

module.exports = { createSignedAuthorityKeyset };
