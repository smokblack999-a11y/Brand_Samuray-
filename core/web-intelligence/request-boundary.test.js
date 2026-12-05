"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { createJsonBodyParser, createJsonBodyErrorHandler } = require("./request-boundary");

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try { await fn("http://127.0.0.1:" + address.port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function errorBody(code, message, requestId) {
  return { ok: false, error: { code, message, requestId: requestId || null } };
}

test("32 KiB request ceiling applies to both versioned and compatibility paths", async () => {
  const app = express();
  app.use(createJsonBodyParser(express, { generalLimit: "64kb", webIntelligenceLimit: "32kb" }));
  app.post(["/api/v1/web-intelligence/test", "/api/web-intelligence/test", "/api/other"], (req, res) => res.json({ ok: true }));
  app.use(createJsonBodyErrorHandler(errorBody));

  await withServer(app, async base => {
    const payload = JSON.stringify({ value: "x".repeat(40 * 1024) });
    for (const route of ["/api/v1/web-intelligence/test", "/api/web-intelligence/test"]) {
      const response = await fetch(base + route, {
        method: "POST", headers: { "content-type": "application/json" }, body: payload
      });
      assert.equal(response.status, 413);
      assert.equal((await response.json()).error.code, "REQUEST_TOO_LARGE");
    }

    const other = await fetch(base + "/api/other", {
      method: "POST", headers: { "content-type": "application/json" }, body: payload
    });
    assert.equal(other.status, 200);
  });
});

test("malformed Web Intelligence JSON returns a bounded JSON error", async () => {
  const app = express();
  app.use(createJsonBodyParser(express));
  app.post("/api/v1/web-intelligence/test", (_req, res) => res.json({ ok: true }));
  app.use(createJsonBodyErrorHandler(errorBody));

  await withServer(app, async base => {
    const response = await fetch(base + "/api/v1/web-intelligence/test", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{broken"
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error.code, "INVALID_JSON");
  });
});
