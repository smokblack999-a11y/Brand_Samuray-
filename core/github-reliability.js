"use strict";

const UPTIME_API = "https://api.uptimeproject.org/v1";
const GITHUB_STATUS_API = "https://www.githubstatus.com/api/v2";

function normalizeOfficialStatus(indicator) {
  if (indicator === "none") return "operational";
  if (indicator === "minor") return "degraded";
  if (indicator === "major" || indicator === "critical") return "outage";
  return "unknown";
}
function normalizeUptimeStatus(status) {
  if (status === "up") return "operational";
  if (status === "degraded") return "degraded";
  if (status === "down") return "outage";
  return "unknown";
}

function normalizeComponentStatus(status) {
  if (status === "operational") return "operational";
  if (status === "degraded_performance" || status === "under_maintenance") return "degraded";
  if (status === "partial_outage") return "degraded";
  if (status === "major_outage") return "outage";
  return "unknown";
}
function combineStatuses(statuses) {
  const known = statuses.filter(status => status !== "unknown");
  if (known.includes("outage")) return "outage";
  if (known.includes("degraded")) return "degraded";
  if (known.length === 2 && known.every(status => status === "operational")) return "operational";
  if (known.length) return "partial_data";
  return "unknown";
}

function deriveUptimeEvidence(service) {
  const consensus = normalizeUptimeStatus(service && service.currentStatus);
  const probes = Array.isArray(service && service.probes) ? service.probes : [];
  const probeStates = probes.map(probe => normalizeUptimeStatus(probe && probe.status));
  const known = probeStates.filter(state => state !== "unknown");
  let probeStatus = "unknown";
  if (known.length) {
    if (known.every(state => state === "outage")) probeStatus = "outage";
    else if (known.some(state => state === "degraded" || state === "outage")) probeStatus = "degraded";
    else if (known.length !== probeStates.length) probeStatus = "partial_data";
    else probeStatus = "operational";
  }
  const status = combineStatuses([consensus, probeStatus]);
  return { consensus, probeStatus, status };
}

function createGithubReliabilityMonitor(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs) || 8000, 30000));
  const cacheTtlMs = Math.max(0, Math.min(Number(options.cacheTtlMs ?? 300000), 3600000));
  const now = typeof options.now === "function" ? options.now : Date.now;
  let cachedSnapshot = null;
  let cachedAt = 0;
  let inFlight = null;
  const uptimeApi = String(options.uptimeApi || UPTIME_API).replace(/\/+$/, "");
  const githubStatusApi = String(options.githubStatusApi || GITHUB_STATUS_API).replace(/\/+$/, "");
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");

  async function getJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "GET", headers: { Accept: "application/json" }, signal: controller.signal
      });
      if (!response || !response.ok) {
        const error = new Error("UPSTREAM_HTTP_ERROR");
        error.code = "UPSTREAM_HTTP_ERROR";
        error.status = response ? response.status : 0;
        throw error;
      }
      return await response.json();
    } catch (error) {
      if (error && error.name === "AbortError") {
        const timeout = new Error("UPSTREAM_TIMEOUT");
        timeout.code = "UPSTREAM_TIMEOUT";
        throw timeout;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getUptimeProject() {
    const services = await getJson(uptimeApi + "/services");
    if (!Array.isArray(services)) throw new Error("UPTIME_SERVICES_INVALID");
    const github = services.find(item =>
      String(item && item.name || "").trim().toLowerCase() === "github" ||
      String(item && item.id || "").trim().toLowerCase() === "github"
    );
    if (!github || !github.id) throw new Error("UPTIME_GITHUB_SERVICE_NOT_FOUND");
    const id = encodeURIComponent(String(github.id));
    const [detail, incidents] = await Promise.all([
      getJson(uptimeApi + "/services/" + id),
      getJson(uptimeApi + "/services/" + id + "/incidents?limit=20")
    ]);
    return {
      service: {
        id: detail.id || github.id,
        name: detail.name || github.name || "GitHub",
        currentStatus: detail.current_status || github.current_status || "unknown",
        availability: {
          "24h": detail.availability_24h ?? null,
          "7d": detail.availability_7d ?? null,
          "30d": detail.availability_30d ?? null,
          "90d": detail.availability_90d ?? null
        },
        periodStats: detail.period_stats || null,
        checks: Array.isArray(detail.checks) ? detail.checks : [],
        probes: Array.isArray(detail.probes) ? detail.probes : []
      },
      incidents: Array.isArray(incidents.incidents) ? incidents.incidents : [],
      generatedAt: incidents.generated_at || null
    };
  }

  async function getOfficialStatus() {
    const [status, components] = await Promise.all([
      getJson(githubStatusApi + "/status.json"),
      getJson(githubStatusApi + "/components.json")
    ]);
    const rows = Array.isArray(components.components) ? components.components : [];
    const componentStates = rows.map(item => normalizeComponentStatus(item.status));
    const componentStatus = componentStates.includes("outage") ? "outage"
      : componentStates.includes("degraded") ? "degraded"
      : componentStates.length && componentStates.every(state => state === "operational") ? "operational"
      : componentStates.some(state => state === "operational") ? "partial_data" : "unknown";
    return {
      indicator: status.status && status.status.indicator || "unknown",
      description: status.status && status.status.description || "Unknown",
      updatedAt: status.page && status.page.updated_at || null,
      componentStatus,
      components: rows.map(item => ({
        name: item.name, status: item.status, updatedAt: item.updated_at || null
      }))
    };
  }

  async function fetchSnapshot() {
    const [uptimeResult, officialResult] = await Promise.allSettled([
      getUptimeProject(), getOfficialStatus()
    ]);
    const uptime = uptimeResult.status === "fulfilled" ? uptimeResult.value : null;
    const official = officialResult.status === "fulfilled" ? officialResult.value : null;
    const uptimeEvidence = uptime ? deriveUptimeEvidence(uptime.service) : { consensus: "unknown", probeStatus: "unknown", status: "unknown" };
    const officialConsensus = official ? normalizeOfficialStatus(official.indicator) : "unknown";
    const officialState = official ? combineStatuses([officialConsensus, official.componentStatus]) : "unknown";
    return {
      schemaVersion: 1,
      generatedAt: new Date(now()).toISOString(),
      status: combineStatuses([uptimeEvidence.status, officialState]),
      sources: {
        uptimeProject: {
          state: uptime ? "ok" : "error",
          status: uptimeEvidence.status,
          consensusStatus: uptimeEvidence.consensus,
          probeStatus: uptimeEvidence.probeStatus,
          data: uptime,
          error: uptime ? null : String(uptimeResult.reason && (uptimeResult.reason.code || uptimeResult.reason.message) || "UPTIME_SOURCE_FAILED")
        },
        githubStatus: {
          state: official ? "ok" : "error", status: officialState, consensusStatus: officialConsensus,
          componentStatus: official ? official.componentStatus : "unknown", data: official,
          error: official ? null : String(officialResult.reason && (officialResult.reason.code || officialResult.reason.message) || "GITHUB_STATUS_SOURCE_FAILED")
        }
      },
      policy: {
        readOnly: true, automaticRemediation: false, secretsRequired: false,
        cacheTtlMs,
        note: "External provider status is evidence, not proof that a specific SAMURAI endpoint or repository is healthy."
      }
    };
  }

  async function check() {
    const current = now();
    if (cachedSnapshot && current - cachedAt < cacheTtlMs) return structuredClone(cachedSnapshot);
    if (inFlight) return structuredClone(await inFlight);
    inFlight = fetchSnapshot();
    try {
      const snapshot = await inFlight;
      cachedSnapshot = snapshot;
      cachedAt = now();
      return structuredClone(snapshot);
    } finally {
      inFlight = null;
    }
  }
  return { check };
}

module.exports = { createGithubReliabilityMonitor, normalizeOfficialStatus, normalizeUptimeStatus, normalizeComponentStatus, combineStatuses, deriveUptimeEvidence };
