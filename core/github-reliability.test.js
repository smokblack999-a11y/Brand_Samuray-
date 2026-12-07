"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGithubReliabilityMonitor, normalizeOfficialStatus, normalizeUptimeStatus, combineStatuses } = require("./github-reliability");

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
  assert.equal(combineStatuses(["operational", "unknown"]), "partial_data");
  assert.equal(combineStatuses(["operational", "outage"]), "outage");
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
    if (url.endsWith("/components.json")) return response({ components: [{ name: "Actions", status: "operational" }] });
    throw new Error("UNEXPECTED_URL");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.status, "operational");
  assert.equal(snapshot.sources.uptimeProject.data.service.availability["30d"], 99.96);
  assert.equal(snapshot.sources.uptimeProject.data.service.probes[0].status, "degraded");
  assert.equal(snapshot.sources.githubStatus.data.components[0].name, "Actions");
  assert.equal(snapshot.policy.automaticRemediation, false);
  assert.equal(calls.length, 5);
});

test("one failed source does not erase evidence from the other", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/status.json")) return response({ status: { indicator: "none" } });
    if (url.endsWith("/components.json")) return response({ components: [] });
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
    if (url.endsWith("/components.json")) return response({ components: [] });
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
    if (url.endsWith("/components.json")) return response({ components: [] });
    if (url.endsWith("/services")) return response([]);
    throw new Error("UNEXPECTED_URL");
  };
  const snapshot = await createGithubReliabilityMonitor({ fetchImpl }).check();
  assert.equal(snapshot.sources.githubStatus.state, "error");
  assert.equal(snapshot.sources.uptimeProject.state, "error");
  assert.equal(snapshot.status, "unknown");
});
