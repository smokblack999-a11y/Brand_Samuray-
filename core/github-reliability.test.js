"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGithubReliabilityMonitor, normalizeOfficialStatus, normalizeUptimeStatus, normalizeComponentStatus, combineStatuses, deriveUptimeEvidence } = require("./github-reliability");

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return payload; } };
}

test("status normalization is conservative", () => {
  assert.equal(normalizeOfficialStatus("none"), "operational");
  assert.equal(normalizeOfficialStatus("minor"), "degraded");
  assert.equal(normalizeOfficialStatus("major"), "outage");
  assert.equal(normalizeOfficialStatus("unexpected"), "unknown");
  assert.equal(normalizeUptimeStatus("up"), "operational");
  assert.equal(normalizeUptimeStatus("down"), "outage");
  assert.equal(normalizeComponentStatus("operational"), "operational");
  assert.equal(normalizeComponentStatus("degraded_performance"), "degraded");
  assert.equal(normalizeComponentStatus("partial_outage"), "degraded");
  assert.equal(normalizeComponentStatus("major_outage"), "outage");
  assert.equal(combineStatuses(["operational", "unknown"]), "partial_data");
  assert.equal(combineStatuses(["operational", "outage"]), "outage");
  assert.deepEqual(deriveUptimeEvidence({ currentStatus: "up", probes: [{ status: "up" }, { status: "degraded" }] }), {
    consensus: "operational", probeStatus: "degraded", status: "degraded"
  });
  assert.equal(deriveUptimeEvidence({ currentStatus: "up", probes: [{ status: "down" }, { status: "down" }] }).status, "outage");
  assert.equal(deriveUptimeEvidence({ currentStatus: "up", probes: [{ status: "up" }, { status: "unknown" }] }).status, "partial_data");
});

test("fetches independent sources and preserves probe evidence", async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    if (url.endsWith("/services")) return response([{ id: "github", name: "GitHub", current_status: "up" }]);
    if (url.endsWith("/services/github")) return response({
      id: "github", name: "GitHub", current_status: "up",
      availability_24h: 100, availability_7d: 100, availability_30d: 99.96, availability_90d: 99.96,
      probes: [{ probe_id: "eu", status: "degraded", latency_ms: 10000 }]
    });
    if (url.includes("/services/github/incidents")) return response({ incidents: [], generated_at: "2026-12-08T00:00:00Z" });
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none", description: "All Systems Operational" } });
    if (url.endsWith("/components.json")) return response({ components: [{ name: "Actions", status: "degraded_performance" }] });
    throw new Error("UNEXPECTED_URL");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.status, "degraded");
  assert.equal(snapshot.sources.uptimeProject.consensusStatus, "operational");
  assert.equal(snapshot.sources.uptimeProject.probeStatus, "degraded");
  assert.equal(snapshot.sources.uptimeProject.data.service.availability["30d"], 99.96);
  assert.equal(snapshot.sources.uptimeProject.data.service.probes[0].status, "degraded");
  assert.equal(snapshot.sources.githubStatus.data.components[0].name, "Actions");
  assert.equal(snapshot.sources.githubStatus.consensusStatus, "operational");
  assert.equal(snapshot.sources.githubStatus.componentStatus, "degraded");
  assert.equal(snapshot.sources.githubStatus.status, "degraded");
  assert.equal(snapshot.policy.automaticRemediation, false);
  assert.equal(calls.length, 5);
});

test("one failed source does not erase evidence from the other", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none" } });
    if (url.endsWith("/components.json")) return response({ components: [{ name: "Actions", status: "operational" }, { name: "Git Operations", status: "operational" }, { name: "API Requests", status: "operational" }] });
    throw new Error("UPTIME_TEMPORARILY_UNAVAILABLE");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.sources.githubStatus.state, "ok");
  assert.equal(snapshot.sources.uptimeProject.state, "error");
  assert.equal(snapshot.status, "partial_data");
});

test("missing GitHub service is not treated as healthy", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/services")) return response([{ id: "gitlab", name: "GitLab" }]);
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none" } });
    if (url.endsWith("/components.json")) return response({ components: [{ name: "API Requests", status: "operational" }] });
    throw new Error("UNEXPECTED_URL");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.sources.uptimeProject.state, "error");
  assert.equal(snapshot.sources.uptimeProject.error, "UPTIME_GITHUB_SERVICE_NOT_FOUND");
  assert.equal(snapshot.status, "partial_data");
});

test("non-2xx responses become explicit source failures", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/status.json")) return response({}, 503);
    if (url.endsWith("/components.json")) return response({ components: [{ name: "API Requests", status: "operational" }] });
    if (url.endsWith("/services")) return response([]);
    throw new Error("UNEXPECTED_URL");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.sources.githubStatus.state, "error");
  assert.equal(snapshot.sources.uptimeProject.state, "error");
  assert.equal(snapshot.status, "unknown");
});

test("snapshot cache coalesces concurrent checks and expires at TTL", async () => {
  let now = 1000;
  let calls = 0;
  const fetchImpl = async url => {
    calls += 1;
    if (url.endsWith("/services")) return response([{ id: "github", name: "GitHub", current_status: "up" }]);
    if (url.endsWith("/services/github")) return response({ id: "github", current_status: "up", probes: [{ status: "up" }] });
    if (url.includes("/incidents")) return response({ incidents: [] });
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none" } });
    if (url.endsWith("/components.json")) return response({ components: [{ name: "API Requests", status: "operational" }] });
    throw new Error("UNEXPECTED_URL");
  };
  const monitor = createGithubReliabilityMonitor({ fetchImpl, cacheTtlMs: 5000, now: () => now });
  const [first, concurrent] = await Promise.all([monitor.check(), monitor.check()]);
  assert.equal(first.status, "operational");
  assert.deepEqual(concurrent, first);
  assert.equal(calls, 5);
  now += 4000;
  await monitor.check();
  assert.equal(calls, 5);
  now += 1001;
  await monitor.check();
  assert.equal(calls, 10);
});

test("cache returns isolated snapshots so callers cannot mutate cached evidence", async () => {
  let calls = 0;
  const fetchImpl = async url => {
    calls += 1;
    if (url.endsWith("/services")) return response([{ id: "github", name: "GitHub", current_status: "up" }]);
    if (url.endsWith("/services/github")) return response({ id: "github", current_status: "up", probes: [{ status: "up" }] });
    if (url.includes("/incidents")) return response({ incidents: [] });
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none" } });
    if (url.endsWith("/components.json")) return response({ components: [{ name: "API Requests", status: "operational" }] });
    throw new Error("UNEXPECTED_URL");
  };
  const monitor = createGithubReliabilityMonitor({ fetchImpl, cacheTtlMs: 5000 });
  const first = await monitor.check();
  first.sources.uptimeProject.data.service.probes[0].status = "down";
  const second = await monitor.check();
  assert.equal(second.sources.uptimeProject.data.service.probes[0].status, "up");
  assert.equal(calls, 5);
});

test("official component outage is not hidden by healthy rollup indicator", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/services")) return response([{ id: "github", name: "GitHub", current_status: "up" }]);
    if (url.endsWith("/services/github")) return response({ id: "github", current_status: "up", probes: [{ status: "up" }] });
    if (url.includes("/incidents")) return response({ incidents: [] });
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none" } });
    if (url.endsWith("/components.json")) return response({ components: [{ name: "GitHub Actions", status: "major_outage" }] });
    throw new Error("UNEXPECTED_URL");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.sources.githubStatus.consensusStatus, "operational");
  assert.equal(snapshot.sources.githubStatus.componentStatus, "outage");
  assert.equal(snapshot.sources.githubStatus.status, "outage");
  assert.equal(snapshot.status, "outage");
});

test("all official components operational remain operational with more than two components", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/services")) return response([{ id: "github", name: "GitHub", current_status: "up" }]);
    if (url.endsWith("/services/github")) return response({ id: "github", current_status: "up", probes: [{ status: "up" }] });
    if (url.includes("/incidents")) return response({ incidents: [] });
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none" } });
    if (url.endsWith("/components.json")) return response({ components: [
      { name: "Actions", status: "operational" },
      { name: "Git Operations", status: "operational" },
      { name: "API Requests", status: "operational" },
      { name: "Webhooks", status: "operational" }
    ] });
    throw new Error("UNEXPECTED_URL");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.sources.githubStatus.componentStatus, "operational");
  assert.equal(snapshot.sources.githubStatus.status, "operational");
  assert.equal(snapshot.status, "operational");
});
