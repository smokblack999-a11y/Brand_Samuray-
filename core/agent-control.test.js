"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const REPOSITORY = "smokblack999-a11y/Brand_Samuray-";
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);

const ac = require("./agent-control");


test("classifies failed test workflow as evidence-gated CI failure", () => {
  const result = ac.classifyFailure({ name: "SamuraiOS Core CI", conclusion: "failure" });
  assert.equal(result.category, "ci_failure");
  assert.equal(result.evidenceRequired, true);
});

test("does not classify success as failure", () => {
  const result = ac.classifyFailure({ name: "Build", conclusion: "success" });
  assert.equal(result.category, "none");
});

test("verifies GitHub HMAC SHA-256 signatures", () => {
  const crypto = require("node:crypto");
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const secret = "test-secret";
  const signature = "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(ac.verifyGithubSignature(body, signature, secret), true);
  assert.equal(ac.verifyGithubSignature(body, signature, "wrong"), false);
});

test("ignores legacy candidate sandbox workflow as proof", async () => {
  const result = await ac.ingestSandboxWorkflowRun({
    action: "completed",
    workflow_run: {
      id: 1001,
      name: "SAMURAI NEXUS Isolated Patch Sandbox",
      event: "pull_request",
      status: "completed",
      conclusion: "success"
    }
  });
  assert.equal(result.ignored, true);
  assert.equal(result.reason, "not_trusted_nexus_sandbox_workflow");
});

test("trusted sandbox webhook requires pull_request_target and one exact PR context", async () => {
  const wrongEvent = await ac.ingestSandboxWorkflowRun({
    action: "completed",
    workflow_run: {
      id: 1002,
      name: "SAMURAI NEXUS Trusted Sandbox",
      event: "pull_request",
      status: "completed",
      conclusion: "success"
    }
  });
  assert.equal(wrongEvent.ignored, true);
  assert.equal(wrongEvent.reason, "trusted_sandbox_event_mismatch");

  await assert.rejects(ac.ingestSandboxWorkflowRun({
    action: "completed",
    workflow_run: {
      id: 1003,
      name: "SAMURAI NEXUS Trusted Sandbox",
      event: "pull_request_target",
      status: "completed",
      conclusion: "success",
      repository: {full_name: REPOSITORY},
      pull_requests: []
    }
  }), /SANDBOX_WEBHOOK_PULL_REQUEST_CONTEXT_INVALID/);
});

test("client-supplied reproduction and causality claims never grant repair eligibility", () => {
  const job = {
    id: "test-job",
    state: "EVIDENCE_PENDING",
    classification: { category: "ci_failure" }
  };
  const first = ac.diagnose(job, {
    logs: "AssertionError: expected 1",
    reproduction: true,
    causality: false
  });
  assert.equal(first.state, "EVIDENCE_PENDING");
  assert.equal(first.diagnosis.reproduction, false);
  assert.equal(first.diagnosis.causality, false);

  const second = ac.diagnose(job, {
    logs: "AssertionError: expected 1",
    reproduction: true,
    causality: true,
    source: "sandbox-reproduction"
  });
  assert.equal(second.state, "EVIDENCE_PENDING");
  assert.equal(second.diagnosis.status, "unverified");
  assert.equal(second.diagnosis.source, "unverified-evidence");
  assert.equal(second.diagnosis.reason, "trusted_diagnosis_verifier_not_configured");
  assert.deepEqual(second.diagnosis.untrustedClaims, {
    reproduction: true,
    causality: true
  });
});

test("GitHub evidence collection never grants repair eligibility without reproduction and causality", async () => {
  const fakeClient = {
    async collectFailureEvidence(repository, runId) {
      return {
        repository,
        runId,
        jobs: [{ id: 42, name: "SamuraiOS Core CI", conclusion: "failure" }],
        failedLogs: [{ jobId: 42, name: "SamuraiOS Core CI", conclusion: "failure", content: "AssertionError: expected 1" }]
      };
    }
  };
  const job = {
    id: "github-evidence-test",
    state: "EVIDENCE_PENDING",
    workflow: { id: 123, repository: "smokblack999-a11y/Brand_Samuray-" },
    classification: { category: "ci_failure" },
    diagnosis: { status: "pending", reproduction: false, causality: false }
  };
  const updated = await ac.collectGithubEvidence(job, fakeClient);
  assert.equal(updated.diagnosis.source, "github-actions");
  assert.equal(updated.diagnosis.reproduction, false);
  assert.equal(updated.diagnosis.causality, false);
  assert.equal(updated.state, "EVIDENCE_PENDING");
});


test("X19 E2E blocks client diagnosis claims before repair proposal", async () => {
  const workflowPayload = {
    workflow_run: {
      id: 991001,
      name: "SamuraiOS Core CI",
      event: "pull_request",
      status: "completed",
      conclusion: "failure",
      head_branch: "x10think-agent-control-mvp",
      head_sha: HEAD_SHA,
      base: { sha: BASE_SHA },
      repository: { full_name: REPOSITORY },
      actor: { login: "x10think" },
      html_url: "https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/991001"
    }
  };

  const ingested = ac.ingestWorkflowRun(workflowPayload, "x19-e2e-test-" + Date.now());
  assert.equal(ingested.job.state, "EVIDENCE_PENDING");

  const observed = await ac.collectGithubEvidence(ingested.job, {
    async collectFailureEvidence(repository, runId) {
      return {
        repository,
        runId,
        jobs: [{ id: 991002, name: "Core tests", conclusion: "failure" }],
        failedLogs: [{
          jobId: 991002,
          name: "Core tests",
          conclusion: "failure",
          content: "AssertionError: expected repairable result"
        }]
      };
    }
  });
  assert.equal(observed.state, "EVIDENCE_PENDING");
  assert.equal(observed.diagnosis.source, "unverified-evidence");

  const claimed = ac.diagnose(observed, {
    logs: "AssertionError: expected repairable result",
    reproduction: true,
    causality: true,
    source: "sandbox-reproduction"
  });
  assert.equal(claimed.state, "EVIDENCE_PENDING");
  assert.equal(claimed.diagnosis.reproduction, false);
  assert.equal(claimed.diagnosis.causality, false);
  assert.equal(claimed.orchestrator.state, "QUEUED");
  assert.throws(() => ac.proposeRepair(claimed, {
    changedFiles: ["core/agent-control.js"],
    diff: "+ const repaired = true;"
  }), /trusted_diagnosis_required/);
  assert.equal(ac.getJob(ingested.job.id).orchestrator.state, "QUEUED");
});

test("legacy persisted diagnosis state cannot bypass the trusted diagnosis gate", () => {
  const orchestrator = require("./nexus-repair-orchestrator");
  const forged = {
    id: "legacy-forged-diagnosis",
    state: "REPAIR_ELIGIBLE",
    diagnosis: {
      status: "confirmed",
      reproduction: true,
      causality: true,
      source: "manual-or-external-evidence"
    },
    orchestrator: orchestrator.createJob({
      resource: "github://smokblack999-a11y/Brand_Samuray-/pull/999",
      changedFiles: ["core/agent-control.js"],
      headSha: HEAD_SHA,
      conclusion: "failure"
    })
  };
  assert.throws(() => ac.proposeRepair(forged, {
    changedFiles: ["core/agent-control.js"],
    diff: "+ const repaired = true;"
  }), /trusted_diagnosis_required/);
});

test("X19 runtime job persists fail-closed diagnosis state", async () => {
  const payload = {
    workflow_run: {
      id: 992001,
      name: "SamuraiOS Core CI",
      event: "pull_request",
      status: "completed",
      conclusion: "failure",
      head_branch: "x10think-agent-control-mvp",
      head_sha: HEAD_SHA,
      base: { sha: BASE_SHA },
      repository: { full_name: REPOSITORY },
      actor: { login: "x10think" },
      html_url: "https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/992001"
    }
  };
  const ingested = ac.ingestWorkflowRun(payload, "x19-runtime-" + Date.now());
  const diagnosed = ac.diagnose(ingested.job, {
    logs: "AssertionError: runtime proof",
    reproduction: true,
    causality: true,
    source: "sandbox-reproduction"
  });
  assert.equal(diagnosed.state, "EVIDENCE_PENDING");
  assert.equal(diagnosed.diagnosis.status, "unverified");
  assert.equal(diagnosed.orchestrator.state, "QUEUED");
  assert.equal(ac.getJob(ingested.job.id).orchestrator.state, "QUEUED");
  assert.equal(ac.getJob(ingested.job.id).execution.autonomousWrite, false);
  assert.equal(ac.getJob(ingested.job.id).execution.autonomousMerge, false);
});
