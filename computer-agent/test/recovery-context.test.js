"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAdmissionContext, createAttemptContext, verifyAdmissionContext } = require("../src/recovery-context");

const task = Object.freeze({
  url: "https://example.com/start",
  steps: [{ action: "read", target: "main" }],
  allowedHosts: ["example.com"],
  intent: "Read public status"
});

test("admission fingerprints are deterministic and contain no task payload", () => {
  const first = createAdmissionContext(task, "2026-12-23T12:00:00.000Z");
  const second = createAdmissionContext(task, "2026-12-23T12:00:00.000Z");
  assert.deepEqual(first, second);
  assert.match(first.operationFingerprint, /^sha256:[a-f0-9]{64}$/);
  assert.match(first.targetFingerprint, /^sha256:[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(first).includes("Read public status"), false);
});

test("operation changes alter operation fingerprint", () => {
  const changed = { ...task, steps: [{ action: "read", target: "h1" }] };
  const first = createAdmissionContext(task, "2026-12-23T12:00:00.000Z");
  const second = createAdmissionContext(changed, "2026-12-23T12:00:00.000Z");
  assert.notEqual(first.operationFingerprint, second.operationFingerprint);
  assert.equal(first.targetFingerprint, second.targetFingerprint);
});

test("target scope changes alter target fingerprint", () => {
  const changed = { ...task, allowedHosts: ["example.com", "status.example.com"] };
  const first = createAdmissionContext(task, "2026-12-23T12:00:00.000Z");
  const second = createAdmissionContext(changed, "2026-12-23T12:00:00.000Z");
  assert.notEqual(first.targetFingerprint, second.targetFingerprint);
});

test("attempt context is derived only from the admitted immutable fingerprints", () => {
  const admission = createAdmissionContext(task, "2026-12-23T12:00:00.000Z");
  const attempt = createAttemptContext(admission, "2026-12-23T12:00:03.000Z");
  assert.equal(attempt.attemptedAt, "2026-12-23T12:00:03.000Z");
  assert.equal(attempt.operationFingerprint, admission.operationFingerprint);
  assert.equal(attempt.targetFingerprint, admission.targetFingerprint);
  assert.equal(attempt.admittedAt, admission.admittedAt);
});

test("invalid timestamps and target scope fail closed", () => {
  assert.throws(() => createAdmissionContext(task, "not-a-time"), { code: "RECOVERY_CONTEXT_TIME_INVALID" });
  assert.throws(() => createAdmissionContext({
    ...task, allowedHosts: ["other.example"]
  }), { code: "RECOVERY_ADMISSION_TARGET_INVALID" });
});

test("execution plan must still match the immutable admission fingerprint", () => {
  const admission = createAdmissionContext(task, "2026-12-23T12:00:00.000Z");
  assert.equal(verifyAdmissionContext(task, admission), true);
  const altered = { ...task, steps: [{ action: "read", target: "body" }] };
  assert.throws(() => verifyAdmissionContext(altered, admission), {
    code: "RECOVERY_ADMISSION_TASK_MISMATCH"
  });
});
