"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateReconciliation } = require("../src/reconciliation");

const now = "2026-12-23T12:00:00.000Z";
const base = {
  jobId: "job-42",
  operationFingerprint: "sha256:operation-42",
  targetFingerprint: "sha256:target-42",
  attemptedAt: "2026-12-23T11:58:00.000Z"
};

function evidence(evidenceId, verifierId, state, overrides = {}) {
  return {
    evidenceId,
    verifierId,
    state,
    operationFingerprint: base.operationFingerprint,
    targetFingerprint: base.targetFingerprint,
    observedAt: "2026-12-23T11:59:00.000Z",
    verification: { status: "verified", method: "provider_read_api", reference: "opaque-ref-" + evidenceId },
    ...overrides
  };
}

test("confirms applied only with independent agreeing verifiers", () => {
  const result = evaluateReconciliation({
    ...base,
    observations: [evidence("e1", "provider-api", "applied"), evidence("e2", "provider-ledger", "applied")]
  }, { now });
  assert.equal(result.decision, "confirmed_applied");
  assert.equal(result.nextAction, "continue_from_confirmed_result");
  assert.equal(result.retryAuthorized, false);
  assert.equal(result.audit.acceptedVerifierCount, 2);
  assert.equal(result.audit.schema, "samurai-x10-reconciliation/v1");
});

test("confirmed not applied is not automatic retry authorization", () => {
  const result = evaluateReconciliation({
    ...base,
    observations: [evidence("e1", "provider-api", "not_applied"), evidence("e2", "provider-ledger", "not_applied")]
  }, { now });
  assert.equal(result.decision, "confirmed_not_applied");
  assert.equal(result.nextAction, "review_retry_policy");
  assert.equal(result.retryAuthorized, false);
  assert.equal(result.audit.retryAuthorized, false);
});

test("one verifier cannot create corroboration with multiple records", () => {
  const result = evaluateReconciliation({
    ...base,
    observations: [evidence("e1", "same-provider", "applied"), evidence("e2", "same-provider", "applied")]
  }, { now });
  assert.equal(result.decision, "ambiguous");
  assert.equal(result.audit.acceptedVerifierCount, 1);
});

test("conflicting independent evidence halts reconciliation", () => {
  const result = evaluateReconciliation({
    ...base,
    observations: [evidence("e1", "provider-api", "applied"), evidence("e2", "provider-ledger", "not_applied")]
  }, { now });
  assert.equal(result.decision, "conflict");
  assert.equal(result.nextAction, "halt_and_escalate");
  assert.equal(result.retryAuthorized, false);
});

test("rejects stale, future, and pre-attempt observations", () => {
  const result = evaluateReconciliation({
    ...base,
    attemptedAt: "2026-12-23T10:00:00.000Z",
    observations: [
      evidence("stale", "v1", "applied", { observedAt: "2026-12-23T11:00:00.000Z" }),
      evidence("future", "v2", "applied", { observedAt: "2026-12-23T12:10:00.000Z" }),
      evidence("early", "v3", "applied", { observedAt: "2026-12-23T09:59:00.000Z" })
    ]
  }, { now });
  assert.equal(result.decision, "ambiguous");
  assert.deepEqual(result.audit.rejectedEvidence.map(x => x.reason).sort(), [
    "OBSERVATION_FROM_FUTURE",
    "OBSERVATION_OUTSIDE_ATTEMPT_WINDOW",
    "OBSERVATION_STALE"
  ]);
});

test("rejects fingerprint mismatch and unverified observations", () => {
  const result = evaluateReconciliation({
    ...base,
    observations: [
      evidence("wrong-target", "v1", "applied", { targetFingerprint: "different-target" }),
      evidence("unverified", "v2", "applied", { verification: { status: "claimed", method: "manual", reference: "ref" } })
    ]
  }, { now });
  assert.equal(result.decision, "ambiguous");
  assert.deepEqual(result.audit.rejectedEvidence.map(x => x.reason).sort(), [
    "FINGERPRINT_MISMATCH",
    "VERIFICATION_NOT_ESTABLISHED"
  ]);
});

test("deduplicates evidence IDs and produces deterministic decision IDs", () => {
  const observations = [evidence("same", "v1", "applied"), evidence("same", "v2", "applied")];
  const first = evaluateReconciliation({ ...base, observations }, { now });
  const second = evaluateReconciliation({ ...base, observations }, { now });
  assert.equal(first.decision, "ambiguous");
  assert.equal(first.audit.decisionId, second.audit.decisionId);
  assert.ok(first.audit.rejectedEvidence.some(x => x.reason === "DUPLICATE_EVIDENCE_ID"));
});

test("rejects missing identity and invalid time windows", () => {
  assert.throws(() => evaluateReconciliation({ ...base, jobId: "", observations: [] }, { now }), { code: "RECONCILIATION_INPUT_INVALID" });
  assert.throws(() => evaluateReconciliation({ ...base, attemptedAt: "bad", observations: [] }, { now }), { code: "RECONCILIATION_TIME_INVALID" });
});

test("conflicting reports from one verifier also halt", () => {
  const result = evaluateReconciliation({
    ...base,
    observations: [evidence("e1", "provider-api", "applied"), evidence("e2", "provider-api", "not_applied")]
  }, { now });
  assert.equal(result.decision, "conflict");
  assert.deepEqual(result.audit.conflictedVerifiers, ["provider-api"]);
  assert.equal(result.retryAuthorized, false);
});
