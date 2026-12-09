"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}

async function freePort() {
  const server = net.createServer();
  const port = await listen(server);
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function json(res, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": body.length });
  res.end(body);
}

async function waitForCore(url, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Core exited during startup: ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Core did not become healthy within six seconds");
}

test("Core Autonomous Engine routes enforce Core auth and proxy to the configured engine", { timeout: 20000 }, async () => {
  let lastAuthorization = null;
  let createdPayload = null;
  let manualPlanPayload = null;
  const engine = http.createServer(async (req, res) => {
    lastAuthorization = req.headers.authorization || null;
    if (lastAuthorization !== "Bearer engine-test-token") {
      return json(res, 401, { detail: "Unauthorized engine token" });
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    const payload = raw ? JSON.parse(raw) : null;

    if (req.method === "GET" && req.url === "/api/health") return json(res, 200, { ok: true, service: "SAMURAI Autonomous Engine" });
    if (req.method === "GET" && req.url === "/api/tasks") return json(res, 200, []);
    if (req.method === "POST" && req.url === "/api/tasks") {
      createdPayload = payload;
      return json(res, 201, { id: "mission-123", status: "draft", payload });
    }
    if (req.method === "GET" && req.url === "/api/tasks/mission-123") return json(res, 200, { id: "mission-123", status: "planned" });
    if (req.method === "GET" && req.url === "/api/tasks/mission-123/events") return json(res, 200, [{ id: 1, task_id: "mission-123", event: "created" }]);
    if (req.method === "POST" && req.url === "/api/tasks/mission-123/plan") return json(res, 200, { id: "mission-123", status: "planned" });
    if (req.method === "POST" && req.url === "/api/tasks/mission-123/plan/manual") {
      manualPlanPayload = payload;
      return json(res, 200, { id: "mission-123", status: "planned", plan: payload });
    }
    if (req.method === "POST" && req.url === "/api/tasks/mission-123/run") return json(res, 200, { ok: true, status: "queued", task_id: "mission-123" });
    if (req.method === "POST" && req.url === "/api/tasks/mission-123/approve?approved=false") return json(res, 200, { id: "mission-123", approved: false });
    if (req.method === "POST" && req.url === "/api/tasks/mission-123/stop") return json(res, 200, { id: "mission-123", status: "stopped" });
    return json(res, 404, { detail: "Not found" });
  });

  const enginePort = await listen(engine);
  const corePort = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-core-engine-"));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: __dirname,
    stdio: "ignore",
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(corePort),
      DATA_DIR: dataDir,
      CORE_API_KEY: "core-test-key",
      TELEGRAM_WEBHOOK_SECRET: "webhook-test-key",
      SAMURAI_AUTONOMOUS_ENGINE_URL: `http://127.0.0.1:${enginePort}`,
      SAMURAI_AUTONOMOUS_ENGINE_TOKEN: "engine-test-token",
      SAMURAI_AUTONOMOUS_ENGINE_TIMEOUT_MS: "3000",
    },
  });

  const base = `http://127.0.0.1:${corePort}`;
  const headers = { "X-API-Key": "core-test-key", "Content-Type": "application/json" };

  try {
    await waitForCore(`${base}/health`, child);

    const unauthorized = await fetch(`${base}/api/autonomous/health`);
    assert.equal(unauthorized.status, 401);

    const health = await fetch(`${base}/api/autonomous/health`, { headers });
    assert.equal(health.status, 200);
    assert.equal((await health.json()).engine.service, "SAMURAI Autonomous Engine");
    assert.equal(lastAuthorization, "Bearer engine-test-token");

    const listed = await fetch(`${base}/api/autonomous/missions`, { headers });
    assert.equal(listed.status, 200);
    assert.deepEqual((await listed.json()).missions, []);

    const payload = { name: "Local bridge test", goal: "Run the approved local test mission.", start_url: "https://example.test", outcome_a: { kind: "url_contains", value: "/done" }, outcome_b: { kind: "text_contains", value: "Completed" } };
    const created = await fetch(`${base}/api/autonomous/missions`, {
      method: "POST", headers, body: JSON.stringify(payload),
    });
    assert.equal(created.status, 201);
    assert.deepEqual(createdPayload, payload);
    assert.equal((await created.json()).mission.id, "mission-123");

    const mission = await fetch(`${base}/api/autonomous/missions/mission-123`, { headers });
    assert.equal(mission.status, 200);
    assert.equal((await mission.json()).mission.status, "planned");

    const events = await fetch(`${base}/api/autonomous/missions/mission-123/events`, { headers });
    assert.equal(events.status, 200);
    assert.equal((await events.json()).events[0].event, "created");

    const plan = await fetch(`${base}/api/autonomous/missions/mission-123/plan`, { method: "POST", headers });
    assert.equal(plan.status, 200);

    const manualPlanPayloadExpected = {
      title: "Manual bridge plan",
      summary: "No LLM is required",
      steps: [{ id: "inspect", action: "inspect" }],
      outcome_a: { kind: "url_contains", value: "/done" },
      outcome_b: { kind: "text_contains", value: "Completed" },
    };
    const manualPlan = await fetch(`${base}/api/autonomous/missions/mission-123/plan/manual`, {
      method: "POST", headers, body: JSON.stringify(manualPlanPayloadExpected),
    });
    assert.equal(manualPlan.status, 200);
    assert.deepEqual(manualPlanPayload, manualPlanPayloadExpected);

    const invalidManualPlan = await fetch(`${base}/api/autonomous/missions/mission-123/plan/manual`, {
      method: "POST", headers, body: JSON.stringify([]),
    });
    assert.equal(invalidManualPlan.status, 400);
    const run = await fetch(`${base}/api/autonomous/missions/mission-123/run`, { method: "POST", headers });
    assert.equal(run.status, 200);
    assert.deepEqual((await run.json()).result, { ok: true, status: "queued", task_id: "mission-123" });

    const invalidApproval = await fetch(`${base}/api/autonomous/missions/mission-123/approve`, {
      method: "POST", headers, body: JSON.stringify({ approved: "false" }),
    });
    assert.equal(invalidApproval.status, 400);

    const approval = await fetch(`${base}/api/autonomous/missions/mission-123/approve`, {
      method: "POST", headers, body: JSON.stringify({ approved: false }),
    });
    assert.equal(approval.status, 200);
    assert.equal((await approval.json()).result.approved, false);

    const stopped = await fetch(`${base}/api/autonomous/missions/mission-123/stop`, { method: "POST", headers });
    assert.equal(stopped.status, 200);
    assert.equal((await stopped.json()).result.status, "stopped");
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 2000))]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    await new Promise(resolve => engine.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
