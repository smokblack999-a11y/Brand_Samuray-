"use strict";

const { isIP } = require("node:net");

function isLoopbackUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch { return false; }
}

function normalizeHosts(hosts) {
  if (!Array.isArray(hosts) || hosts.length < 1 || hosts.length > 20) {
    throw new Error("BROWSER_ALLOWED_HOSTS_REQUIRED");
  }
  const result = [...new Set(hosts.map((host) => String(host).trim().toLowerCase()))];
  for (const host of result) {
    if (!host || host.includes("*") || host.includes("/") || host.includes("@") || isIP(host)) {
      throw new Error("BROWSER_ALLOWED_HOST_INVALID");
    }
  }
  return result;
}

function createBrowserAdapter(options = {}) {
  const baseUrl = String(options.baseUrl || process.env.X10_BROWSER_AGENT_URL || "http://127.0.0.1:8790").replace(/\/$/, "");
  const apiKey = String(options.apiKey || process.env.COMPUTER_AGENT_API_KEY || "");
  const allowedHosts = normalizeHosts(options.allowedHosts || String(process.env.X10_BROWSER_ALLOWED_HOSTS || "").split(",").filter(Boolean));
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs || 45000), 120000));
  const pollMs = Math.max(100, Math.min(Number(options.pollMs || 500), 5000));

  if (!isLoopbackUrl(baseUrl)) throw new Error("BROWSER_AGENT_MUST_BE_LOOPBACK");
  if (!apiKey) throw new Error("BROWSER_AGENT_API_KEY_REQUIRED");
  if (typeof fetchImpl !== "function") throw new Error("FETCH_UNAVAILABLE");

  async function request(url, init = {}, externalSignal = null) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (externalSignal?.aborted) controller.abort();
    else externalSignal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 10000));
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
        headers: { "X-API-Key": apiKey, "content-type": "application/json", ...(init.headers || {}) }
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(body.error || "BROWSER_AGENT_HTTP_ERROR");
        error.code = body.error || "BROWSER_AGENT_HTTP_ERROR";
        throw error;
      }
      return body;
    } catch (error) {
      if (error.name === "AbortError") {
        const timeout = new Error("BROWSER_AGENT_OUTCOME_UNKNOWN");
        timeout.code = "BROWSER_AGENT_OUTCOME_UNKNOWN";
        throw timeout;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", abort);
    }
  }

  async function run(input = {}, context = {}) {
    const externalSignal = context.signal || null;
    const url = String(input.url || "");
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error("BROWSER_URL_INVALID"); }
    if (parsed.protocol !== "https:" || !allowedHosts.includes(parsed.hostname.toLowerCase()) || parsed.username || parsed.password) {
      throw new Error("BROWSER_URL_OUTSIDE_OWNER_ALLOWLIST");
    }
    const steps = Array.isArray(input.steps) ? input.steps : [];
    if (steps.length < 1 || steps.length > 10) throw new Error("BROWSER_STEPS_INVALID");
    const safeSteps = steps.map((step) => {
      if (!step || !["navigate", "read"].includes(step.action)) throw new Error("BROWSER_MUTATION_ACTION_BLOCKED");
      if (step.action === "navigate") {
        const next = new URL(String(step.value || ""), parsed);
        if (next.protocol !== "https:" || !allowedHosts.includes(next.hostname.toLowerCase())) {
          throw new Error("BROWSER_NAVIGATION_OUTSIDE_OWNER_ALLOWLIST");
        }
        return { action: "navigate", value: next.toString() };
      }
      if (typeof step.target !== "string" || !step.target.trim() || step.target.length > 500) {
        throw new Error("BROWSER_READ_SELECTOR_INVALID");
      }
      return { action: "read", target: step.target };
    });

    const runController = new AbortController();
    const abortRun = () => runController.abort();
    if (externalSignal?.aborted) runController.abort();
    else externalSignal?.addEventListener("abort", abortRun, { once: true });
    const deadlineTimer = setTimeout(abortRun, timeoutMs);
    const signal = runController.signal;
    let id = null;
    try {
    const submitted = await request(baseUrl + "/v1/jobs", {
      method: "POST",
      body: JSON.stringify({ url: parsed.toString(), steps: safeSteps, allowedHosts, intent: "SAMURAI X10 read-only browser observation" })
    }, signal);
    id = submitted?.job?.id;
    if (!id) throw new Error("BROWSER_JOB_ID_MISSING");

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw Object.assign(new Error("BROWSER_AGENT_OUTCOME_UNKNOWN"), { code: "BROWSER_AGENT_OUTCOME_UNKNOWN" });
      const snapshot = await request(baseUrl + "/v1/jobs/" + encodeURIComponent(id), { method: "GET" }, signal);
      const job = snapshot?.job;
      if (job?.status === "completed") {
        const result = job.result || {};
        let finalUrl;
        try { finalUrl = new URL(result.finalUrl); } catch { throw new Error("BROWSER_FINAL_URL_INVALID"); }
        if (finalUrl.protocol !== "https:" || !allowedHosts.includes(finalUrl.hostname.toLowerCase())) {
          throw new Error("BROWSER_FINAL_URL_OUTSIDE_OWNER_ALLOWLIST");
        }
        if (typeof result.title !== "string") throw new Error("BROWSER_POSTCONDITION_MISSING");
        return {
          ok: true,
          jobId: id,
          finalUrl: finalUrl.toString(),
          title: result.title,
          journal: Array.isArray(result.journal) ? result.journal : [],
          observationVerified: true,
          evidenceLevel: "BROWSER_READBACK"
        };
      }
      if (["failed", "blocked", "cancelled"].includes(job?.status)) {
        const error = new Error(job?.result?.error || (job?.status === "cancelled" ? "JOB_CANCELLED" : "BROWSER_JOB_FAILED"));
        error.code = job?.result?.error || (job?.status === "cancelled" ? "JOB_CANCELLED" : "BROWSER_JOB_FAILED");
        throw error;
      }
      if (!["queued", "running"].includes(job?.status)) throw new Error("BROWSER_JOB_STATE_UNKNOWN");
      await new Promise((resolve, reject) => {
        const finish = (callback, value) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          callback(value);
        };
        const abort = () => finish(reject, Object.assign(new Error("BROWSER_AGENT_OUTCOME_UNKNOWN"), { code: "BROWSER_AGENT_OUTCOME_UNKNOWN" }));
        const timer = setTimeout(() => finish(resolve), pollMs);
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
      });
    }
    const error = new Error("BROWSER_AGENT_OUTCOME_UNKNOWN");
    error.code = "BROWSER_AGENT_OUTCOME_UNKNOWN";
    throw error;
    } catch (error) {
      if (id && (signal.aborted || error.code === "BROWSER_AGENT_OUTCOME_UNKNOWN")) {
        try { await request(baseUrl + "/v1/jobs/" + encodeURIComponent(id), { method: "DELETE" }); } catch {}
      }
      throw error;
    } finally {
      clearTimeout(deadlineTimer);
      externalSignal?.removeEventListener("abort", abortRun);
    }
  }

  return { run, allowedHosts, baseUrl };
}

module.exports = { createBrowserAdapter, isLoopbackUrl, normalizeHosts };
