"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-auto-service-"));
const port = 24000 + Math.floor(Math.random() * 12000);
const API_KEY = "test-auto-service-api-key";
const baseUrl = "http://127.0.0.1:" + port;
let child;

test.before(async () => {
  child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      DATA_DIR: dataDir,
      AUTO_REPLY: "false",
      OPENAI_API_KEY: "",
      CORE_API_KEY: API_KEY,
      TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret"
    },
    stdio: ["ignore", "ignore", "pipe"]
  });
  await new Promise((resolve, reject) => {
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    const timer = setTimeout(() => reject(new Error("server startup timeout: " + stderr.slice(-1500))), 12000);
    const poll = async () => {
      if (child.exitCode !== null) {
        clearTimeout(timer);
        reject(new Error("server exited: " + stderr.slice(-1500)));
        return;
      }
      try {
        const response = await fetch(baseUrl + "/health");
        if (response.ok) {
          clearTimeout(timer);
          resolve();
          return;
        }
      } catch {}
      setTimeout(poll, 100);
    };
    child.once("error", error => { clearTimeout(timer); reject(error); });
    poll();
  });
});

test.after(() => {
  child?.kill("SIGTERM");
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("auto-service audit endpoint requires Core API key", async () => {
  const response = await fetch(baseUrl + "/api/auto-service/revenue-audit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ currency: "KZT", leads: [] })
  });
  assert.equal(response.status, 401);
});

test("auto-service audit endpoint accepts redacted CSV and returns aggregate report", async () => {
  const csv = [
    "lead_id,created_at,first_response_at,outcome,source,service_type",
    "A,2026-12-01T09:00:00Z,2026-12-01T09:02:00Z,won,whatsapp,detailing",
    "B,2026-12-01T09:00:00Z,,lost,instagram,diagnostics"
  ].join("\n");
  const response = await fetch(baseUrl + "/api/auto-service/revenue-audit", {
    method: "POST",
    headers: { "X-API-Key": API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ currency: "KZT", slaMinutes: 5, csv })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.report.vertical, "auto_service");
  assert.equal(body.report.summary.totalLeads, 2);
  assert.equal(body.report.breakdown.bySource.whatsapp.totalLeads, 1);
  assert.ok(body.requestId);
});

test("auto-service audit endpoint rejects unsupported categories", async () => {
  const response = await fetch(baseUrl + "/api/auto-service/revenue-audit", {
    method: "POST",
    headers: { "X-API-Key": API_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      currency: "KZT",
      leads: [{ id: "X", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: null, outcome: "open", source: "customer@example.com" }]
    })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, "INVALID_METRIC");
});


test("auto-service API rejects unapproved CSV columns before analysis", async () => {
  const csv = [
    "lead_id,created_at,first_response_at,outcome,source,service_type,customer_email",
    "A,2026-12-01T09:00:00Z,,open,whatsapp,detailing,private@example.com"
  ].join("\n");
  const response = await fetch(baseUrl + "/api/auto-service/revenue-audit", {
    method: "POST",
    headers: { "X-API-Key": API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ currency: "KZT", csv })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, "INVALID_CSV");
  assert.ok(!JSON.stringify(body).includes("private@example.com"));
});

test("auto-service API rejects direct identifiers in JSON records", async () => {
  const response = await fetch(baseUrl + "/api/auto-service/revenue-audit", {
    method: "POST",
    headers: { "X-API-Key": API_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      currency: "KZT",
      leads: [{
        id: "A",
        createdAt: "2026-12-01T09:00:00Z",
        firstResponseAt: null,
        outcome: "open",
        source: "whatsapp",
        serviceType: "detailing",
        customerEmail: "private@example.com"
      }]
    })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, "INVALID_METRIC");
  assert.ok(!JSON.stringify(body).includes("private@example.com"));
});
