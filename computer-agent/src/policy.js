"use strict";

const { normalizeHost } = require("./firewall");

function validateTask(task) {
  if (!task || typeof task !== "object") throw new Error("TASK_REQUIRED");
  if (typeof task.url !== "string" || !/^https:\\/\\//i.test(task.url)) throw new Error("HTTPS_URL_REQUIRED");
  const parsed = new URL(task.url);
  if (parsed.username || parsed.password) throw new Error("URL_CREDENTIALS_FORBIDDEN");
  if (parsed.port && parsed.port !== "443") throw new Error("HTTPS_PORT_443_REQUIRED");
  if (!Array.isArray(task.steps) || task.steps.length < 1 || task.steps.length > 30) throw new Error("INVALID_STEPS");
  const ownerHosts = String(process.env.COMPUTER_AGENT_ALLOWED_HOSTS || "").split(",").map(normalizeHost).filter(Boolean);
  if (!ownerHosts.length) throw new Error("OWNER_ALLOWLIST_REQUIRED");
  const allowedHosts = new Set([normalizeHost(parsed.hostname)]);
  if (!ownerHosts.includes(normalizeHost(parsed.hostname))) throw new Error("OWNER_HOST_NOT_ALLOWED");
  if (task.allowedHosts !== undefined) {
    if (!Array.isArray(task.allowedHosts) || task.allowedHosts.length > 10) throw new Error("INVALID_ALLOWED_HOSTS");
    for (const rawHost of task.allowedHosts) {
      const host = normalizeHost(rawHost);
      if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) || host.includes("..")) throw new Error("INVALID_ALLOWED_HOST");
      if (!ownerHosts.includes(host)) throw new Error("OWNER_HOST_NOT_ALLOWED");
      allowedHosts.add(host);
    }
  }
  for (const step of task.steps) {
    if (!step || !["navigate","read"].includes(step.action)) throw new Error("READ_ONLY_ACTION_REQUIRED");
    if (step.action === "navigate") {
      if (typeof step.value !== "string") throw new Error("NAVIGATION_URL_REQUIRED");
      let next;
      try { next = new URL(step.value, parsed); } catch { throw new Error("INVALID_NAVIGATION_URL"); }
      if (next.protocol !== "https:" || next.username || next.password || (next.port && next.port !== "443") ||
          !allowedHosts.has(normalizeHost(next.hostname))) throw new Error("NAVIGATION_OUTSIDE_ALLOWED_HOSTS");
    } else if (typeof step.target !== "string" || !step.target.trim()) {
      throw new Error("TARGET_REQUIRED");
    }
  }
  return { url: parsed.toString(), steps: task.steps, allowedHosts: [...allowedHosts], intent: String(task.intent || "").slice(0,1000) };
}

module.exports = { validateTask };
