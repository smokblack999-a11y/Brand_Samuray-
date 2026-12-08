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
process.env.INFRA_RATE_LIMIT_MAX = "3";
process.env.INFRA_RATE_LIMIT_WINDOW_MS = "60000";
process.env.NODE_ENV = "test";

const { app } = require("./server");
const server = app.listen(0, "127.0.0.1");
let baseUrl;

async function request(apiKey) {
  const headers = {};
  if (apiKey !== undefined) headers["X-API-Key"] = apiKey;
  return fetch(`${baseUrl}/api/infra/github/incidents`, { headers });
}

test("GitHub infrastructure HTTP routes enforce auth, expose journal shape, fail closed and rate-limit", async () => {
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const unauthorized = await request("wrong-key");
    assert.equal(unauthorized.status, 401);
    assert.equal((await unauthorized.json()).error.code, "UNAUTHORIZED");

    const healthy = await request("test-only-core-key");
    assert.equal(healthy.status, 200);
    const payload = await healthy.json();
    assert.equal(payload.ok, true);
    assert.ok(Array.isArray(payload.incidents));
    assert.equal(payload.active, null);
    assert.equal(typeof payload.requestId, "string");
    assert.ok(healthy.headers.get("x-request-id"));

    const journalPath = path.join(dataDir, "github-reliability-events.jsonl");
    fs.writeFileSync(journalPath, "{broken-json}\\n");

    const corrupt = await request("test-only-core-key");
    assert.equal(corrupt.status, 503);
    assert.equal((await corrupt.json()).error.code, "GITHUB_RELIABILITY_STORE_CORRUPT");

    const corruptAgain = await request("test-only-core-key");
    assert.equal(corruptAgain.status, 503);
    assert.equal((await corruptAgain.json()).error.code, "GITHUB_RELIABILITY_STORE_CORRUPT");

    const limited = await request("test-only-core-key");
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, "RATE_LIMITED");
    assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
