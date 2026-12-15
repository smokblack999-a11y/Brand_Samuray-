"use strict";

const MAX_STEPS = 5;
const MAX_MODEL_OUTPUT = 16 * 1024;
const MAX_MODEL_INPUT = 4 * 1024;
const DEFAULT_TIMEOUT_MS = 12000;

function planGoal(goal) {
  const cleanGoal = String(goal || "").trim();
  const text = cleanGoal.toLowerCase();
  if (!text) return { accepted: false, reason: "GOAL_REQUIRED" };

  const browserRead = cleanGoal.match(/^(?:browser read|прочитай сайт)\s+(https:\/\/[^\s]+)$/i);
  if (browserRead) {
    return {
      accepted: true,
      planner: "offline-rule-planner/v1",
      steps: [{ tool: "browser.read", input: { url: browserRead[1], steps: [{ action: "read", target: "body" }] } }]
    };
  }

  if (/^(health|status|проверь состояние ядра|проверить состояние ядра|статус ядра|проверь ядро)$/.test(text)) {
    return {
      accepted: true,
      planner: "offline-rule-planner/v1",
      steps: [{ tool: "core.health", input: {} }]
    };
  }

  return {
    accepted: false,
    planner: "offline-rule-planner/v1",
    reason: "PLANNER_CAPABILITY_MISSING",
    supportedIntents: ["health", "status", "проверь состояние ядра"]
  };
}

function validatePlan(plan, tools) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > MAX_STEPS) {
    return { ok: false, reason: "PLAN_SIZE_INVALID" };
  }
  for (const step of plan.steps) {
    if (!step || typeof step.tool !== "string" || !tools.has(step.tool)) {
      return { ok: false, reason: "TOOL_NOT_ALLOWLISTED" };
    }
    if (step.input !== undefined && (step.input === null || typeof step.input !== "object" || Array.isArray(step.input))) {
      return { ok: false, reason: "TOOL_INPUT_INVALID" };
    }
    if (step.input && Object.keys(step.input).length > 8) {
      return { ok: false, reason: "TOOL_INPUT_TOO_COMPLEX" };
    }
  }
  return { ok: true };
}

function parseModelPlan(raw) {
  if (typeof raw !== "string" || Buffer.byteLength(raw, "utf8") > MAX_MODEL_OUTPUT) {
    throw new Error("MODEL_PLAN_OUTPUT_INVALID");
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error("MODEL_PLAN_JSON_INVALID"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      Object.keys(parsed).some(key => !["steps", "rationale"].includes(key)) ||
      typeof parsed.rationale !== "string" || parsed.rationale.length > 500 ||
      !Array.isArray(parsed.steps)) {
    throw new Error("MODEL_PLAN_SCHEMA_INVALID");
  }
  for (const step of parsed.steps) {
    if (!step || typeof step !== "object" || Array.isArray(step) ||
        Object.keys(step).some(key => !["tool", "input"].includes(key)) ||
        step.tool !== "core.health" ||
        !step.input || typeof step.input !== "object" || Array.isArray(step.input) ||
        Object.keys(step.input).length !== 0) {
      throw new Error("MODEL_PLAN_STEP_SCHEMA_INVALID");
    }
  }
  return {
    accepted: true,
    planner: "ollama-local-planner/v1",
    rationale: parsed.rationale,
    steps: parsed.steps
  };
}

function isLoopbackUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function createOllamaPlanner(options = {}) {
  const baseUrl = String(options.baseUrl || process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
  const model = String(options.model || process.env.X10_OLLAMA_MODEL || "").trim();
  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs || DEFAULT_TIMEOUT_MS), 30000));
  const fetchImpl = options.fetch || globalThis.fetch;

  if (!isLoopbackUrl(baseUrl)) throw new Error("OLLAMA_URL_MUST_BE_LOOPBACK");
  if (!model) throw new Error("X10_OLLAMA_MODEL_REQUIRED");
  if (typeof fetchImpl !== "function") throw new Error("FETCH_UNAVAILABLE");

  return async function modelPlanner(goal) {
    const cleanGoal = String(goal || "").trim();
    if (!cleanGoal || cleanGoal.length > MAX_MODEL_INPUT) {
      return { accepted: false, planner: "ollama-local-planner/v1", reason: "MODEL_GOAL_INVALID" };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(baseUrl + "/api/chat", {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          format: "json",
          options: { temperature: 0 },
          messages: [
            {
              role: "system",
              content: [
                "You are a constrained task planner for SAMURAI X10.",
                "Return JSON only with exactly: rationale (string, max 500 chars), steps (array, 1-5 items).",
                "Each step has exactly tool and input. Only tool core.health is allowed. input must be an empty object.",
                "Never propose shell, filesystem, network, payment, account, messaging, or device-control actions.",
                "If the goal cannot be fulfilled with core.health, return steps: [] and a short rationale."
              ].join(" ")
            },
            { role: "user", content: cleanGoal }
          ]
        })
      });
      if (!response.ok) throw new Error("OLLAMA_HTTP_" + response.status);
      const body = await response.json();
      return parseModelPlan(body?.message?.content);
    } catch (error) {
      if (error.name === "AbortError") throw new Error("OLLAMA_PLANNER_TIMEOUT");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}

module.exports = {
  MAX_STEPS,
  planGoal,
  validatePlan,
  parseModelPlan,
  createOllamaPlanner,
  isLoopbackUrl
};
