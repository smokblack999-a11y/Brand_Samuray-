"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createOllamaPlanner,
  parseModelPlan,
  isLoopbackUrl
} = require("./planner");

test("offline planner accepts only explicit read-only browser goal", () => {
  const { planGoal } = require("./planner");
  const plan = planGoal("browser read https://example.com");
  assert.equal(plan.accepted, true);
  assert.equal(plan.steps[0].tool, "browser.read");
  assert.deepEqual(plan.steps[0].input.steps, [{ action: "read", target: "body" }]);
  const caseSensitive = planGoal("browser read https://example.com/CaseSensitivePath");
  assert.equal(caseSensitive.steps[0].input.url, "https://example.com/CaseSensitivePath");
  assert.equal(planGoal("click the checkout button").accepted, false);
});

test("local Ollama planner sends bounded deterministic JSON request", async () => {
  let request;
  const planner = createOllamaPlanner({
    model: "test-model",
    fetch: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return {
        ok: true,
        json: async () => ({
          message: { content: JSON.stringify({
            rationale: "Read-only host health inspection",
            steps: [{ tool: "core.health", input: {} }]
          }) }
        })
      };
    }
  });
  const plan = await planner("проверь состояние ядра");
  assert.equal(request.url, "http://127.0.0.1:11434/api/chat");
  assert.equal(request.body.stream, false);
  assert.equal(request.body.options.temperature, 0);
  assert.equal(plan.accepted, true);
  assert.equal(plan.planner, "ollama-local-planner/v1");
  assert.equal(plan.steps[0].tool, "core.health");
});

test("local planner refuses non-loopback Ollama endpoints", () => {
  assert.throws(() => createOllamaPlanner({
    model: "test-model",
    baseUrl: "https://example.com"
  }), /OLLAMA_URL_MUST_BE_LOOPBACK/);
  assert.equal(isLoopbackUrl("http://127.0.0.1:11434"), true);
  assert.equal(isLoopbackUrl("http://192.168.1.2:11434"), false);
});

test("model output cannot authorize tools outside the allowlist", () => {
  assert.throws(() => parseModelPlan(JSON.stringify({
    rationale: "attempt",
    steps: [{ tool: "shell.exec", input: { command: "id" } }]
  })), /MODEL_PLAN_STEP_SCHEMA_INVALID/);
});

test("malformed and oversized model output is rejected", () => {
  assert.throws(() => parseModelPlan("not-json"), /MODEL_PLAN_JSON_INVALID/);
  assert.throws(() => parseModelPlan("x".repeat(17000)), /MODEL_PLAN_OUTPUT_INVALID/);
  assert.throws(() => parseModelPlan(JSON.stringify({
    rationale: "bad",
    steps: [],
    unrestricted: true
  })), /MODEL_PLAN_SCHEMA_INVALID/);
});

test("planner transport failure is represented as a bounded engine block", async () => {
  const planner = createOllamaPlanner({
    model: "test-model",
    fetch: async () => { throw new Error("connection_refused"); }
  });
  await assert.rejects(planner("status"), /connection_refused/);
});

test("model planner rejects unexpected step fields and tool arguments", () => {
  assert.throws(() => parseModelPlan(JSON.stringify({
    rationale: "bad",
    steps: [{ tool: "core.health", input: {}, execute: true }]
  })), /MODEL_PLAN_STEP_SCHEMA_INVALID/);
  assert.throws(() => parseModelPlan(JSON.stringify({
    rationale: "bad",
    steps: [{ tool: "core.health", input: { path: "/etc" } }]
  })), /MODEL_PLAN_STEP_SCHEMA_INVALID/);
});
