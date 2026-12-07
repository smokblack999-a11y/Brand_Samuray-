"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const policy = require("./nexus-resource-policy");
const orchestrator = require("./nexus-repair-orchestrator");
const sandboxProof = require("./interop/sandbox-proof");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const QUEUE_FILE = path.join(DATA_DIR, "agent-control-queue.jsonl");
const TERMINAL = new Set(["success", "failure", "timed_out", "startup_failure", "cancelled", "action_required"]);

function ensureStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(QUEUE_FILE)) fs.writeFileSync(QUEUE_FILE, "", "utf8");
}

function readAll() {
  ensureStore();
  return fs.readFileSync(QUEUE_FILE, "utf8").split("\n").filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function append(record) {
  ensureStore();
  fs.appendFileSync(QUEUE_FILE, JSON.stringify(record) + "\n", { encoding: "utf8", flag: "a" });
}

function now() {
  return new Date().toISOString();
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function verifyGithubSignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(expected, signature);
}

function failureConclusion(conclusion) {
  return new Set(["failure", "timed_out", "startup_failure"]).has(String(conclusion || ""));
}

function classifyFailure(workflow) {
  const name = String(workflow?.name || "").toLowerCase();
  const conclusion = String(workflow?.conclusion || "").toLowerCase();
  if (!failureConclusion(conclusion)) return { category: "none", confidence: 1, evidenceRequired: false };

  if (conclusion === "timed_out") return { category: "timeout", confidence: 1, evidenceRequired: true };
  if (conclusion === "startup_failure") return { category: "runner_startup", confidence: 1, evidenceRequired: true };

  if (/test|ci|build|check|lint/.test(name)) return {
    category: "ci_failure",
    confidence: 0.55,
    evidenceRequired: true
  };

  return { category: "generic_ci_failure", confidence: 0.4, evidenceRequired: true };
}

function buildResource(workflow) {
  const repo = workflow?.repository?.full_name || workflow?.head_repository?.full_name;
  const id = workflow?.id;
  return repo && id ? `github://${repo}/actions/runs/${id}` : null;
}

function normalizeWorkflow(payload) {
  const w = payload?.workflow_run || {};
  const pullRequest = (Array.isArray(w.pull_requests) && w.pull_requests[0]) ||
    (Array.isArray(payload?.pull_requests) && payload.pull_requests[0]) || {};
  return {
    id: w.id || null,
    name: w.name || null,
    event: w.event || null,
    status: w.status || null,
    conclusion: w.conclusion || null,
    headBranch: w.head_branch || null,
    headSha: w.head_sha || pullRequest.head?.sha || null,
    baseSha: w.base?.sha || pullRequest.base?.sha || null,
    repository: w.repository?.full_name || w.head_repository?.full_name ||
      pullRequest.base?.repo?.full_name || null,
    pullRequestNumber: pullRequest.number || null,
    actor: w.actor?.login || null,
    htmlUrl: w.html_url || null
  };
}

function ingestWorkflowRun(payload, deliveryId) {
  const workflow = normalizeWorkflow(payload);
  if (!workflow.id || !workflow.repository) {
    const error = new Error("workflow_identity_missing");
    error.code = "INVALID_WORKFLOW_EVENT";
    throw error;
  }

  const eventKey = String(deliveryId || `workflow-run-${workflow.id}-${workflow.conclusion}`);
  const existing = readAll().find(x => x.type === "INGEST" && x.eventKey === eventKey);
  if (existing) return { duplicate: true, job: existing.job };

  const resource = buildResource(payload.workflow_run);
  const classification = classifyFailure(payload.workflow_run);
  const failed = failureConclusion(workflow.conclusion);

  const orchestratorJob = failed
    ? orchestrator.createJob({
        resource,
        workflowRunId: workflow.id,
        repository: workflow.repository,
        baseSha: workflow.baseSha,
        headSha: workflow.headSha,
        pullRequestNumber: workflow.pullRequestNumber,
        workflow_run: payload?.workflow_run,
        changedFiles: [],
        conclusion: workflow.conclusion
      })
    : null;

  const job = {
    id: `ac_${crypto.randomUUID()}`,
    state: failed ? "EVIDENCE_PENDING" : "OBSERVED",
    createdAt: now(),
    updatedAt: now(),
    eventKey,
    resource,
    workflow,
    classification,
    policy: failed
      ? policy.transition("CI_FAILED", "REPAIR_PROPOSED", {
          resource,
          files: [],
          diff: "",
          actor: "agent-control"
        })
      : null,
    diagnosis: {
      status: failed ? "pending" : "not_required",
      reproduction: false,
      causality: false,
      source: null
    },
    execution: {
      autonomousWrite: false,
      autonomousMerge: false,
      requiresSandbox: failed
    },
    orchestrator: orchestratorJob
  };

  append({ type: "INGEST", at: now(), eventKey, job });
  return { duplicate: false, job };
}

function listJobs(limit = 50) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return readAll().filter(x => x.type === "INGEST").map(x => x.job).slice(-n).reverse();
}

function getJob(id) {
  const records = readAll().filter(record => record.jobId === String(id) || record.job?.id === String(id));
  const first = records.find(record => record.type === "INGEST");
  if (!first) return null;
  let job = first.job;
  for (const record of records) {
    if (record.type === "STATE" && record.job) job = record.job;
  }
  return job;
}

function diagnose(job, evidence = {}) {
  if (!job) {
    const error = new Error("job_not_found");
    error.code = "JOB_NOT_FOUND";
    throw error;
  }
  const logs = String(evidence.logs || "");
  const patterns = [
    ["dependency", /npm ERR!|ERESOLVE|Could not resolve|peer dep/i],
    ["test", /FAIL(?:ED)?|AssertionError|test suite failed/i],
    ["syntax", /SyntaxError|parse error|unexpected token/i],
    ["timeout", /timeout|timed out|deadline exceeded/i],
    ["oom", /out of memory|heap out of memory|OOMKilled/i],
    ["auth", /401|403|unauthorized|forbidden|permission denied/i],
    ["network", /ECONNRESET|ETIMEDOUT|ENOTFOUND|network/i],
    ["docker", /docker.*failed|container.*exited|buildkit/i],
  ];
  const matches = patterns.filter(([, re]) => re.test(logs)).map(([name]) => name);
  const category = matches[0] || job.classification.category || "unknown";
  // Client-supplied booleans and source labels are claims, not trusted diagnosis.
  // No trusted diagnosis attestation verifier is wired into this path yet, so fail closed.
  const claimedReproduction = evidence.reproduction === true;
  const claimedCausality = evidence.causality === true;
  const reproduction = false;
  const causality = false;

  const updated = {
    ...job,
    updatedAt: now(),
    state: "EVIDENCE_PENDING",
    diagnosis: {
      status: "unverified",
      category,
      matches,
      reproduction,
      causality,
      source: "unverified-evidence",
      reason: "trusted_diagnosis_verifier_not_configured",
      untrustedClaims: {
        reproduction: claimedReproduction,
        causality: claimedCausality
      }
    }
  };

  let finalJob = updated;
  if (reproduction && causality && updated.orchestrator) {
    const state = updated.orchestrator.state === "QUEUED"
      ? orchestrator.nextState(updated.orchestrator, "DIAGNOSING", {
          evidence: updated.diagnosis.source,
          reproduction: true,
          causality: true
        })
      : updated.orchestrator;
    finalJob = {...updated, orchestrator: state};
  }

  append({ type: "DIAGNOSIS", at: now(), jobId: job.id, diagnosis: finalJob.diagnosis });
  append({ type: "STATE", at: now(), jobId: job.id, job: finalJob });
  return finalJob;
}

async function collectGithubEvidence(job, githubClient) {
  if (!job || !job.workflow || !job.workflow.repository || !job.workflow.id) {
    const error = new Error("GITHUB_WORKFLOW_IDENTITY_MISSING");
    error.code = "GITHUB_WORKFLOW_IDENTITY_MISSING";
    throw error;
  }
  if (!githubClient || typeof githubClient.collectFailureEvidence !== "function") {
    const error = new Error("GITHUB_EVIDENCE_CLIENT_MISSING");
    error.code = "GITHUB_EVIDENCE_CLIENT_MISSING";
    throw error;
  }
  const evidence = await githubClient.collectFailureEvidence(job.workflow.repository, job.workflow.id);
  const mergedLogs = (evidence.failedLogs || []).map(item => [
    "[job:" + item.jobId + "] " + (item.name || "unknown") + " [" + (item.conclusion || "unknown") + "]",
    item.content || "",
    item.error ? "[log_error:" + item.error + "]" : ""
  ].join("\n")).join("\n");
  return diagnose(job, {
    logs: mergedLogs,
    reproduction: false,
    causality: false,
    source: "github-actions",
    evidence: { runId: evidence.runId, repository: evidence.repository, jobs: evidence.jobs }
  });
}

function proposeRepair(job, proposal = {}) {
  if (!job) {
    const error = new Error("job_not_found");
    error.code = "JOB_NOT_FOUND";
    throw error;
  }
  if (!job.orchestrator) throw new Error("ORCHESTRATOR_JOB_MISSING");
  if (job.state !== "REPAIR_ELIGIBLE" ||
      job.diagnosis?.status !== "verified" ||
      job.diagnosis?.trusted !== true) {
    throw new Error("trusted_diagnosis_required");
  }
  const result = orchestrator.evaluateRepair(job.orchestrator, proposal);
  const updated = {...job, updatedAt: now(), orchestrator: result.job};
  append({ type: "STATE", at: now(), jobId: job.id, job: updated });
  return updated;
}

async function recordSandbox(job, result) {
  if (!job) throw new Error("job_not_found");
  if (!job.orchestrator) throw new Error("ORCHESTRATOR_JOB_MISSING");
  const state = await orchestrator.recordSandbox(job.orchestrator, result);
  const updated = {...job, updatedAt: now(), orchestrator: state};
  append({ type: "STATE", at: now(), jobId: job.id, job: updated });
  return updated;
}


async function ingestSandbox(job, options = {}) {
  if (!job) {
    const error = new Error("job_not_found");
    error.code = "JOB_NOT_FOUND";
    throw error;
  }
  if (!job.orchestrator) {
    const error = new Error("ORCHESTRATOR_JOB_MISSING");
    error.code = "ORCHESTRATOR_JOB_MISSING";
    throw error;
  }
  if (job.orchestrator.state !== "SANDBOX_REQUIRED") {
    const error = new Error("SANDBOX_INGEST_REQUIRES_SANDBOX_REQUIRED_STATE");
    error.code = "SANDBOX_INGEST_REQUIRES_SANDBOX_REQUIRED_STATE";
    throw error;
  }

  const evidence = await sandboxProof.ingestSandboxArtifact({
    runId: options.runId,
    expected: {
      repository: job.orchestrator.repository,
      baseSha: job.orchestrator.baseSha,
      headSha: job.orchestrator.headSha,
      pullRequestNumber: job.orchestrator.pullRequestNumber
    }
  });

  return recordSandbox(job, evidence);
}


async function ingestSandboxWorkflowRun(payload) {
  const rawWorkflow = payload?.workflow_run || {};

  if (rawWorkflow.name !== "SAMURAI NEXUS Trusted Sandbox") {
    return {ignored: true, reason: "not_trusted_nexus_sandbox_workflow"};
  }
  if (payload?.action && payload.action !== "completed") {
    return {ignored: true, reason: "trusted_workflow_run_not_completed"};
  }
  if (rawWorkflow.status !== "completed" || rawWorkflow.conclusion !== "success") {
    return {ignored: true, reason: "trusted_sandbox_run_not_successful"};
  }
  if (rawWorkflow.event !== "pull_request_target") {
    return {ignored: true, reason: "trusted_sandbox_event_mismatch"};
  }

  const pullRequests = Array.isArray(rawWorkflow.pull_requests)
    ? rawWorkflow.pull_requests
    : (Array.isArray(payload?.pull_requests) ? payload.pull_requests : []);
  if (pullRequests.length !== 1) {
    const error = new Error("SANDBOX_WEBHOOK_PULL_REQUEST_CONTEXT_INVALID");
    error.code = "SANDBOX_WEBHOOK_PULL_REQUEST_CONTEXT_INVALID";
    throw error;
  }
  const pullRequest = pullRequests[0] || {};
  const repository = rawWorkflow.repository?.full_name ||
    payload?.repository?.full_name ||
    pullRequest.base?.repo?.full_name ||
    null;
  const baseSha = pullRequest.base?.sha || rawWorkflow.base?.sha || null;
  const headSha = pullRequest.head?.sha || null;
  const pullRequestNumber = String(pullRequest.number || "");
  const runId = String(rawWorkflow.id || "");

  if (!/^[1-9][0-9]*$/.test(runId) ||
      !repository ||
      !/^[a-f0-9]{40}$/i.test(String(baseSha || "")) ||
      !/^[a-f0-9]{40}$/i.test(String(headSha || "")) ||
      !/^[1-9][0-9]*$/.test(pullRequestNumber)) {
    const error = new Error("SANDBOX_WEBHOOK_TRUSTED_CONTEXT_MISSING");
    error.code = "SANDBOX_WEBHOOK_TRUSTED_CONTEXT_MISSING";
    throw error;
  }

  const hookRepository = payload?.repository?.full_name;
  if (hookRepository && hookRepository !== repository) {
    const error = new Error("SANDBOX_WEBHOOK_REPOSITORY_MISMATCH");
    error.code = "SANDBOX_WEBHOOK_REPOSITORY_MISMATCH";
    throw error;
  }

  const jobIds = [...new Set(readAll()
    .filter(record => record.type === "INGEST" && record.job?.id)
    .map(record => record.job.id))];
  const candidates = jobIds
    .map(getJob)
    .filter(job =>
      job?.orchestrator?.state === "SANDBOX_REQUIRED" &&
      job.orchestrator.repository === repository &&
      String(job.orchestrator.baseSha || "").toLowerCase() === baseSha.toLowerCase() &&
      String(job.orchestrator.headSha || "").toLowerCase() === headSha.toLowerCase() &&
      (!job.orchestrator.pullRequestNumber ||
        String(job.orchestrator.pullRequestNumber) === pullRequestNumber)
    );

  if (candidates.length === 0) {
    return {ignored: true, reason: "no_matching_sandbox_required_job", runId};
  }
  if (candidates.length > 1) {
    const error = new Error("SANDBOX_WEBHOOK_JOB_MATCH_AMBIGUOUS");
    error.code = "SANDBOX_WEBHOOK_JOB_MATCH_AMBIGUOUS";
    throw error;
  }

  const job = await ingestSandbox(candidates[0], {runId});
  return {ignored: false, runId, job};
}
async function recordCI(job, result) {
  if (!job) throw new Error("job_not_found");
  if (!job.orchestrator) throw new Error("ORCHESTRATOR_JOB_MISSING");
  const state = await orchestrator.recordCI(job.orchestrator, result);
  const updated = {...job, updatedAt: now(), orchestrator: state};
  append({ type: "STATE", at: now(), jobId: job.id, job: updated });
  return updated;
}

function finalizeProof(job, options = {}) {
  if (!job) throw new Error("job_not_found");
  if (!job.orchestrator) throw new Error("ORCHESTRATOR_JOB_MISSING");
  const result = orchestrator.finalizeProof(job.orchestrator, options);
  const updated = {...job, updatedAt: now(), orchestrator: result.job};
  append({ type: "PROOF", at: now(), jobId: job.id, receipt: result.receipt });
  append({ type: "STATE", at: now(), jobId: job.id, job: updated });
  return {job: updated, receipt: result.receipt};
}

function health() {
  ensureStore();
  const jobs = listJobs(200);
  return {
    ok: true,
    service: "X10THINK Agent Control",
    queueFile: QUEUE_FILE,
    jobs: jobs.length,
    pendingEvidence: jobs.filter(x => x.state === "EVIDENCE_PENDING").length,
    repairEligible: jobs.filter(x => x.state === "REPAIR_ELIGIBLE").length,
    autonomousWrite: false,
    autonomousMerge: false
  };
}

module.exports = {
  verifyGithubSignature,
  ingestWorkflowRun,
  listJobs,
  getJob,
  diagnose,
  collectGithubEvidence,
  proposeRepair,
  recordSandbox,
  ingestSandbox,
  ingestSandboxWorkflowRun,
  recordCI,
  finalizeProof,
  health,
  classifyFailure
};
