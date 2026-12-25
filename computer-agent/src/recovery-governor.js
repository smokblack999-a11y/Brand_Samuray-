"use strict";

const { evaluateReconciliation } = require("./reconciliation");
const { createRecoveryDecisionSigner } = require("./recovery-decision-attestation");

const REQUIRED_CONTEXT = ["attemptedAt", "operationFingerprint", "targetFingerprint"];

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function requireText(value, code, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max || value !== value.trim()) fail(code);
  return value;
}

/**
 * Decision-only recovery gate.
 *
 * Trust boundary: trustStore MUST be an owner-created createEvidenceTrustStore
 * instance with a trusted, pre-provisioned verifier registry. Never pass a
 * store or registry supplied by a task, browser, webhook, or API caller.
 *
 * This function never retries, launches a browser, writes to a provider, or
 * mutates the job. A confirmed "not_applied" result is still only a request
 * for a separate owner-controlled idempotency/policy review.
 */
function evaluateRecovery({ job, envelopes, trustStore, now, decisionSigner } = {}) {
  if (!job || typeof job !== "object" || Array.isArray(job)) fail("RECOVERY_JOB_INVALID");
  requireText(job.id, "RECOVERY_JOB_INVALID", 128);
  if (job.status !== "outcome_unknown") fail("RECOVERY_JOB_NOT_OUTCOME_UNKNOWN");
  if (!Array.isArray(envelopes) || envelopes.length < 1 || envelopes.length > 10) {
    fail("RECOVERY_EVIDENCE_BATCH_INVALID");
  }
  if (!trustStore || typeof trustStore.verifyAndRecord !== "function" ||
      typeof trustStore.inspect !== "function") fail("RECOVERY_TRUST_STORE_REQUIRED");

  const context = job.recoveryContext;
  if (!context || typeof context !== "object" || Array.isArray(context) ||
      REQUIRED_CONTEXT.some(key => !Object.hasOwn(context, key))) {
    fail("RECOVERY_CONTEXT_MISSING");
  }
  const attemptedAt = requireText(context.attemptedAt, "RECOVERY_CONTEXT_INVALID", 40);
  const operationFingerprint = requireText(context.operationFingerprint, "RECOVERY_CONTEXT_INVALID", 128);
  const targetFingerprint = requireText(context.targetFingerprint, "RECOVERY_CONTEXT_INVALID", 128);
  if (!/^sha256:[a-f0-9]{64}$/.test(operationFingerprint) ||
      !/^sha256:[a-f0-9]{64}$/.test(targetFingerprint) ||
      !Number.isFinite(Date.parse(attemptedAt)) ||
      new Date(Date.parse(attemptedAt)).toISOString() !== attemptedAt) {
    fail("RECOVERY_CONTEXT_INVALID");
  }

  const seenEvidence = new Set();
  const observations = [];
  for (const envelope of envelopes) {
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
      fail("RECOVERY_ENVELOPE_INVALID");
    }
    // Bind untrusted envelope scope BEFORE signature verification and ledger append.
    if (envelope.jobId !== job.id ||
        envelope.operationFingerprint !== operationFingerprint ||
        envelope.targetFingerprint !== targetFingerprint) {
      fail("RECOVERY_EVIDENCE_SCOPE_MISMATCH");
    }
    if (typeof envelope.evidenceId !== "string" || seenEvidence.has(envelope.evidenceId)) {
      fail("RECOVERY_DUPLICATE_EVIDENCE");
    }
    seenEvidence.add(envelope.evidenceId);
    // The trust store performs signature, issuer, key, time, nonce and replay checks.
    observations.push(trustStore.verifyAndRecord(envelope));
  }

  const ledgerHead = trustStore.inspect();
  if (!ledgerHead || ledgerHead.ok !== true ||
      !Number.isSafeInteger(ledgerHead.headSequence) ||
      typeof ledgerHead.headHash !== "string" || !/^[a-f0-9]{64}$/.test(ledgerHead.headHash)) {
    fail("RECOVERY_LEDGER_UNAVAILABLE");
  }

  const result = evaluateReconciliation({
    jobId: job.id,
    attemptedAt,
    operationFingerprint,
    targetFingerprint,
    observations
  }, now === undefined ? {} : { now });

  const action = result.decision === "confirmed_applied"
    ? "continue_from_confirmed_result"
    : result.decision === "confirmed_not_applied"
      ? "owner_review_required"
      : "halt_and_escalate";

  const decision = Object.freeze({
    schema: "samurai-x10-recovery-decision/v1",
    jobId: job.id,
    decision: result.decision,
    action,
    retryAuthorized: false,
    externalWritesAllowed: false,
    browserReplayAllowed: false,
    ledgerHead: Object.freeze({
      sequence: ledgerHead.headSequence,
      hash: ledgerHead.headHash
    }),
    audit: result.audit
  });

  // The signer must be provisioned by the trusted runtime, never by task input.
  // Without it, this remains a decision-only result and cannot authorize P0.7.
  if (!decisionSigner) return decision;
  if (typeof decisionSigner.sign !== "function") fail("RECOVERY_DECISION_SIGNER_REQUIRED");
  const attestation = decisionSigner.sign(decision);
  return Object.freeze({ ...decision, attestation });
}

module.exports = { evaluateRecovery };
