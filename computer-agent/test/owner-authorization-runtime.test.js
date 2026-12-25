"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-p072-server-"));
const recoveryKeys = crypto.generateKeyPairSync("ed25519");
const ownerKeys = crypto.generateKeyPairSync("ed25519");
const recoveryPrivatePem = recoveryKeys.privateKey.export({ type: "pkcs8", format: "pem" });
const recoveryPublicPem = recoveryKeys.publicKey.export({ type: "spki", format: "pem" });
const ownerPublicPem = ownerKeys.publicKey.export({ type: "spki", format: "pem" });
const recoveryKeyId = "recovery-test-key";
const ownerKeyId = "owner-test-key";
const ownerSecret = "test-only-owner-secret-which-is-long";

process.env.COMPUTER_AGENT_JOB_STORE = path.join(dir, "jobs.json");
process.env.COMPUTER_AGENT_RECOVERY_OWNER_KEY = ownerSecret;
process.env.COMPUTER_AGENT_RECOVERY_DECISION_PRIVATE_KEY = recoveryPrivatePem.replace(/\n/g, "\\n");
process.env.COMPUTER_AGENT_RECOVERY_DECISION_KEY_ID = recoveryKeyId;
process.env.COMPUTER_AGENT_OWNER_PERMIT_PUBLIC_KEY = ownerPublicPem.replace(/\n/g, "\\n");
process.env.COMPUTER_AGENT_OWNER_PERMIT_KEY_ID = ownerKeyId;
process.env.COMPUTER_AGENT_OWNER_PERMIT_LEDGER = path.join(dir, "owner-permits.jsonl");

const { app, jobStore } = require("../src/server");
const { createRecoveryDecisionSigner } = require("../src/recovery-decision-attestation");
const { canonical } = require("../src/evidence-trust-store");

const recoverySigner = createRecoveryDecisionSigner({
  privateKeyPem: recoveryPrivatePem,
  keyId: recoveryKeyId
});

test("runtime consumes a signed owner permit against persisted P0.5 attestation without execution", async t => {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const jobId = "p072-integration-" + crypto.randomUUID();
  const admittedAt = new Date(Date.now() - 10_000).toISOString();
  const attemptedAt = new Date(Date.now() - 5_000).toISOString();
  const operationFingerprint = "sha256:" + "a".repeat(64);
  const targetFingerprint = "sha256:" + "b".repeat(64);
  const admissionContext = {
    schema: "samurai-x10-recovery-admission/v1",
    admittedAt,
    operationFingerprint,
    targetFingerprint
  };
  const created = jobStore.create({ id: jobId, status: "queued", admissionContext, result: null });
  const running = jobStore.update({
    ...created,
    status: "running",
    recoveryContext: {
      schema: "samurai-x10-recovery-attempt/v1",
      admittedAt,
      attemptedAt,
      operationFingerprint,
      targetFingerprint
    }
  }, { expectedVersion: created.version });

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
    ledgerHead: { sequence: 2, hash: "c".repeat(64) },
    audit: { acceptedVerifierCount: 2 }
  };
  const attestation = recoverySigner.sign(decision);
  jobStore.update({
    ...running,
    status: "outcome_unknown",
    recoveryDecisions: [{ ...decision, attestation }]
  }, { expectedVersion: running.version });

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
  const permit = {
    ...permitPayload,
    signature: crypto.sign(null, Buffer.from(canonical(permitPayload)), ownerKeys.privateKey).toString("base64url")
  };

  const response = await fetch(`${baseUrl}/v1/jobs/${jobId}/owner-authorization`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Recovery-Owner-Key": ownerSecret
    },
    body: JSON.stringify({ permit })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.receipt.executionAuthorized, false);
  assert.equal(body.receipt.retryAuthorized, false);
  assert.equal(body.receipt.externalWritesAllowed, false);

  const replay = await fetch(`${baseUrl}/v1/jobs/${jobId}/owner-authorization`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Recovery-Owner-Key": ownerSecret
    },
    body: JSON.stringify({ permit })
  });
  assert.equal(replay.status, 422);
  assert.equal((await replay.json()).error, "OWNER_PERMIT_REPLAY_DETECTED");
  assert.equal(jobStore.get(jobId).status, "outcome_unknown");
});
