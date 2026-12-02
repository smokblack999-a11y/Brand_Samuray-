"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createSandboxReceipt} = require("./interop/patch-sandbox");

const REPOSITORY = "smokblack999-a11y/Brand_Samuray-";
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);

const ac = require("./agent-control");


function installGithubProofFixture(t, {repository, baseSha, headSha, sandboxRunId, ciRunId, patch}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-control-proof-"));
  const evidenceDir = path.join(dir, "evidence");
  fs.mkdirSync(evidenceDir);
  const argsPath = path.join(dir, "gh-args.txt");

  const sandboxRun = JSON.stringify({
    id: Number(sandboxRunId),
    repository: {full_name: repository},
    workflow_id: 421809221,
    path: ".github/workflows/nexus-sandbox.yml",
    status: "completed",
    conclusion: "success",
    head_sha: headSha,
    event: "pull_request"
  });
  const ciRun = JSON.stringify({
    id: Number(ciRunId),
    repository: {full_name: repository},
    workflow_id: 352286074,
    path: ".github/workflows/core.yml",
    status: "completed",
    conclusion: "success",
    head_sha: headSha,
    event: "pull_request"
  });
  const cli = path.join(dir, "mock-gh.js");
  const script = `"use strict";
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_TEST_ARGS_FILE, args.join("\\n") + "\\n");
let output;
if (args[0] === "attestation") output = '[{"verificationResult":{"verified":true}}]';
else if (args[0] === "api" && args[1].endsWith("/" + process.env.GH_SANDBOX_RUN_ID)) output = process.env.GH_SANDBOX_RUN_JSON;
else if (args[0] === "api" && args[1].endsWith("/" + process.env.GH_CI_RUN_ID)) output = process.env.GH_CI_RUN_JSON;
else process.exit(64);
process.stdout.write(output + "\\n");
`;
  fs.writeFileSync(cli, script, "utf8");

  const previous = {
    args: process.env.GH_TEST_ARGS_FILE,
    evidenceDir: process.env.NEXUS_EVIDENCE_DIR,
    exec: process.env.NEXUS_GH_TEST_EXEC,
    nodeEnv: process.env.NODE_ENV,
    sandboxRunId: process.env.GH_SANDBOX_RUN_ID,
    ciRunId: process.env.GH_CI_RUN_ID,
    sandboxRunJson: process.env.GH_SANDBOX_RUN_JSON,
    ciRunJson: process.env.GH_CI_RUN_JSON
  };
  process.env.GH_TEST_ARGS_FILE = argsPath;
  process.env.NEXUS_EVIDENCE_DIR = evidenceDir;
  process.env.NEXUS_GH_TEST_EXEC = cli;
  process.env.NODE_ENV = "test";
  process.env.GH_SANDBOX_RUN_ID = String(sandboxRunId);
  process.env.GH_CI_RUN_ID = String(ciRunId);
  process.env.GH_SANDBOX_RUN_JSON = sandboxRun;
  process.env.GH_CI_RUN_JSON = ciRun;

  const patchPath = path.join(evidenceDir, "candidate.patch");
  const receiptPath = path.join(evidenceDir, "receipt.json");
  fs.writeFileSync(patchPath, patch);
  const receipt = createSandboxReceipt({
    repository,
    baseSha,
    headSha,
    patch: Buffer.from(patch),
    testLog: "Core sandbox tests passed",
    runId: String(sandboxRunId),
    conclusion: "success"
  });
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + "\n");

  t.after(() => {
    const keys = [
      ["GH_TEST_ARGS_FILE", previous.args],
      ["NEXUS_EVIDENCE_DIR", previous.evidenceDir],
      ["NEXUS_GH_TEST_EXEC", previous.exec],
      ["NODE_ENV", previous.nodeEnv],
      ["GH_SANDBOX_RUN_ID", previous.sandboxRunId],
      ["GH_CI_RUN_ID", previous.ciRunId],
      ["GH_SANDBOX_RUN_JSON", previous.sandboxRunJson],
      ["GH_CI_RUN_JSON", previous.ciRunJson]
    ];
    for (const [key, value] of keys) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dir, {recursive: true, force: true});
  });

  return {patchPath, receiptPath, argsPath};
}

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

test("caller-supplied reproduction and causality booleans never grant repair eligibility", () => {
  const job = {
    id: "test-job",
    state: "EVIDENCE_PENDING",
    classification: { category: "ci_failure" }
  };
  const diagnosed = ac.diagnose(job, {
    logs: "AssertionError: expected 1",
    reproduction: true,
    causality: true
  });
  assert.equal(diagnosed.state, "EVIDENCE_PENDING");
  assert.equal(diagnosed.diagnosis.reproduction, false);
  assert.equal(diagnosed.diagnosis.causality, false);
  assert.equal(diagnosed.diagnosis.reportedReproduction, true);
  assert.equal(diagnosed.diagnosis.reportedCausality, true);
  assert.equal(diagnosed.diagnosis.status, "awaiting_independent_verification");
  assert.throws(() => ac.proposeRepair(diagnosed, {diff:"untrusted"}), /repair_requires_independently_verified_evidence/);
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


test("X19 E2E remains blocked until independent reproduction and causality proof exists", async () => {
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
      actor: { login: "x10think" }
    }
  };
  const ingested = ac.ingestWorkflowRun(workflowPayload, "x19-e2e-test-" + Date.now());
  const observed = await ac.collectGithubEvidence(ingested.job, {
    async collectFailureEvidence(repository, runId) {
      return {
        repository,
        runId,
        jobs: [{id: 991002, name: "Core tests", conclusion: "failure"}],
        failedLogs: [{jobId: 991002, name: "Core tests", conclusion: "failure", content: "AssertionError"}]
      };
    }
  });
  const claimed = ac.diagnose(observed, {
    logs: "AssertionError",
    reproduction: true,
    causality: true,
    source: "caller-claimed-sandbox-reproduction"
  });
  assert.equal(claimed.state, "EVIDENCE_PENDING");
  assert.equal(claimed.diagnosis.reproduction, false);
  assert.equal(claimed.diagnosis.causality, false);
  assert.throws(() => ac.proposeRepair(claimed, {
    changedFiles: ["core/agent-control.js"],
    diff: "--- a/core/agent-control.js\\n+++ b/core/agent-control.js\\n@@ -1 +1,2 @@\\n-old();\\n+new();\\n"
  }), /repair_requires_independently_verified_evidence/);
});

test("X19 runtime job cannot advance from caller-asserted evidence", async t => {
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
      actor: { login: "x10think" }
    }
  };
  const ingested = ac.ingestWorkflowRun(payload, "x19-runtime-" + Date.now());
  const observed = await ac.collectGithubEvidence(ingested.job, {
    async collectFailureEvidence(repository, runId) {
      return {
        repository,
        runId,
        jobs: [{id: 992002, name: "Core tests", conclusion: "failure"}],
        failedLogs: [{jobId: 992002, name: "Core tests", conclusion: "failure", content: "AssertionError"}]
      };
    }
  });
  const diagnosed = ac.diagnose(observed, {
    logs: "AssertionError",
    reproduction: true,
    causality: true,
    source: "sandbox-reproduction"
  });
  assert.equal(diagnosed.state, "EVIDENCE_PENDING");
  assert.equal(diagnosed.orchestrator.state, "QUEUED");
  await assert.rejects(
    Promise.resolve().then(() => ac.proposeRepair(diagnosed, {diff:"untrusted"})),
    /repair_requires_independently_verified_evidence/
  );
});
