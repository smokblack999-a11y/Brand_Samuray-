"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  signAttestation,
  verifyAttestation
} = require("./hard988-bound-attestation");

const SECRET = "test-only-hard988-secret-material-32-bytes-min";
const BASE = Object.freeze({
  jobId: "job-123",
  resource: "smokblack999-a11y/Brand_Samuray-",
  repository: "smokblack999-a11y/Brand_Samuray-",
  ref: "refs/heads/security/test",
  beforeSha: "1".repeat(40),
  afterSha: "2".repeat(40),
  workflowRunId: "9001",
  checkRunId: "9002",
  checkName: "sandbox",
  conclusion: "success",
  attempt: 1,
  runnerId: "trusted-runner-01",
  artifactSha256: "a".repeat(64),
  startedAt: "2026-12-08T09:00:00.000Z",
  finishedAt: "2026-12-08T09:01:00.000Z"
});

function expected(overrides = {}) {
  const value = {...BASE, ...overrides};
  return Object.fromEntries([
    "jobId", "resource", "repository", "ref", "beforeSha", "afterSha",
    "workflowRunId", "checkRunId", "checkName", "attempt", "runnerId"
  ].map(key => [key, value[key]]));
}

test("signs and verifies a complete job-bound sandbox attestation", () => {
  const signed = signAttestation(BASE, SECRET);
  assert.equal(verifyAttestation(signed, expected(), SECRET), true);
  assert.equal(Object.isFrozen(signed), true);
});

test("rejects replay against another job, resource, repository, or commit", () => {
  const signed = signAttestation(BASE, SECRET);
  for (const change of [
    {jobId: "job-other"},
    {resource: "another-resource"},
    {repository: "another-owner/another-repo"},
    {beforeSha: "3".repeat(40)},
    {afterSha: "4".repeat(40)},
    {workflowRunId: "other-run"},
    {checkRunId: "other-check"},
    {checkName: "ci"},
    {attempt: 2},
    {runnerId: "untrusted-runner"}
  ]) {
    assert.equal(verifyAttestation(signed, expected(change), SECRET), false);
  }
});

test("rejects payload mutation and a signature from a different secret", () => {
  const signed = signAttestation(BASE, SECRET);
  assert.equal(verifyAttestation({...signed, artifactSha256: "b".repeat(64)}, expected(), SECRET), false);
  assert.equal(verifyAttestation(signed, expected(), "different-secret-material-32-bytes-long"), false);
});

test("fails closed when signature, expected bindings, or secret are absent", () => {
  const signed = signAttestation(BASE, SECRET);
  assert.equal(verifyAttestation(signed, {}, SECRET), false);
  assert.equal(verifyAttestation(signed, expected(), ""), false);
  assert.equal(verifyAttestation({...signed, signature: "bad"}, expected(), SECRET), false);
  assert.throws(() => signAttestation(BASE, "short"), /hard988_secret_must_be_at_least_32_bytes/);
});

test("refuses unsuccessful, unsupported, malformed, or unbound attestations", () => {
  assert.throws(() => signAttestation({...BASE, conclusion: "failure"}, SECRET), /attestation_check_not_successful/);
  assert.throws(() => signAttestation({...BASE, checkName: "deploy"}, SECRET), /attestation_check_name_invalid/);
  assert.throws(() => signAttestation({...BASE, beforeSha: BASE.afterSha}, SECRET), /attestation_commit_binding_invalid/);
  assert.throws(() => signAttestation({...BASE, attempt: 0}, SECRET), /attestation_attempt_invalid/);
  assert.throws(() => signAttestation({...BASE, finishedAt: "2026-12-08T08:59:00.000Z"}, SECRET), /attestation_timestamps_invalid/);
});
