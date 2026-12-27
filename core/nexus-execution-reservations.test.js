"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createExecutionReservationLedger } = require("./nexus-execution-reservations");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-nexus-reservations-"));
  const file = path.join(dir, "reservations.json");
  const ledger = createExecutionReservationLedger(file);
  ledger.configureBudget({ budgetKey: "test-run", limit: 100, unit: "credits" });
  return { dir, file, ledger, close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function request(overrides = {}) {
  return {
    operationId: "op-001",
    taskId: "x10-task-001",
    taskVersion: 7,
    envelopeHash: "sha256:" + "a".repeat(64),
    budgetKey: "test-run",
    amount: 40,
    unit: "credits",
    ...overrides
  };
}

const witness = {
  journalEventId: "event-001",
  journalSequence: 12,
  intentHash: "sha256:" + "b".repeat(64)
};

function recordDispatch(ledger, operationId, taskVersion = 7) {
  const journalEventId = "event-" + operationId;
  ledger.recordDispatchIntent({
    operationId,
    taskVersion,
    journalEventId,
    intentHash: witness.intentHash
  });
  return ledger.bindJournalRecord({
    operationId,
    taskVersion,
    journalEventId,
    journalSequence: 12,
    journalHash: "sha256:" + "e".repeat(64)
  });
}

test("reservation is durable, idempotent and bound to immutable task version and envelope", t => {
  const f = fixture(); t.after(f.close);
  const first = f.ledger.reserve(request());
  const second = f.ledger.reserve(request());
  assert.equal(first.reservationId, second.reservationId);
  assert.equal(first.state, "RESERVED");
  assert.equal(first.taskVersion, 7);
  assert.equal(first.envelopeHash, request().envelopeHash);
  assert.equal(createExecutionReservationLedger(f.file).get("op-001").reservationId, first.reservationId);
  assert.throws(() => f.ledger.reserve(request({ amount: 41 })), /NEXUS_RESERVATION_IDEMPOTENCY_CONFLICT/);
});

test("budget cap is enforced against active reservations and settled usage", t => {
  const f = fixture(); t.after(f.close);
  f.ledger.reserve(request({ operationId: "op-a", amount: 60 }));
  assert.throws(() => f.ledger.reserve(request({ operationId: "op-b", amount: 41 })), /NEXUS_BUDGET_EXHAUSTED/);
  recordDispatch(f.ledger, "op-a", 7);
  f.ledger.settle({
    operationId: "op-a",
    taskVersion: 7,
    actualAmount: 50,
    evidenceHash: "sha256:" + "c".repeat(64)
  });
  f.ledger.reserve(request({ operationId: "op-c", amount: 50 }));
  assert.throws(() => f.ledger.reserve(request({ operationId: "op-d", amount: 1 })), /NEXUS_BUDGET_EXHAUSTED/);
});

test("dispatch intent is recorded before effects and prevents unsafe release", t => {
  const f = fixture(); t.after(f.close);
  f.ledger.reserve(request());
  const dispatched = recordDispatch(f.ledger, "op-001", 7);
  assert.equal(dispatched.state, "DISPATCH_INTENT_RECORDED");
  assert.throws(() => f.ledger.release({
    operationId: "op-001", taskVersion: 7, reason: "PRE_DISPATCH_ABORT"
  }), /NEXUS_RESERVATION_RELEASE_AFTER_DISPATCH_BLOCKED/);
  const unknown = f.ledger.markOutcomeUnknown({
    operationId: "op-001", taskVersion: 7, reason: "worker_crashed"
  });
  assert.equal(unknown.state, "OUTCOME_UNKNOWN");
  assert.equal(f.ledger.health().activeReservations, 1);
});

test("settlement requires evidence, is idempotent and cannot exceed reservation", t => {
  const f = fixture(); t.after(f.close);
  f.ledger.reserve(request());
  recordDispatch(f.ledger, "op-001", 7);
  assert.throws(() => f.ledger.settle({
    operationId: "op-001", taskVersion: 7, actualAmount: 41,
    evidenceHash: "sha256:" + "c".repeat(64)
  }), /NEXUS_SETTLEMENT_EXCEEDS_RESERVATION/);
  const input = {
    operationId: "op-001", taskVersion: 7, actualAmount: 35,
    evidenceHash: "sha256:" + "c".repeat(64)
  };
  const first = f.ledger.settle(input);
  const second = f.ledger.settle(input);
  assert.equal(first.state, "SETTLED");
  assert.equal(first.actualAmount, 35);
  assert.equal(second.settlementEvidenceHash, input.evidenceHash);
  assert.throws(() => f.ledger.settle({ ...input, actualAmount: 34 }), /NEXUS_SETTLEMENT_IDEMPOTENCY_CONFLICT/);
});

test("only a never-dispatched reservation can be released and its budget becomes available", t => {
  const f = fixture(); t.after(f.close);
  f.ledger.reserve(request({ amount: 100 }));
  const released = f.ledger.release({
    operationId: "op-001", taskVersion: 7, reason: "PRE_DISPATCH_ABORT"
  });
  assert.equal(released.state, "RELEASED");
  assert.equal(f.ledger.release({
    operationId: "op-001", taskVersion: 7, reason: "PRE_DISPATCH_ABORT"
  }).state, "RELEASED");
  assert.equal(f.ledger.reserve(request({ operationId: "op-002", amount: 100 })).state, "RESERVED");
});

test("stale X10 task version cannot dispatch, settle or release a reservation", t => {
  const f = fixture(); t.after(f.close);
  f.ledger.reserve(request());
  assert.throws(() => f.ledger.recordDispatchIntent({
    operationId: "op-001", taskVersion: 8, ...witness
  }), /NEXUS_RESERVATION_TASK_VERSION_CONFLICT/);
  assert.throws(() => f.ledger.release({
    operationId: "op-001", taskVersion: 8, reason: "TASK_VERSION_CONFLICT"
  }), /NEXUS_RESERVATION_TASK_VERSION_CONFLICT/);
  assert.equal(f.ledger.get("op-001").state, "RESERVED");
});

test("concurrent processes cannot over-reserve a shared budget", async t => {
  const f = fixture(); t.after(f.close);
  const script = String.raw`
    const { createExecutionReservationLedger } = require(process.argv[1]);
    const ledger = createExecutionReservationLedger(process.argv[2]);
    try {
      ledger.reserve({
        operationId: process.argv[3],
        taskId: "task-" + process.argv[3],
        taskVersion: 1,
        envelopeHash: "sha256:" + "d".repeat(64),
        budgetKey: "test-run",
        amount: 30,
        unit: "credits"
      });
      process.stdout.write("RESERVED");
    } catch (error) {
      process.stdout.write(error.code || "ERROR");
      process.exitCode = 2;
    }
  `;
  const modulePath = path.resolve(__dirname, "nexus-execution-reservations.js");
  const children = Array.from({ length: 4 }, (_, i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", script, modulePath, f.file, "parallel-" + i]);
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => resolve({ code, stdout, stderr }));
  }));
  const results = await Promise.all(children);
  assert.equal(results.filter(item => item.stdout === "RESERVED").length, 3);
  assert.equal(results.filter(item => item.stdout === "NEXUS_BUDGET_EXHAUSTED").length, 1);
  assert.equal(f.ledger.health().activeReservations, 3);
});

test("corrupt reservation store fails closed and is not overwritten", t => {
  const f = fixture(); t.after(f.close);
  fs.writeFileSync(f.file, "{corrupt", "utf8");
  assert.throws(() => f.ledger.reserve(request()), /NEXUS_RESERVATION_STORE_CORRUPT/);
  assert.equal(fs.readFileSync(f.file, "utf8"), "{corrupt");
});


test("preallocated NEXUS dispatch intent holds budget before journal append is bound", t => {
  const f = fixture(); t.after(f.close);
  f.ledger.reserve(request());
  const intent = f.ledger.recordDispatchIntent({
    operationId: "op-001",
    taskVersion: 7,
    journalEventId: "preallocated-event-001",
    intentHash: "sha256:" + "b".repeat(64)
  });
  assert.equal(intent.state, "DISPATCH_INTENT_RECORDED");
  assert.equal(intent.dispatch.journalSequence, null);
  assert.equal(f.ledger.health().activeReservations, 1);
  assert.throws(() => f.ledger.release({
    operationId: "op-001", taskVersion: 7, reason: "PRE_DISPATCH_ABORT"
  }), /NEXUS_RESERVATION_RELEASE_AFTER_DISPATCH_BLOCKED/);
  assert.throws(() => f.ledger.settle({
    operationId: "op-001", taskVersion: 7, actualAmount: 10,
    evidenceHash: "sha256:" + "c".repeat(64)
  }), /NEXUS_SETTLEMENT_JOURNAL_BINDING_REQUIRED/);

  const bound = f.ledger.bindJournalRecord({
    operationId: "op-001",
    taskVersion: 7,
    journalEventId: "preallocated-event-001",
    journalSequence: 14,
    journalHash: "sha256:" + "e".repeat(64)
  });
  assert.equal(bound.dispatch.journalSequence, 14);
  assert.equal(bound.dispatch.journalHash, "sha256:" + "e".repeat(64));
});
