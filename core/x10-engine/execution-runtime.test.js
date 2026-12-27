"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEngine } = require("./engine");
const { createStore } = require("./store");
const { createExecutionJournal } = require("../../computer-agent/src/execution-journal");
const { createExecutionReservationLedger } = require("../nexus-execution-reservations");
const { createExecutionCoordinator } = require("./execution-coordinator");

function fixture({ enabled = true, includeBudget = enabled, configureBudget = true, run = async () => ({ ok: true, value: "read-only" }), measureUsage = () => 4 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x11-runtime-"));
  const store = createStore(path.join(dir, "tasks.json"));
  const ledger = createExecutionReservationLedger(path.join(dir, "reservations.json"));
  const journal = createExecutionJournal(path.join(dir, "execution.jsonl"));
  if (configureBudget) ledger.configureBudget({ budgetKey: "runtime-test", limit: 100, unit: "credits" });
  const coordinator = createExecutionCoordinator({ taskStore: store, reservationLedger: ledger, executionJournal: journal });
  const tools = new Map([["test.read", {
    risk: "READ_ONLY",
    enabled: true,
    idempotent: true,
    timeoutMs: 1000,
    ...(includeBudget ? { resourceBudget: {
      budgetKey: "runtime-test",
      amount: 10,
      unit: "credits",
      measureUsage
    } } : {}),
    run
  }]]);
  const engine = createEngine({
    store,
    evidenceFile: path.join(dir, "x10-evidence.jsonl"),
    tools,
    planner: async () => ({ accepted: true, planner: "runtime-test", steps: [{ tool: "test.read", input: {} }] }),
    executionCoordinationEnabled: enabled,
    executionCoordinator: enabled ? coordinator : undefined
  });
  return {
    dir, engine, store, ledger, journal, coordinator,
    close: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

test("opt-in X10 runtime reserves, journals, measures and settles a read-only tool", async t => {
  const f = fixture();
  t.after(f.close);
  const task = f.engine.createTask({ goal: "bounded resource test" });
  const result = await f.engine.runTask(task.id);
  assert.equal(result.state, "COMPLETED", JSON.stringify({ result: result.result, steps: result.steps, proof: result.proof }));
  assert.equal(result.proof.decision, "VERIFIED");
  const reservation = f.ledger.get(result.metadata.executionReservation.operationId);
  assert.equal(reservation.state, "SETTLED");
  assert.equal(reservation.actualAmount, 4);
  const records = f.journal.read();
  assert.equal(records.filter(item => item.type === "DISPATCH_INTENT_RECORDED").length, 1);
  assert.equal(records.filter(item => item.type === "ACTION_RESULT_RECORDED").length, 1);
  assert.deepEqual(f.journal.verify().unresolvedIntents, []);
  assert.equal(f.engine.health().executionCoordination.enabled, true);
});

test("coordination remains disabled by default and does not call the coordinator", async t => {
  const f = fixture({ enabled: false });
  t.after(f.close);
  const task = f.engine.createTask({ goal: "bounded resource test" });
  const result = await f.engine.runTask(task.id);
  assert.equal(result.state, "COMPLETED");
  assert.equal(f.ledger.list().length, 0);
  assert.equal(f.journal.read().length, 0);
  assert.equal(f.engine.health().executionCoordination.enabled, false);
});


test("budgeted tools are blocked when the coordination flag is off", async t => {
  const f = fixture({ enabled: false, includeBudget: true });
  t.after(f.close);
  const task = f.engine.createTask({ goal: "bounded resource test" });
  const result = await f.engine.runTask(task.id);
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.result.code, "EXECUTION_COORDINATION_REQUIRED");
  assert.equal(f.ledger.list().length, 0);
});

test("missing NEXUS budget fails the task closed without dispatch", async t => {
  const f = fixture({ configureBudget: false });
  t.after(f.close);
  const task = f.engine.createTask({ goal: "bounded resource test" });
  const result = await f.engine.runTask(task.id);
  assert.equal(result.state, "FAILED");
  assert.equal(result.result.code, "NEXUS_BUDGET_NOT_CONFIGURED");
  assert.equal(f.journal.read().length, 0);
  assert.equal(f.ledger.list().length, 0);
});

test("invalid usage measurement quarantines the reservation instead of releasing it", async t => {
  const f = fixture({ measureUsage: () => Number.NaN });
  t.after(f.close);
  const task = f.engine.createTask({ goal: "bounded resource test" });
  const result = await f.engine.runTask(task.id);
  assert.equal(result.state, "FAILED");
  assert.equal(result.result.code, "X10_RESOURCE_USAGE_MEASUREMENT_INVALID");
  const reservation = f.ledger.get(result.metadata.executionReservation.operationId);
  assert.equal(reservation.state, "OUTCOME_UNKNOWN");
});

test("tool failure after durable dispatch is marked outcome-unknown and is not replayed", async t => {
  const f = fixture({ run: async () => { throw Object.assign(new Error("simulated failure"), { code: "SIMULATED_FAILURE" }); } });
  t.after(f.close);
  const task = f.engine.createTask({ goal: "bounded resource test" });
  const result = await f.engine.runTask(task.id);
  assert.equal(result.state, "FAILED");
  const reservation = f.ledger.get(result.metadata.executionReservation.operationId);
  assert.equal(reservation.state, "OUTCOME_UNKNOWN");
  assert.equal(f.journal.verify().unresolvedIntents.length, 1);
});

test("opt-in mode requires a coordinator and still rejects non-read-only tools", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x11-runtime-gates-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => createEngine({ dataDir: dir, executionCoordinationEnabled: true }), /X10_EXECUTION_COORDINATOR_REQUIRED/);
  const tools = new Map([["unsafe.write", {
      risk: "WRITE",
      enabled: true,
      timeoutMs: 1000,
      run: async () => ({ ok: true })
  }]]);
  const engine = createEngine({
      dataDir: dir,
      tools,
      planner: async () => ({ accepted: true, planner: "unsafe-test", steps: [{ tool: "unsafe.write", input: {} }] })
    });
  const task = engine.createTask({ goal: "unsafe capability" });
  const result = await engine.runTask(task.id);
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.result.code, "TOOL_POLICY_BLOCKED");
});
