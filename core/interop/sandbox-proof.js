"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const SANDBOX_RECEIPT_SCHEMA = "samurai-nexus-sandbox-receipt/v1";
const SANDBOX_PROOF_SCHEMA = "nexus-verified-sandbox-proof/v1";
const SLSA_PREDICATE = "https://slsa.dev/provenance/v1";
const SANDBOX_WORKFLOW = ".github/workflows/nexus-trusted-verify.yml";
const WORKFLOW_IDENTITIES = Object.freeze({
  sandbox: Object.freeze({path: ".github/workflows/nexus-trusted-verify.yml"}),
  ci: Object.freeze([
    Object.freeze({id: 352286074, path: ".github/workflows/core.yml"}),
    Object.freeze({id: 353882959, path: ".github/workflows/core-x22.yml"})
  ])
});

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function isSha(value) {
  return /^[a-f0-9]{40}$/i.test(String(value || ""));
}

function validRepository(value) {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(value || ""));
}

function receiptPayload(receipt) {
  const payload = {...receipt};
  delete payload.receiptSha256;
  return payload;
}

function validateSandboxReceipt(receipt, expected, patchBytes) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    throw new Error("SANDBOX_RECEIPT_INVALID");
  }
  if (!validRepository(expected?.repository) ||
      !isSha(expected?.baseSha) ||
      !isSha(expected?.headSha)) {
    throw new Error("SANDBOX_EXPECTED_CONTEXT_INVALID");
  }
  if (receipt.schema !== SANDBOX_RECEIPT_SCHEMA ||
      receipt.repository !== expected.repository ||
      String(receipt.baseSha || "").toLowerCase() !== expected.baseSha.toLowerCase() ||
      String(receipt.headSha || "").toLowerCase() !== expected.headSha.toLowerCase()) {
    throw new Error("SANDBOX_RECEIPT_SUBJECT_MISMATCH");
  }
  if (receipt.conclusion !== "success" ||
      receipt.runner !== "github-hosted-ephemeral-docker-v1" ||
      receipt.networkDuringTests !== "none" ||
      receipt.secretsAvailableToTestContainer !== false) {
    throw new Error("SANDBOX_RECEIPT_POLICY_MISMATCH");
  }
  if (!/^[1-9][0-9]*$/.test(String(receipt.workflowRunId || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(receipt.testLogSha256 || "")) ||
      !Number.isFinite(Date.parse(receipt.createdAt))) {
    throw new Error("SANDBOX_RECEIPT_FIELDS_INVALID");
  }

  const actualPatchSha256 = sha256(patchBytes);
  if (String(receipt.patchSha256 || "").toLowerCase() !== actualPatchSha256) {
    throw new Error("SANDBOX_PATCH_DIGEST_MISMATCH");
  }

  const expectedReceiptSha256 = sha256(Buffer.from(JSON.stringify(receiptPayload(receipt))));
  if (String(receipt.receiptSha256 || "").toLowerCase() !== expectedReceiptSha256) {
    throw new Error("SANDBOX_RECEIPT_DIGEST_MISMATCH");
  }

  return {
    repository: receipt.repository,
    baseSha: receipt.baseSha.toLowerCase(),
    headSha: receipt.headSha.toLowerCase(),
    patchSha256: actualPatchSha256,
    testLogSha256: receipt.testLogSha256.toLowerCase(),
    workflowRunId: String(receipt.workflowRunId),
    createdAt: receipt.createdAt
  };
}

async function runGh(args, options = {}) {
  const testScript = process.env.NODE_ENV === "test" && process.env.NEXUS_GH_TEST_EXEC;
  const command = testScript ? process.execPath : "gh";
  const commandArgs = testScript ? [testScript, ...args] : args;
  return execFileAsync(command, commandArgs, {
    timeout: options.timeoutMs || 20000,
    maxBuffer: 1024 * 1024,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
    env: {...process.env, GH_PROMPT_DISABLED: "1"}
  });
}


async function fetchWorkflowRun({runId, repository} = {}) {
  let result;
  try {
    result = await runGh([
      "api",
      `repos/${repository}/actions/runs/${runId}`
    ]);
  } catch (error) {
    throw new Error("WORKFLOW_RUN_LOOKUP_FAILED:" + String(error.message || error).slice(0, 300));
  }

  try {
    return JSON.parse(String(result.stdout || "").trim());
  } catch {
    throw new Error("WORKFLOW_RUN_OUTPUT_INVALID");
  }
}

function validateWorkflowRun(run, {
  runId,
  repository,
  headSha,
  identity,
  prefix,
  expectedEvent = "pull_request",
  allowedConclusions = ["success"]
} = {}) {
  const workflowIdMatches = identity?.id == null ||
    Number(run?.workflow_id) === identity.id;
  const headShaMatches = !headSha ||
    String(run?.head_sha || "").toLowerCase() === headSha.toLowerCase();
  if (!run || String(run.id) !== String(runId) ||
      !isSha(run.head_sha) ||
      run.repository?.full_name !== repository ||
      !workflowIdMatches ||
      run.path !== identity.path ||
      run.status !== "completed" ||
      !allowedConclusions.includes(run.conclusion) ||
      !headShaMatches ||
      run.event !== expectedEvent) {
    throw new Error(prefix + "_IDENTITY_OR_SUBJECT_MISMATCH");
  }

  return Object.freeze({
    verified: true,
    verifier: "github-rest-workflow-run",
    repository,
    runId: String(runId),
    workflowId: Number(run.workflow_id),
    workflowPath: run.path,
    headSha: run.head_sha.toLowerCase(),
    event: run.event,
    conclusion: run.conclusion,
    verifiedAt: new Date().toISOString()
  });
}

async function verifySandboxRun({runId, repository} = {}) {
  if (!/^[1-9][0-9]*$/.test(String(runId || "")) ||
      !validRepository(repository)) {
    throw new Error("SANDBOX_RUN_EXPECTED_CONTEXT_INVALID");
  }

  const run = await fetchWorkflowRun({runId, repository});
  return validateWorkflowRun(run, {
    runId,
    repository,
    identity: WORKFLOW_IDENTITIES.sandbox,
    prefix: "SANDBOX_RUN",
    expectedEvent: "workflow_run"
  });
}

async function verifySandboxAttestation({receiptPath, patchPath, testLogPath, expected} = {}) {
  if (typeof receiptPath !== "string" || typeof patchPath !== "string" || typeof testLogPath !== "string") {
    throw new Error("SANDBOX_EVIDENCE_PATHS_REQUIRED");
  }

  let evidenceRoot;
  let receiptFile;
  let patchFile;
  let testLogFile;
  let receipt;
  try {
    const evidenceRootSetting = process.env.NEXUS_EVIDENCE_DIR ||
      path.resolve(__dirname, "../data/nexus-evidence");
    fs.mkdirSync(path.resolve(evidenceRootSetting), {recursive: true});
    evidenceRoot = fs.realpathSync(path.resolve(evidenceRootSetting));
    receiptFile = fs.realpathSync(path.resolve(receiptPath));
    patchFile = fs.realpathSync(path.resolve(patchPath));
    testLogFile = fs.realpathSync(path.resolve(testLogPath));
    for (const file of [receiptFile, patchFile, testLogFile]) {
      const relative = path.relative(evidenceRoot, file);
      if (!relative || relative.startsWith(".." + path.sep) || relative === ".." || path.isAbsolute(relative)) {
        throw new Error("evidence_path_outside_root");
      }
    }
    receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
  } catch (error) {
    throw new Error("SANDBOX_EVIDENCE_UNREADABLE:" + String(error.message || error));
  }
  const patchBytes = fs.readFileSync(patchFile);
  const testLogBytes = fs.readFileSync(testLogFile);
  const validated = validateSandboxReceipt(receipt, expected, patchBytes);
  if (sha256(testLogBytes) !== validated.testLogSha256) {
    throw new Error("SANDBOX_TEST_LOG_DIGEST_MISMATCH");
  }

  const signerWorkflow = "github.com/" + expected.repository + "/" + SANDBOX_WORKFLOW;
  let result;
  try {
    result = await runGh([
      "attestation", "verify", receiptFile,
      "--repo", expected.repository,
      "--signer-workflow", signerWorkflow,
      "--predicate-type", SLSA_PREDICATE,
      "--format", "json"
    ]);
  } catch (error) {
    throw new Error("SANDBOX_ATTESTATION_VERIFICATION_FAILED:" + String(error.message || error).slice(0, 300));
  }

  let attestations;
  try {
    attestations = JSON.parse(String(result.stdout || "").trim());
  } catch {
    throw new Error("SANDBOX_ATTESTATION_OUTPUT_INVALID");
  }
  if (!Array.isArray(attestations) || attestations.length === 0) {
    throw new Error("SANDBOX_ATTESTATION_NOT_FOUND");
  }

  const sandboxRun = await verifySandboxRun({
    runId: validated.workflowRunId,
    repository: validated.repository
  });

  return Object.freeze({
    schema: SANDBOX_PROOF_SCHEMA,
    verified: true,
    verifier: "gh-attestation-verify",
    repository: validated.repository,
    baseSha: validated.baseSha,
    headSha: validated.headSha,
    patchSha256: validated.patchSha256,
    testLogSha256: sha256(testLogBytes),
    workflowRunId: validated.workflowRunId,
    receiptFileSha256: sha256(fs.readFileSync(receiptFile)),
    signerWorkflow,
    predicateType: SLSA_PREDICATE,
    attestationCount: attestations.length,
    sandboxRun,
    verifiedAt: new Date().toISOString()
  });
}

async function verifyCiRun({runId, repository, headSha} = {}) {
  if (!/^[1-9][0-9]*$/.test(String(runId || "")) ||
      !validRepository(repository) ||
      !isSha(headSha)) {
    throw new Error("CI_EXPECTED_CONTEXT_INVALID");
  }

  const run = await fetchWorkflowRun({runId, repository});
  const identity = WORKFLOW_IDENTITIES.ci.find(item =>
    item.id === Number(run?.workflow_id) && item.path === run?.path
  );
  if (!identity) {
    throw new Error("CI_RUN_IDENTITY_MISMATCH");
  }

  const proof = validateWorkflowRun(run, {
    runId,
    repository,
    headSha,
    identity,
    prefix: "CI_RUN",
    allowedConclusions: ["success", "failure", "cancelled", "timed_out", "action_required"]
  });
  return proof;
}

module.exports = {
  SANDBOX_RECEIPT_SCHEMA,
  SANDBOX_PROOF_SCHEMA,
  SLSA_PREDICATE,
  SANDBOX_WORKFLOW,
  WORKFLOW_IDENTITIES,
  sha256,
  validateSandboxReceipt,
  verifySandboxAttestation,
  verifySandboxRun,
  verifyCiRun
};
