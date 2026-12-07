"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyTask, routeTask, normalizeTask } = require("./expert-router");

test("routes code debugging to code expert", () => {
  const result = classifyTask("Debug this Node.js API function and add regression tests");
  assert.equal(result.expert.id, "code");
  assert.ok(result.confidence > 0);
});

test("routes security reviews to security expert", () => {
  const result = classifyTask("Review authentication, secrets, permissions and vulnerabilities");
  assert.equal(result.expert.id, "security");
});

test("routes sales and lead work to revenue expert", () => {
  const result = classifyTask("Improve lead conversion, pricing and sales for local clients");
  assert.equal(result.expert.id, "revenue");
});

test("routes source-based investigation to research expert", () => {
  const result = classifyTask("Research recent studies and compare sources with evidence");
  assert.equal(result.expert.id, "research");
});

test("recognizes Russian specialist signals and risky actions", () => {
  assert.equal(classifyTask("Проверь безопасность и уязвимости авторизации").expert.id, "security");
  assert.equal(classifyTask("Исправь ошибку в коде и добавь тесты").expert.id, "code");
  assert.equal(classifyTask("Увеличь продажи и конверсию клиентов").expert.id, "revenue");
  assert.equal(classifyTask("Сделай исследование и сравни источники").expert.id, "research");
  assert.equal(classifyTask("Проанализируй скриншот").expert.id, "vision");
  assert.equal(classifyTask("Удалить базу данных").risk, "high");
});

test("routes visual input tasks to vision expert", () => {
  const result = classifyTask("Analyze this screenshot and extract text with OCR");
  assert.equal(result.expert.id, "vision");
});

test("uses general expert when no specialist signal exists", () => {
  const result = classifyTask("Help me organize my thoughts");
  assert.equal(result.expert.id, "general");
  assert.equal(result.confidence, 0.35);
});

test("high impact actions require human approval", () => {
  const result = classifyTask("Review this deployment plan and publish the release");
  assert.equal(result.risk, "high");
  assert.equal(result.policy, "human_approval_required");
});

test("routing never dispatches providers or side effects", () => {
  const result = routeTask("Debug this code and deploy the fix");
  assert.equal(result.dispatch, false);
  assert.equal(result.providerCall, false);
  assert.equal(result.sideEffects, false);
});

test("rejects empty and oversized tasks", () => {
  assert.throws(() => normalizeTask("  "), { code: "TASK_REQUIRED" });
  assert.throws(() => normalizeTask("x".repeat(12001)), { code: "TASK_TOO_LONG" });
});
