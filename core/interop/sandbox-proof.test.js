"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  validateSandboxReceipt,
  verifySandboxAttestation,
  verifySandboxRun,
  findSandboxRun,
  ingestSandboxArtifact,
  verifyCiRun,
  sha256
} = require("./sandbox-proof");

const REPOSITORY = "smokblack999-a11y/Brand_Samuray-";
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);
const PATCH = "diff --git a/core/server.js b/core/server.js\n--- a/core/server.js\n+++ b/core/server.js\n@@ -1 +1 @@\n-old();\n+new();\n";
const TRUSTED_RUN_ID = "44165311952";
const PULL_REQUEST_NUMBER = "17";
const DEFAULT_BRANCH = "main";

function sealReceipt(payload) {
  const receipt = {...payload};
  receipt.receiptSha256 = sha256(Buffer.from(JSON.stringify(payload)));
  return receipt;
}

function trustedReceipt(overrides = {}) {
  return sealReceipt({
    schema: "samurai-nexus-sandbox-receipt/v1",
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    patchSha256: sha256(Buffer.from(PATCH)),
    testLogSha256: sha256(Buffer.from("105 tests passed")),
    workflowRunId: TRUSTED_RUN_ID,
    trustedWorkflowRunId: TRUSTED_RUN_ID,
    trustedWorkflowSha: BASE_SHA,
    trustedWorkflowPath: ".github/workflows/nexus-trusted-sandbox.yml",
    trustedWorkflowEvent: "pull_request_target",
    pullRequestNumber: PULL_REQUEST_NUMBER,
    defaultBranch: DEFAULT_BRANCH,
    conclusion: "success",
    runner: "github-hosted-ephemeral-docker-v1",
    networkDuringTests: "none",
    secretsAvailableToTestContainer: false,
    createdAt: "2026-12-02T12:00:00.000Z",
    ...overrides
  });
}

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-proof-"));
  const evidenceDir = path.join(dir, "evidence");
  fs.mkdirSync(evidenceDir);
  const argsPath = path.join(dir, "gh-args.txt");
  const cli = path.join(dir, "mock-gh.js");
  const output = JSON.stringify([{"verificationResult":"verified"}]);
  const ciRun = JSON.stringify({
    status: "completed",
    conclusion: options.conclusion || "success",
    headSha: options.headSha || HEAD_SHA,
    workflowName: options.workflowName || "SamuraiOS Core CI",
    event: options.event || "pull_request"
  });
  const sandboxRun = JSON.stringify({
    status: "completed",
    conclusion: options.sandboxConclusion || "success",
    headSha: options.trustedWorkflowSha || BASE_SHA,
    headBranch: options.headBranch || DEFAULT_BRANCH,
    workflowName: options.sandboxWorkflowName || "SAMURAI NEXUS Trusted Sandbox",
    event: options.sandboxEvent || "pull_request_target"
  });
  const script = `"use strict";
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_TEST_ARGS_FILE, args.join("\\n") + "\\n");
let output;
if (args[0] === "attestation") output = ${JSON.stringify(output)};
else if (args[0] === "run" && args[2] === ${JSON.stringify(TRUSTED_RUN_ID)}) output = ${JSON.stringify(sandboxRun)};
else if (args[0] === "run") output = ${JSON.stringify(ciRun)};
else process.exit(64);
process.stdout.write(output + "\\n");
`;
  fs.writeFileSync(cli, script, "utf8");
  const oldArgs = process.env.GH_TEST_ARGS_FILE;
  const oldEvidenceDir = process.env.NEXUS_EVIDENCE_DIR;
  const oldExec = process.env.NEXUS_GH_TEST_EXEC;
  const oldNodeEnv = process.env.NODE_ENV;
  process.env.GH_TEST_ARGS_FILE = argsPath;
  process.env.NEXUS_EVIDENCE_DIR = evidenceDir;
  process.env.NEXUS_GH_TEST_EXEC = cli;
  process.env.NODE_ENV = "test";
  t.after(() => {
    if (oldArgs === undefined) delete process.env.GH_TEST_ARGS_FILE;
    else process.env.GH_TEST_ARGS_FILE = oldArgs;
    if (oldEvidenceDir === undefined) delete process.env.NEXUS_EVIDENCE_DIR;
    else process.env.NEXUS_EVIDENCE_DIR = oldEvidenceDir;
    if (oldExec === undefined) delete process.env.NEXUS_GH_TEST_EXEC;
    else process.env.NEXUS_GH_TEST_EXEC = oldExec;
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = oldNodeEnv;
    fs.rmSync(dir, {recursive: true, force: true});
  });

  const patchPath = path.join(evidenceDir, "candidate.patch");
  const receiptPath = path.join(evidenceDir, "receipt.json");
  const receipt = trustedReceipt();
  fs.writeFileSync(patchPath, PATCH);
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + "\n");
  return {dir, evidenceDir, patchPath, receiptPath, argsPath, receipt};
}

test("validates receipt against repository, base/head, trusted workflow and exact patch", () => {
  const receipt = trustedReceipt();
  const accepted = validateSandboxReceipt(receipt, {
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    pullRequestNumber: PULL_REQUEST_NUMBER
  }, Buffer.from(PATCH));
  assert.equal(accepted.patchSha256, sha256(Buffer.from(PATCH)));
  assert.equal(accepted.headSha, HEAD_SHA);
  assert.equal(accepted.trustedWorkflowSha, BASE_SHA);
  assert.equal(accepted.trustedWorkflowRunId, TRUSTED_RUN_ID);
  assert.equal(accepted.pullRequestNumber, PULL_REQUEST_NUMBER);

  assert.throws(() => validateSandboxReceipt(receipt, {
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: "c".repeat(40)
  }, Buffer.from(PATCH)), /SANDBOX_RECEIPT_SUBJECT_MISMATCH/);
  assert.throws(() => validateSandboxReceipt(receipt, {
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA
  }, Buffer.from(PATCH + "// tampered")), /SANDBOX_PATCH_DIGEST_MISMATCH/);
  assert.throws(() => validateSandboxReceipt(receipt, {
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    pullRequestNumber: "18"
  }, Buffer.from(PATCH)), /SANDBOX_RECEIPT_PULL_REQUEST_MISMATCH/);
});

test("rejects legacy candidate-workflow receipts without trusted workflow binding", () => {
  const legacy = sealReceipt({
    schema: "samurai-nexus-sandbox-receipt/v1",
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    patchSha256: sha256(Buffer.from(PATCH)),
    testLogSha256: sha256(Buffer.from("legacy tests")),
    workflowRunId: TRUSTED_RUN_ID,
    conclusion: "success",
    runner: "github-hosted-ephemeral-docker-v1",
    networkDuringTests: "none",
    secretsAvailableToTestContainer: false,
    createdAt: "2026-12-02T12:00:00.000Z"
  });
  assert.throws(() => validateSandboxReceipt(legacy, {
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA
  }, Buffer.from(PATCH)), /SANDBOX_TRUSTED_RECEIPT_FIELDS_INVALID/);
});

test("rejects wrong trusted signer identity, event, base digest and branch", () => {
  for (const overrides of [
    {trustedWorkflowPath: ".github/workflows/nexus-sandbox.yml"},
    {trustedWorkflowEvent: "pull_request"},
    {trustedWorkflowSha: HEAD_SHA},
    {defaultBranch: "../main"},
    {trustedWorkflowRunId: "44165311953"}
  ]) {
    const receipt = trustedReceipt(overrides);
    assert.throws(() => validateSandboxReceipt(receipt, {
      repository: REPOSITORY,
      baseSha: BASE_SHA,
      headSha: HEAD_SHA
    }, Buffer.from(PATCH)), /SANDBOX_TRUSTED_RECEIPT_FIELDS_INVALID/);
  }
});

test("verifies trusted sandbox attestation against trusted workflow SHA, not candidate head", async t => {
  const f = fixture(t);
  const proof = await verifySandboxAttestation({
    receiptPath: f.receiptPath,
    patchPath: f.patchPath,
    expected: {
      repository: REPOSITORY,
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
      pullRequestNumber: PULL_REQUEST_NUMBER
    }
  });
  assert.equal(proof.verified, true);
  assert.equal(proof.verifier, "gh-attestation-verify");
  assert.equal(proof.patchSha256, f.receipt.patchSha256);
  assert.equal(proof.trustedWorkflowSha, BASE_SHA);
  assert.equal(proof.trustedWorkflowRunId, TRUSTED_RUN_ID);
  const args = fs.readFileSync(f.argsPath, "utf8");
  assert.match(args, /--repo\nsmokblack999-a11y\/Brand_Samuray-/);
  assert.match(args, /--signer-workflow\ngithub\.com\/smokblack999-a11y\/Brand_Samuray-\/\.github\/workflows\/nexus-trusted-sandbox\.yml/);
  assert.match(args, new RegExp("--source-digest\\n" + BASE_SHA));
  assert.doesNotMatch(args, new RegExp("--source-digest\\n" + HEAD_SHA));
  assert.match(args, /https:\/\/slsa\.dev\/provenance\/v1/);
  assert.match(args, /headBranch,workflowName,event/);
});

test("verifies pull_request_target source SHA without assuming headBranch is the default branch", async t => {
  const f = fixture(t, {headBranch: "security/nexus-bound-trusted-proof-v1"});
  const proof = await verifySandboxAttestation({
    receiptPath: f.receiptPath,
    patchPath: f.patchPath,
    expected: {repository: REPOSITORY, baseSha: BASE_SHA, headSha: HEAD_SHA}
  });
  assert.equal(proof.verified, true);
  assert.equal(proof.trustedWorkflowSha, BASE_SHA);
  assert.equal(proof.defaultBranch, DEFAULT_BRANCH);
  assert.equal(proof.sandboxRun.headBranch, "security/nexus-bound-trusted-proof-v1");
});

test("rejects a trusted workflow run with wrong source SHA, name or event", async t => {
  for (const options of [
    {trustedWorkflowSha: HEAD_SHA},
    {sandboxWorkflowName: "SAMURAI NEXUS Isolated Patch Sandbox"},
    {sandboxEvent: "pull_request"}
  ]) {
    const f = fixture(t, options);
    await assert.rejects(verifySandboxAttestation({
      receiptPath: f.receiptPath,
      patchPath: f.patchPath,
      expected: {repository: REPOSITORY, baseSha: BASE_SHA, headSha: HEAD_SHA}
    }), /SANDBOX_TRUSTED_RUN_SOURCE_SHA_MISMATCH|SANDBOX_TRUSTED_RUN_IDENTITY_MISMATCH/);
  }
});

test("rejects missing or tampered receipt data before attestation verification", async t => {
  const f = fixture(t);
  fs.writeFileSync(f.patchPath, PATCH + "// tampered");
  await assert.rejects(verifySandboxAttestation({
    receiptPath: f.receiptPath,
    patchPath: f.patchPath,
    expected: {repository: REPOSITORY, baseSha: BASE_SHA, headSha: HEAD_SHA}
  }), /SANDBOX_PATCH_DIGEST_MISMATCH/);
});

test("does not auto-discover legacy candidate workflow runs as trusted proof", async () => {
  await assert.rejects(findSandboxRun(), /SANDBOX_TRUSTED_RUN_ID_REQUIRED/);
  await assert.rejects(ingestSandboxArtifact({
    expected: {repository: REPOSITORY, baseSha: BASE_SHA, headSha: HEAD_SHA}
  }), /SANDBOX_TRUSTED_RUN_ID_REQUIRED/);
});

test("verifies CI by run id, repository, completed status, workflow and exact candidate head", async t => {
  const f = fixture(t);
  const result = await verifyCiRun({runId: 1234, repository: REPOSITORY, headSha: HEAD_SHA});
  assert.equal(result.verified, true);
  assert.equal(result.conclusion, "success");
  assert.equal(result.headSha, HEAD_SHA);
  const args = fs.readFileSync(f.argsPath, "utf8");
  assert.match(args, /^run\nview\n1234/m);
  assert.match(args, /--json\nstatus,conclusion,headSha,workflowName,event/);
});

test("rejects CI run for another candidate or workflow", async t => {
  fixture(t, {headSha: "c".repeat(40)});
  await assert.rejects(verifyCiRun({runId: 1234, repository: REPOSITORY, headSha: HEAD_SHA}), /CI_RUN_HEAD_MISMATCH/);
});

test("rejects a non-Core workflow and non-PR event as CI proof", async t => {
  fixture(t, {workflowName: "Untrusted workflow", event: "workflow_dispatch"});
  await assert.rejects(verifyCiRun({runId: 1234, repository: REPOSITORY, headSha: HEAD_SHA}), /CI_RUN_IDENTITY_MISMATCH/);
});
