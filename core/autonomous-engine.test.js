"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  AutonomousEngineError,
  engineConfig,
  createAutonomousEngineClient,
} = require("./autonomous-engine");

const env = {
  SAMURAI_AUTONOMOUS_ENGINE_URL: "https://engine.example.test",
  SAMURAI_AUTONOMOUS_ENGINE_TOKEN: "test-secret",
};

test("engineConfig fails closed when URL or token is missing", () => {
  assert.throws(
    () => engineConfig({}),
    error => error instanceof AutonomousEngineError && error.code === "AUTONOMOUS_ENGINE_NOT_CONFIGURED"
  );
});

test("engineConfig rejects remote plain HTTP and URL credentials", () => {
  assert.throws(
    () => engineConfig({ ...env, SAMURAI_AUTONOMOUS_ENGINE_URL: "http://engine.example.test" }),
    error => error.code === "AUTONOMOUS_ENGINE_URL_UNSAFE"
  );
  assert.throws(
    () => engineConfig({ ...env, SAMURAI_AUTONOMOUS_ENGINE_URL: "https://user:pass@engine.example.test" }),
    error => error.code === "AUTONOMOUS_ENGINE_URL_UNSAFE"
  );
});

test("engineConfig permits HTTP only for localhost development", () => {
  const config = engineConfig({
    SAMURAI_AUTONOMOUS_ENGINE_URL: "http://127.0.0.1:8088/",
    SAMURAI_AUTONOMOUS_ENGINE_TOKEN: "local-token",
  });
  assert.equal(config.baseUrl, "http://127.0.0.1:8088");
});

test("createMission sends the Core-held bearer token and JSON payload", async () => {
  const calls = [];
  const client = createAutonomousEngineClient({
    env,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 201, json: async () => ({ id: "mission-123", status: "draft" }) };
    },
  });
  const payload = { goal: "Complete the approved workflow.", start_url: "https://example.test" };
  const result = await client.createMission(payload);

  assert.deepEqual(result, { id: "mission-123", status: "draft" });
  assert.equal(calls[0].url, "https://engine.example.test/api/tasks");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[0].options.headers.Authorization, "Bearer test-secret");
  assert.equal(calls[0].options.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].options.body), payload);
});

test("mission identifiers are restricted before a request is made", async () => {
  let called = false;
  const client = createAutonomousEngineClient({
    env,
    fetchImpl: async () => { called = true; return { ok: true, status: 200, json: async () => ({}) }; },
  });
  assert.throws(
    () => client.getMission("../secrets"),
    error => error.code === "MISSION_ID_INVALID" && error.status === 400
  );
  assert.equal(called, false);
});

test("mission actions use fixed endpoint paths and approval boolean", async () => {
  const urls = [];
  const client = createAutonomousEngineClient({
    env,
    fetchImpl: async (url, options) => {
      urls.push({ url, method: options.method });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  await client.planMission("abc123");
  await client.runMission("abc123");
  await client.approveMission("abc123", false);
  await client.stopMission("abc123");
  assert.deepEqual(urls, [
    { url: "https://engine.example.test/api/tasks/abc123/plan", method: "POST" },
    { url: "https://engine.example.test/api/tasks/abc123/run", method: "POST" },
    { url: "https://engine.example.test/api/tasks/abc123/approve?approved=false", method: "POST" },
    { url: "https://engine.example.test/api/tasks/abc123/stop", method: "POST" },
  ]);
});

test("upstream policy errors preserve safe status and detail", async () => {
  const client = createAutonomousEngineClient({
    env,
    fetchImpl: async () => ({
      ok: false,
      status: 422,
      json: async () => ({ detail: "Mission plan failed validation" }),
    }),
  });
  await assert.rejects(
    () => client.planMission("abc123"),
    error => error.code === "AUTONOMOUS_ENGINE_REQUEST_FAILED" &&
      error.status === 422 && error.message === "Mission plan failed validation"
  );
});

test("network failures return a sanitized unavailable error", async () => {
  const client = createAutonomousEngineClient({
    env,
    fetchImpl: async () => { throw new Error("secret host/token detail"); },
  });
  await assert.rejects(
    () => client.health(),
    error => error.code === "AUTONOMOUS_ENGINE_UNREACHABLE" &&
      error.status === 503 && !error.message.includes("secret")
  );
});



test("engineConfig rejects control characters in token and normalizes invalid timeout", () => {
  assert.throws(
    () => engineConfig({ ...env, SAMURAI_AUTONOMOUS_ENGINE_TOKEN: "bad\ntoken" }),
    error => error.code === "AUTONOMOUS_ENGINE_TOKEN_INVALID"
  );
  const config = engineConfig({ ...env, SAMURAI_AUTONOMOUS_ENGINE_TIMEOUT_MS: "not-a-number" });
  assert.equal(config.timeoutMs, 15000);
});



test("manual mission plans are proxied to the dedicated no-LLM endpoint", async () => {
  const calls = [];
  const client = createAutonomousEngineClient({
    env,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ id: "mission-123", status: "planned" }) };
    },
  });
  const plan = {
    title: "Manual plan",
    summary: "No external planner required",
    steps: [{ id: "inspect", action: "inspect" }],
  };
  await client.planManualMission("mission-123", plan);
  assert.equal(calls[0].url, "https://engine.example.test/api/tasks/mission-123/plan/manual");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.redirect, "error");
  assert.deepEqual(JSON.parse(calls[0].options.body), plan);
});
