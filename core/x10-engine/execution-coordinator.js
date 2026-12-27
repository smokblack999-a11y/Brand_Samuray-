"use strict";

const crypto = require("node:crypto");

function fail(code) { throw Object.assign(new Error(code), { code }); }
function sha256(value) {
  return "sha256:" + crypto.createHash("sha256").update(
    typeof value === "string" ? value : JSON.stringify(value)
  ).digest("hex");
}

function createExecutionCoordinator({ taskStore, reservationLedger, executionJournal, clock = () => new Date().toISOString() } = {}) {
  if (!taskStore || typeof taskStore.get !== "function" || typeof taskStore.update !== "function") {
    fail("X10_EXECUTION_TASK_STORE_REQUIRED");
  }
  if (!reservationLedger || typeof reservationLedger.reserve !== "function" ||
      typeof reservationLedger.recordDispatchIntent !== "function" ||
      typeof reservationLedger.bindJournalRecord !== "function") {
    fail("X10_EXECUTION_RESERVATION_LEDGER_REQUIRED");
  }
  if (!executionJournal || typeof executionJournal.append !== "function") {
    fail("X10_EXECUTION_JOURNAL_REQUIRED");
  }

  function reserveForTask(input = {}) {
    const { taskId, expectedVersion, operationId, envelopeHash, budgetKey, amount, unit } = input;
    if (typeof taskId !== "string" || !taskId || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      fail("X10_EXECUTION_TASK_IDENTITY_INVALID");
    }
    const current = taskStore.get(taskId);
    if (!current) fail("X10_EXECUTION_TASK_NOT_FOUND");
    if (current.version !== expectedVersion) fail("X10_EXECUTION_TASK_VERSION_CONFLICT");
    if (current.state !== "RUNNING") fail("X10_EXECUTION_TASK_STATE_INVALID");
    const metadata = current.metadata && typeof current.metadata === "object" && !Array.isArray(current.metadata)
      ? current.metadata : {};
    if (metadata.executionReservation) fail("X10_EXECUTION_RESERVATION_ALREADY_BOUND");

    // Predict the version produced by the following X10 CAS update and reserve
    // against that exact version before making the task-side binding visible.
    const reservationTaskVersion = current.version + 1;
    const reservation = reservationLedger.reserve({
      operationId,
      taskId,
      taskVersion: reservationTaskVersion,
      envelopeHash,
      budgetKey,
      amount,
      unit
    });
    const next = {
      ...current,
      metadata: {
        ...metadata,
        executionReservation: {
          operationId,
          reservationId: reservation.reservationId,
          envelopeHash,
          taskVersion: reservationTaskVersion,
          reservedAt: clock()
        }
      },
      updatedAt: clock()
    };
    let updated;
    try {
      updated = taskStore.update(next);
    } catch (error) {
      try {
        reservationLedger.release({
          operationId,
          taskVersion: reservationTaskVersion,
          reason: "TASK_VERSION_CONFLICT"
        });
      } catch {}
      throw error;
    }
    if (updated.version !== reservationTaskVersion) {
      fail("X10_EXECUTION_TASK_VERSION_BINDING_INVALID");
    }
    return { task: updated, reservation };
  }

  function beginDispatch({ taskId, operationId, taskVersion, action, target, step = null } = {}) {
    const task = taskStore.get(taskId);
    if (!task) fail("X10_EXECUTION_TASK_NOT_FOUND");
    if (task.version !== taskVersion) fail("X10_EXECUTION_TASK_VERSION_CONFLICT");
    const binding = task.metadata && task.metadata.executionReservation;
    if (!binding || binding.operationId !== operationId || binding.taskVersion !== taskVersion) {
      fail("X10_EXECUTION_RESERVATION_BINDING_MISMATCH");
    }
    if (typeof action !== "string" || !/^[a-z][a-z0-9_]{1,31}$/.test(action)) {
      fail("X10_EXECUTION_ACTION_INVALID");
    }
    const targetDigest = sha256(String(target || ""));
    const eventId = crypto.randomUUID();
    const intentHash = sha256({
      schema: "samurai-x10-execution-intent/v1",
      taskId,
      taskVersion,
      operationId,
      action,
      step,
      targetDigest,
      envelopeHash: binding.envelopeHash
    });

    // First make the reservation non-releasable. Then append the journal event
    // with the same preallocated ID, fsync it, and bind its durable sequence/hash.
    reservationLedger.recordDispatchIntent({
      operationId,
      taskVersion,
      journalEventId: eventId,
      intentHash
    });
    const record = executionJournal.append({
      jobId: taskId,
      type: "DISPATCH_INTENT_RECORDED",
      eventId,
      details: {
        operationId,
        taskVersion,
        action,
        step,
        targetDigest,
        envelopeHash: binding.envelopeHash,
        intentHash
      }
    });
    reservationLedger.bindJournalRecord({
      operationId,
      taskVersion,
      journalEventId: eventId,
      journalSequence: record.sequence,
      journalHash: "sha256:" + record.hash
    });
    const latestTask = taskStore.get(taskId);
    const latestBinding = latestTask && latestTask.metadata && latestTask.metadata.executionReservation;
    if (!latestTask || latestTask.version !== taskVersion ||
        !latestBinding || latestBinding.operationId !== operationId) {
      try {
        reservationLedger.markOutcomeUnknown({
          operationId, taskVersion, reason: "x10_task_changed_after_dispatch_intent"
        });
      } catch {}
      fail("X10_EXECUTION_TASK_CHANGED_AFTER_DISPATCH_INTENT");
    }
    return {
      operationId,
      eventId,
      sequence: record.sequence,
      journalHash: "sha256:" + record.hash,
      intentHash,
      targetDigest,
      dispatchAuthorized: true
    };
  }

  function recordActionResult({ taskId, operationId, taskVersion, action, step = null } = {}) {
    const reservation = reservationLedger.get(operationId);
    if (!reservation || reservation.taskId !== taskId || reservation.taskVersion !== taskVersion) {
      fail("X10_EXECUTION_RESERVATION_BINDING_MISMATCH");
    }
    if (!reservation.dispatch || !Number.isSafeInteger(reservation.dispatch.journalSequence)) {
      fail("X10_EXECUTION_DISPATCH_JOURNAL_NOT_BOUND");
    }
    return executionJournal.append({
      jobId: taskId,
      type: "ACTION_RESULT_RECORDED",
      details: { operationId, taskVersion, action, step, outcome: "returned" }
    });
  }

  function markOutcomeUnknown({ operationId, taskVersion, reason } = {}) {
    return reservationLedger.markOutcomeUnknown({ operationId, taskVersion, reason });
  }

  function settle({ operationId, taskVersion, actualAmount, evidenceHash } = {}) {
    return reservationLedger.settle({ operationId, taskVersion, actualAmount, evidenceHash });
  }

  function releaseBeforeDispatch({ operationId, taskVersion, reason = "PRE_DISPATCH_ABORT" } = {}) {
    const reservation = reservationLedger.get(operationId);
    if (!reservation || reservation.state !== "RESERVED") {
      fail("X10_EXECUTION_RELEASE_NOT_PRE_DISPATCH");
    }
    return reservationLedger.release({ operationId, taskVersion, reason });
  }

  return Object.freeze({
    reserveForTask,
    beginDispatch,
    recordActionResult,
    markOutcomeUnknown,
    settle,
    releaseBeforeDispatch
  });
}

module.exports = { createExecutionCoordinator };
