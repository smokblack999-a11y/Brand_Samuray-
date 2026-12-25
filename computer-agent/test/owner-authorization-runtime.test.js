"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { createEvidenceTrustStore, canonical, SCHEMA } = require("../src/evidence-trust-store");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-p073-server-"));
const recoveryKeys = crypto.generateKeyPairSync("ed25519");
const ownerKeys = crypto.generateKeyPairSync("ed25519");
const checkpointKeys = crypto.generateKeyPairSync("ed25519");
const providerA = crypto.generateKeyPairSync("ed25519");
const providerB = crypto.generateKeyPairSync("ed25519");
const recoveryPrivatePem = recoveryKeys.privateKey.export({ type: "pkcs8", format: "pem" });
const recoveryPublicPem = recoveryKeys.publicKey.export({ type: "spki", format: "pem" });
const ownerPublicPem = ownerKeys.publicKey.export({ type: "spki", format: "pem" });
const checkpointPublicPem = checkpointKeys.publicKey.export({ type: "spki", format: "pem" });
const recoveryKeyId = "recovery-test-key";
const ownerKeyId = "owner-test-key";
const checkpointKeyId = "offline-checkpoint-test-key";
const ownerSecret = "test-only-owner-secret-which-is-long";
const jobId = "p073-runtime-integration-job";
const operationFingerprint = "sha256:" + "a".repeat(64);
const targetFingerprint = "sha256:" + "b".repeat(64);
const evidenceLedgerPath = path.join(dir, "evidence.jsonl");
const registry = {
  verifierA: {
    keyId: "provider-a-key",
    publicKeyPem: providerA.publicKey.export({ type: "spki", format: "pem" }),
    allowedMethods: ["provider_read_api"],
    notBefore: "2026-01-01T00:00:00.000Z",
    notAfter: "2027-12-31T23:59:59.000Z"
  },
  verifierB: {
    keyId: "provider-b-key",
    publicKeyPem: providerB.publicKey.export({ type: "spki", format: "pem" }),
    allowedMethods: ["provider_read_api"],
    notBefore: "2026-01-01T00:00:00.000Z",
    notAfter: "2027-12-31T23:59:59.000Z"
  }
};
const evidenceStore = createEvidenceTrustStore({ registry, ledgerPath: evidenceLedgerPath });
function signedEvidence(verifierId, keyId, pair) {
  const payload = {
    schema: SCHEMA,
    keyId,
    verifierId,
    evidenceId: crypto.randomUUID(),
    nonce: crypto.randomBytes(24).toString("hex"),
    issuedAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    jobId,
    operationFingerprint,
    targetFingerprint,
    state: "not_applied",
    method: "provider_read_api",
    providerReferenceDigest: crypto.randomBytes(32).toString("hex")
  };
  return { ...payload, signature: crypto.sign(null, Buffer.from(canonical(payload)), pair.privateKey).toString("base64url") };
}
evidenceStore.verifyAndRecord(signedEvidence("verifierA", "provider-a-key", providerA));
evidenceStore.verifyAndRecord(signedEvidence("verifierB", "provider-b-key", providerB));
const checkpoint = evidenceStore.createCheckpoint({
  keyId: checkpointKeyId,
  privateKeyPem: checkpointKeys.privateKey.export({ type: "pkcs8", format: "pem" })
});

process.env.COMPUTER_AGENT_JOB_STORE = path.join(dir, "jobs.json");
process.env.COMPUTER_AGENT_RECOVERY_OWNER_KEY = ownerSecret;
process.env.COMPUTER_AGENT_RECOVERY_DECISION_PRIVATE_KEY = recoveryPrivatePem.replace(/\n/g, "\\n");
process.env.COMPUTER_AGENT_RECOVERY_DECISION_KEY_ID = recoveryKeyId;
process.env.COMPUTER_AGENT_OWNER_PERMIT_PUBLIC_KEY = ownerPublicPem.replace(/\n/g, "\\n");
process.env.COMPUTER_AGENT_OWNER_PERMIT_KEY_ID = ownerKeyId;
process.env.COMPUTER_AGENT_OWNER_PERMIT_LEDGER = path.join(dir, "owner-permits.jsonl");
process.env.COMPUTER_AGENT_EVIDENCE_VERIFIER_REGISTRY = JSON.stringify(registry);
process.env.COMPUTER_AGENT_EVIDENCE_LEDGER = evidenceLedgerPath;
process.env.COMPUTER_AGENT_EVIDENCE_CHECKPOINT_PUBLIC_KEY = checkpointPublicPem.replace(/\n/g, "\\n");
process.env.COMPUTER_AGENT_EVIDENCE_CHECKPOINT_KEY_ID = checkpointKeyId;
process.env.COMPUTER_AGENT_EVIDENCE_CHECKPOINT_JSON = JSON.stringify(checkpoint);

const { app, jobStore } = require("../src/server");
const { createRecoveryDecisionSigner } = require("../src/recovery-decision-attestation");

const recoverySigner = createRecoveryDecisionSigner({ privateKeyPem: recoveryPrivatePem, keyId: recoveryKeyId });

test("runtime consumes owner permit only when signed decision matches pinned live ledger checkpoint", async t => {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const admittedAt = new Date(Date.now() - 10_000).toISOString();
  const attemptedAt = new Date(Date.now() - 5_000).toISOString();
  const admissionContext = { schema: "samurai-x10-recovery-admission/v1", admittedAt, operationFingerprint, targetFingerprint };
  const created = jobStore.create({ id: jobId, status: "queued", admissionContext, result: null });
  const running = jobStore.update({
    ...created,
    status: "running",
    recoveryContext: { schema: "samurai-x10-recovery-attempt/v1", admittedAt, attemptedAt, operationFingerprint, targetFingerprint }
  }, { expectedVersion: created.version });

  const live = evidenceStore.inspect();
  const decision = {
    schema: "samurai-x10-recovery-decision/v1",
    jobId,
    operationFingerprint,
    targetFingerprint,
    decision: "confirmed_not_applied",
    action: "owner_review_required",
    retryAuthorized: false,
    externalWritesAllowed: false,
    browserReplayAllowed: false,
    ledgerHead: { sequence: live.headSequence, hash: live.headHash },
    audit: { acceptedVerifierCount: 2 }
  };
  const attestation = recoverySigner.sign(decision);
  jobStore.update({ ...running, status: "outcome_unknown", recoveryDecisions: [{ ...decision, attestation }] }, { expectedVersion: running.version });

  const permitPayload = {
    schema: "samurai-x10-owner-permit/v1",
    keyId: ownerKeyId,
    permitId: "permit-" + crypto.randomUUID(),
    nonce: crypto.randomBytes(16).toString("hex"),
    jobId,
    operationFingerprint,
    targetFingerprint,
    actionClass: "read_only_reconcile",
    idempotencyKey: "idem-" + crypto.randomUUID(),
    issuedAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  };
  const permit = { ...permitPayload, signature: crypto.sign(null, Buffer.from(canonical(permitPayload)), ownerKeys.privateKey).toString("base64url") };
  const send = () => fetch(`${baseUrl}/v1/jobs/${jobId}/owner-authorization`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-Recovery-Owner-Key": ownerSecret },
    body: JSON.stringify({ permit })
  });

  const response = await send();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.receipt.executionAuthorized, false);
  assert.equal(body.receipt.retryAuthorized, false);
  assert.equal(body.receipt.externalWritesAllowed, false);

  const replay = await send();
  assert.equal(replay.status, 422);
  assert.equal((await replay.json()).error, "OWNER_PERMIT_REPLAY_DETECTED");
  assert.equal(jobStore.get(jobId).status, "outcome_unknown");
});
