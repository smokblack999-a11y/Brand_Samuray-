"use strict";

const { localBaseUrl } = require("./ollama-policy");

async function getStatus({ fetchImpl = globalThis.fetch, env = process.env } = {}) {
  let base;
  try {
    base = localBaseUrl(env.OLLAMA_BASE_URL);
  } catch (error) {
    return { mode: "local-only", provider: "ollama", reachable: false, ready: false, models: [], code: error.code };
  }

  const controller = new AbortController();
  const timeout = Math.max(1000, Math.min(Number(env.DUAL_AI_TIMEOUT_MS || 10000), 30000));
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetchImpl(base + "/api/tags", {
      method: "GET",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response || !response.ok) {
      return { mode: "local-only", provider: "ollama", reachable: false, ready: false, models: [], code: "OLLAMA_UNAVAILABLE" };
    }
    const body = await response.json();
    const models = Array.isArray(body?.models)
      ? [...new Set(body.models.map(item => String(item?.name || item?.model || "").trim()).filter(Boolean))]
      : [];
    return {
      mode: "local-only",
      provider: "ollama",
      reachable: true,
      ready: models.length > 0,
      models,
      code: models.length ? "OK" : "NO_LOCAL_MODELS"
    };
  } catch {
    return { mode: "local-only", provider: "ollama", reachable: false, ready: false, models: [], code: "OLLAMA_UNAVAILABLE" };
  } finally {
    clearTimeout(timer);
  }
}

function validModelName(value) {
  const model = String(value || "").trim();
  return model && model.length <= 120 && !/[\r\n]/.test(model) ? model : "";
}

async function createFreeSession({ task, modelA, modelB } = {}, dualAI, options = {}) {
  if (!dualAI || typeof dualAI.create !== "function") {
    throw Object.assign(new Error("dual_ai_engine_required"), { code: "DUAL_AI_ENGINE_REQUIRED" });
  }
  const status = await getStatus(options);
  if (!status.ready) {
    throw Object.assign(new Error(status.code), { code: status.code });
  }

  const env = options.env || process.env;
  const selectedA = validModelName(modelA || env.SAMURAI_FREE_AI_MODEL_A) || status.models[0];
  const selectedB = validModelName(modelB || env.SAMURAI_FREE_AI_MODEL_B) || selectedA;
  if (!status.models.includes(selectedA)) {
    throw Object.assign(new Error("model_a_not_installed"), { code: "MODEL_A_NOT_INSTALLED" });
  }
  if (!status.models.includes(selectedB)) {
    throw Object.assign(new Error("model_b_not_installed"), { code: "MODEL_B_NOT_INSTALLED" });
  }

  const session = dualAI.create({
    task,
    a: { provider: "ollama", model: selectedA, localOnly: true },
    b: { provider: "ollama", model: selectedB, localOnly: true }
  });
  return {
    session,
    mode: "local-only",
    provider: "ollama",
    modelDiversity: selectedA !== selectedB
  };
}

module.exports = { getStatus, createFreeSession };
