"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const pair = crypto.generateKeyPairSync("ed25519");
const privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
const gatewayKey = "test-engine-gateway-key-123456";
const records = [];
let engineServer;
let coreProcess;
let corePort;
let enginePort;

function decode(segment) {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
}

async function waitFor(url, child) {
  const started = Date.now();
  while (Date.now() - started < 10000) {
    if (child.exitCode !== null) throw new Error("Core server exited during test startup");
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Core gateway test server startup timeout");
}

async function coreRequest(route, options = {}) {
  return fetch("http://127.0.0.1:" + corePort + route, {
    ...options,
    headers: {
      "X-Engine-Gateway-Key": gatewayKey,
      ...(options.headers || {})
    }
  });
}

test.before(async () => {
  engineServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const token = String(req.headers.authorization || "").replace(/^Bearer /, "");
    const [head, body, signature] = token.split(".");
    let verified = false;
    let claims = null;
    try {
      claims = decode(body);
      verified = decode(head).alg === "EdDSA" &&
        crypto.verify(null, Buffer.from(head + "." + body), pair.publicKey, Buffer.from(signature, "base64url"));
    } catch {}
    records.push({ method: req.method, url: req.url, verified, claims, body: Buffer.concat(chunks).toString("utf8") });
    res.writeHead(201, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, gateway: true }));
  });
  await new Promise(resolve => engineServer.listen(0, "127.0.0.1", resolve));
  enginePort = engineServer.address().port;

  const probe = http.createServer();
  await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  corePort = probe.address().port;
  await new Promise(resolve => probe.close(resolve));

  const dataDir = require("node:fs").mkdtempSync(path.join(os.tmpdir(), "samurai-engine-gateway-"));
  coreProcess = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(corePort),
      DATA_DIR: dataDir,
      CORE_API_KEY: "test-core-api-key-123456",
      ENGINE_GATEWAY_API_KEY: gatewayKey,
      SAMURAI_ENGINE_URL: "http://127.0.0.1:" + enginePort,
      CORE_ENGINE_ED25519_PRIVATE_KEY: privatePem,
      CORE_ENGINE_KEY_ID: "core-test-key",
      CORE_ENGINE_ISSUER: "samurai-core",
      CORE_ENGINE_AUDIENCE: "samurai-engine",
      TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret-123456",
      OPENAI_API_KEY: ""
    },
    stdio: ["ignore", "ignore", "pipe"]
  });
  await waitFor("http://127.0.0.1:" + corePort + "/health", coreProcess);
});

test.after(async () => {
  coreProcess?.kill("SIGTERM");
  if (engineServer) await new Promise(resolve => engineServer.close(resolve));
});

test("Engine gateway requires its own server-to-server key", async () => {
  const response = await fetch("http://127.0.0.1:" + corePort + "/api/engine/tasks");
  assert.equal(response.status, 401);
});

test("Core signs collection-level task creation with tasks:create", async () => {
  const response = await coreRequest("/api/engine/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "integration-check" })
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { ok: true, gateway: true });
  const record = records.at(-1);
  assert.equal(record.verified, true);
  assert.equal(record.method, "POST");
  assert.equal(record.url, "/api/tasks");
  assert.equal(record.claims.iss, "samurai-core");
  assert.equal(record.claims.aud, "samurai-engine");
  assert.equal(record.claims.scope, "tasks:create");
  assert.equal("task_id" in record.claims, false);
  assert.deepEqual(JSON.parse(record.body), { name: "integration-check" });
});

test("Core binds approval assertion to exact task and explicit decision", async () => {
  const response = await coreRequest("/api/engine/tasks/task-abc/approve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approved: false })
  });
  assert.equal(response.status, 201);
  const record = records.at(-1);
  assert.equal(record.verified, true);
  assert.equal(record.url, "/api/tasks/task-abc/approve?approved=false");
  assert.equal(record.claims.scope, "tasks:approve");
  assert.equal(record.claims.task_id, "task-abc");
  assert.ok(record.claims.exp - record.claims.iat <= 60);
});

test("Core rejects invalid task IDs and missing approval decisions", async () => {
  const invalid = await coreRequest("/api/engine/tasks/task.id/stop", { method: "POST" });
  assert.equal(invalid.status, 400);
  const missing = await coreRequest("/api/engine/tasks/task-abc/approve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  });
  assert.equal(missing.status, 400);
});
