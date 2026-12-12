"use strict";
require("dotenv").config();
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const cors = require("cors");
const { scoreLead } = require("./lead-engine");
const { generateReply, checkOpenAI } = require("./openai");
const { sendBusinessMessage } = require("./business-bot");
const telegramCamera = require("./telegram-camera");
const { saveLead, updateLead, listLeads, listAllLeads, stats, reconcileDeliveryEvents } = require("./store");
const { TelegramDeliveryStore } = require("./telegram-delivery-store");
const { startDeliveryLeaseHeartbeat } = require("./telegram-delivery-heartbeat");
const { createRateLimiter } = require("./rate-limit");
const dualAI = require("./dual-ai/engine");
const agentControl = require("./agent-control");
const agentControlGithub = require("./agent-control-github");

const app = express();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const deliveryStore = new TelegramDeliveryStore({
  dbPath: path.join(DATA_DIR, "telegram-delivery.sqlite"),
  leaseMs: Math.max(5_000, Number(process.env.TELEGRAM_DELIVERY_LEASE_MS || 30_000))
});
let legacyImported = 0;
try {
  legacyImported = deliveryStore.importLegacy(listAllLeads());
} catch (error) {
  console.error(JSON.stringify({
    event: "telegram_delivery_legacy_import_failed",
    error: error.message
  }));
}
const recoveredDelivery = deliveryStore.recoverExpired();
let projectionRecovery = { reconciled: 0, created: 0, changed: 0, missing: 0 };
try {
  projectionRecovery = reconcileDeliveryEvents(deliveryStore.listAll());
} catch (error) {
  console.error(JSON.stringify({
    event: "telegram_delivery_projection_startup_failed",
    error: error.message
  }));
}

const projectionReconcileTimer = setInterval(() => {
  try {
    const recovered = deliveryStore.recoverExpired();
    const result = reconcileDeliveryEvents(deliveryStore.listAll());
    if (result.changed > 0 || recovered.processingFailed > 0 || recovered.sendsQuarantined > 0) {
      console.log(JSON.stringify({ event: "telegram_delivery_projection_reconciled", ...recovered, ...result }));
    }
  } catch (error) {
    console.error(JSON.stringify({
      event: "telegram_delivery_projection_reconcile_failed",
      error: error.message
    }));
  }
}, 15_000);
projectionReconcileTimer.unref?.();
if (legacyImported || recoveredDelivery.processingFailed || recoveredDelivery.sendsQuarantined || projectionRecovery.changed) {
  console.log(JSON.stringify({
    event: "telegram_delivery_store_initialized",
    legacyImported,
    ...recoveredDelivery,
    projectionRecovery
  }));
}
function tryReconcileDeliveryProjection({ eventKey, phase } = {}) {
  try {
    return reconcileDeliveryEvents(deliveryStore.listAll());
  } catch (error) {
    console.error(JSON.stringify({
      event: "telegram_delivery_projection_write_failed",
      eventKey,
      phase,
      error: error.message
    }));
    return null;
  }
}

const PORT = Number(process.env.PORT || 8787);
const API_KEY = String(process.env.CORE_API_KEY || "").trim();
const WEBHOOK_SECRET = String(process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
const MAX_MESSAGE_CHARS = Math.max(100, Math.min(Number(process.env.MAX_MESSAGE_CHARS || 4000), 10000));
const CORS_ORIGIN = String(process.env.CORS_ORIGIN || "").trim();
const REQUEST_TIMEOUT_MS = Math.max(5000, Number(process.env.REQUEST_TIMEOUT_MS || 30000));
const LEAD_RATE_LIMIT_WINDOW_MS = Math.max(1000, Number(process.env.LEAD_RATE_LIMIT_WINDOW_MS || 60000));
const LEAD_RATE_LIMIT_MAX = Math.max(1, Number(process.env.LEAD_RATE_LIMIT_MAX || 20));


if (process.env.NODE_ENV === "production") {
  const missing = [];
  if (!API_KEY) missing.push("CORE_API_KEY");
  if (!WEBHOOK_SECRET) missing.push("TELEGRAM_WEBHOOK_SECRET");
  if (missing.length) throw new Error("Production startup blocked: missing " + missing.join(", "));
}

app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
app.use(cors(CORS_ORIGIN ? { origin: CORS_ORIGIN } : { origin: false }));
app.use(express.json({ limit: "16mb", verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));

function errorBody(code, message, requestId) {
  return { ok: false, error: { code, message, requestId } };
}

function safeEqual(expected, actual) {
  const a = Buffer.from(String(expected || ""));
  const b = Buffer.from(String(actual || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function requireApiKey(req, res, next) {
  if (!API_KEY) return res.status(503).json(errorBody("AUTH_NOT_CONFIGURED", "API authentication is not configured", req.requestId));
  if (safeEqual(API_KEY, req.get("X-API-Key"))) return next();
  return res.status(401).json(errorBody("UNAUTHORIZED", "Unauthorized", req.requestId));
}
function telegramUser() { return require("./telegram"); }
function requireWebhookSecret(req, res, next) {
  if (!WEBHOOK_SECRET) return res.status(503).json(errorBody("WEBHOOK_AUTH_NOT_CONFIGURED", "Webhook authentication is not configured", req.requestId));
  if (safeEqual(WEBHOOK_SECRET, req.get("X-Telegram-Bot-Api-Secret-Token"))) return next();
  return res.status(401).json(errorBody("UNAUTHORIZED_WEBHOOK", "Unauthorized webhook", req.requestId));
}
function requestId(req, res, next) {
  const id = crypto.randomUUID();
  req.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
}

app.use(requestId);
app.use((req, res, next) => {
  const timer = setTimeout(() => {
    if (!res.headersSent) res.status(503).json(errorBody("REQUEST_TIMEOUT", "Request timed out", req.requestId));
  }, REQUEST_TIMEOUT_MS);
  res.on("finish", () => clearTimeout(timer));
  next();
});

const leadRateLimit = createRateLimiter({ windowMs: LEAD_RATE_LIMIT_WINDOW_MS, max: LEAD_RATE_LIMIT_MAX });
const dualRateLimit = createRateLimiter({ windowMs: Math.max(1000, Number(process.env.DUAL_AI_RATE_LIMIT_WINDOW_MS || 60000)), max: Math.max(1, Number(process.env.DUAL_AI_RATE_LIMIT_MAX || 10)) });
app.use("/dual-ai", express.static(path.join(__dirname, "dual-ai", "public"), { index: "index.html" }));

app.get("/health", (_req, res) => res.json({ ok: true, service: "SamuraiOS Core", version: "2.7.0" }));
app.get("/ready", (req, res) => {
  try {
    const current = stats();
    const ready = Boolean(API_KEY && WEBHOOK_SECRET && current && Number.isFinite(current.total));
    return res.status(ready ? 200 : 503).json({ ok: ready, service: "SamuraiOS Core", ready, requestId: req.requestId });
  } catch (_error) {
    return res.status(503).json(errorBody("NOT_READY", "Service is not ready", req.requestId));
  }
});
app.get("/health/openai", requireApiKey, async (req, res) => {
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ ...errorBody("OPENAI_NOT_CONFIGURED", "OpenAI is not configured", req.requestId), configured: false });
  try {
    await checkOpenAI();
    return res.json({ ok: true, service: "openai", configured: true, requestId: req.requestId });
  } catch (error) {
    console.error(JSON.stringify({ event: "openai_health_failed", requestId: req.requestId, error: error.message }));
    return res.status(503).json(errorBody("OPENAI_UNAVAILABLE", "OpenAI service is unavailable", req.requestId));
  }
});
app.get("/api/leads", requireApiKey, (req, res) => res.json({ ok: true, leads: listLeads(req.query.limit), requestId: req.requestId }));
app.get("/api/stats", requireApiKey, (req, res) => res.json({ ok: true, stats: stats(), requestId: req.requestId }));

app.get("/api/agent-control/health", requireApiKey, (_req, res) => res.json(agentControl.health()));
app.get("/api/agent-control/jobs", requireApiKey, (req, res) => {
  return res.json({ ok: true, jobs: agentControl.listJobs(req.query.limit), requestId: req.requestId });
});
app.get("/api/agent-control/jobs/:id", requireApiKey, (req, res) => {
  const job = agentControl.getJob(req.params.id);
  if (!job) return res.status(404).json(errorBody("AGENT_JOB_NOT_FOUND", "Agent-control job not found", req.requestId));
  return res.json({ ok: true, job, requestId: req.requestId });
});

app.post("/api/agent-control/jobs/:id/evidence", requireApiKey, async (req, res) => {
  try {
    const job = agentControl.getJob(req.params.id);
    if (!job) return res.status(404).json(errorBody("AGENT_JOB_NOT_FOUND", "Agent-control job not found", req.requestId));
    const updated = await agentControl.collectGithubEvidence(job, agentControlGithub);
    return res.json({ ok: true, job: updated, repairEligible: updated.state === "REPAIR_ELIGIBLE", requestId: req.requestId });
  } catch (error) {
    const status = error.code === "GITHUB_WORKFLOW_IDENTITY_MISSING" ? 409 : 502;
    return res.status(status).json(errorBody(error.code || "AGENT_EVIDENCE_COLLECTION_FAILED", error.message, req.requestId));
  }
});

function agentJobAction(action, req, res) {
  try {
    const job = agentControl.getJob(req.params.id);
    if (!job) return res.status(404).json(errorBody("AGENT_JOB_NOT_FOUND", "Agent-control job not found", req.requestId));
    const updated = action(job, req.body || {});
    return res.json({ ok: true, job: updated, requestId: req.requestId });
  } catch (error) {
    const status = error.code === "JOB_NOT_FOUND" ? 404 : 400;
    return res.status(status).json(errorBody(error.code || "AGENT_JOB_ACTION_FAILED", error.message, req.requestId));
  }
}
app.post("/api/agent-control/jobs/:id/propose", requireApiKey, (req, res) => agentJobAction(agentControl.proposeRepair, req, res));
app.post("/api/agent-control/jobs/:id/sandbox", requireApiKey, (req, res) => agentJobAction(agentControl.recordSandbox, req, res));
app.post("/api/agent-control/jobs/:id/ci", requireApiKey, (req, res) => agentJobAction(agentControl.recordCI, req, res));
app.post("/api/agent-control/jobs/:id/proof", requireApiKey, (req, res) => {
  try {
    const job = agentControl.getJob(req.params.id);
    if (!job) return res.status(404).json(errorBody("AGENT_JOB_NOT_FOUND", "Agent-control job not found", req.requestId));
    const result = agentControl.finalizeProof(job, req.body || {});
    return res.json({ ok: true, job: result.job, receipt: result.receipt, requestId: req.requestId });
  } catch (error) {
    const status = error.code === "JOB_NOT_FOUND" ? 404 : 400;
    return res.status(status).json(errorBody(error.code || "AGENT_PROOF_FAILED", error.message, req.requestId));
  }
});
app.post("/api/agent-control/jobs/:id/diagnose", requireApiKey, (req, res) => {
  try {
    const job = agentControl.diagnose(agentControl.getJob(req.params.id), req.body || {});
    return res.json({ ok: true, job, requestId: req.requestId });
  } catch (error) {
    const status = error.code === "JOB_NOT_FOUND" ? 404 : 400;
    return res.status(status).json(errorBody(error.code || "AGENT_DIAGNOSIS_FAILED", error.message, req.requestId));
  }
});

app.post("/api/agent-control/github/webhook", (req, res) => {
  const secret = String(process.env.AGENT_CONTROL_WEBHOOK_SECRET || process.env.GITHUB_WEBHOOK_SECRET || "").trim();
  const signature = req.get("X-Hub-Signature-256");
  if (!secret) return res.status(503).json(errorBody("AGENT_CONTROL_WEBHOOK_NOT_CONFIGURED", "Agent-control webhook secret is not configured", req.requestId));
  if (!agentControl.verifyGithubSignature(req.rawBody || Buffer.from(""), signature, secret)) {
    return res.status(401).json(errorBody("INVALID_GITHUB_SIGNATURE", "Invalid GitHub webhook signature", req.requestId));
  }
  const event = req.get("X-GitHub-Event");
  if (event !== "workflow_run") return res.status(202).json({ ok: true, ignored: true, event, requestId: req.requestId });
  try {
    const result = agentControl.ingestWorkflowRun(req.body || {}, req.get("X-GitHub-Delivery"));
    return res.status(result.duplicate ? 200 : 202).json({ ok: true, ...result, requestId: req.requestId });
  } catch (error) {
    return res.status(400).json(errorBody(error.code || "AGENT_WEBHOOK_REJECTED", error.message, req.requestId));
  }
});

app.get("/api/dual-ai/config", requireApiKey, (req, res) => res.json({ ok: true, config: dualAI.config(), requestId: req.requestId }));
app.get("/api/dual-ai/sessions", requireApiKey, (req, res) => res.json({ ok: true, sessions: dualAI.list(), requestId: req.requestId }));
app.get("/api/dual-ai/session/:id", requireApiKey, (req, res) => {
  const session = dualAI.get(req.params.id);
  if (!session) return res.status(404).json(errorBody("SESSION_NOT_FOUND", "Session not found", req.requestId));
  return res.json({ ok: true, session, requestId: req.requestId });
});
app.post("/api/dual-ai/session", requireApiKey, dualRateLimit, (req, res) => {
  try {
    const session = dualAI.create(req.body || {});
    return res.status(201).json({ ok: true, session, requestId: req.requestId });
  } catch (error) {
    const status = ["TASK_REQUIRED", "TASK_TOO_LONG"].includes(error.code) ? 400 : 500;
    return res.status(status).json(errorBody(error.code || "DUAL_AI_CREATE_FAILED", status === 500 ? "Internal server error" : error.message, req.requestId));
  }
});
app.post("/api/dual-ai/turn", requireApiKey, dualRateLimit, async (req, res) => {
  try {
    const session = await dualAI.next(String(req.body?.id || ""));
    return res.json({ ok: true, session, requestId: req.requestId });
  } catch (error) {
    const status = error.code === "SESSION_NOT_FOUND" ? 404 : error.code === "SESSION_NOT_RUNNING" ? 409 : 500;
    console.error(JSON.stringify({ event: "dual_ai_turn_failed", requestId: req.requestId, code: error.code || "INTERNAL_ERROR" }));
    return res.status(status).json(errorBody(error.code || "DUAL_AI_TURN_FAILED", status === 500 ? "Dual AI turn failed" : error.message, req.requestId));
  }
});
app.post("/api/dual-ai/stop", requireApiKey, (req, res) => {
  try {
    const session = dualAI.stop(String(req.body?.id || ""));
    return res.json({ ok: true, session, requestId: req.requestId });
  } catch (error) {
    const status = error.code === "SESSION_NOT_FOUND" ? 404 : error.code === "SESSION_NOT_RUNNING" ? 409 : 500;
    console.error(JSON.stringify({ event: "dual_ai_stop_failed", requestId: req.requestId, code: error.code || "INTERNAL_ERROR" }));
    return res.status(status).json(errorBody(error.code || "DUAL_AI_STOP_FAILED", status === 500 ? "Dual AI stop failed" : error.message, req.requestId));
  }
});
app.get("/api/dual-ai/export/:id", requireApiKey, (req, res) => {
  try {
    const json = dualAI.exportData(req.params.id);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=" + JSON.stringify("dual-ai-" + req.params.id + ".json"));
    return res.send(json);
  } catch (error) {
    return res.status(404).json(errorBody("SESSION_NOT_FOUND", "Session not found", req.requestId));
  }
});

async function analyze(message, business, { signal } = {}) {
  const text = String(message || "").trim();
  if (!text) {
    const error = new Error("message обязателен");
    error.code = "INVALID_MESSAGE";
    throw error;
  }
  if (text.length > MAX_MESSAGE_CHARS) {
    const error = new Error("message слишком длинный (максимум " + MAX_MESSAGE_CHARS + " символов)");
    error.code = "MESSAGE_TOO_LONG";
    throw error;
  }
  const lead = scoreLead(text);
  const reply = process.env.OPENAI_API_KEY
    ? await generateReply({ business: business || process.env.BUSINESS_NAME, customerMessage: text, lead, signal })
    : null;
  return { lead, reply };
}

app.post("/api/lead/analyze", requireApiKey, leadRateLimit, async (req, res) => {
  try {
    const { message, business } = req.body || {};
    const result = await analyze(message, business);
    const saved = saveLead({ source: "api", message: String(message).trim(), ...result.lead, reply: result.reply });
    res.json({ ok: true, ...result, saved, requestId: req.requestId });
  } catch (error) {
    console.error(JSON.stringify({ event: "lead_analyze_failed", requestId: req.requestId, code: error.code || "INTERNAL_ERROR", error: error.message }));
    const upstream = /authentication|rate limit|temporarily unavailable|timed out/i.test(error.message);
    const status = error.code === "INVALID_MESSAGE" || error.code === "MESSAGE_TOO_LONG" ? 400 : upstream ? 503 : 500;
    const code = error.code || (upstream ? "UPSTREAM_UNAVAILABLE" : "INTERNAL_ERROR");
    const message = status === 500 ? "Internal server error" : status === 503 ? "Upstream service unavailable" : error.message;
    res.status(status).json(errorBody(code, message, req.requestId));
  }
});

app.get("/api/telegram/delivery/unknown", requireApiKey, (req, res) => {
  const events = deliveryStore.listUnknown(req.query.limit).map(item => ({
    eventKey: item.event_key,
    leadId: item.lead_id,
    state: item.state,
    error: item.error,
    updatedAt: item.updated_at
  }));
  return res.json({ ok: true, events, count: events.length, requestId: req.requestId });
});
app.get("/api/telegram/me", requireApiKey, async (req, res) => {
  try {
    const result = await telegramCamera.getMe();
    return res.json({ ok: true, telegram: result, requestId: req.requestId });
  } catch (error) {
    return res.status(503).json(errorBody(error.code || "TELEGRAM_UNAVAILABLE", "Telegram unavailable", req.requestId));
  }
});
app.get("/api/telegram/dialogs", requireApiKey, async (req, res) => {
  try {
    const result = await telegramUser().getDialogs(req.query.limit);
    return res.json({ ok: true, dialogs: result, requestId: req.requestId });
  } catch (error) {
    return res.status(503).json(errorBody(error.code || "TELEGRAM_USER_UNAVAILABLE", "Telegram user session unavailable", req.requestId));
  }
});
app.get("/api/telegram/messages", requireApiKey, async (req, res) => {
  try {
    const chatId = String(req.query.chatId || "").trim();
    if (!chatId) return res.status(400).json(errorBody("INVALID_CHAT_ID", "chatId is required", req.requestId));
    const result = await telegramUser().getMessages(chatId, req.query.limit);
    return res.json({ ok: true, messages: result, requestId: req.requestId });
  } catch (error) {
    return res.status(503).json(errorBody(error.code || "TELEGRAM_USER_UNAVAILABLE", "Telegram user session unavailable", req.requestId));
  }
});
app.post("/api/telegram/send", requireApiKey, async (req, res) => {
  try {
    const chatId = String(req.body?.chatId || "").trim();
    const message = String(req.body?.message || "").trim();
    if (!chatId || !message) return res.status(400).json(errorBody("INVALID_TELEGRAM_MESSAGE", "chatId and message are required", req.requestId));
    const result = await telegramCamera.sendMessage({ chatId, message });
    return res.json({ ok: true, result, requestId: req.requestId });
  } catch (error) {
    return res.status(502).json(errorBody(error.code || "TELEGRAM_SEND_FAILED", "Telegram send failed", req.requestId));
  }
});
app.post("/api/telegram/send-photo", requireApiKey, async (req, res) => {
  try {
    const { chatId, fileName, caption, base64, latitude, longitude } = req.body || {};
    if (!String(chatId || "").trim() || !String(base64 || "").trim()) {
      return res.status(400).json(errorBody("INVALID_TELEGRAM_PHOTO", "chatId and base64 photo are required", req.requestId));
    }
    const result = await telegramCamera.sendPhoto({
      chatId: String(chatId).trim(), fileName, caption, base64: String(base64), latitude, longitude
    });
    return res.json({ ok: true, result, locationSent: latitude != null && longitude != null, requestId: req.requestId });
  } catch (error) {
    const status = error.code === "TELEGRAM_NOT_CONFIGURED" ? 503 : 502;
    return res.status(status).json(errorBody(error.code || "TELEGRAM_PHOTO_FAILED", status === 503 ? "Telegram is not configured" : "Telegram photo send failed", req.requestId));
  }
});

app.post("/api/telegram/webhook", requireWebhookSecret, async (req, res) => {
  try {
    const update = req.body || {};
    if (update.business_connection) {
      console.log(JSON.stringify({ event: "business_connection", id: update.business_connection.id, requestId: req.requestId }));
      return res.sendStatus(200);
    }
    const message = update.business_message;
    if (!message?.text || !message.business_connection_id || !message.chat?.id || !Number.isInteger(message.message_id)) {
      return res.sendStatus(200);
    }

    const eventKey = "telegram:" + message.business_connection_id + ":" + message.chat.id + ":" + message.message_id;
    const leadSeed = {
      id: crypto.randomUUID(),
      source: "telegram_business",
      businessConnectionId: message.business_connection_id,
      chatId: message.chat.id,
      messageId: message.message_id,
      customer: message.from?.id || null,
      message: message.text,
      status: "processing"
    };
    const deliveryClaim = deliveryStore.claim(eventKey, Date.now(), leadSeed);
    if (!deliveryClaim.claimed) {
      const state = String(deliveryClaim.item?.state || "");
      if (state === "completed" || state.startsWith("reply_")) {
        console.log(JSON.stringify({ event: "duplicate_telegram_event", eventKey, status: state, requestId: req.requestId }));
        return res.sendStatus(200);
      }
      return res.status(503).json(errorBody("EVENT_IN_PROGRESS", "Event is already being processed; retry later", req.requestId));
    }

    const heartbeat = startDeliveryLeaseHeartbeat({ deliveryStore, eventKey, claimToken: deliveryClaim.claimToken, requestId: req.requestId });
    try {
      let result;
      try {
        result = await analyze(message.text, process.env.BUSINESS_NAME, { signal: heartbeat.signal });
      } catch (error) {
        heartbeat.assertOwned();
        deliveryStore.markFailed(eventKey, error.message, deliveryClaim.claimToken);
        tryReconcileDeliveryProjection({ eventKey, phase: "analysis_failed" });
        console.error(JSON.stringify({ event: "business_webhook_processing_failed", requestId: req.requestId, eventKey, phase: "analysis", error: error.message }));
        return res.status(503).json(errorBody("BUSINESS_MESSAGE_PROCESSING_FAILED", "Lead analysis failed; Telegram may retry", req.requestId));
      }

      heartbeat.assertOwned();
      const autoReply = String(process.env.AUTO_REPLY).toLowerCase() === "true" && Boolean(result.reply);
      deliveryStore.markAnalyzed(eventKey, {
        claimToken: deliveryClaim.claimToken,
        leadId: leadSeed.id,
        lead: result.lead,
        reply: result.reply,
        autoReply
      });
      tryReconcileDeliveryProjection({ eventKey, phase: "analyzed" });

      console.log(JSON.stringify({ event: "lead", id: leadSeed.id, chatId: message.chat.id, score: result.lead.score, intent: result.lead.intent, requestId: req.requestId }));
      if (!autoReply) return res.sendStatus(200);

      heartbeat.assertOwned();
      try {
        await sendBusinessMessage({
          businessConnectionId: message.business_connection_id,
          chatId: message.chat.id,
          text: result.reply,
          signal: heartbeat.signal
        });
      } catch (error) {
        heartbeat.assertOwned();
        deliveryStore.markUnknown(eventKey, error.message, deliveryClaim.claimToken);
        tryReconcileDeliveryProjection({ eventKey, phase: "send_unknown" });
        console.error(JSON.stringify({ event: "business_reply_delivery_unknown", requestId: req.requestId, eventKey, error: error.message }));
        return res.sendStatus(200);
      }

      try {
        heartbeat.assertOwned();
        deliveryStore.markSent(eventKey, deliveryClaim.claimToken);
      } catch (error) {
        if (heartbeat.isLost()) throw error;
        try {
          deliveryStore.markUnknown(eventKey, "Telegram send returned but sent-state commit failed", deliveryClaim.claimToken);
          tryReconcileDeliveryProjection({ eventKey, phase: "send_state_uncommitted" });
        } catch (quarantineError) {
          console.error(JSON.stringify({ event: "business_reply_state_uncommitted", requestId: req.requestId, eventKey, error: quarantineError.message }));
        }
        return res.sendStatus(200);
      }

      tryReconcileDeliveryProjection({ eventKey, phase: "sent" });
      return res.sendStatus(200);
    } finally {
      heartbeat.stop();
    }
  } catch (error) {
    console.error(JSON.stringify({ event: "business_webhook_persistence_failed", requestId: req.requestId, error: error.message, code: error.code || "INTERNAL_ERROR" }));
    if (!res.headersSent) return res.status(503).json(errorBody("WEBHOOK_PERSISTENCE_FAILED", "Webhook event could not be persisted", req.requestId));
  }
});

app.use((req, res) => res.status(404).json(errorBody("NOT_FOUND", "Endpoint not found", req.requestId)));
const server = app.listen(PORT, "0.0.0.0", () => console.log("SamuraiOS Core 2.7.0 listening on :" + PORT));
server.requestTimeout = REQUEST_TIMEOUT_MS;
server.headersTimeout = REQUEST_TIMEOUT_MS + 5000;

function shutdown(signal) {
  console.log(JSON.stringify({ event: "shutdown", signal }));
  clearInterval(projectionReconcileTimer);
  server.close(() => {
    deliveryStore.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

module.exports = { app, server, analyze };
