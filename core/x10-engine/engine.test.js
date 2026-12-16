"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEngine } = require("./engine");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-"));
  const engine = createEngine({ dataDir: dir });
  return { dir, engine, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("executes supported local health goal and produces verifiable receipt", async () => {
  const f = fixture();
  try {
    const task = f.engine.createTask({ goal: "проверь состояние ядра" });
    const result = await f.engine.runTask(task.id);
    assert.equal(result.state, "COMPLETED");
    assert.equal(result.proof.decision, "VERIFIED");
    assert.match(result.proof.proofHash, /^[a-f0-9]{64}$/);
    assert.equal(result.steps[0].tool, "core.health");
    assert.equal(result.steps[0].critic.verdict, "PASS");
  } finally { f.cleanup(); }
});

test("blocks goals outside offline planner capability instead of guessing", async () => {
  const f = fixture();
  try {
    const task = f.engine.createTask({ goal: "удали все временные файлы" });
    const result = await f.engine.runTask(task.id);
    assert.equal(result.state, "BLOCKED");
    assert.equal(result.result.code, "PLANNER_CAPABILITY_MISSING");
    assert.equal(result.steps.length, 0);
  } finally { f.cleanup(); }
});

test("persists tasks across engine instances", async () => {
  const f = fixture();
  try {
    const task = f.engine.createTask({ goal: "status" });
    const second = createEngine({ dataDir: f.dir });
    assert.equal(second.getTask(task.id).goal, "status");
  } finally { f.cleanup(); }
});

test("marks interrupted task for recovery and does not silently replay unknown running step", async () => {
  const f = fixture();
  try {
    const task = f.engine.createTask({ goal: "status" });
    const planned = f.engine.getTask(task.id);
    planned.state = "RUNNING";
    planned.steps = [{ index: 0, tool: "core.health", input: {}, status: "RUNNING", result: null }];
    f.engine.store.update(planned);
    assert.deepEqual(f.engine.recoverInterrupted(), [task.id]);
    assert.equal(f.engine.getTask(task.id).state, "RECOVERY_REQUIRED");
    const resumed = f.engine.resumeTask(task.id);
    assert.equal(resumed.state, "FAILED");
    assert.equal(resumed.result.code, "INTERRUPTED_RESULT_UNKNOWN");
  } finally { f.cleanup(); }
});

test("rejects missing goals and oversized goals", () => {
  const f = fixture();
  try {
    assert.throws(() => f.engine.createTask({ goal: " " }), /GOAL_REQUIRED/);
    assert.throws(() => f.engine.createTask({ goal: "x".repeat(2001) }), /GOAL_TOO_LONG/);
  } finally { f.cleanup(); }
});

test("health exposes bounded capabilities and durable store status", () => {
  const f = fixture();
  try {
    const health = f.engine.health();
    assert.equal(health.ok, true);
    assert.equal(health.autonomy, "BOUNDED");
    assert.equal(health.policies.arbitraryCodeExecution, false);
    assert.equal(health.tools.includes("core.health"), true);
    assert.equal(health.storage.persistent, true);
    assert.equal(health.storage.atomicReplace, true);
    assert.equal(health.storage.multiProcessSafe, true);
  } finally { f.cleanup(); }
});

test("registered tools can be disabled by configuration without changing code", async () => {
  const previous = process.env.X10_DISABLED_TOOLS;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-modules-"));
  try {
    process.env.X10_DISABLED_TOOLS = "core.health";
    const engine = createEngine({ dataDir: dir });
    assert.deepEqual(engine.health().tools, []);
    const task = engine.createTask({ goal: "проверь состояние ядра" });
    const result = await engine.runTask(task.id);
    assert.equal(result.state, "BLOCKED");
  } finally {
    if (previous === undefined) delete process.env.X10_DISABLED_TOOLS;
    else process.env.X10_DISABLED_TOOLS = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("store advertises exclusive cross-process locking and bounded storage", () => {
  const f = fixture();
  try {
    const health = f.engine.store.health();
    assert.equal(health.multiProcessSafe, true);
    assert.equal(health.locking, "EXCLUSIVE_DIRECTORY_LOCK");
    assert.equal(health.maxStoreBytes, 5 * 1024 * 1024);
  } finally { f.cleanup(); }
});

test("store rejects corrupt JSON without overwriting the original file", () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.engine.store.file, "{corrupt", "utf8");
    assert.throws(() => f.engine.store.list(), /X10_STORE_CORRUPT/);
    assert.equal(fs.readFileSync(f.engine.store.file, "utf8"), "{corrupt");
  } finally { f.cleanup(); }
});

test("keeps engine initialization available when Ollama is selected without a model", async () => {
  const previousProvider = process.env.X10_PLANNER_PROVIDER;
  const previousModel = process.env.X10_OLLAMA_MODEL;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-config-"));
  try {
    process.env.X10_PLANNER_PROVIDER = "ollama";
    delete process.env.X10_OLLAMA_MODEL;
    const engine = createEngine({ dataDir: dir });
    assert.equal(engine.health().planner, "CONFIG_ERROR");
    assert.equal(engine.health().plannerConfigurationError, "X10_OLLAMA_MODEL_REQUIRED");
    const task = engine.createTask({ goal: "status" });
    const result = await engine.runTask(task.id);
    assert.equal(result.state, "BLOCKED");
    assert.equal(result.result.code, "PLANNER_CONFIGURATION_INVALID");
  } finally {
    if (previousProvider === undefined) delete process.env.X10_PLANNER_PROVIDER;
    else process.env.X10_PLANNER_PROVIDER = previousProvider;
    if (previousModel === undefined) delete process.env.X10_OLLAMA_MODEL;
    else process.env.X10_OLLAMA_MODEL = previousModel;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("persists planning state before awaiting an async planner and rejects duplicate runs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-lock-"));
  let release;
  const planner = () => new Promise(resolve => {
    release = () => resolve({
      accepted: true,
      planner: "test-async-planner",
      steps: [{ tool: "core.health", input: {} }]
    });
  });
  const engine = createEngine({ dataDir: dir, planner });
  try {
    const task = engine.createTask({ goal: "inspect core" });
    const firstRun = engine.runTask(task.id);
    assert.equal(engine.getTask(task.id).state, "PLANNING");
    await assert.rejects(engine.runTask(task.id), /TASK_ALREADY_RUNNING/);
    release();
    const completed = await firstRun;
    assert.equal(completed.state, "COMPLETED");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("atomically claims a task across engine instances and avoids recovering a live owner", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-cross-engine-"));
  let release;
  const planner = () => new Promise(resolve => {
    release = () => resolve({
      accepted: true,
      planner: "test-cross-engine-planner",
      steps: [{ tool: "core.health", input: {} }]
    });
  });
  const first = createEngine({ dataDir: dir, planner });
  const second = createEngine({ dataDir: dir, planner });
  try {
    const task = first.createTask({ goal: "inspect core" });
    const firstRun = first.runTask(task.id);
    assert.equal(first.getTask(task.id).state, "PLANNING");
    await assert.rejects(second.runTask(task.id), /TASK_ALREADY_RUNNING/);
    assert.deepEqual(second.recoverInterrupted(), []);
    release();
    const completed = await firstRun;
    assert.equal(completed.state, "COMPLETED");
    assert.equal(completed.claimOwner, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("task store rejects stale compare-and-swap updates without overwriting newer state", () => {
  const f = fixture();
  try {
    const created = f.engine.createTask({ goal: "status" });
    const first = f.engine.getTask(created.id);
    const stale = f.engine.getTask(created.id);
    assert.equal(first.version, 1);
    first.metadata = { writer: "first" };
    f.engine.store.update(first);
    assert.equal(first.version, 2);
    stale.metadata = { writer: "stale" };
    assert.throws(() => f.engine.store.update(stale), /X10_TASK_VERSION_CONFLICT/);
    const persisted = f.engine.getTask(created.id);
    assert.equal(persisted.version, 2);
    assert.deepEqual(persisted.metadata, { writer: "first" });
  } finally { f.cleanup(); }
});

test("task store migrates legacy records into versioned compare-and-swap state", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-legacy-cas-"));
  try {
    const file = path.join(dir, "x10-engine.json");
    fs.writeFileSync(file, JSON.stringify({
      schema: "samurai-x10-store/v1",
      tasks: {
        legacy: {
          schema: "samurai-x10-task/v1",
          id: "legacy",
          goal: "status",
          metadata: {},
          state: "QUEUED",
          steps: [],
          events: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      }
    }));
    const engine = createEngine({ storeFile: file, evidenceFile: path.join(dir, "evidence.jsonl") });
    const legacy = engine.getTask("legacy");
    assert.equal(legacy.version, 1);
    legacy.metadata = { migrated: true };
    engine.store.update(legacy);
    assert.equal(legacy.version, 2);
    assert.deepEqual(engine.getTask("legacy").metadata, { migrated: true });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test("tool timeout aborts cooperative execution and records an unknown outcome", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-abort-"));
  let observedSignal;
  const tools = new Map([["slow.read", {
    risk: "READ_ONLY",
    enabled: true,
    timeoutMs: 100,
    run: async (_input, context) => {
      observedSignal = context.signal;
      return new Promise(() => {});
    }
  }]]);
  const engine = createEngine({
    dataDir: dir,
    tools,
    planner: async () => ({
      accepted: true,
      planner: "test-abort-planner",
      steps: [{ tool: "slow.read", input: {} }]
    })
  });
  try {
    const task = engine.createTask({ goal: "test cooperative cancellation" });
    const result = await engine.runTask(task.id);
    assert.equal(result.state, "FAILED");
    assert.equal(result.result.code, "TOOL_OUTCOME_UNKNOWN");
    assert.equal(observedSignal.aborted, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
