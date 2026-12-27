"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createX10Runtime } = require("./composition");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x11-composition-"));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("default composition leaves execution coordination disabled", t => {
  const f = fixture(); t.after(f.cleanup);
  const runtime = createX10Runtime({ dataDir: f.dir, executionCoordinationEnabled: false });
  assert.equal(runtime.coordination.enabled, false);
  assert.equal(runtime.engine.health().executionCoordination.enabled, false);
});

test("opt-in composition wires one X10 store into the coordinator and exposes local journal scope", t => {
  const f = fixture(); t.after(f.cleanup);
  const runtime = createX10Runtime({
    dataDir: f.dir,
    executionCoordinationEnabled: true,
    budgetKey: "composition-test",
    budgetLimit: 25,
    budgetUnit: "credits"
  });
  assert.equal(runtime.coordination.enabled, true);
  assert.equal(runtime.coordination.journalScope, "CORE_PROCESS_LOCAL");
  assert.equal(runtime.coordination.reservationLedger.ok, true);
  assert.equal(runtime.coordination.executionJournal.ok, true);
  assert.equal(runtime.engine.health().executionCoordination.enabled, true);
  assert.equal(runtime.engine.store.file, path.join(f.dir, "x10-engine.json"));
});

test("opt-in composition fails closed when budget configuration is incomplete", t => {
  const f = fixture(); t.after(f.cleanup);
  assert.throws(() => createX10Runtime({
    dataDir: f.dir,
    executionCoordinationEnabled: true,
    budgetKey: "composition-test",
    budgetUnit: "credits"
  }), /X10_EXECUTION_BUDGET_LIMIT_INVALID/);
});

test("opt-in composition rejects invalid budget identifiers and units", t => {
  const f = fixture(); t.after(f.cleanup);
  assert.throws(() => createX10Runtime({
    dataDir: f.dir, executionCoordinationEnabled: true,
    budgetKey: "bad key", budgetLimit: 25, budgetUnit: "credits"
  }), /X10_EXECUTION_BUDGET_KEY_INVALID/);
  assert.throws(() => createX10Runtime({
    dataDir: f.dir, executionCoordinationEnabled: true,
    budgetKey: "valid", budgetLimit: 25, budgetUnit: "credit units"
  }), /X10_EXECUTION_BUDGET_UNIT_INVALID/);
});\n
test("component health is read live and fails closed after journal corruption", t => {
  const f = fixture(); t.after(f.cleanup);
  const runtime = createX10Runtime({
    dataDir: f.dir,
    executionCoordinationEnabled: true,
    budgetKey: "composition-health",
    budgetLimit: 25,
    budgetUnit: "credits"
  });
  const journalPath = runtime.coordination.executionJournal.file;
  fs.writeFileSync(journalPath, "{corrupt\\n", "utf8");
  assert.equal(runtime.coordination.executionJournal.ok, false);
});
