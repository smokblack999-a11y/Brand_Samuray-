"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEvidenceTrustStore, verifyCheckpoint, canonical, SCHEMA } = require("../src/evidence-trust-store");

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-evidence-"));
  const ledgerPath = path.join(dir, "evidence.jsonl");
  const pair = crypto.generateKeyPairSync("ed25519");
  const registry = {
    "provider-ledger": {
      keyId: "ledger-key-2026-01",
      publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }),
      allowedMethods: ["provider_read_api"],
      notBefore: "2026-01-01T00:00:00.000Z",
      notAfter: "2027-01-01T00:00:00.000Z"
    }
  };
  const now = Date.parse("2026-12-23T12:00:00.000Z");
  const store = createEvidenceTrustStore({ registry, ledgerPath, clock: () => now });
  function signed(overrides = {}) {
    const payload = {
      schema: SCHEMA,
      keyId: "ledger-key-2026-01",
      verifierId: "provider-ledger",
      evidenceId: crypto.randomUUID(),
      nonce: crypto.randomBytes(24).toString("hex"),
      issuedAt: "2026-12-23T11:59:00.000Z",
      expiresAt: "2026-12-23T12:04:00.000Z",
      jobId: "job-123",
      operationFingerprint: "sha256:" + "a".repeat(64),
      targetFingerprint: "sha256:" + "b".repeat(64),
      state: "applied",
      method: "provider_read_api",
      providerReferenceDigest: "c".repeat(64),
      ...overrides
    };
    const signature = crypto.sign(null, Buffer.from(canonical(payload)), pair.privateKey).toString("base64url");
    return { ...payload, signature };
  }
  return { dir, ledgerPath, pair, registry, store, signed };
}

test("accepts valid Ed25519 evidence and returns trusted normalized observation", () => {
  const env = setup();
  const observation = env.store.verifyAndRecord(env.signed());
  assert.equal(observation.verification.status, "verified");
  assert.equal(observation.verifierId, "provider-ledger");
  assert.equal(observation.state, "applied");
  assert.equal(observation.ledger.sequence, 1);
  assert.equal(env.store.inspect().entries, 1);
});

test("rejects tampered payload and invalid signature", () => {
  const env = setup();
  const envelope = env.signed({ state: "not_applied" });
  envelope.jobId = "job-attacker";
  assert.throws(() => env.store.verifyAndRecord(envelope), { code: "EVIDENCE_SIGNATURE_INVALID" });
  assert.equal(env.store.inspect().entries, 0);
});

test("rejects unknown verifier, wrong key id, and disallowed method", () => {
  const env = setup();
  assert.throws(() => env.store.verifyAndRecord(env.signed({ verifierId: "attacker" })), { code: "EVIDENCE_VERIFIER_UNKNOWN" });
  assert.throws(() => env.store.verifyAndRecord(env.signed({ keyId: "wrong-key" })), { code: "EVIDENCE_KEY_ID_MISMATCH" });
  assert.throws(() => env.store.verifyAndRecord(env.signed({ method: "manual_claim" })), { code: "EVIDENCE_METHOD_NOT_ALLOWED" });
});

test("rejects expired, stale, overlong and future-dated evidence", () => {
  const env = setup();
  assert.throws(() => env.store.verifyAndRecord(env.signed({
    issuedAt: "2026-12-23T11:00:00.000Z", expiresAt: "2026-12-23T12:04:00.000Z"
  })), { code: "EVIDENCE_ENVELOPE_EXPIRED_OR_OUTSIDE_WINDOW" });
  assert.throws(() => env.store.verifyAndRecord(env.signed({
    issuedAt: "2026-12-23T12:01:00.000Z", expiresAt: "2026-12-23T12:04:00.000Z"
  })), { code: "EVIDENCE_ENVELOPE_EXPIRED_OR_OUTSIDE_WINDOW" });
  assert.throws(() => env.store.verifyAndRecord(env.signed({
    issuedAt: "2026-12-23T11:59:00.000Z", expiresAt: "2026-12-23T12:30:00.000Z"
  })), { code: "EVIDENCE_ENVELOPE_EXPIRED_OR_OUTSIDE_WINDOW" });
});

test("rejects replayed evidence IDs and nonces", () => {
  const env = setup();
  const first = env.signed({ evidenceId: "stable-evidence-id" });
  env.store.verifyAndRecord(first);
  assert.throws(() => env.store.verifyAndRecord(first), { code: "EVIDENCE_REPLAY_DETECTED" });
  const second = env.signed({ nonce: first.nonce });
  assert.throws(() => env.store.verifyAndRecord(second), { code: "EVIDENCE_NONCE_REPLAY_DETECTED" });
});

test("detects ledger modification, reordering and torn writes", () => {
  const env = setup();
  env.store.verifyAndRecord(env.signed());
  const raw = fs.readFileSync(env.ledgerPath, "utf8");
  const record = JSON.parse(raw.trim());
  record.entry.state = "not_applied";
  fs.writeFileSync(env.ledgerPath, JSON.stringify(record) + "\n");
  assert.throws(() => env.store.inspect(), { code: "EVIDENCE_LEDGER_CHAIN_INVALID" });

  const env2 = setup();
  env2.store.verifyAndRecord(env2.signed());
  fs.appendFileSync(env2.ledgerPath, "{\"partial\":");
  assert.throws(() => env2.store.inspect(), { code: "EVIDENCE_LEDGER_TORN_WRITE" });
});

test("rejects unknown fields and non-canonical time encodings", () => {
  const env = setup();
  const extra = env.signed();
  extra.admin = true;
  assert.throws(() => env.store.verifyAndRecord(extra), { code: "EVIDENCE_ENVELOPE_FIELDS_INVALID" });
  assert.throws(() => env.store.verifyAndRecord(env.signed({ issuedAt: "2026-12-23T11:59:00Z" })), { code: "EVIDENCE_TIME_INVALID" });
});

test("separate store instances share replay protection through the ledger", () => {
  const env = setup();
  const second = createEvidenceTrustStore({ registry: env.registry, ledgerPath: env.ledgerPath, clock: () => Date.parse("2026-12-23T12:00:00.000Z") });
  const envelope = env.signed();
  env.store.verifyAndRecord(envelope);
  assert.throws(() => second.verifyAndRecord(envelope), { code: "EVIDENCE_REPLAY_DETECTED" });
  assert.equal(second.inspect().entries, 1);
});

test("rejects the same public key registered as two verifier identities", () => {
  const env = setup();
  const duplicateRegistry = {
    ...env.registry,
    "provider-shadow": { ...env.registry["provider-ledger"], keyId: "shadow-key" }
  };
  assert.throws(() => createEvidenceTrustStore({
    registry: duplicateRegistry,
    ledgerPath: path.join(env.dir, "duplicate.jsonl"),
    clock: () => Date.parse("2026-12-23T12:00:00.000Z")
  }), { code: "EVIDENCE_REGISTRY_DUPLICATE_KEY" });
});

test("creates an operator-signed checkpoint that detects ledger rollback or tampering", () => {
  const env = setup();
  const owner = crypto.generateKeyPairSync("ed25519");
  env.store.verifyAndRecord(env.signed());
  const checkpoint = env.store.createCheckpoint({
    keyId: "offline-owner-checkpoint-key",
    privateKeyPem: owner.privateKey.export({ type: "pkcs8", format: "pem" })
  });
  const verified = verifyCheckpoint(
    checkpoint,
    owner.publicKey.export({ type: "spki", format: "pem" }),
    { sequence: 1, headHash: env.store.inspect().headHash }
  );
  assert.equal(verified.sequence, 1);
  assert.throws(() => verifyCheckpoint(
    checkpoint,
    owner.publicKey.export({ type: "spki", format: "pem" }),
    { sequence: 0, headHash: "0".repeat(64) }
  ), { code: "EVIDENCE_CHECKPOINT_HEAD_MISMATCH" });
  const tampered = { ...checkpoint, sequence: 0 };
  assert.throws(() => verifyCheckpoint(
    tampered,
    owner.publicKey.export({ type: "spki", format: "pem" })
  ), { code: "EVIDENCE_CHECKPOINT_SIGNATURE_INVALID" });
});
