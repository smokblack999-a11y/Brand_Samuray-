"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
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

async function waitForHttp(url, child, label) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(label + " exited during startup: " + child.exitCode);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return response;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(label + " did not become healthy within ten seconds");
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    once(child, "exit"),
    new Promise(resolve => setTimeout(resolve, 2500)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

const engineSource = process.env.SAMURAI_ENGINE_SOURCE_DIR;
test(
  "Core bridge interoperates with the real pinned FastAPI Engine over localhost",
  { skip: !engineSource, timeout: 45000 },
  async () => {
    const engineRoot = path.resolve(engineSource);
    assert.ok(fs.existsSync(path.join(engineRoot, "app", "main.py")), "Engine source checkout is missing app/main.py");

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-real-engine-contract-"));
    const engineData = path.join(tempRoot, "engine-data");
    const coreData = path.join(tempRoot, "core-data");
    fs.mkdirSync(engineData, { recursive: true, mode: 0o700 });
    fs.mkdirSync(coreData, { recursive: true, mode: 0o700 });

    const enginePort = await freePort();
    const corePort = await freePort();
    const engineToken = "local-ci-engine-token";
    const coreKey = "local-ci-core-key";
    let engineChild;
    let coreChild;

    try {
      engineChild = spawn(process.env.PYTHON_BIN || "python", [
        "-m", "uvicorn", "app.main:app",
        "--host", "127.0.0.1",
        "--port", String(enginePort),
        "--log-level", "warning",
      ], {
        cwd: engineRoot,
        stdio: "ignore",
        env: {
          ...process.env,
          SAMURAI_HOST: "127.0.0.1",
          SAMURAI_PORT: String(enginePort),
          SAMURAI_API_TOKEN: engineToken,
          SAMURAI_DATA_DIR: engineData,
          SAMURAI_LLM_API_KEY: "",
          SAMURAI_LLM_MODEL: "",
          SAMURAI_ALLOW_PRIVATE_TARGETS: "false",
          PYTHONDONTWRITEBYTECODE: "1",
          PYTHONUNBUFFERED: "1",
        },
      });

      const engineBase = "http://127.0.0.1:" + enginePort;
      const health = await waitForHttp(engineBase + "/api/health", engineChild, "FastAPI Engine");
      const healthBody = await health.json();
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.service, "SAMURAI AUTONOMOUS ENGINE");

      const directUnauthenticated = await fetch(engineBase + "/api/tasks");
      assert.equal(directUnauthenticated.status, 401, "Engine task API must reject requests without Bearer auth");

      coreChild = spawn(process.execPath, ["server.js"], {
        cwd: __dirname,
        stdio: "ignore",
        env: {
          ...process.env,
          NODE_ENV: "test",
          PORT: String(corePort),
          DATA_DIR: coreData,
          CORE_API_KEY: coreKey,
          TELEGRAM_WEBHOOK_SECRET: "local-ci-webhook-secret",
          SAMURAI_AUTONOMOUS_ENGINE_URL: engineBase,
          SAMURAI_AUTONOMOUS_ENGINE_TOKEN: engineToken,
          SAMURAI_AUTONOMOUS_ENGINE_TIMEOUT_MS: "5000",
        },
      });

      const coreBase = "http://127.0.0.1:" + corePort;
      await waitForHttp(coreBase + "/health", coreChild, "Core API");
      const headers = { "X-API-Key": coreKey, "Content-Type": "application/json" };

      const listBefore = await fetch(coreBase + "/api/autonomous/missions", { headers });
      assert.equal(listBefore.status, 200);
      assert.deepEqual((await listBefore.json()).missions, []);

      const taskPayload = {
        name: "Real FastAPI contract check",
        direction: "website_automation",
        goal: "Inspect one approved page and verify the declared outcome without executing browser actions.",
        start_url: "https://example.com/",
        outcome_a: { kind: "url_contains", value: "/success" },
        outcome_b: { kind: "text_contains", value: "SAMURAI_TEST_FAILURE" },
        run_mode: "dry_run",
        max_actions: 3,
      };

      const created = await fetch(coreBase + "/api/autonomous/missions", {
        method: "POST",
        headers,
        body: JSON.stringify(taskPayload),
      });
      assert.equal(created.status, 201);
      const createdBody = await created.json();
      assert.equal(createdBody.ok, true);
      assert.equal(createdBody.mission.status, "draft");
      const taskId = createdBody.mission.id;
      assert.match(taskId, /^[a-f0-9]{12}$/);

      const listAfter = await fetch(coreBase + "/api/autonomous/missions", { headers });
      assert.equal(listAfter.status, 200);
      const listBody = await listAfter.json();
      assert.equal(listBody.missions.length, 1);
      assert.equal(listBody.missions[0].id, taskId);

      const fetched = await fetch(coreBase + "/api/autonomous/missions/" + taskId, { headers });
      assert.equal(fetched.status, 200);
      assert.equal((await fetched.json()).mission.id, taskId);

      const events = await fetch(coreBase + "/api/autonomous/missions/" + taskId + "/events", { headers });
      assert.equal(events.status, 200);
      const eventsBody = await events.json();
      assert.ok(Array.isArray(eventsBody.events), "FastAPI events array must survive the Core response envelope");

      const manualPlanPayload = {
        title: "No-LLM contract plan",
        summary: "One inspect step; this integration test does not start a browser worker.",
        steps: [{ id: "inspect-only", action: "inspect" }],
        outcome_a: taskPayload.outcome_a,
        outcome_b: taskPayload.outcome_b,
      };
      const manualPlan = await fetch(coreBase + "/api/autonomous/missions/" + taskId + "/plan/manual", {
        method: "POST",
        headers,
        body: JSON.stringify(manualPlanPayload),
      });
      assert.equal(manualPlan.status, 200);
      const planBody = await manualPlan.json();
      assert.equal(planBody.ok, true);
      assert.equal(planBody.mission.status, "planned");
      assert.equal(planBody.mission.plan.title, manualPlanPayload.title);
      assert.equal(planBody.mission.plan.steps[0].action, "inspect");

      const updated = await fetch(coreBase + "/api/autonomous/missions/" + taskId, { headers });
      assert.equal((await updated.json()).mission.status, "planned");

      const rejectedExtraField = await fetch(coreBase + "/api/autonomous/missions", {
        method: "POST",
        headers,
        body: JSON.stringify({ ...taskPayload, unexpected_client_field: true }),
      });
      assert.equal(rejectedExtraField.status, 422, "Strict FastAPI model must reject undeclared fields");

      const invalidApproval = await fetch(coreBase + "/api/autonomous/missions/" + taskId + "/approve", {
        method: "POST",
        headers,
        body: JSON.stringify({ approved: false }),
      });
      assert.equal(invalidApproval.status, 409, "Approval must be rejected unless Engine is awaiting approval");
    } finally {
      await stopChild(coreChild);
      await stopChild(engineChild);
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }
);
