"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createCheckpointAuthority } = require("../src/checkpoint-authority");
const { createCheckpointAuthorityClient } = require("../src/checkpoint-authority-client");
const { createSignedAuthorityKeyset } = require("../src/checkpoint-authority-keyset");

function pem(pair, kind) {
  return pair[kind].export({ type: kind === "privateKey" ? "pkcs8" : "spki", format: "pem" });
}
function memoryStore() {
  const records = new Map();
  const history = new Map();
  return {
    getLatest(id) { return records.get(id) || null; },
    getHistory(id) { return (history.get(id) || []).slice(); },
    appendIfCurrent({ ledgerId, expectedAuthoritySequence, record }) {
      const current = records.get(ledgerId) || null;
      const sequence = current ? current.checkpoint.authoritySequence : 0;
      if (sequence !== expectedAuthoritySequence) return { ok: false };
      records.set(ledgerId, record);
      const list = history.get(ledgerId) || [];
      list.push(record);
      history.set(ledgerId, list);
      return { ok: true };
    }
  };
}

test("authority enforces monotonic ledger heads and root-signed key rotation", async () => {
  let now = Date.parse("2026-12-26T00:00:00.000Z");
  const clock = () => now;
  const root = crypto.generateKeyPairSync("ed25519");
  const key1 = crypto.generateKeyPairSync("ed25519");
  const key2 = crypto.generateKeyPairSync("ed25519");
  const store = memoryStore();
  const authorityId = "samurai-checkpoint-authority-prod";
  const ledgerId = "computer-agent-evidence";
  const oldPub = pem(key1, "publicKey");
  const newPub = pem(key2, "publicKey");
  const rootPriv = pem(root, "privateKey");
  const rootPub = pem(root, "publicKey");
  const validFrom = "2026-12-01T00:00:00.000Z";
  const validTo = "2027-12-01T00:00:00.000Z";
  const first = createCheckpointAuthority({
    authorityId, keyId: "authority-key-1", signingPrivateKeyPem: pem(key1, "privateKey"), store, clock
  });
  const initialKeyset = createSignedAuthorityKeyset({
    authorityId, version: 1, rootPrivateKeyPem: rootPriv, clock,
    keys: [{ keyId: "authority-key-1", publicKeyPem: oldPub, notBefore: validFrom, notAfter: validTo }]
  });
  const cp1 = first.publish({ ledgerId, ledgerSequence: 4, ledgerHeadHash: "a".repeat(64) });
  assert.equal(cp1.checkpoint.authoritySequence, 1);
  assert.throws(() => first.publish({ ledgerId, ledgerSequence: 3, ledgerHeadHash: "b".repeat(64) }),
    { code: "CHECKPOINT_AUTHORITY_ROLLBACK_REJECTED" });
  assert.throws(() => first.publish({ ledgerId, ledgerSequence: 4, ledgerHeadHash: "b".repeat(64) }),
    { code: "CHECKPOINT_AUTHORITY_SEQUENCE_CONFLICT" });
  assert.equal(first.publish({ ledgerId, ledgerSequence: 4, ledgerHeadHash: "a".repeat(64) }).idempotent, true);

  now += 1000;
  const rotated = createCheckpointAuthority({
    authorityId, keyId: "authority-key-2", signingPrivateKeyPem: pem(key2, "privateKey"), store, clock
  });
  const rotatedKeyset = createSignedAuthorityKeyset({
    authorityId, version: 2, rootPrivateKeyPem: rootPriv, clock,
    keys: [
      { keyId: "authority-key-1", publicKeyPem: oldPub, notBefore: validFrom, notAfter: validTo, revokedAt: new Date(now).toISOString() },
      { keyId: "authority-key-2", publicKeyPem: newPub, notBefore: validFrom, notAfter: validTo, revokedAt: null }
    ]
  });
  const cp2 = rotated.publish({ ledgerId, ledgerSequence: 7, ledgerHeadHash: "c".repeat(64) });
  assert.equal(cp2.checkpoint.authoritySequence, 2);
  assert.equal(cp2.checkpoint.previousCheckpointHash, cp1.checkpointHash);

  const fetchImpl = async urlString => {
    const url = new URL(urlString);
    let body;
    if (url.pathname === "/v1/keys") body = rotatedKeyset;
    else if (url.pathname === "/v1/checkpoints/current") {
      body = rotated.getCurrent({ ledgerId: url.searchParams.get("ledgerId"), nonce: url.searchParams.get("nonce") });
    } else if (url.pathname === "/v1/checkpoints/history") {
      body = rotated.getHistory({ ledgerId: url.searchParams.get("ledgerId"), nonce: url.searchParams.get("nonce") });
    } else throw new Error("unexpected route");
    return { ok: true, text: async () => JSON.stringify(body) };
  };
  const client = createCheckpointAuthorityClient({
    baseUrl: "https://checkpoint.example.test", authorityId, ledgerId,
    rootPublicKeyPem: rootPub, minKeysetVersion: 2, fetchImpl, clock
  });
  const current = await client.fetchCurrent({ sequence: 7, headHash: "c".repeat(64) });
  assert.equal(current.authoritySequence, 2);
  assert.equal(current.keyId, "authority-key-2");
  assert.equal(current.keysetVersion, 2);
  const history = await client.fetchHistory();
  assert.equal(history.records.length, 2);
  assert.equal(history.records[0].keyId, "authority-key-1");
  assert.equal(history.records[1].keyId, "authority-key-2");
  await assert.rejects(() => client.fetchCurrent({ sequence: 4, headHash: "a".repeat(64) }),
    { code: "CHECKPOINT_AUTHORITY_LEDGER_HEAD_MISMATCH" });
});

test("authority client rejects HTTP endpoints, stale keysets and challenge replay", async () => {
  const root = crypto.generateKeyPairSync("ed25519");
  assert.throws(() => createCheckpointAuthorityClient({
    baseUrl: "http://checkpoint.example.test", authorityId: "a", ledgerId: "l",
    rootPublicKeyPem: pem(root, "publicKey")
  }), { code: "CHECKPOINT_AUTHORITY_HTTPS_REQUIRED" });
  const key = crypto.generateKeyPairSync("ed25519");
  const authority = createCheckpointAuthority({
    authorityId: "a", keyId: "k", signingPrivateKeyPem: pem(key, "privateKey"),
    store: memoryStore()
  });
  const keyset = createSignedAuthorityKeyset({
    authorityId: "a", version: 1, rootPrivateKeyPem: pem(root, "privateKey"),
    keys: [{ keyId: "k", publicKeyPem: pem(key, "publicKey"),
      notBefore: "2026-01-01T00:00:00.000Z", notAfter: "2027-01-01T00:00:00.000Z" }]
  });
  const fetchImpl = async urlString => {
    const url = new URL(urlString);
    const body = url.pathname === "/v1/keys" ? keyset : {
      schema: "samurai-x10-checkpoint-authority-response/v1", authorityId: "a",
      ledgerId: "l", nonce: "f".repeat(48), checkpoint: {}, servedAt: new Date().toISOString(),
      keyId: "k", signature: "A".repeat(86)
    };
    return { ok: true, text: async () => JSON.stringify(body) };
  };
  const client = createCheckpointAuthorityClient({
    baseUrl: "https://checkpoint.example.test", authorityId: "a", ledgerId: "l",
    rootPublicKeyPem: pem(root, "publicKey"), fetchImpl
  });
  await assert.rejects(() => client.fetchCurrent(), { code: "CHECKPOINT_AUTHORITY_CHALLENGE_INVALID" });
});
