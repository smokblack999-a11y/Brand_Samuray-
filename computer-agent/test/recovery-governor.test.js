"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEvidenceTrustStore, canonical } = require("../src/evidence-trust-store");
const { evaluateRecovery } = require("../src/recovery-governor");
const { createRecoveryDecisionSigner, createRecoveryDecisionVerifier } = require("../src/recovery-decision-attestation");

const now = "2026-12-23T12:00:00.000Z";
const job = {
  id: "job-recovery-1",
  status: "outcome_unknown",
  recoveryContext: {
    attemptedAt: "2026-12-23T11:58:00.000Z",
    operationFingerprint: "sha256:" + "1".repeat(64),
    targetFingerprint: "sha256:" + "2".repeat(64)
  }
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-governor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const keys = ["verifier-a", "verifier-b"].map((verifierId, index) => {
    const pair = crypto.generateKeyPairSync("ed25519");
    return {
      verifierId,
      privateKey: pair.privateKey,
      publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }),
      keyId: "key-" + index
    };
  });
  const decisionPair = crypto.generateKeyPairSync("ed25519");
  const decisionSigner = createRecoveryDecisionSigner({
    keyId: "recovery-signing-key",
    privateKeyPem: decisionPair.privateKey.export({ type: "pkcs8", format: "pem" }),
    clock: () => Date.parse(now)
  });
  const decisionVerifier = createRecoveryDecisionVerifier({
    keyId: "recovery-signing-key",
    publicKeyPem: decisionPair.publicKey.export({ type: "spki", format: "pem" }),
    clock: () => Date.parse(now)
  });
  const trustStore = createEvidenceTrustStore({
    ledgerPath: path.join(dir, "evidence.jsonl"),
    clock: () => Date.parse(now),
    registry: Object.fromEntries(keys.map(key => [key.verifierId, {
      keyId: key.keyId,
      publicKeyPem: key.publicKeyPem,
      allowedMethods: ["provider_read_api"]
    }]))
  });
  function envelope(key, state, suffix) {
    const payload = {
      schema: "samurai-x10-signed-evidence/v1",
      keyId: key.keyId,
      verifierId: key.verifierId,
      evidenceId: "evidence-" + suffix,
      nonce: (suffix.charCodeAt(0).toString(16).padStart(2, "0")).repeat(16),
      issuedAt: now,
      expiresAt: "2026-12-23T12:04:00.000Z",
      jobId: job.id,
      operationFingerprint: job.recoveryContext.operationFingerprint,
      targetFingerprint: job.recoveryContext.targetFingerprint,
      state,
      method: "provider_read_api",
      providerReferenceDigest: crypto.createHash("sha256").update("provider-ref-" + suffix).digest("hex")
    };
    return {
      ...payload,
      signature: crypto.sign(null, Buffer.from(canonical(payload)), key.privateKey).toString("base64url")
    };
  }
  return { trustStore, keys, envelope, decisionSigner, decisionVerifier };
}

test("two signed independent observations confirm applied without replay permission", t => {
  const { trustStore, keys, envelope } = setup(t);
  const result = evaluateRecovery({
    job,
    trustStore,
    envelopes: [envelope(keys[0], "applied", "a"), envelope(keys[1], "applied", "b")],
    now
  });
  assert.equal(result.decision, "confirmed_applied");
  assert.equal(result.action, "continue_from_confirmed_result");
  assert.equal(result.retryAuthorized, false);
  assert.equal(result.externalWritesAllowed, false);
  assert.equal(result.browserReplayAllowed, false);
  assert.equal(result.ledgerHead.sequence, 2);
});

test("confirmed not_applied still requires owner review and never authorizes retry", t => {
  const { trustStore, keys, envelope } = setup(t);
  const result = evaluateRecovery({
    job, trustStore,
    envelopes: [envelope(keys[0], "not_applied", "a"), envelope(keys[1], "not_applied", "b")],
    now
  });
  assert.equal(result.decision, "confirmed_not_applied");
  assert.equal(result.action, "owner_review_required");
  assert.equal(result.retryAuthorized, false);
});


test("recovery decision is signed and verifier rejects modified decision fields", t => {
  const { trustStore, keys, envelope, decisionSigner, decisionVerifier } = setup(t);
  const result = evaluateRecovery({
    job, trustStore, decisionSigner,
    envelopes: [envelope(keys[0], "not_applied", "a"), envelope(keys[1], "not_applied", "b")],
    now
  });
  const verified = decisionVerifier.verify(result.attestation);
  assert.equal(verified.jobId, job.id);
  assert.equal(verified.decision, "confirmed_not_applied");
  assert.equal(verified.ledgerHead.sequence, 2);
  assert.throws(() => decisionVerifier.verify({
    ...result.attestation,
    decision: { ...result.attestation.decision, jobId: "forged-job" }
  }), { code: "RECOVERY_ATTESTATION_SIGNATURE_INVALID" });
});


test("recovery attestations enforce key pinning and short expiry", t => {
  const { trustStore, keys, envelope, decisionSigner } = setup(t);
  const result = evaluateRecovery({
    job, trustStore, decisionSigner,
    envelopes: [envelope(keys[0], "not_applied", "a"), envelope(keys[1], "not_applied", "b")],
    now
  });
  const wrongKeyPair = crypto.generateKeyPairSync("ed25519");
  const wrongKeyVerifier = createRecoveryDecisionVerifier({
    keyId: "different-key-id",
    publicKeyPem: wrongKeyPair.publicKey.export({ type: "spki", format: "pem" }),
    clock: () => Date.parse(now)
  });
  assert.throws(() => wrongKeyVerifier.verify(result.attestation),
    { code: "RECOVERY_ATTESTATION_KEY_MISMATCH" });
  const expiredVerifier = createRecoveryDecisionVerifier({
    keyId: "recovery-signing-key",
    publicKeyPem: wrongKeyPair.publicKey.export({ type: "spki", format: "pem" }),
    clock: () => Date.parse(now) + 180_000
  });
  // Expiry is checked before signature verification.
  assert.throws(() => expiredVerifier.verify(result.attestation),
    { code: "RECOVERY_ATTESTATION_EXPIRED_OR_INVALID" });
  assert.throws(() => createRecoveryDecisionSigner({
    keyId: "too-long",
    privateKeyPem: wrongKeyPair.privateKey.export({ type: "pkcs8", format: "pem" }),
    ttlMs: 180_000
  }), { code: "RECOVERY_ATTESTATION_TTL_INVALID" });
});

test("repeated evidence from one verifier cannot satisfy independent quorum", t => {
  const { trustStore, keys, envelope } = setup(t);
  const result = evaluateRecovery({
    job, trustStore,
    envelopes: [envelope(keys[0], "applied", "a"), envelope(keys[0], "applied", "c")],
    now
  });
  assert.equal(result.decision, "ambiguous");
  assert.equal(result.action, "halt_and_escalate");
  assert.equal(result.audit.acceptedVerifierCount, 1);
  assert.equal(result.retryAuthorized, false);
});

test("wrong job or operation binding fails before ledger append", t => {
  const { trustStore, keys, envelope } = setup(t);
  const wrong = { ...envelope(keys[0], "applied", "a"), jobId: "other-job" };
  assert.throws(() => evaluateRecovery({ job, trustStore, envelopes: [wrong], now }),
    { code: "RECOVERY_EVIDENCE_SCOPE_MISMATCH" });
  assert.equal(trustStore.inspect().headSequence, 0);
});

test("non-outcome_unknown jobs cannot enter recovery", t => {
  const { trustStore, keys, envelope } = setup(t);
  assert.throws(() => evaluateRecovery({
    job: { ...job, status: "running" }, trustStore,
    envelopes: [envelope(keys[0], "applied", "a")], now
  }), { code: "RECOVERY_JOB_NOT_OUTCOME_UNKNOWN" });
});

test("missing original attempt context fails closed", t => {
  const { trustStore, keys, envelope } = setup(t);
  assert.throws(() => evaluateRecovery({
    job: { id: job.id, status: "outcome_unknown" },
    trustStore, envelopes: [envelope(keys[0], "applied", "a")], now
  }), { code: "RECOVERY_CONTEXT_MISSING" });
});

test("tampered signed evidence is rejected and cannot advance the ledger", t => {
  const { trustStore, keys, envelope } = setup(t);
  const tampered = { ...envelope(keys[0], "applied", "a"), state: "not_applied" };
  assert.throws(() => evaluateRecovery({ job, trustStore, envelopes: [tampered], now }),
    { code: "EVIDENCE_SIGNATURE_INVALID" });
  assert.equal(trustStore.inspect().headSequence, 0);
});

test("conflicting signed evidence halts and escalates", t => {
  const { trustStore, keys, envelope } = setup(t);
  const result = evaluateRecovery({
    job, trustStore,
    envelopes: [envelope(keys[0], "applied", "a"), envelope(keys[1], "not_applied", "b")],
    now
  });
  assert.equal(result.decision, "conflict");
  assert.equal(result.action, "halt_and_escalate");
  assert.equal(result.retryAuthorized, false);
});
