"use strict";

const crypto = require("node:crypto");

const SCHEMA = "hard988-bound-attestation/v1";
const CHECK_NAMES = Object.freeze(["sandbox", "ci"]);
const SHA_PATTERN = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/i;

const PAYLOAD_FIELDS = Object.freeze([
  "schema",
  "jobId",
  "resource",
  "repository",
  "ref",
  "beforeSha",
  "afterSha",
  "workflowRunId",
  "checkRunId",
  "checkName",
  "conclusion",
  "attempt",
  "runnerId",
  "artifactSha256",
  "startedAt",
  "finishedAt"
]);

function requiredString(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("attestation_field_required:" + field);
  }
  return value.trim();
}

function validTimestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function normalizePayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("attestation_input_invalid");
  }

  const payload = {
    schema: SCHEMA,
    jobId: requiredString(input.jobId, "jobId"),
    resource: requiredString(input.resource, "resource"),
    repository: requiredString(input.repository, "repository").toLowerCase(),
    ref: requiredString(input.ref, "ref"),
    beforeSha: requiredString(input.beforeSha, "beforeSha").toLowerCase(),
    afterSha: requiredString(input.afterSha, "afterSha").toLowerCase(),
    workflowRunId: requiredString(input.workflowRunId, "workflowRunId"),
    checkRunId: requiredString(input.checkRunId, "checkRunId"),
    checkName: requiredString(input.checkName, "checkName"),
    conclusion: requiredString(input.conclusion, "conclusion"),
    attempt: input.attempt,
    runnerId: requiredString(input.runnerId, "runnerId"),
    artifactSha256: requiredString(input.artifactSha256, "artifactSha256").toLowerCase(),
    startedAt: requiredString(input.startedAt, "startedAt"),
    finishedAt: requiredString(input.finishedAt, "finishedAt")
  };

  if (!/^[^/]+\/[^/]+$/.test(payload.repository)) {
    throw new Error("attestation_repository_invalid");
  }
  if (!SHA_PATTERN.test(payload.beforeSha) || !SHA_PATTERN.test(payload.afterSha) ||
      payload.beforeSha === payload.afterSha) {
    throw new Error("attestation_commit_binding_invalid");
  }
  if (!CHECK_NAMES.includes(payload.checkName)) {
    throw new Error("attestation_check_name_invalid");
  }
  if (payload.conclusion !== "success") {
    throw new Error("attestation_check_not_successful");
  }
  if (!Number.isSafeInteger(payload.attempt) || payload.attempt < 1) {
    throw new Error("attestation_attempt_invalid");
  }
  if (!DIGEST_PATTERN.test(payload.artifactSha256)) {
    throw new Error("attestation_artifact_digest_invalid");
  }
  if (!validTimestamp(payload.startedAt) || !validTimestamp(payload.finishedAt) ||
      Date.parse(payload.finishedAt) < Date.parse(payload.startedAt)) {
    throw new Error("attestation_timestamps_invalid");
  }

  return payload;
}

function canonicalPayload(payload) {
  const canonical = {};
  for (const field of PAYLOAD_FIELDS) canonical[field] = payload[field];
  return JSON.stringify(canonical);
}

function validSecret(secret) {
  return typeof secret === "string" && Buffer.byteLength(secret, "utf8") >= 32;
}

function signAttestation(input, secret) {
  if (!validSecret(secret)) throw new Error("hard988_secret_must_be_at_least_32_bytes");
  const payload = normalizePayload(input);
  const signature = crypto.createHmac("sha256", secret)
    .update(canonicalPayload(payload))
    .digest("hex");
  return Object.freeze({...payload, signature});
}

function verifyAttestation(attestation, expected = {}, secret) {
  if (!attestation || typeof attestation !== "object" || Array.isArray(attestation)) return false;
  if (!validSecret(secret) || !/^[a-f0-9]{64}$/i.test(String(attestation.signature || ""))) return false;

  let payload;
  try {
    payload = normalizePayload(attestation);
  } catch {
    return false;
  }

  const actual = Buffer.from(String(attestation.signature), "hex");
  const wanted = crypto.createHmac("sha256", secret)
    .update(canonicalPayload(payload))
    .digest();
  if (actual.length !== wanted.length || !crypto.timingSafeEqual(actual, wanted)) return false;

  const bindings = [
    "jobId", "resource", "repository", "ref", "beforeSha", "afterSha",
    "workflowRunId", "checkRunId", "checkName", "attempt", "runnerId"
  ];
  for (const field of bindings) {
    if (expected[field] === undefined || expected[field] === null) return false;
    const expectedValue = ["repository"].includes(field)
      ? String(expected[field]).toLowerCase()
      : ["beforeSha", "afterSha"].includes(field)
        ? String(expected[field]).toLowerCase()
        : String(expected[field]);
    if (String(payload[field]) !== expectedValue) return false;
  }

  return true;
}

module.exports = {
  SCHEMA,
  CHECK_NAMES,
  signAttestation,
  verifyAttestation
};
