"use strict";

class AutonomousEngineError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = "AutonomousEngineError";
    this.code = code;
    this.status = status;
  }
}

function engineConfig(env = process.env) {
  const rawUrl = String(env.SAMURAI_AUTONOMOUS_ENGINE_URL || "").trim();
  const token = String(env.SAMURAI_AUTONOMOUS_ENGINE_TOKEN || "").trim();
  if (!rawUrl || !token) {
    throw new AutonomousEngineError(
      "AUTONOMOUS_ENGINE_NOT_CONFIGURED",
      503,
      "Autonomous Engine connection is not configured"
    );
  }
  if (token.length > 4096 || /[\u0000-\u001f\u007f]/.test(token)) {
    throw new AutonomousEngineError("AUTONOMOUS_ENGINE_TOKEN_INVALID", 503, "Autonomous Engine token is invalid");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AutonomousEngineError("AUTONOMOUS_ENGINE_URL_INVALID", 503, "Autonomous Engine URL is invalid");
  }
  const localHost = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname);
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost))) {
    throw new AutonomousEngineError(
      "AUTONOMOUS_ENGINE_URL_UNSAFE",
      503,
      "Autonomous Engine URL must use HTTPS (HTTP is allowed only for localhost)"
    );
  }
  const baseUrl = parsed.origin + parsed.pathname.replace(/\/+$/, "");
  const configuredTimeout = Number(env.SAMURAI_AUTONOMOUS_ENGINE_TIMEOUT_MS || 15000);
  const timeoutMs = Number.isFinite(configuredTimeout)
    ? Math.max(1000, Math.min(configuredTimeout, 60000))
    : 15000;
  return { baseUrl, token, timeoutMs };
}

function createAutonomousEngineClient({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new AutonomousEngineError("FETCH_UNAVAILABLE", 503, "Node fetch is unavailable");
  }

  async function request(path, { method = "GET", body } = {}) {
    const config = engineConfig(env);
    const headers = {
      Authorization: `Bearer ${config.token}`,
      Accept: "application/json",
    };
    const options = { method, headers, redirect: "error", signal: AbortSignal.timeout(config.timeoutMs) };
    if (body !== undefined) {
      const serialized = JSON.stringify(body);
      if (Buffer.byteLength(serialized, "utf8") > 900_000) {
        throw new AutonomousEngineError("MISSION_PAYLOAD_TOO_LARGE", 413, "Mission payload exceeds the adapter limit");
      }
      headers["Content-Type"] = "application/json";
      options.body = serialized;
    }

    let response;
    try {
      response = await fetchImpl(config.baseUrl + path, options);
    } catch {
      throw new AutonomousEngineError("AUTONOMOUS_ENGINE_UNREACHABLE", 503, "Autonomous Engine is unavailable");
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const status = response.status >= 400 && response.status < 500 ? response.status : 502;
      const detail = typeof data?.detail === "string" ? data.detail : "Autonomous Engine request failed";
      throw new AutonomousEngineError(
        typeof data?.code === "string" ? data.code : "AUTONOMOUS_ENGINE_REQUEST_FAILED",
        status,
        detail.slice(0, 300)
      );
    }
    return data;
  }

  const idPath = id => {
    const value = String(id || "").trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(value)) {
      throw new AutonomousEngineError("MISSION_ID_INVALID", 400, "Mission ID is invalid");
    }
    return encodeURIComponent(value);
  };

  return Object.freeze({
    health: () => request("/api/health"),
    listMissions: () => request("/api/tasks"),
    createMission: payload => request("/api/tasks", { method: "POST", body: payload }),
    getMission: id => request(`/api/tasks/${idPath(id)}`),
    getEvents: id => request(`/api/tasks/${idPath(id)}/events`),
    planMission: id => request(`/api/tasks/${idPath(id)}/plan`, { method: "POST" }),
    planManualMission: (id, plan) => request(`/api/tasks/${idPath(id)}/plan/manual`, { method: "POST", body: plan }),
    runMission: id => request(`/api/tasks/${idPath(id)}/run`, { method: "POST" }),
    approveMission: (id, approved) => request(
      `/api/tasks/${idPath(id)}/approve?approved=${approved ? "true" : "false"}`,
      { method: "POST" }
    ),
    stopMission: id => request(`/api/tasks/${idPath(id)}/stop`, { method: "POST" }),
  });
}

module.exports = { AutonomousEngineError, engineConfig, createAutonomousEngineClient };
