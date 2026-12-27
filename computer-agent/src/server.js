"use strict";

const express = require("express");
const crypto = require("node:crypto");
const path = require("node:path");
const { chromium } = require("playwright");
const { validateTask } = require("./policy");
const { inspectAction, inspectResult, isAllowedHost } = require("./firewall");
const { createJobStore } = require("./job-store");
const { createExecutionJournal } = require("./execution-journal");
const { createAdmissionContext, createAttemptContext, verifyAdmissionContext } = require("./recovery-context");
const { createEvidenceTrustStore } = require("./evidence-trust-store");
const { evaluateRecovery } = require("./recovery-governor");
const { createRecoveryDecisionSigner } = require("./recovery-decision-attestation");
const { createOwnerAuthorizationStore } = require("./owner-authorization");
const { createLedgerFreshnessGuard } = require("./ledger-freshness-guard");
const { createCheckpointAuthorityClient } = require("./checkpoint-authority-client");
const { validateOperationHeaders, jobIdForOperation, assertSameOperation } = require("./x11-operation-protocol");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

const API_KEY = String(process.env.COMPUTER_AGENT_API_KEY || "");
const RECOVERY_OWNER_KEY = String(process.env.COMPUTER_AGENT_RECOVERY_OWNER_KEY || "");
const PORT = Number(process.env.PORT || 8790);
const HOST = "127.0.0.1";
const jobStore = createJobStore();
const executionJournal = createExecutionJournal();
const journalStartup = executionJournal.recoverySnapshot();
if (!journalStartup.ok) throw Object.assign(new Error("X11_EXECUTION_JOURNAL_INTEGRITY_FAILURE"), { code: "X11_EXECUTION_JOURNAL_INTEGRITY_FAILURE" });
jobStore.recoverInterrupted(journalStartup);
const jobControllers = new Map();

function readPemEnv(name) {
  return String(process.env[name] || "").replace(/\\n/g, "\n");
}

function createConfiguredRecoveryDecisionSigner() {
  const privateKeyPem = readPemEnv("COMPUTER_AGENT_RECOVERY_DECISION_PRIVATE_KEY");
  const keyId = String(process.env.COMPUTER_AGENT_RECOVERY_DECISION_KEY_ID || "");
  if (!privateKeyPem && !keyId) return null;
  if (!privateKeyPem || !keyId) {
    throw Object.assign(new Error("RECOVERY_DECISION_SIGNER_CONFIG_INCOMPLETE"), { code: "RECOVERY_DECISION_SIGNER_CONFIG_INCOMPLETE" });
  }
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== "ed25519") {
    throw Object.assign(new Error("RECOVERY_DECISION_SIGNER_KEY_INVALID"), { code: "RECOVERY_DECISION_SIGNER_KEY_INVALID" });
  }
  const publicKeyPem = crypto.createPublicKey(privateKey).export({ type: "spki", format: "pem" });
  return Object.freeze({
    keyId,
    publicKeyPem,
    signer: createRecoveryDecisionSigner({ privateKeyPem, keyId })
  });
}

function createConfiguredOwnerAuthorizationStore(recoverySignerConfig) {
  const publicKeyPem = readPemEnv("COMPUTER_AGENT_OWNER_PERMIT_PUBLIC_KEY");
  const keyId = String(process.env.COMPUTER_AGENT_OWNER_PERMIT_KEY_ID || "");
  const ledgerPath = String(process.env.COMPUTER_AGENT_OWNER_PERMIT_LEDGER || "");
  if (!publicKeyPem && !keyId && !ledgerPath) return null;
  if (!publicKeyPem || !keyId || !ledgerPath || !recoverySignerConfig) {
    throw Object.assign(new Error("OWNER_AUTHORIZATION_CONFIG_INCOMPLETE"), { code: "OWNER_AUTHORIZATION_CONFIG_INCOMPLETE" });
  }
  return createOwnerAuthorizationStore({
    publicKeyPem,
    keyId,
    ledgerPath,
    recoveryDecisionPublicKeyPem: recoverySignerConfig.publicKeyPem,
    recoveryDecisionKeyId: recoverySignerConfig.keyId
  });
}

function createConfiguredEvidenceTrustStore() {
  const rawRegistry = String(process.env.COMPUTER_AGENT_EVIDENCE_VERIFIER_REGISTRY || "");
  if (!rawRegistry) return null;
  let registry;
  try { registry = JSON.parse(rawRegistry); }
  catch { throw Object.assign(new Error("EVIDENCE_VERIFIER_REGISTRY_JSON_INVALID"), { code: "EVIDENCE_VERIFIER_REGISTRY_JSON_INVALID" }); }
  return createEvidenceTrustStore({
    registry,
    ledgerPath: process.env.COMPUTER_AGENT_EVIDENCE_LEDGER ||
      path.join(__dirname, "..", "data", "evidence-ledger.jsonl")
  });
}

const evidenceTrustStore = createConfiguredEvidenceTrustStore();
const recoveryDecisionSignerConfig = createConfiguredRecoveryDecisionSigner();
const ownerAuthorizationStore = createConfiguredOwnerAuthorizationStore(recoveryDecisionSignerConfig);

function createConfiguredLedgerFreshnessGuard() {
  const authorityUrl = String(process.env.COMPUTER_AGENT_CHECKPOINT_AUTHORITY_URL || "");
  const authorityId = String(process.env.COMPUTER_AGENT_CHECKPOINT_AUTHORITY_ID || "");
  const ledgerId = String(process.env.COMPUTER_AGENT_CHECKPOINT_LEDGER_ID || "");
  const rootPublicKeyPem = readPemEnv("COMPUTER_AGENT_CHECKPOINT_AUTHORITY_ROOT_PUBLIC_KEY");
  const minKeysetVersion = Number(process.env.COMPUTER_AGENT_CHECKPOINT_AUTHORITY_MIN_KEYSET_VERSION || 1);
  const authorityValues = [authorityUrl, authorityId, ledgerId, rootPublicKeyPem];
  const hasAuthorityConfig = authorityValues.some(Boolean);
  if (hasAuthorityConfig) {
    if (authorityValues.some(value => !value) || !evidenceTrustStore ||
        !Number.isSafeInteger(minKeysetVersion) || minKeysetVersion < 1) {
      throw Object.assign(new Error("CHECKPOINT_AUTHORITY_CONFIG_INCOMPLETE"), { code: "CHECKPOINT_AUTHORITY_CONFIG_INCOMPLETE" });
    }
    const authorityClient = createCheckpointAuthorityClient({
      baseUrl: authorityUrl, authorityId, ledgerId, rootPublicKeyPem, minKeysetVersion
    });
    return createLedgerFreshnessGuard({ trustStore: evidenceTrustStore, authorityClient });
  }
  const publicKeyPem = readPemEnv("COMPUTER_AGENT_EVIDENCE_CHECKPOINT_PUBLIC_KEY");
  const keyId = String(process.env.COMPUTER_AGENT_EVIDENCE_CHECKPOINT_KEY_ID || "");
  const checkpointJson = String(process.env.COMPUTER_AGENT_EVIDENCE_CHECKPOINT_JSON || "");
  if (!publicKeyPem && !keyId && !checkpointJson) return null;
  if (!publicKeyPem || !keyId || !checkpointJson || !evidenceTrustStore) {
    throw Object.assign(new Error("LEDGER_FRESHNESS_CONFIG_INCOMPLETE"), { code: "LEDGER_FRESHNESS_CONFIG_INCOMPLETE" });
  }
  return createLedgerFreshnessGuard({
    trustStore: evidenceTrustStore,
    checkpointPublicKeyPem: publicKeyPem,
    checkpointKeyId: keyId,
    checkpointJson
  });
}

const ledgerFreshnessGuard = createConfiguredLedgerFreshnessGuard();

async function assertLedgerFreshness(expectedDecisionHead) {
  if (ledgerFreshnessGuard && typeof ledgerFreshnessGuard.assertCurrentWithAuthority === "function") {
    return ledgerFreshnessGuard.assertCurrentWithAuthority(expectedDecisionHead);
  }
  return ledgerFreshnessGuard.assertCurrent(expectedDecisionHead);
}

function persistJob(job) {
  const current = jobStore.get(job.id);
  if (!current) throw Object.assign(new Error("JOB_NOT_FOUND"), { code: "JOB_NOT_FOUND" });
  if (current.version !== job.version) {
    if (["completed", "failed", "blocked", "cancelled", "outcome_unknown"].includes(current.status)) {
      Object.assign(job, current);
      return current;
    }
    if (current.status === "cancelling" && job.status !== "cancelled") {
      Object.assign(job, current, {
        status: "outcome_unknown",
        result: { error: "CANCELLATION_RACED_WITH_EXECUTION", automaticRetry: false },
        finishedAt: new Date().toISOString()
      });
    } else {
      job.version = current.version;
    }
  }
  Object.assign(job, jobStore.update(job));
  return job;
}

function auth(req, res, next) {
  const supplied = String(req.get("X-API-Key") || "");
  const a = Buffer.from(API_KEY), b = Buffer.from(supplied);
  if (!API_KEY || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
  }
  next();
}

function recoveryOwnerAuth(req, res, next) {
  if (!RECOVERY_OWNER_KEY) {
    return res.status(503).json({ ok: false, error: "RECOVERY_OWNER_AUTH_NOT_CONFIGURED" });
  }
  const supplied = String(req.get("X-Recovery-Owner-Key") || "");
  const a = Buffer.from(RECOVERY_OWNER_KEY), b = Buffer.from(supplied);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ ok: false, error: "RECOVERY_OWNER_UNAUTHORIZED" });
  }
  next();
}

app.get("/health", (_req, res) => res.json({
  ok: true,
  service: "SAMURAI Computer Agent",
  version: "0.5.0",
  storage: jobStore.health(),
  executionJournal: executionJournal.health(),
  recovery: { evidenceTrustConfigured: Boolean(evidenceTrustStore), decisionSignerConfigured: Boolean(recoveryDecisionSignerConfig), ownerAuthorizationConfigured: Boolean(ownerAuthorizationStore), checkpointAuthorityConfigured: Boolean(process.env.COMPUTER_AGENT_CHECKPOINT_AUTHORITY_URL), retryEnabled: false }
}));

app.post("/v1/jobs", auth, async (req, res) => {
  let task;
  let admissionContext;
  let operation;
  try {
    task = validateTask(req.body);
    admissionContext = createAdmissionContext(task);
    operation = validateOperationHeaders({
      operationId: req.get("X-Samurai-Operation-Id"),
      envelopeHash: req.get("X-Samurai-Envelope-Hash")
    }, task);
  } catch (error) {
    return res.status(400).json({ ok: false, error: error.code || error.message });
  }
  const id = operation ? jobIdForOperation(operation.operationId) : crypto.randomUUID();
  if (operation) {
    const existing = jobStore.get(id);
    if (existing) {
      try {
        assertSameOperation(existing, operation);
        return res.status(200).json({ ok: true, duplicate: true, job: existing });
      } catch (error) {
        return res.status(409).json({ ok: false, error: error.code || "X11_OPERATION_ID_CONFLICT" });
      }
    }
  }
  const job = {
    id,
    status: "queued",
    createdAt: admissionContext.admittedAt,
    admissionContext,
    ...(operation ? { operationId: operation.operationId, envelopeHash: operation.envelopeHash } : {}),
    result: null
  };
  const controller = new AbortController();
  try {
    Object.assign(job, jobStore.create(job));
    executionJournal.append({
      jobId: id,
      type: "JOB_ADMITTED",
      details: {
        admissionFingerprint: admissionContext.operationFingerprint,
        targetFingerprint: admissionContext.targetFingerprint,
        ...(operation ? { operationId: operation.operationId, envelopeHash: operation.envelopeHash } : {})
      }
    });
  } catch (error) {
    if (operation && error.code === "JOB_ID_INVALID_OR_DUPLICATE") {
      const existing = jobStore.get(id);
      if (existing) {
        try {
          assertSameOperation(existing, operation);
          return res.status(200).json({ ok: true, duplicate: true, job: existing });
        } catch (conflict) {
          return res.status(409).json({ ok: false, error: conflict.code || "X11_OPERATION_ID_CONFLICT" });
        }
      }
    }
    if (job.version) {
      try { Object.assign(job, jobStore.update({ ...job, status: "blocked", result: { error: "EXECUTION_JOURNAL_UNAVAILABLE" } })); } catch {}
    }
    return res.status(503).json({ ok: false, error: error.code || "JOB_ADMISSION_PERSIST_FAILED" });
  }
  jobControllers.set(id, controller);
  res.status(202).json({ ok: true, duplicate: false, job });
  runJob(job, task, controller.signal).catch(error => {
    if (controller.signal.aborted) {
      if (job.recoveryContext) {
        job.status = "outcome_unknown";
        job.result = {
          error: "JOB_CANCELLED_DURING_ATTEMPT",
          automaticRetry: false,
          recovery: "SIGNED_EXTERNAL_EVIDENCE_REQUIRED"
        };
      } else {
        job.status = "cancelled";
        job.result = { error: "JOB_CANCELLED_BEFORE_ATTEMPT" };
      }
    } else if (["PROMPT_INJECTION_SUSPECTED", "HIGH_IMPACT_ACTION_REQUIRES_OWNER",
      "SENSITIVE_FIELD_OWNER_ONLY", "NAVIGATION_OUTSIDE_ALLOWED_HOSTS"].includes(error.code)) {
      job.status = "blocked";
      job.result = { error: error.code, reason: error.message };
    } else if (job.recoveryContext) {
      job.status = "outcome_unknown";
      job.result = {
        error: error.code || "ATTEMPT_RUNTIME_OUTCOME_UNKNOWN",
        reason: error.message,
        automaticRetry: false,
        recovery: "SIGNED_EXTERNAL_EVIDENCE_REQUIRED"
      };
    } else {
      job.status = "failed";
      job.result = { error: error.code || error.message, reason: error.message };
    }
    job.finishedAt = new Date().toISOString();
    persistJob(job);
  }).finally(() => jobControllers.delete(id));
});

app.delete("/v1/jobs/:id", auth, (req, res) => {
  const job = jobStore.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "JOB_NOT_FOUND" });
  const controller = jobControllers.get(req.params.id);
  if (controller && !controller.signal.aborted &&
      !["completed", "failed", "blocked", "cancelled"].includes(job.status)) {
    controller.abort();
    job.status = "cancelling";
    persistJob(job);
    return res.status(202).json({ ok: true, job });
  }
  return res.json({ ok: true, job });
});

app.get("/v1/jobs/:id", auth, (req, res) => {
  const job = jobStore.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "JOB_NOT_FOUND" });
  res.json({ ok: true, job });
});

app.get("/v1/operations/:operationId", auth, (req, res) => {
  let id;
  try { id = jobIdForOperation(req.params.operationId); }
  catch (error) { return res.status(400).json({ ok: false, error: error.code || "X11_OPERATION_ID_INVALID" }); }
  const job = jobStore.get(id);
  if (!job || job.operationId !== req.params.operationId) {
    return res.status(404).json({ ok: false, error: "X11_OPERATION_NOT_FOUND" });
  }
  return res.json({
    ok: true,
    operation: {
      operationId: job.operationId,
      envelopeHash: job.envelopeHash,
      jobId: job.id,
      status: job.status,
      version: job.version,
      result: job.result
    }
  });
});

/**
 * Owner-authenticated, decision-only reconciliation endpoint.
 * The request supplies signed envelopes only; verifier registry and ledger
 * location are loaded from process configuration, never from request data.
 */
app.get("/v1/recovery/evidence-ledger-head", recoveryOwnerAuth, (req, res) => {
  if (!evidenceTrustStore) {
    return res.status(503).json({ ok: false, error: "RECOVERY_TRUST_STORE_NOT_CONFIGURED" });
  }
  try {
    const head = evidenceTrustStore.inspect();
    return res.json({
      ok: true,
      schema: head.schema,
      sequence: head.headSequence,
      headHash: head.headHash,
      checkpointRequired: true,
      note: "Sign this exact head with the offline checkpoint key, then update the pinned checkpoint configuration before owner permit consumption."
    });
  } catch (error) {
    return res.status(503).json({ ok: false, error: error.code || "EVIDENCE_LEDGER_UNAVAILABLE" });
  }
});

app.post("/v1/jobs/:id/reconcile", recoveryOwnerAuth, async (req, res) => {
  if (!evidenceTrustStore) {
    return res.status(503).json({ ok: false, error: "RECOVERY_TRUST_STORE_NOT_CONFIGURED" });
  }
  if (!recoveryDecisionSignerConfig) {
    return res.status(503).json({ ok: false, error: "RECOVERY_DECISION_SIGNER_NOT_CONFIGURED" });
  }
  if (!ledgerFreshnessGuard) {
    return res.status(503).json({ ok: false, error: "EVIDENCE_CHECKPOINT_NOT_CONFIGURED" });
  }
  try { await assertLedgerFreshness(); }
  catch (error) { return res.status(503).json({ ok: false, error: error.code || "EVIDENCE_CHECKPOINT_INVALID" }); }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, "envelopes") ||
      !Array.isArray(req.body.envelopes)) {
    return res.status(400).json({ ok: false, error: "RECOVERY_REQUEST_SCHEMA_INVALID" });
  }
  const job = jobStore.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "JOB_NOT_FOUND" });
  let decision;
  try {
    decision = evaluateRecovery({
      job,
      envelopes: req.body.envelopes,
      trustStore: evidenceTrustStore,
      decisionSigner: recoveryDecisionSignerConfig.signer
    });
  } catch (error) {
    const status = error.code === "RECOVERY_CONTEXT_MISSING" ||
      error.code === "RECOVERY_JOB_NOT_OUTCOME_UNKNOWN" ? 409 :
      error.code && error.code.startsWith("EVIDENCE_LEDGER") ? 503 : 422;
    return res.status(status).json({ ok: false, error: error.code || "RECOVERY_EVALUATION_FAILED" });
  }

  try {
    const history = Array.isArray(job.recoveryDecisions) ? job.recoveryDecisions : [];
    const updated = jobStore.update({
      ...job,
      recoveryDecisions: [...history, decision].slice(-20),
      recoveryEvaluatedAt: new Date().toISOString()
    }, { expectedVersion: job.version });
    return res.json({
      ok: true,
      decision,
      job: {
        id: updated.id,
        status: updated.status,
        version: updated.version,
        recoveryDecisions: updated.recoveryDecisions
      }
    });
  } catch (error) {
    const status = error.code === "JOB_VERSION_CONFLICT" ? 409 : 503;
    return res.status(status).json({ ok: false, error: error.code || "RECOVERY_DECISION_PERSIST_FAILED" });
  }
});

/**
 * Consumes a signed owner permit against the latest persisted P0.5 attestation.
 * This endpoint records authorization evidence only; it never dispatches work.
 */
app.post("/v1/jobs/:id/owner-authorization", recoveryOwnerAuth, async (req, res) => {
  if (!ownerAuthorizationStore) {
    return res.status(503).json({ ok: false, error: "OWNER_AUTHORIZATION_NOT_CONFIGURED" });
  }
  if (!ledgerFreshnessGuard) {
    return res.status(503).json({ ok: false, error: "EVIDENCE_CHECKPOINT_NOT_CONFIGURED" });
  }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, "permit")) {
    return res.status(400).json({ ok: false, error: "OWNER_PERMIT_REQUEST_SCHEMA_INVALID" });
  }
  const job = jobStore.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "JOB_NOT_FOUND" });
  const history = Array.isArray(job.recoveryDecisions) ? job.recoveryDecisions : [];
  const latest = [...history].reverse().find(item => item && item.attestation);
  if (!latest) {
    return res.status(409).json({ ok: false, error: "SIGNED_RECOVERY_DECISION_REQUIRED" });
  }
  let liveLedgerHead;
  try {
    liveLedgerHead = await assertLedgerFreshness(latest.ledgerHead);
  } catch (error) {
    const unavailable = error.code && (error.code.includes("UNAVAILABLE") || error.code.includes("HTTP_ERROR") || error.code.includes("RESPONSE_INVALID"));
    return res.status(unavailable ? 503 : 409).json({ ok: false, error: error.code || "EVIDENCE_CHECKPOINT_INVALID" });
  }
  try {
    const receipt = ownerAuthorizationStore.consume({
      job,
      decisionAttestation: latest.attestation,
      permit: req.body.permit,
      expectedLedgerHead: { sequence: liveLedgerHead.sequence, hash: liveLedgerHead.headHash }
    });
    return res.json({ ok: true, receipt });
  } catch (error) {
    const status = error.code === "OWNER_PERMIT_JOB_STATE_INVALID" ? 409 :
      error.code && (error.code.includes("LEDGER") || error.code.includes("LOCK")) ? 503 : 422;
    return res.status(status).json({ ok: false, error: error.code || "OWNER_PERMIT_REJECTED" });
  }
});

function gateError(decision) {
  const error = new Error(decision.reason || decision.code);
  error.code = decision.code;
  return error;
}

function recordDispatchIntent(jobId, action, target, step = null) {
  const operationId = crypto.randomUUID();
  executionJournal.append({
    jobId,
    type: "DISPATCH_INTENT_RECORDED",
    details: {
      operationId,
      action,
      step,
      targetDigest: crypto.createHash("sha256").update(String(target)).digest("hex")
    }
  });
  return operationId;
}

function recordActionResult(jobId, operationId, action, step = null) {
  executionJournal.append({
    jobId,
    type: "ACTION_RESULT_RECORDED",
    details: { operationId, action, step, outcome: "returned" }
  });
}


async function runJob(job, task, signal = null, testRuntime = null) {
  if (testRuntime && process.env.NODE_ENV !== "test") {
    throw Object.assign(new Error("TEST_RUNTIME_DISABLED"), { code: "TEST_RUNTIME_DISABLED" });
  }
  const browserLauncher = testRuntime?.chromium || chromium;
  const hostValidator = testRuntime?.isAllowedHost || isAllowedHost;
  const onBoundary = testRuntime?.onBoundary || (() => {});
  const launchOptions = { headless: true, ...(testRuntime?.launchOptions || {}) };
  const contextOptions = {
    acceptDownloads: false,
    serviceWorkers: "block",
    ...(testRuntime?.contextOptions || {})
  };
  if (!job.admissionContext) {
    throw Object.assign(new Error("RECOVERY_ADMISSION_CONTEXT_REQUIRED"), { code: "RECOVERY_ADMISSION_CONTEXT_REQUIRED" });
  }
  verifyAdmissionContext(task, job.admissionContext);
  job.status = "running";
  job.recoveryContext = createAttemptContext(job.admissionContext);
  // The attempt context is durably stored before browser launch or any network request.
  persistJob(job);
  executionJournal.append({ jobId: job.id, type: "ATTEMPT_STARTED", details: { operationFingerprint: job.recoveryContext.operationFingerprint, targetFingerprint: job.recoveryContext.targetFingerprint } });
  await onBoundary("attempt_started", { jobId: job.id });

  const browser = await browserLauncher.launch(launchOptions);
  const abortBrowser = () => { browser.close().catch(() => {}); };
  if (signal?.aborted) abortBrowser();
  else signal?.addEventListener("abort", abortBrowser, { once: true });
  let context;
  try {
    if (signal?.aborted) throw new Error("JOB_CANCELLED");
    context = await browser.newContext(contextOptions);
    // Check every browser request, including redirects, navigations and subresources.
    // Production still requires network-level egress isolation to close DNS-rebinding
    // and non-HTTP browser-channel gaps.
    await context.route("**/*", async route => {
      const allowed = await hostValidator(route.request().url(), task.allowedHosts);
      if (!allowed) return route.abort("blockedbyclient");
      return route.continue();
    });
    const page = await context.newPage();
    const journal = [];
    const initialNavigationId = recordDispatchIntent(job.id, "navigate", task.url);
    await onBoundary("dispatch_intent_persisted", { jobId: job.id, operationId: initialNavigationId, action: "navigate" });
    await page.goto(task.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await onBoundary("browser_action_returned", { jobId: job.id, operationId: initialNavigationId, action: "navigate" });
    recordActionResult(job.id, initialNavigationId, "navigate");
    await onBoundary("action_result_persisted", { jobId: job.id, operationId: initialNavigationId, action: "navigate" });
    const initialUrl = inspectResult(page.url());
    if (!initialUrl.allowed) throw gateError(initialUrl);
    journal.push({ action: "navigate", url: initialUrl.value, at: new Date().toISOString() });
    for (const step of task.steps) {
      if (step.action === "navigate") {
        const next = new URL(step.value, page.url());
        if (!(await isAllowedHost(next.toString(), task.allowedHosts))) throw new Error("NAVIGATION_OUTSIDE_ALLOWED_HOSTS");
        const operationId = recordDispatchIntent(job.id, "navigate", next.toString(), task.steps.indexOf(step));
        await page.goto(next.toString(), { waitUntil: "domcontentloaded", timeout: 30000 });
        recordActionResult(job.id, operationId, "navigate", task.steps.indexOf(step));
      } else {
        const locator = page.locator(step.target).first();
        const element = await locator.evaluate(el => ({
          text: (el.innerText || el.textContent || "").slice(0, 1000),
          label: el.getAttribute("aria-label") || "",
          title: el.getAttribute("title") || "",
          href: el.getAttribute("href") || "",
          name: el.getAttribute("name") || "",
          type: el.getAttribute("type") || ""
        }));
        const decision = inspectAction({ action: step.action, target: step.target, element, taskIntent: task.intent });
        if (!decision.allowed) throw gateError(decision);
        if (step.action === "fill") {
          const operationId = recordDispatchIntent(job.id, "fill", step.target, task.steps.indexOf(step));
          await locator.fill(String(step.value ?? ""));
          recordActionResult(job.id, operationId, "fill", task.steps.indexOf(step));
        } else if (step.action === "click") {
          const operationId = recordDispatchIntent(job.id, "click", step.target, task.steps.indexOf(step));
          await locator.click({ timeout: 10000 });
          recordActionResult(job.id, operationId, "click", task.steps.indexOf(step));
        } else if (step.action === "read") {
          const raw = await locator.innerText({ timeout: 10000 });
          const result = inspectResult(raw);
          if (!result.allowed) throw gateError(result);
          journal.push({
            action: "read", target: step.target, value: result.value,
            redactions: result.redactions, at: new Date().toISOString()
          });
        }
      }
      journal.push({ action: step.action, target: step.target || null, at: new Date().toISOString() });
    }
    const safeUrl = inspectResult(page.url());
    const safeTitle = inspectResult(await page.title());
    if (!safeUrl.allowed) throw gateError(safeUrl);
    if (!safeTitle.allowed) throw gateError(safeTitle);
    job.status = "completed";
    job.result = { finalUrl: safeUrl.value, title: safeTitle.value, journal };
    job.finishedAt = new Date().toISOString();
    persistJob(job);
    executionJournal.append({ jobId: job.id, type: "JOB_COMPLETED", details: { finalUrlDigest: crypto.createHash("sha256").update(safeUrl.value).digest("hex") } });
    await context.close();
  } finally {
    signal?.removeEventListener("abort", abortBrowser);
    if (context) await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  if (!API_KEY && process.env.NODE_ENV === "production") throw new Error("COMPUTER_AGENT_API_KEY_REQUIRED");
  app.listen(PORT, HOST, () => console.log(JSON.stringify({
    event: "computer_agent_listening",
    host: HOST,
    port: PORT,
    recoveryTrustConfigured: Boolean(evidenceTrustStore)
  })));
}

module.exports = {
  app,
  validateTask,
  runJob,
  jobStore,
  executionJournal,
  createAdmissionContext,
  createAttemptContext,
  verifyAdmissionContext
};
