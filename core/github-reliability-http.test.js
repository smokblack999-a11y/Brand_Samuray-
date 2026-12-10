"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-github-http-"));
process.env.CORE_API_KEY = "test-only-core-key";
process.env.DATA_DIR = dataDir;
process.env.INFRA_RATE_LIMIT_MAX = "4";
process.env.INFRA_RATE_LIMIT_WINDOW_MS = "60000";
process.env.NODE_ENV = "test";

// The monitor captures fetch during server import. Stub only its upstream calls,
// then restore native fetch so the HTTP test itself uses real localhost networking.
const nativeFetch = global.fetch;
global.fetch = async (input) => {
  const url = String(input);
  if (url === "https://api.uptimeproject.org/v1/services") {
    return new Response(JSON.stringify([{ id: "github", name: "GitHub", current_status: "up" }]), { status: 200 });
  }
  if (url === "https://api.uptimeproject.org/v1/services/github") {
    return new Response(JSON.stringify({
      id: "github",
      name: "GitHub",
      current_status: "up",
      availability_24h: 100,
      availability_7d: 100,
      availability_30d: 100,
      availability_90d: 100,
      probes: [{ status: "degraded" }]
    }), { status: 200 });
  }
  if (url === "https://api.uptimeproject.org/v1/services/github/incidents?limit=20") {
    return new Response(JSON.stringify({ incidents: [], generated_at: "2026-12-10T00:00:00.000Z" }), { status: 200 });
  }
  if (url === "https://www.githubstatus.com/api/v2/status.json") {
    return new Response(JSON.stringify({
      status: { indicator: "none", description: "All Systems Operational" },
      page: { updated_at: "2026-12-10T00:00:00.000Z" }
    }), { status: 200 });
  }
  if (url === "https://www.githubstatus.com/api/v2/components.json") {
    return new Response(JSON.stringify({
      components: [{ name: "API Requests", status: "operational" }]
    }), { status: 200 });
  }
  throw new Error("Unexpected upstream URL: " + url);
};

const { app } = require("./server");
global.fetch = nativeFetch;

const server = app.listen(0, "127.0.0.1");
const listening = once(server, "listening");
let baseUrl;

async function request(pathname, apiKey) {
  const headers = {};
  if (apiKey !== undefined) headers["X-API-Key"] = apiKey;
  return fetch(baseUrl + pathname, { headers });
}

test("GitHub infrastructure snapshot and incident HTTP routes enforce auth, persist evidence, fail closed and rate-limit", async () => {
  await listening;
  baseUrl = "http://127.0.0.1:" + server.address().port;
  try {
    const unauthorized = await request("/api/infra/github/incidents", "wrong-key");
    assert.equal(unauthorized.status, 401);
    assert.equal((await unauthorized.json()).error.code, "UNAUTHORIZED");

    const snapshotResponse = await request("/api/infra/github", "test-only-core-key");
    assert.equal(snapshotResponse.status, 200);
    const snapshotPayload = await snapshotResponse.json();
    assert.equal(snapshotPayload.ok, true);
    assert.equal(snapshotPayload.reliability.status, "degraded");
    assert.equal(snapshotPayload.reliability.sources.uptimeProject.state, "ok");
    assert.equal(snapshotPayload.reliability.sources.githubStatus.state, "ok");
    assert.equal(snapshotPayload.journal.state, "ok");
    assert.equal(snapshotPayload.journal.recorded, true);
    assert.equal(typeof snapshotPayload.requestId, "string");
    assert.ok(snapshotResponse.headers.get("x-request-id"));

    const healthy = await request("/api/infra/github/incidents", "test-only-core-key");
    assert.equal(healthy.status, 200);
    const payload = await healthy.json();
    assert.equal(payload.ok, true);
    assert.ok(Array.isArray(payload.incidents));
    assert.equal(payload.active.status, "degraded");
    assert.equal(payload.incidents.length, 1);

    const journalPath = path.join(dataDir, "github-reliability-events.jsonl");
    fs.writeFileSync(journalPath, "{broken-json}\n");

    const corrupt = await request("/api/infra/github/incidents", "test-only-core-key");
    assert.equal(corrupt.status, 503);
    assert.equal((await corrupt.json()).error.code, "GITHUB_RELIABILITY_STORE_CORRUPT");

    const corruptAgain = await request("/api/infra/github/incidents", "test-only-core-key");
    assert.equal(corruptAgain.status, 503);
    assert.equal((await corruptAgain.json()).error.code, "GITHUB_RELIABILITY_STORE_CORRUPT");

    const limited = await request("/api/infra/github/incidents", "test-only-core-key");
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, "RATE_LIMITED");
    assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
