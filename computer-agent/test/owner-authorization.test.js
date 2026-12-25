"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createOwnerAuthorizationStore, SCHEMA } = require("../src/owner-authorization");
const { canonical } = require("../src/evidence-trust-store");
const { createRecoveryDecisionSigner } = require("../src/recovery-decision-attestation");

const now = Date.parse("2026-12-24T08:00:00.000Z");
const job = {
  id: "job-owner-gate-1",
  status: "outcome_unknown",
  recoveryContext: {
    operationFingerprint: "sha256:" + "a".repeat(64),
    targetFingerprint: "sha256:" + "b".repeat(64)
  }
};
const decision = {
  schema: "samurai-x10-recovery-decision/v1",
  jobId: job.id,
  operationFingerprint: job.recoveryContext.operationFingerprint,
  targetFingerprint: job.recoveryContext.targetFingerprint,
  decision: "confirmed_not_applied",
  action: "owner_review_required",
  retryAuthorized: false,
  externalWritesAllowed: false,
  browserReplayAllowed: false,
  ledgerHead: { sequence: 2, hash: "c".repeat(64) }
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-owner-permit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pair = crypto.generateKeyPairSync("ed25519");
  const decisionPair = crypto.generateKeyPairSync("ed25519");
  const decisionSigner = createRecoveryDecisionSigner({
    keyId: "recovery-key-1",
    privateKeyPem: decisionPair.privateKey.export({ type: "pkcs8", format: "pem" }),
    clock: () => now
  });
  const decisionAttestation = decisionSigner.sign(decision);
  const store = createOwnerAuthorizationStore({
    keyId: "owner-key-1",
    publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }),
    ledgerPath: path.join(dir, "permits.jsonl"),
    recoveryDecisionKeyId: "recovery-key-1",
    recoveryDecisionPublicKeyPem: decisionPair.publicKey.export({ type: "spki", format: "pem" }),
    clock: () => now
  });
  function permit(overrides = {}) {
    const payload = {
      schema: SCHEMA,
      keyId: "owner-key-1",
      permitId: "permit-" + crypto.randomUUID(),
      nonce: crypto.randomBytes(16).toString("hex"),
      jobId: job.id,
      operationFingerprint: job.recoveryContext.operationFingerprint,
      targetFingerprint: job.recoveryContext.targetFingerprint,
      actionClass: "read_only_reconcile",
      idempotencyKey: "idem-" + crypto.randomUUID(),
      issuedAt: new Date(now - 1000).toISOString(),
      expiresAt: new Date(now + 60000).toISOString(),
      ...overrides
    };
    return {
      ...payload,
      signature: crypto.sign(null, Buffer.from(canonical(payload)), pair.privateKey).toString("base64url")
    };
  }
  return { store, permit, decisionAttestation, decisionSigner, ledgerPath: path.join(dir, "permits.jsonl") };
}

test("valid owner permit is consumed once and never authorizes execution", t => {
  const { store, permit, decisionAttestation } = setup(t);
  const signed = permit();
  const receipt = store.consume({ job, decisionAttestation, permit: signed });
  assert.equal(receipt.executionAuthorized, false);
  assert.equal(receipt.retryAuthorized, false);
  assert.equal(receipt.externalWritesAllowed, false);
  assert.equal(receipt.ledgerSequence, 1);
  assert.throws(() => store.consume({ job, decisionAttestation, permit: signed }), { code: "OWNER_PERMIT_REPLAY_DETECTED" });
  assert.equal(store.inspect().headSequence, 1);
});


test("plain caller-supplied decisions and missing attestations are rejected", t => {
  const { store, permit } = setup(t);
  assert.throws(() => store.consume({ job, decision, permit: permit() }),
    { code: "RECOVERY_ATTESTATION_FIELDS_INVALID" });
  assert.throws(() => store.consume({ job, permit: permit() }),
    { code: "RECOVERY_ATTESTATION_FIELDS_INVALID" });
  assert.equal(store.inspect().headSequence, 0);
});

test("same idempotency key cannot be consumed for a second permit", t => {
  const { store, permit, decisionAttestation } = setup(t);
  const first = permit({ idempotencyKey: "idem-shared-123" });
  store.consume({ job, decisionAttestation, permit: first });
  const second = permit({ idempotencyKey: "idem-shared-123" });
  assert.throws(() => store.consume({ job, decisionAttestation, permit: second }), { code: "OWNER_PERMIT_IDEMPOTENCY_CONFLICT" });
});


test("one recovery attestation cannot authorize multiple owner permits", t => {
  const { store, permit, decisionAttestation } = setup(t);
  store.consume({ job, decisionAttestation, permit: permit() });
  assert.throws(() => store.consume({ job, decisionAttestation, permit: permit() }),
    { code: "OWNER_PERMIT_RECOVERY_ATTESTATION_REPLAY" });
  assert.equal(store.inspect().headSequence, 1);
});

test("job, operation and target are cryptographically bound", t => {
  const { store, permit, decisionAttestation } = setup(t);
  assert.throws(() => store.consume({
    job, decisionAttestation, permit: permit({ jobId: "different-job" })
  }), { code: "OWNER_PERMIT_SCOPE_MISMATCH" });
  assert.throws(() => store.consume({
    job: { ...job, recoveryContext: { ...job.recoveryContext, operationFingerprint: "sha256:" + "c".repeat(64) } },
    decisionAttestation, permit: permit()
  }), { code: "OWNER_PERMIT_RECOVERY_DECISION_REQUIRED" });
  assert.equal(store.inspect().headSequence, 0);
});

test("invalid decision, job state, action class and expired permits fail closed", t => {
  const { store, permit, decisionAttestation, decisionSigner } = setup(t);
  assert.throws(() => store.consume({ job: { ...job, status: "running" }, decisionAttestation, permit: permit() }),
    { code: "OWNER_PERMIT_JOB_STATE_INVALID" });
  assert.throws(() => store.consume({ job, decisionAttestation: { ...decisionAttestation, decision: { ...decisionAttestation.decision, decision: "ambiguous" } }, permit: permit() }),
    { code: "RECOVERY_ATTESTATION_SIGNATURE_INVALID" });
  assert.throws(() => store.consume({ job, decisionAttestation: { ...decisionAttestation, decision: { ...decisionAttestation.decision, jobId: "forged-job" } }, permit: permit() }),
    { code: "RECOVERY_ATTESTATION_SIGNATURE_INVALID" });
  const wrongScope = decisionSigner.sign({ ...decisionAttestation.decision, targetFingerprint: "sha256:" + "d".repeat(64) });
  assert.throws(() => store.consume({ job, decisionAttestation: wrongScope, permit: permit() }),
    { code: "OWNER_PERMIT_RECOVERY_DECISION_REQUIRED" });
  assert.throws(() => store.consume({ job, decisionAttestation, permit: permit({ actionClass: "provider_write" }) }),
    { code: "OWNER_PERMIT_ACTION_NOT_ALLOWED" });
  assert.throws(() => store.consume({ job, decisionAttestation, permit: permit({
    issuedAt: new Date(now - 600000).toISOString(),
    expiresAt: new Date(now + 600000).toISOString()
  }) }), { code: "OWNER_PERMIT_EXPIRED_OR_INVALID_WINDOW" });
  assert.equal(store.inspect().headSequence, 0);
});

test("tampered signature and wrong key are rejected", t => {
  const { store, permit, decisionAttestation } = setup(t);
  const signed = permit();
  assert.throws(() => store.consume({
    job, decisionAttestation, permit: { ...signed, actionClass: "resume_read_only" }
  }), { code: "OWNER_PERMIT_SIGNATURE_INVALID" });
  assert.throws(() => store.consume({
    job, decisionAttestation, permit: { ...permit(), keyId: "attacker-key" }
  }), { code: "OWNER_PERMIT_KEY_MISMATCH" });
  assert.equal(store.inspect().headSequence, 0);
});

test("corrupt or torn ledger blocks further consumption", t => {
  const { store, decisionAttestation, ledgerPath } = setup(t);
  assert.equal(store.inspect().headSequence, 0);
  fs.writeFileSync(ledgerPath, '{"partial":', { mode: 0o600 });
  assert.throws(() => store.inspect(), { code: "OWNER_PERMIT_LEDGER_TORN_WRITE" });
});
