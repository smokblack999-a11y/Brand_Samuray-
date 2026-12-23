"use strict";

const crypto = require("node:crypto");
const { canonical } = require("./evidence-trust-store");

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function canonicalTime(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) ||
      new Date(Date.parse(value)).toISOString() !== value) fail("RECOVERY_CONTEXT_TIME_INVALID");
  return value;
}

function fingerprint(value) {
  return "sha256:" + crypto.createHash("sha256").update(canonical(value), "utf8").digest("hex");
}

/**
 * Capture the normalized, validated task plan before queue admission.
 * Only digests and timestamps are persisted; task payload/selector contents
 * are not copied into the recovery metadata.
 */
function createAdmissionContext(task, admittedAt = new Date().toISOString()) {
  if (!task || typeof task !== "object" || Array.isArray(task) ||
      typeof task.url !== "string" || !Array.isArray(task.steps) ||
      !Array.isArray(task.allowedHosts)) fail("RECOVERY_ADMISSION_INPUT_INVALID");
  canonicalTime(admittedAt);
  const parsed = new URL(task.url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    fail("RECOVERY_ADMISSION_TARGET_INVALID");
  }
  const normalizedHosts = [...new Set(task.allowedHosts.map(host => {
    if (typeof host !== "string" || !host || host !== host.trim()) fail("RECOVERY_ADMISSION_TARGET_INVALID");
    return host.toLowerCase();
  }))].sort();
  if (!normalizedHosts.includes(parsed.hostname.toLowerCase())) {
    fail("RECOVERY_ADMISSION_TARGET_INVALID");
  }
  const operationFingerprint = fingerprint(task);
  const targetFingerprint = fingerprint({
    origin: parsed.origin,
    allowedHosts: normalizedHosts
  });
  return Object.freeze({
    schema: "samurai-x10-recovery-admission/v1",
    admittedAt,
    operationFingerprint,
    targetFingerprint
  });
}

function verifyAdmissionContext(task, admissionContext) {
  if (!admissionContext || typeof admissionContext !== "object") fail("RECOVERY_ADMISSION_CONTEXT_INVALID");
  const expected = createAdmissionContext(task, admissionContext.admittedAt);
  if (expected.operationFingerprint !== admissionContext.operationFingerprint ||
      expected.targetFingerprint !== admissionContext.targetFingerprint) {
    fail("RECOVERY_ADMISSION_TASK_MISMATCH");
  }
  return true;
}

function createAttemptContext(admissionContext, attemptedAt = new Date().toISOString()) {
  canonicalTime(attemptedAt);
  if (!admissionContext || admissionContext.schema !== "samurai-x10-recovery-admission/v1" ||
      typeof admissionContext.operationFingerprint !== "string" ||
      !/^sha256:[a-f0-9]{64}$/.test(admissionContext.operationFingerprint) ||
      typeof admissionContext.targetFingerprint !== "string" ||
      !/^sha256:[a-f0-9]{64}$/.test(admissionContext.targetFingerprint)) {
    fail("RECOVERY_ADMISSION_CONTEXT_INVALID");
  }
  return Object.freeze({
    schema: "samurai-x10-recovery-attempt/v1",
    admittedAt: canonicalTime(admissionContext.admittedAt),
    attemptedAt,
    operationFingerprint: admissionContext.operationFingerprint,
    targetFingerprint: admissionContext.targetFingerprint
  });
}

module.exports = { createAdmissionContext, createAttemptContext, verifyAdmissionContext, canonicalTime };
