"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("./store");
const { createExecutionJournal } = require("../../computer-agent/src/execution-journal");
const { createExecutionReservationLedger } = require("../nexus-execution-reservations");
const { createExecutionCoordinator } = require("./execution-coordinator");

function fixture(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-x10-nexus-coordinator-"));
  const taskStore = createStore(path.join(dir, "tasks.json"));
  const reservationLedger = createExecutionReservationLedger(path.join(dir, "reservations.json"));
  const executionJournal = options.journal || createExecutionJournal(path.join(dir, "events.jsonl"));
  reservationLedger.configureBudget({ budgetKey: "bounded-test", limit: 100, unit: "credits" });
  taskStore.create({
    schema: "samurai-x10-task/v1",
    id: "task-001",
    goal: "bounded test",
    metadata: {},
    state: "RUNNING",
    steps: [],
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  const coordinator = createExecutionCoordinator({ taskStore, reservationLedger, executionJournal });
  return {
    dir, taskStore, reservationLedger, executionJournal, coordinator,
    close: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

function reserve(f) {
  return f.coordinator.reserveForTask({
    taskId: "task-001",
    expectedVersion: 1,
    operationId: "operation-001",
    envelopeHash: "sha256:" + "a".repeat(64),
    budgetKey: "bounded-test",
    amount: 30,
    unit: "credits"
  });
}

test("binds a NEXUS reservation to the exact X10 CAS version", t => {
  const f = fixture(); t.after(f.close);
  const result = reserve(f);
  assert.equal(result.task.version, 2);
  assert.equal(result.reservation.taskVersion, 2);
  assert.equal(result.task.metadata.executionReservation.operationId, "operation-001");
  assert.equal(f.taskStore.get("task-001").version, 2);
});

test("dispatch uses one preallocated identity across NEXUS and the fsynced journal", t => {
  const f = fixture(); t.after(f.close);
  const { task } = reserve(f);
  const dispatch = f.coordinator.beginDispatch({
    taskId: task.id,
    operationId: "operation-001",
    taskVersion: task.version,
    action: "click",
    target: "#confirm",
    step: 0
  });
  const reservation = f.reservationLedger.get("operation-001");
  const record = f.executionJournal.read()[0];
  assert.equal(dispatch.dispatchAuthorized, true);
  assert.equal(record.eventId, dispatch.eventId);
  assert.equal(record.eventId, reservation.dispatch.journalEventId);
  assert.equal(record.sequence, reservation.dispatch.journalSequence);
  assert.equal("sha256:" + record.hash, reservation.dispatch.journalHash);
  assert.equal(record.details.intentHash, reservation.dispatch.intentHash);
});

test("action result closes the journal intent and evidence-backed settlement is idempotent", t => {
  const f = fixture(); t.after(f.close);
  const { task } = reserve(f);
  f.coordinator.beginDispatch({
    taskId: task.id, operationId: "operation-001",
    taskVersion: task.version, action: "click", target: "#confirm"
  });
  f.coordinator.recordActionResult({
    taskId: task.id, operationId: "operation-001",
    taskVersion: task.version, action: "click"
  });
  assert.deepEqual(f.executionJournal.verify().unresolvedIntents, []);
  const settled = f.coordinator.settle({
    operationId: "operation-001",
    taskVersion: task.version,
    actualAmount: 12,
    evidenceHash: "sha256:" + "b".repeat(64)
  });
  assert.equal(settled.state, "SETTLED");
  assert.equal(f.coordinator.settle({
    operationId: "operation-001",
    taskVersion: task.version,
    actualAmount: 12,
    evidenceHash: "sha256:" + "b".repeat(64)
  }).state, "SETTLED");
});

test("stale X10 task version blocks dispatch and permits only pre-dispatch release", t => {
  const f = fixture(); t.after(f.close);
  const { task } = reserve(f);
  const changed = f.taskStore.get(task.id);
  changed.metadata.concurrentWriter = true;
  f.taskStore.update(changed);
  assert.throws(() => f.coordinator.beginDispatch({
    taskId: task.id, operationId: "operation-001",
    taskVersion: task.version, action: "click", target: "#confirm"
  }), /X10_EXECUTION_TASK_VERSION_CONFLICT/);
  assert.equal(f.coordinator.releaseBeforeDispatch({
    operationId: "operation-001",
    taskVersion: task.version,
    reason: "TASK_VERSION_CONFLICT"
  }).state, "RELEASED");
  assert.equal(f.executionJournal.read().length, 0);
});

test("journal failure after NEXUS intent leaves reservation held and non-releasable", t => {
  const f = fixture({ journal: { append() { throw new Error("simulated journal failure"); } } });
  t.after(f.close);
  const { task } = reserve(f);
  assert.throws(() => f.coordinator.beginDispatch({
    taskId: task.id, operationId: "operation-001",
    taskVersion: task.version, action: "click", target: "#confirm"
  }), /simulated journal failure/);
  assert.equal(f.reservationLedger.get("operation-001").state, "DISPATCH_INTENT_RECORDED");
  assert.throws(() => f.coordinator.releaseBeforeDispatch({
    operationId: "operation-001",
    taskVersion: task.version,
    reason: "PRE_DISPATCH_ABORT"
  }), /X10_EXECUTION_RELEASE_NOT_PRE_DISPATCH/);
});


test("task CAS change after journal binding quarantines the operation before effect", t => {
  const f = fixture(); t.after(f.close);
  const journal = {
    append(input) {
      const record = f.executionJournal.append(input);
      const changed = f.taskStore.get("task-001");
      changed.metadata.concurrentWriter = "after-journal";
      f.taskStore.update(changed);
      return record;
    }
  };
  const coordinator = createExecutionCoordinator({
    taskStore: f.taskStore,
    reservationLedger: f.reservationLedger,
    executionJournal: journal
  });
  const { task } = coordinator.reserveForTask({
    taskId: "task-001",
    expectedVersion: 1,
    operationId: "operation-001",
    envelopeHash: "sha256:" + "a".repeat(64),
    budgetKey: "bounded-test",
    amount: 30,
    unit: "credits"
  });
  assert.throws(() => coordinator.beginDispatch({
    taskId: task.id,
    operationId: "operation-001",
    taskVersion: task.version,
    action: "click",
    target: "#confirm"
  }), /X10_EXECUTION_TASK_CHANGED_AFTER_DISPATCH_INTENT/);
  assert.equal(f.reservationLedger.get("operation-001").state, "OUTCOME_UNKNOWN");
  assert.equal(f.executionJournal.read().length, 1);
});
