"use strict";

const { createEngineAssertion } = require("./engine-auth");

function taskId(value) {
  const id = String(value || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("Invalid Engine task ID");
  return id;
}

function resolveEngineRoute(method, route) {
  const verb = String(method || "").toUpperCase();
  const path = String(route || "");
  if (path === "/api/tasks" && verb === "GET") return { scope: "tasks:read", taskId: null };
  if (path === "/api/tasks" && verb === "POST") return { scope: "tasks:create", taskId: null };
  let match = path.match(/^\/api\/tasks\/([A-Za-z0-9_-]{1,64})$/);
  if (match && verb === "GET") return { scope: "tasks:read", taskId: match[1] };
  match = path.match(/^\/api\/tasks\/([A-Za-z0-9_-]{1,64})\/(plan|run|approve|stop)(?:\?approved=(true|false))?$/);
  if (match && verb === "POST") {
    const action = match[2];
    const decision = match[3];
    if (action === "approve" && decision === undefined) throw new Error("Approval route requires an explicit approved=true|false decision");
    if (action !== "approve" && decision !== undefined) throw new Error("Approval decision is not valid for this Engine route");
    return {
      scope: "tasks:" + action,
      taskId: match[1],
      ...(action === "approve" ? { approved: decision === "true" } : {})
    };
  }
  match = path.match(/^\/api\/tasks\/([A-Za-z0-9_-]{1,64})\/(plan|run|approve|stop)(?:\?approved=(?:true|false))?$/);
  if (match && verb === "POST") return { scope: "tasks:" + match[2], taskId: match[1] };
  throw new Error("Engine route is not allowed by the Core gateway");
}

function engineBaseUrl(value = process.env.SAMURAI_ENGINE_URL || "") {
  if (!value) throw new Error("SAMURAI_ENGINE_URL is not configured");
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("SAMURAI_ENGINE_URL must use HTTPS (HTTP is allowed only for loopback)");
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("SAMURAI_ENGINE_URL must be an origin without credentials, path, query or fragment");
  }
  return url.origin;
}

async function callEngine(method, route, body, options = {}) {
  const resolved = resolveEngineRoute(method, route);
  const assertion = createEngineAssertion({
    scope: resolved.scope,
    taskId: resolved.taskId,
    approved: resolved.approved,
    subject: options.subject || "samurai-core-gateway",
    ttlSeconds: 45,
    ...(options.signing || {})
  });
  const base = engineBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("Fetch API is unavailable in this Node runtime");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 15000);
  try {
    const response = await fetchImpl(base + route, {
      method: String(method).toUpperCase(),
      headers: {
        authorization: "Bearer " + assertion,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: controller.signal
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; }
    catch { data = { detail: "Engine returned a non-JSON response" }; }
    return { status: response.status, ok: response.ok, data };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { callEngine, resolveEngineRoute, engineBaseUrl, taskId };
