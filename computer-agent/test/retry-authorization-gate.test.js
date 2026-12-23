"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { canonical } = require("../src/evidence-trust-store");
const { createRetryAuthorizationGate, SCHEMA } = require("../src/retry-authorization-gate");

const now = "2026-12-23T17:00:00.000Z";
const job = {
  id: "job-p07-1",
  version: 7,
  status: "outcome_unknown",
  admissionContext: {
    operationFingerprint: "sha256:" + "a".repeat(64),
    targetFingerprint: "sha256:" + "b".repeat(64)
  },
  recoveryDecisions: [{
    schema: "samurai-x10-recovery-decision/v1",
    jobId: "job-p07-1",
    decision: "confirmed_not_applied",
    action: "owner_review_required",
    retryAuthorized: false,
    externalWritesAllowed: false,
    browserReplayAllowed: false,
    ledgerHead: { sequence: 2, hash: "c".repeat(64) }
  }]
};

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-p07-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pair = crypto.generateKeyPairSync("ed25519");
  const publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" });
  const gate = createRetryAuthorizationGate({
    ownerKeyId: "owner-key-1",
    ownerPublicKeyPem: publicKeyPem,
    ledgerPath: path.join(dir, "retry-permits.jsonl"),
    clock: () => Date.parse(now)
  });
  function makeApproval(overrides = {}) {
    const payload = {
      schema: SCHEMA,
      ownerKeyId: "owner-key-1",
      approvalId: "approval-0001",
      nonce: "d".repeat(32),
      issuedAt: now,
      expiresAt: "2026-12-23T17:04:00.000Z",
      jobId: job.id,
      jobVersion: job.version,
      operationFingerprint: job.admissionContext.operationFingerprint,
      targetFingerprint: job.admissionContext.targetFingerprint,
      actionClass: "idempotent_write",
      idempotencyKey: "provider-order-key-000001",
      idempotencyBasis: "provider_enforced_key",
      recoveryDecisionDigest: crypto.createHash("sha256").update(canonical(job.recoveryDecisions[0])).digest("hex"),
      evidenceLedgerSequence: 2,
      evidenceLedgerHash: "c".repeat(64),
      ...overrides
    };
    return {
      ...payload,
      signature: crypto.sign(null, Buffer.from(canonical(payload)), pair.privateKey).toString("base64url")
    };
  }
  return { gate, makeApproval, ledgerPath: path.join(dir, "retry-permits.jsonl"), publicKeyPem };
}

test("valid owner approval is consumed once and does not enable execution", t => {
  const { gate, makeApproval } = fixture(t);
  const permit = gate.consume({ job, approval: makeApproval() });
  assert.equal(permit.consumed, true);
  assert.equal(permit.executionEnabled, false);
  assert.equal(permit.jobId, job.id);
  assert.equal(gate.inspect().headSequence, 1);
});

test("same approval cannot be replayed", t => {
  const { gate, makeApproval } = fixture(t);
  const approval = makeApproval();
  gate.consume({ job, approval });
  assert.throws(() => gate.consume({ job, approval }), { code: "RETRY_APPROVAL_REPLAY_DETECTED" });
});

test("nonce and idempotency key are globally one-use", t => {
  const { gate, makeApproval } = fixture(t);
  gate.consume({ job, approval: makeApproval() });
  assert.throws(() => gate.consume({ job, approval: makeApproval({
    approvalId: "approval-0002", nonce: "e".repeat(32)
  }) }), { code: "RETRY_IDEMPOTENCY_KEY_REUSED" });
  assert.throws(() => gate.consume({ job, approval: makeApproval({
    approvalId: "approval-0003", idempotencyKey: "another-key"
  }) }), { code: "RETRY_APPROVAL_NONCE_REPLAY_DETECTED" });
});

test("job, operation and target scope are cryptographically bound", t => {
  const { gate, makeApproval } = fixture(t);
  assert.throws(() => gate.consume({
    job: { ...job, id: "different-job" }, approval: makeApproval()
  }), { code: "RETRY_RECOVERY_DECISION_NOT_ELIGIBLE" });
  const changed = { ...job, admissionContext: {
    ...job.admissionContext, targetFingerprint: "sha256:" + "f".repeat(64)
  }};
  assert.throws(() => gate.consume({ job: changed, approval: makeApproval() }),
    { code: "RETRY_APPROVAL_SCOPE_MISMATCH" });
  assert.equal(gate.inspect().headSequence, 0);
});

test("approval is bound to the exact optimistic job version", t => {
  const { gate, makeApproval } = fixture(t);
  const changed = { ...job, version: job.version + 1 };
  assert.throws(() => gate.consume({ job: changed, approval: makeApproval() }),
    { code: "RETRY_APPROVAL_SCOPE_MISMATCH" });
  assert.equal(gate.inspect().headSequence, 0);
});

test("only latest confirmed_not_applied decision can be approved", t => {
  const { gate, makeApproval } = fixture(t);
  const changed = { ...job, recoveryDecisions: [{
    ...job.recoveryDecisions[0], decision: "ambiguous"
  }] };
  assert.throws(() => gate.consume({ job: changed, approval: makeApproval() }),
    { code: "RETRY_RECOVERY_DECISION_NOT_ELIGIBLE" });
});

test("recovery decision must belong to this job and have safe action flags", t => {
  const { gate, makeApproval } = fixture(t);
  const foreign = { ...job, recoveryDecisions: [{
    ...job.recoveryDecisions[0], jobId: "other-job"
  }] };
  assert.throws(() => gate.consume({ job: foreign, approval: makeApproval() }),
    { code: "RETRY_RECOVERY_DECISION_NOT_ELIGIBLE" });
  const unsafe = { ...job, recoveryDecisions: [{
    ...job.recoveryDecisions[0], externalWritesAllowed: true
  }] };
  assert.throws(() => gate.consume({ job: unsafe, approval: makeApproval() }),
    { code: "RETRY_RECOVERY_DECISION_NOT_ELIGIBLE" });
  assert.equal(gate.inspect().headSequence, 0);
});

test("approval cannot change recovery decision or evidence ledger head", t => {
  const { gate, makeApproval } = fixture(t);
  assert.throws(() => gate.consume({ job, approval: makeApproval({
    evidenceLedgerSequence: 9
  }) }), { code: "RETRY_DECISION_BINDING_MISMATCH" });
});

test("non-idempotent action classes are rejected", t => {
  const { gate, makeApproval } = fixture(t);
  assert.throws(() => gate.consume({ job, approval: makeApproval({
    actionClass: "payment_capture"
  }) }), { code: "RETRY_ACTION_CLASS_INVALID" });
});

test("invalid idempotency basis for write is rejected", t => {
  const { gate, makeApproval } = fixture(t);
  assert.throws(() => gate.consume({ job, approval: makeApproval({
    idempotencyBasis: "operator_says_so"
  }) }), { code: "RETRY_IDEMPOTENCY_BASIS_INVALID" });
});

test("tampered approval signature is rejected before ledger mutation", t => {
  const { gate, makeApproval } = fixture(t);
  const approval = makeApproval();
  approval.approvalId = "tampered-approval-id";
  assert.throws(() => gate.consume({ job, approval }), { code: "RETRY_APPROVAL_SIGNATURE_INVALID" });
  assert.equal(gate.inspect().headSequence, 0);
});

test("expired and excessive-lifetime approvals fail closed", t => {
  const { gate, makeApproval } = fixture(t);
  assert.throws(() => gate.consume({ job, approval: makeApproval({
    expiresAt: "2026-12-23T17:00:00.000Z"
  }) }), { code: "RETRY_APPROVAL_EXPIRED_OR_OUTSIDE_WINDOW" });
  assert.throws(() => gate.consume({ job, approval: makeApproval({
    expiresAt: "2026-12-23T17:10:00.000Z"
  }) }), { code: "RETRY_APPROVAL_EXPIRED_OR_OUTSIDE_WINDOW" });
  assert.equal(gate.inspect().headSequence, 0);
});

test("ledger torn writes fail closed", t => {
  const { gate, ledgerPath } = fixture(t);
  fs.writeFileSync(ledgerPath, '{"partial":', { mode: 0o600 });
  assert.throws(() => gate.inspect(), { code: "RETRY_PERMIT_LEDGER_TORN_WRITE" });
});

test("ledger hash-chain corruption fails closed", t => {
  const { gate, ledgerPath } = fixture(t);
  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema: "samurai-x10-retry-permit-ledger/v1",
    seq: 1,
    prevHash: "0".repeat(64),
    entry: { approvalId: "forged" },
    hash: "f".repeat(64)
  }) + "\n", { mode: 0o600 });
  assert.throws(() => gate.inspect(), { code: "RETRY_PERMIT_LEDGER_CHAIN_INVALID" });
});

test("two processes cannot consume the same approval", async t => {
  const { gate, makeApproval, ledgerPath, publicKeyPem } = fixture(t);
  const approval = makeApproval();
  const jobJson = JSON.stringify(job);
  const approvalJson = JSON.stringify(approval);
  const optionsJson = JSON.stringify({
    ownerKeyId: "owner-key-1",
    ownerPublicKeyPem: publicKeyPem,
    ledgerPath
  });
  const script = `
    const { createRetryAuthorizationGate } = require(process.argv[1]);
    const options = JSON.parse(process.argv[2]);
    options.clock = () => Date.parse("2026-12-23T17:00:00.000Z");
    const job = JSON.parse(process.argv[3]);
    const approval = JSON.parse(process.argv[4]);
    try {
      createRetryAuthorizationGate(options).consume({ job, approval });
      process.stdout.write("CONSUMED");
    } catch (error) {
      process.stdout.write(error.code || "UNKNOWN_ERROR");
      process.exitCode = 2;
    }
  `;
  const modulePath = path.resolve(__dirname, "../src/retry-authorization-gate.js");
  const launch = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", script, modulePath, optionsJson, jobJson, approvalJson]);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
  const results = await Promise.all([launch(), launch()]);
  assert.equal(results.filter(result => result.stdout === "CONSUMED").length, 1);
  assert.equal(results.filter(result => result.stdout === "RETRY_APPROVAL_REPLAY_DETECTED").length, 1);
  assert.equal(gate.inspect().headSequence, 1);
});
