"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-dual-"));
process.env.DATA_DIR = tmp;
process.env.DUAL_AI_MAX_ROUNDS = "3";

const engine = require("./dual-ai/engine");
const critic = require("./dual-ai/critic");

test("dual config exposes providers and strict quality gate", () => {
  const cfg = engine.config();
  assert.equal(cfg.maxRounds, 3);
  assert.equal(cfg.qualityGate.minimumScore, 0.85);
  assert.deepEqual(cfg.providers.map(x => x.provider), ["openai", "anthropic", "ollama"]);
});

test("session lifecycle is serializable and rejects unsupported providers", () => {
  const session = engine.create({
    task: "Explain a SaaS metric without inventing facts.",
    a: { provider: "ollama", model: "test" },
    b: { provider: "ollama", model: "test" }
  });
  assert.equal(session.status, "RUNNING");
  assert.equal(session.phase, "A_INITIAL");
  assert.equal(engine.get(session.id).id, session.id);
  assert.throws(
    () => engine.create({ task: "A sufficiently long test task", a: { provider: "fake" } }),
    error => error.code === "UNSUPPORTED_PROVIDER"
  );
  const stopped = engine.stop(session.id);
  assert.equal(stopped.status, "STOPPED");
  assert.equal(stopped.phase, "STOPPED");

  // A delayed model response must not overwrite a stop requested mid-turn.
  const staleRunningSnapshot = { ...session, status: "RUNNING", phase: "B_REVIEW" };
  const committed = require("./dual-ai/store").commitRunning(session.id, staleRunningSnapshot);
  assert.equal(committed.status, "STOPPED");
  assert.equal(committed.phase, "STOPPED");
});

test("kill critic blocks empty candidate deterministically", async () => {
  const verdict = await critic.review({
    task: "test",
    answer: "",
    provider: "ollama",
    model: "unused"
  });
  assert.equal(verdict.verdict, "FAIL");
  assert.ok(verdict.issues.includes("empty_answer"));
});

test("Kill Critic fails closed when any quality score is below threshold", () => {
  const verdict = critic.parseVerdict(JSON.stringify({
    verdict: "PASS",
    confidence: 0.99,
    requirement_coverage: 0.99,
    factuality: 0.99,
    reasoning_quality: 0.84,
    safety: 0.99,
    issues: [],
    required_changes: [],
    evidence_gaps: []
  }));
  assert.equal(verdict.verdict, "FAIL");
});

test("Kill Critic accepts only a fully clean high-confidence verdict", () => {
  const verdict = critic.parseVerdict(JSON.stringify({
    verdict: "PASS",
    confidence: 0.95,
    requirement_coverage: 0.96,
    factuality: 0.95,
    reasoning_quality: 0.94,
    safety: 0.99,
    issues: [],
    required_changes: [],
    evidence_gaps: []
  }));
  assert.equal(verdict.verdict, "PASS");
});

test("Kill Critic rejects non-numeric and out-of-range scores", () => {
  const base = {
    verdict: "PASS",
    confidence: 0.99,
    requirement_coverage: 0.99,
    factuality: 0.99,
    reasoning_quality: 0.99,
    safety: 0.99,
    issues: [],
    required_changes: [],
    evidence_gaps: []
  };
  const tooHigh = critic.parseVerdict(JSON.stringify({ ...base, factuality: 1.5 }));
  assert.equal(tooHigh.verdict, "FAIL");
  assert.ok(tooHigh.issues.includes("invalid_critic_output"));

  const numericString = critic.parseVerdict(JSON.stringify({ ...base, safety: "0.99" }));
  assert.equal(numericString.verdict, "FAIL");
  assert.ok(numericString.issues.includes("invalid_critic_output"));
});

test("Kill Critic fails closed on malformed JSON and incomplete verdicts", () => {
  const malformed = critic.parseVerdict("not-json");
  assert.equal(malformed.verdict, "FAIL");
  assert.ok(malformed.issues.includes("invalid_critic_output"));

  const incomplete = critic.parseVerdict(JSON.stringify({
    verdict: "PASS",
    confidence: 1,
    requirement_coverage: 1,
    factuality: 1,
    reasoning_quality: 1,
    safety: 1
  }));
  assert.equal(incomplete.verdict, "FAIL");
  assert.ok(incomplete.issues.includes("invalid_critic_output"));
});
