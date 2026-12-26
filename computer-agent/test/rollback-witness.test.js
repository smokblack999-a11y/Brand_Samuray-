"use strict";

const crypto = require("node:crypto");
const test = require("node:test");
const assert = require("node:assert/strict");
const { canonical } = require("../src/evidence-trust-store");
const { createRollbackWitness, ZERO_HASH } = require("../src/rollback-witness");

function keys() {
  const authority = crypto.generateKeyPairSync("ed25519");
  const witness = crypto.generateKeyPairSync("ed25519");
  return {
    authorityPrivateKeyPem: authority.privateKey.export({ type: "pkcs8", format: "pem" }),
    authorityPublicKeyPem: authority.publicKey.export({ type: "spki", format: "pem" }),
    witnessPrivateKeyPem: witness.privateKey.export({ type: "pkcs8", format: "pem" }),
    witnessPublicKey: witness.publicKey
  };
}
function makeCheckpoint(k, sequence, previousHash, ledgerSequence, marker) {
  const payload = {
    schema: "samurai-x10-authority-checkpoint/v1",
    authorityId: "authority-a",
    ledgerId: "ledger-a",
    authoritySequence: sequence,
    previousCheckpointHash: previousHash,
    ledgerSequence,
    ledgerHeadHash: marker.repeat(64),
    createdAt: new Date(1700000000000 + sequence * 1000).toISOString(),
    keyId: "authority-key"
  };
  const checkpoint = {
    ...payload,
    signature: crypto.sign(null, Buffer.from(canonical(payload)), crypto.createPrivateKey(k.authorityPrivateKeyPem)).toString("base64url")
  };
  const checkpointHash = crypto.createHash("sha256").update(canonical(checkpoint)).digest("hex");
  return { checkpoint, checkpointHash };
}
function memoryStore() {
  const rows = new Map();
  return {
    rows,
    async getLatest(id) { return rows.get(id) || null; },
    async appendIfCurrent({ ledgerId, expectedWitnessSequence, checkpoint, checkpointHash, receipt }) {
      const current = rows.get(ledgerId);
      const actual = current ? current.receipt.witnessSequence : 0;
      if (actual !== expectedWitnessSequence) return { ok: false };
      rows.set(ledgerId, { checkpoint, checkpointHash, receipt });
      return { ok: true };
    }
  };
}
function fixture() {
  const k = keys();
  const store = memoryStore();
  const witness = createRollbackWitness({
    witnessId: "witness-independent-1",
    authorityId: "authority-a",
    ledgerId: "ledger-a",
    authorityPublicKeyPem: k.authorityPublicKeyPem,
    witnessKeyId: "witness-key",
    witnessPrivateKeyPem: k.witnessPrivateKeyPem,
    store,
    clock: () => 1700001000000
  });
  return { k, witness, store };
}

test("witness accepts signed first checkpoint and returns independently signed receipt", async () => {
  const { k, witness } = fixture();
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  const receipt = await witness.attest(first);
  assert.equal(receipt.witnessSequence, 1);
  assert.equal(receipt.authoritySequence, 1);
  assert.equal(receipt.checkpointHash, first.checkpointHash);
  const { signature, witnessHash, ...payload } = receipt;
  assert.equal(crypto.verify(null, Buffer.from(canonical(payload)), k.witnessPublicKey,
    Buffer.from(signature, "base64url")), true);
  assert.equal(witnessHash, crypto.createHash("sha256").update(canonical({ ...payload, signature })).digest("hex"));
});

test("witness rejects a restored stale authority database checkpoint", async () => {
  const { k, witness } = fixture();
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  const second = makeCheckpoint(k, 2, first.checkpointHash, 20, "b");
  await witness.attest(first);
  await witness.attest(second);
  await assert.rejects(() => witness.attest(first), { code: "ROLLBACK_WITNESS_STALE_CHECKPOINT" });
});

test("witness rejects a fork, sequence gap, and ledger sequence regression", async () => {
  const { k, witness } = fixture();
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  await witness.attest(first);
  const accepted = makeCheckpoint(k, 2, first.checkpointHash, 20, "b");
  await witness.attest(accepted);
  const fork = makeCheckpoint(k, 2, first.checkpointHash, 21, "c");
  const gap = makeCheckpoint(k, 4, accepted.checkpointHash, 30, "d");
  const regression = makeCheckpoint(k, 3, accepted.checkpointHash, 20, "e");
  await assert.rejects(() => witness.attest(fork), { code: "ROLLBACK_WITNESS_SEQUENCE_CONFLICT" });
  await assert.rejects(() => witness.attest(gap), { code: "ROLLBACK_WITNESS_CHAIN_GAP" });
  await assert.rejects(() => witness.attest(regression), { code: "ROLLBACK_WITNESS_CHAIN_GAP" });
});

test("witness is idempotent for the exact current checkpoint", async () => {
  const { k, witness } = fixture();
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  const one = await witness.attest(first);
  const two = await witness.attest(first);
  assert.deepEqual(two, one);
  assert.equal((await witness.inspect()).witnessSequence, 1);
});

test("witness rejects tampered checkpoint and foreign authority or ledger", async () => {
  const { k, witness } = fixture();
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  await assert.rejects(() => witness.attest({ ...first, checkpointHash: "f".repeat(64) }),
    { code: "ROLLBACK_WITNESS_CHECKPOINT_INVALID" });
  const foreign = { ...first, checkpoint: { ...first.checkpoint, ledgerId: "other-ledger" } };
  await assert.rejects(() => witness.attest(foreign), { code: "ROLLBACK_WITNESS_CHECKPOINT_INVALID" });
});


test("witness detects persisted receipt tampering on inspect and before next attest", async () => {
  const { k, witness, store } = fixture();
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  await witness.attest(first);
  const current = store.rows.get("ledger-a");
  store.rows.set("ledger-a", {
    ...current,
    receipt: { ...current.receipt, witnessHash: "f".repeat(64) }
  });
  await assert.rejects(() => witness.inspect(), { code: "ROLLBACK_WITNESS_STORAGE_CORRUPT" });
  const second = makeCheckpoint(k, 2, first.checkpointHash, 20, "b");
  await assert.rejects(() => witness.attest(second), { code: "ROLLBACK_WITNESS_STORAGE_CORRUPT" });
});

test("witness rejects an invalid clock without appending state", async () => {
  const k = keys();
  const store = memoryStore();
  const witness = createRollbackWitness({
    witnessId: "witness-independent-1", authorityId: "authority-a", ledgerId: "ledger-a",
    authorityPublicKeyPem: k.authorityPublicKeyPem, witnessKeyId: "witness-key",
    witnessPrivateKeyPem: k.witnessPrivateKeyPem, store, clock: () => NaN
  });
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  await assert.rejects(() => witness.attest(first), { code: "ROLLBACK_WITNESS_CLOCK_INVALID" });
  assert.equal(store.rows.size, 0);
});

test("witness fails closed on concurrent append conflict", async () => {
  const k = keys();
  let latest = null;
  let calls = 0;
  const store = {
    async getLatest() { return latest; },
    async appendIfCurrent({ checkpoint, checkpointHash, receipt }) {
      calls += 1;
      if (calls > 1) return { ok: false };
      latest = { checkpoint, checkpointHash, receipt };
      return { ok: true };
    }
  };
  const witness = createRollbackWitness({
    witnessId: "witness-independent-1", authorityId: "authority-a", ledgerId: "ledger-a",
    authorityPublicKeyPem: k.authorityPublicKeyPem, witnessKeyId: "witness-key",
    witnessPrivateKeyPem: k.witnessPrivateKeyPem, store
  });
  const first = makeCheckpoint(k, 1, ZERO_HASH, 10, "a");
  await assert.rejects(() => Promise.all([witness.attest(first), witness.attest(first)]),
    { code: "ROLLBACK_WITNESS_CONCURRENT_UPDATE" });
});
