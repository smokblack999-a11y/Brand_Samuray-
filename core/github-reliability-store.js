"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const ACTIVE = new Set(["degraded", "outage"]);

function createGithubReliabilityStore(options = {}) {
  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(__dirname, "data"));
  const file = path.join(dataDir, "github-reliability-events.jsonl");
  const maxBytes = Math.max(1024, Number(options.maxBytes) || DEFAULT_MAX_BYTES);

  function ensureFile() {
    fs.mkdirSync(dataDir, { recursive: true });
    if (!fs.existsSync(file)) {
      const fd = fs.openSync(file, "a", 0o600);
      fs.closeSync(fd);
    }
    try { fs.chmodSync(file, 0o600); } catch { /* best effort on unsupported filesystems */ }
  }
  function readEvents() {
    ensureFile();
    const raw = fs.readFileSync(file, "utf8");
    if (!raw) return [];
    const lines = raw.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    return lines.map((line, index) => {
      try {
        const event = JSON.parse(line);
        const validTypes = new Set(["INCIDENT_STARTED", "INCIDENT_UPDATED", "INCIDENT_RECOVERED"]);
        const validStatuses = event && event.type === "INCIDENT_RECOVERED"
          ? new Set(["operational"])
          : new Set(["degraded", "outage"]);
        const observedAt = event && Date.parse(event.observedAt);
        const expectedEventId = event && typeof event.observedAt === "string" && typeof event.status === "string"
          ? crypto.createHash("sha256").update(event.observedAt + ":" + event.status).digest("hex")
          : "";
        if (
          !event || typeof event !== "object" || Array.isArray(event) ||
          !validTypes.has(event.type) ||
          typeof event.eventId !== "string" || !/^[a-f0-9]{64}$/.test(event.eventId) ||
          event.eventId !== expectedEventId ||
          typeof event.incidentId !== "string" || !/^ghri_[a-f0-9-]{36}$/.test(event.incidentId) ||
          typeof event.observedAt !== "string" || !Number.isFinite(observedAt) ||
          !validStatuses.has(event.status) ||
          (event.type === "INCIDENT_STARTED" && event.sourceStates !== undefined &&
            (!event.sourceStates || typeof event.sourceStates !== "object" || Array.isArray(event.sourceStates)))
        ) throw new Error("invalid event shape");
        return event;
      } catch {
        const error = new Error("GITHUB_RELIABILITY_STORE_CORRUPT at line " + (index + 1));
        error.code = "GITHUB_RELIABILITY_STORE_CORRUPT";
        throw error;
      }
    });
  }
  function append(event) {
    ensureFile();
    const line = JSON.stringify(event) + "\n";
    if (fs.statSync(file).size + Buffer.byteLength(line) > maxBytes) {
      const error = new Error("GITHUB_RELIABILITY_STORE_CAPACITY_REACHED");
      error.code = "GITHUB_RELIABILITY_STORE_CAPACITY_REACHED";
      throw error;
    }
    fs.appendFileSync(file, line, { encoding: "utf8", mode: 0o600, flag: "a" });
    try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  }
  function replay(events) {
    const incidents = [];
    let active = null;
    for (const event of events) {
      if (event.type === "INCIDENT_STARTED") {
        active = { id: event.incidentId, status: event.status, startedAt: event.observedAt, lastObservedAt: event.observedAt, recoveredAt: null, observations: 1 };
        incidents.push(active);
      } else if (event.type === "INCIDENT_UPDATED" && active && active.id === event.incidentId) {
        if (event.status === "outage" || (event.status === "degraded" && active.status !== "outage")) active.status = event.status;
        active.lastObservedAt = event.observedAt;
        active.observations += 1;
      } else if (event.type === "INCIDENT_RECOVERED" && active && active.id === event.incidentId) {
        active.lastObservedAt = event.observedAt;
        active.recoveredAt = event.observedAt;
        active.observations += 1;
        active = null;
      }
    }
    return { incidents, active };
  }
  function record(snapshot) {
    const status = String(snapshot && snapshot.status || "unknown");
    const observedAt = String(snapshot && snapshot.generatedAt || new Date().toISOString());
    const eventId = crypto.createHash("sha256").update(observedAt + ":" + status).digest("hex");
    const events = readEvents();
    if (events.some(event => event.eventId === eventId)) return { recorded: false, duplicate: true, ...replay(events) };
    const state = replay(events);
    let event = null;
    if (ACTIVE.has(status)) {
      if (!state.active) {
        event = {
          type: "INCIDENT_STARTED", eventId, incidentId: "ghri_" + crypto.randomUUID(), observedAt, status,
          sourceStates: {
            uptimeProject: snapshot.sources && snapshot.sources.uptimeProject && snapshot.sources.uptimeProject.status || "unknown",
            githubStatus: snapshot.sources && snapshot.sources.githubStatus && snapshot.sources.githubStatus.status || "unknown"
          }
        };
      } else {
        event = { type: "INCIDENT_UPDATED", eventId, incidentId: state.active.id, observedAt, status };
      }
    } else if (status === "operational" && state.active) {
      event = { type: "INCIDENT_RECOVERED", eventId, incidentId: state.active.id, observedAt, status };
    }
    if (!event) return { recorded: false, duplicate: false, ...state };
    append(event);
    return { recorded: true, duplicate: false, ...replay(events.concat(event)) };
  }
  function list(limit = 50) {
    const n = Math.max(1, Math.min(Number(limit) || 50, 200));
    const state = replay(readEvents());
    return { incidents: state.incidents.slice(-n).reverse(), active: state.active };
  }
  return { record, list, filePath: file };
}
module.exports = { createGithubReliabilityStore };
