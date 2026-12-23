"use strict";

const crypto = require("node:crypto");

const STATES = new Set(["applied", "not_applied"]);
const DEFAULTS = Object.freeze({
  minIndependentVerifiers: 2,
  maxAgeMs: 5 * 60 * 1000,
  maxFutureSkewMs: 30 * 1000
});

function codedError(code) {
  return Object.assign(new Error(code), { code });
}

function digest(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function timestamp(value) {
  if (typeof value !== "string" || !value) return NaN;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function requireText(value, field, max = 512) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw codedError("RECONCILIATION_INPUT_INVALID");
  }
  return value.trim();
}

/**
 * Deterministic evidence classifier. This function performs no network calls,
 * browser actions, retries, or writes. Only trusted verifier adapters should
 * call it with observations whose verification metadata they have established.
 */
function evaluateReconciliation(input, options = {}) {
  if (!input || typeof input !== "object" || !Array.isArray(input.observations)) {
    throw codedError("RECONCILIATION_INPUT_INVALID");
  }

  const jobId = requireText(input.jobId, "jobId", 128);
  const operationFingerprint = requireText(input.operationFingerprint, "operationFingerprint", 256);
  const targetFingerprint = requireText(input.targetFingerprint, "targetFingerprint", 256);
  const attemptedAt = timestamp(input.attemptedAt);
  const now = options.now === undefined ? Date.now() : timestamp(options.now);
  if (!Number.isFinite(attemptedAt) || !Number.isFinite(now) || attemptedAt > now) {
    throw codedError("RECONCILIATION_TIME_INVALID");
  }

  const minIndependentVerifiers = Math.max(2, Math.min(
    Number(options.minIndependentVerifiers) || DEFAULTS.minIndependentVerifiers, 10
  ));
  const maxAgeMs = Math.max(1000, Math.min(Number(options.maxAgeMs) || DEFAULTS.maxAgeMs, 24 * 60 * 60 * 1000));
  const maxFutureSkewMs = Math.max(0, Math.min(
    Number(options.maxFutureSkewMs ?? DEFAULTS.maxFutureSkewMs), 5 * 60 * 1000
  ));

  const accepted = [];
  const rejected = [];
  const evidenceIds = new Set();

  for (const observation of input.observations) {
    if (!observation || typeof observation !== "object") {
      rejected.push({ reason: "INVALID_OBSERVATION" });
      continue;
    }

    let evidenceId;
    let verifierId;
    try {
      evidenceId = requireText(observation.evidenceId, "evidenceId", 128);
      verifierId = requireText(observation.verifierId, "verifierId", 128);
    } catch {
      rejected.push({ reason: "INVALID_IDENTITY" });
      continue;
    }

    if (evidenceIds.has(evidenceId)) {
      rejected.push({ evidenceId, reason: "DUPLICATE_EVIDENCE_ID" });
      continue;
    }
    evidenceIds.add(evidenceId);

    if (!STATES.has(observation.state)) {
      rejected.push({ evidenceId, reason: "UNSUPPORTED_STATE" });
      continue;
    }
    if (!observation.verification || observation.verification.status !== "verified" ||
        typeof observation.verification.method !== "string" ||
        !observation.verification.method.trim() ||
        typeof observation.verification.reference !== "string" ||
        !observation.verification.reference.trim()) {
      rejected.push({ evidenceId, reason: "VERIFICATION_NOT_ESTABLISHED" });
      continue;
    }
    if (observation.operationFingerprint !== operationFingerprint ||
        observation.targetFingerprint !== targetFingerprint) {
      rejected.push({ evidenceId, reason: "FINGERPRINT_MISMATCH" });
      continue;
    }

    const observedAt = timestamp(observation.observedAt);
    if (!Number.isFinite(observedAt) || observedAt < attemptedAt) {
      rejected.push({ evidenceId, reason: "OBSERVATION_OUTSIDE_ATTEMPT_WINDOW" });
      continue;
    }
    if (observedAt > now + maxFutureSkewMs) {
      rejected.push({ evidenceId, reason: "OBSERVATION_FROM_FUTURE" });
      continue;
    }
    if (now - observedAt > maxAgeMs) {
      rejected.push({ evidenceId, reason: "OBSERVATION_STALE" });
      continue;
    }

    accepted.push({
      evidenceId,
      verifierId,
      state: observation.state,
      observedAt,
      method: observation.verification.method.trim(),
      referenceDigest: digest(observation.verification.reference)
    });
  }

  const byVerifier = new Map();
  for (const item of accepted) {
    if (!byVerifier.has(item.verifierId)) byVerifier.set(item.verifierId, []);
    byVerifier.get(item.verifierId).push(item);
  }
  const votes = [];
  const conflictedVerifiers = [];
  for (const [verifierId, records] of byVerifier) {
    const verifierStates = new Set(records.map(item => item.state));
    if (verifierStates.size > 1) {
      conflictedVerifiers.push(verifierId);
      continue;
    }
    // One configured verifier contributes at most one vote. Prefer its
    // newest corroborating observation; duplicates never increase quorum.
    records.sort((a, b) => b.observedAt - a.observedAt);
    votes.push(records[0]);
  }
  const states = new Set(votes.map(item => item.state));

  let decision;
  let nextAction;
  if (conflictedVerifiers.length > 0 || states.size > 1) {
    decision = "conflict";
    nextAction = "halt_and_escalate";
  } else if (votes.length >= minIndependentVerifiers && states.has("applied")) {
    decision = "confirmed_applied";
    nextAction = "continue_from_confirmed_result";
  } else if (votes.length >= minIndependentVerifiers && states.has("not_applied")) {
    decision = "confirmed_not_applied";
    // This is not authorization to retry: idempotency and business policy
    // must be checked by a separate owner-controlled decision.
    nextAction = "review_retry_policy";
  } else {
    decision = "ambiguous";
    nextAction = "halt_and_reconcile";
  }

  const acceptedEvidenceIds = votes.map(item => item.evidenceId).sort();
  const evaluatedAt = new Date(now).toISOString();
  const audit = {
    schema: "samurai-x10-reconciliation/v1",
    jobId,
    decision,
    nextAction,
    retryAuthorized: false,
    evaluatedAt,
    operationFingerprintDigest: digest(operationFingerprint),
    targetFingerprintDigest: digest(targetFingerprint),
    acceptedEvidenceIds,
    acceptedVerifierCount: votes.length,
    conflictedVerifiers: conflictedVerifiers.sort(),
    rejectedEvidence: rejected,
    evidenceSetDigest: digest(JSON.stringify(votes
      .map(({ evidenceId, verifierId, state, observedAt, method, referenceDigest }) =>
        ({ evidenceId, verifierId, state, observedAt, method, referenceDigest }))
      .sort((a, b) => a.evidenceId.localeCompare(b.evidenceId))))
  };
  audit.decisionId = digest(JSON.stringify(audit));
  Object.freeze(audit.acceptedEvidenceIds);\n  audit.rejectedEvidence.forEach(item => Object.freeze(item));\n  Object.freeze(audit.rejectedEvidence);\n  Object.freeze(audit);\n  return Object.freeze({ decision, nextAction, retryAuthorized: false, audit });
}

module.exports = { evaluateReconciliation };
