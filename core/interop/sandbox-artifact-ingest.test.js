"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {ingestSandboxArtifact, sha256} = require("./sandbox-proof");

const REPOSITORY = "smokblack999-a11y/Brand_Samuray-";
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);
const PATCH = Buffer.from(
  "diff --git a/core/server.js b/core/server.js\n" +
  "--- a/core/server.js\n" +
  "+++ b/core/server.js\n" +
  "@@ -1 +1 @@\n" +
  "-old();\n" +
  "+new();\n"
);
const TEST_LOG = Buffer.from("NEXUS trusted sandbox test output: 117 passed, 0 failed\n");

function fixture(t, options = {}) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-artifact-test-"));
  const evidenceRoot = path.join(workspace, "durable-evidence");
  const argsPath = path.join(workspace, "gh-args.txt");
  fs.writeFileSync(argsPath, "", "utf8");
  const cliPath = path.join(workspace, "mock-gh.js");
  const runId = String(options.runId || "123456789");
  const testLog = Buffer.from(options.testLog || TEST_LOG);
  const payload = {
    schema: "samurai-nexus-sandbox-receipt/v1",
    repository: REPOSITORY,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    patchSha256: sha256(PATCH),
    testLogSha256: sha256(TEST_LOG),
    workflowRunId: runId,
    trustedWorkflowRunId: runId,
    trustedWorkflowSha: BASE_SHA,
    trustedWorkflowPath: ".github/workflows/nexus-trusted-sandbox.yml",
    trustedWorkflowEvent: "pull_request_target",
    pullRequestNumber: "17",
    defaultBranch: "main",
    conclusion: "success",
    runner: "github-hosted-ephemeral-docker-v1",
    networkDuringTests: "none",
    secretsAvailableToTestContainer: false,
    createdAt: "2026-12-02T12:00:00.000Z"
  };
  const receipt = {
    ...payload,
    receiptSha256: sha256(Buffer.from(JSON.stringify(payload)))
  };
  const runInfo = {
    status: options.status || "completed",
    conclusion: options.conclusion || "success",
    headSha: options.runHeadSha || BASE_SHA,
    headBranch: options.headBranch || "main",
    workflowName: options.workflowName || "SAMURAI NEXUS Trusted Sandbox",
    event: options.event || "pull_request_target"
  };
  const receiptJson = JSON.stringify(receipt, null, 2) + "\n";

  const scriptLines = [
    '"use strict";',
    'const fs = require("node:fs");',
    'const path = require("node:path");',
    'const args = process.argv.slice(2);',
    'fs.appendFileSync(process.env.NEXUS_GH_TEST_ARGS, args.join("\\n") + "\\n");',
    'if (args[0] === "run" && args[1] === "view") {',
    '  process.stdout.write(' + JSON.stringify(JSON.stringify(runInfo)) + ' + "\\n");',
    '} else if (args[0] === "run" && args[1] === "download") {',
    '  const dirIndex = args.indexOf("--dir");',
    '  if (dirIndex < 0 || !args[dirIndex + 1]) process.exit(64);',
    '  const root = args[dirIndex + 1];',
    '  fs.mkdirSync(path.join(root, "nexus-trusted"), {recursive: true});',
    options.omitPatch ? "" : '  fs.writeFileSync(path.join(root, "candidate.patch"), Buffer.from(' + JSON.stringify(PATCH.toString("base64")) + ', "base64"));',
    options.omitLog ? "" : '  fs.writeFileSync(path.join(root, "nexus-trusted", "test.log"), Buffer.from(' + JSON.stringify(testLog.toString("base64")) + ', "base64"));',
    options.omitReceipt ? "" : '  fs.writeFileSync(path.join(root, "nexus-trusted", "receipt.json"), ' + JSON.stringify(receiptJson) + ');',
    '  process.stdout.write("downloaded\\n");',
    '} else { process.exit(64); }'
  ];
  fs.writeFileSync(cliPath, scriptLines.filter(Boolean).join("\n") + "\n", "utf8");

  const previous = {
    nodeEnv: process.env.NODE_ENV,
    exec: process.env.NEXUS_GH_TEST_EXEC,
    args: process.env.NEXUS_GH_TEST_ARGS,
    evidenceRoot: process.env.NEXUS_EVIDENCE_DIR
  };
  process.env.NODE_ENV = "test";
  process.env.NEXUS_GH_TEST_EXEC = cliPath;
  process.env.NEXUS_GH_TEST_ARGS = argsPath;
  process.env.NEXUS_EVIDENCE_DIR = evidenceRoot;

  t.after(() => {
    for (const [key, value] of [
      ["NODE_ENV", previous.nodeEnv],
      ["NEXUS_GH_TEST_EXEC", previous.exec],
      ["NEXUS_GH_TEST_ARGS", previous.args],
      ["NEXUS_EVIDENCE_DIR", previous.evidenceRoot]
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(workspace, {recursive: true, force: true});
  });

  return {workspace, evidenceRoot, argsPath, runId};
}

const expected = {
  repository: REPOSITORY,
  baseSha: BASE_SHA,
  headSha: HEAD_SHA,
  pullRequestNumber: "17"
};

test("requires an explicit trusted workflow run ID; never discovers candidate runs", async t => {
  const f = fixture(t);
  await assert.rejects(
    ingestSandboxArtifact({expected}),
    /SANDBOX_TRUSTED_RUN_ID_REQUIRED/
  );
  assert.equal(fs.readFileSync(f.argsPath, "utf8"), "");
});

test("downloads trusted artifact without assuming PR head branch equals default branch", async t => {
  const f = fixture(t, {headBranch: "security/nexus-bound-trusted-proof-v1"});
  const result = await ingestSandboxArtifact({runId: f.runId, expected});

  assert.equal(result.runId, f.runId);
  assert.equal(result.artifactName, "nexus-trusted-sandbox-" + f.runId);
  assert.equal(result.patchSha256, sha256(PATCH));
  assert.equal(fs.readFileSync(result.patchPath).equals(PATCH), true);
  assert.equal(fs.existsSync(result.receiptPath), true);
  assert.equal(fs.existsSync(path.join(f.evidenceRoot, "run-" + f.runId, "test.log")), false);

  const args = fs.readFileSync(f.argsPath, "utf8");
  assert.match(args, /run\nview\n123456789/);
  assert.match(args, /--json\nstatus,conclusion,headSha,headBranch,workflowName,event/);
  assert.match(args, /run\ndownload\n123456789/);
  assert.match(args, /nexus-trusted-sandbox-123456789/);
});

test("rejects a trusted run whose source SHA is not the receipt's base commit", async t => {
  const f = fixture(t, {runHeadSha: "c".repeat(40)});
  await assert.rejects(
    ingestSandboxArtifact({runId: f.runId, expected}),
    /SANDBOX_TRUSTED_RUN_SOURCE_SHA_MISMATCH/
  );
  assert.equal(fs.existsSync(path.join(f.evidenceRoot, "run-" + f.runId)), false);
});

test("rejects a trusted run with the wrong workflow or event", async t => {
  for (const options of [
    {workflowName: "SAMURAI NEXUS Isolated Patch Sandbox"},
    {event: "pull_request"}
  ]) {
    const f = fixture(t, options);
    await assert.rejects(
      ingestSandboxArtifact({runId: f.runId, expected}),
      /SANDBOX_TRUSTED_RUN_IDENTITY_MISMATCH/
    );
  }
});

test("rejects artifact test-log bytes that do not match the trusted receipt digest", async t => {
  const f = fixture(t, {testLog: Buffer.from("tampered test output")});
  await assert.rejects(
    ingestSandboxArtifact({runId: f.runId, expected}),
    /SANDBOX_TEST_LOG_DIGEST_MISMATCH/
  );
  assert.equal(fs.existsSync(path.join(f.evidenceRoot, "run-" + f.runId)), false);
});

test("rejects an incomplete trusted artifact rather than persisting partial evidence", async t => {
  const f = fixture(t, {omitReceipt: true});
  await assert.rejects(
    ingestSandboxArtifact({runId: f.runId, expected}),
    /SANDBOX_ARTIFACT_LAYOUT_INVALID/
  );
  assert.equal(fs.existsSync(path.join(f.evidenceRoot, "run-" + f.runId)), false);
});

test("repeated ingestion of identical trusted run evidence is idempotent", async t => {
  const f = fixture(t);
  const first = await ingestSandboxArtifact({runId: f.runId, expected});
  const second = await ingestSandboxArtifact({runId: f.runId, expected});
  assert.equal(first.receiptPath, second.receiptPath);
  assert.equal(first.patchPath, second.patchPath);
});
