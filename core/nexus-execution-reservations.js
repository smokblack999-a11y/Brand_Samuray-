"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SCHEMA = "samurai-nexus-execution-reservations/v1";
const ACTIVE = new Set(["RESERVED", "DISPATCH_INTENT_RECORDED", "OUTCOME_UNKNOWN"]);
const MAX_BYTES = 10 * 1024 * 1024;
const LOCK_WAIT_MS = 5000;
const LOCK_POLL_MS = 20;

function fail(code) { throw Object.assign(new Error(code), { code }); }
function wait(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function validHash(value) { return typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value); }
function validId(value) { return typeof value === "string" && value.length > 0 && value.length <= 128; }
function validAmount(value) { return Number.isSafeInteger(value) && value > 0; }

function createExecutionReservationLedger(filePath = process.env.NEXUS_EXECUTION_RESERVATION_FILE ||
  path.join(__dirname, "data", "nexus-execution-reservations.json"), options = {}) {
  const file = path.resolve(filePath);
  const lockDir = file + ".lock";
  const lockWaitMs = Math.max(100, Math.min(Number(options.lockWaitMs) || LOCK_WAIT_MS, 30000));

  function emptySnapshot() {
    return { schema: SCHEMA, revision: 0, budgets: {}, reservations: [] };
  }

  function readSnapshot() {
    if (!fs.existsSync(file)) return emptySnapshot();
    const stat = fs.statSync(file);
    if (stat.size > MAX_BYTES) fail("NEXUS_RESERVATION_STORE_TOO_LARGE");
    let data;
    try { data = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch { fail("NEXUS_RESERVATION_STORE_CORRUPT"); }
    if (!data || data.schema !== SCHEMA || !Number.isSafeInteger(data.revision) ||
        data.revision < 0 || !data.budgets || typeof data.budgets !== "object" ||
        Array.isArray(data.budgets) || !Array.isArray(data.reservations)) {
      fail("NEXUS_RESERVATION_STORE_SCHEMA_INVALID");
    }
    const seen = new Set();
    for (const item of data.reservations) {
      if (!item || !validId(item.operationId) || !validId(item.reservationId) ||
          seen.has(item.operationId) || !ACTIVE.has(item.state) &&
          !["SETTLED", "RELEASED"].includes(item.state)) {
        fail("NEXUS_RESERVATION_RECORD_INVALID");
      }
      seen.add(item.operationId);
    }
    return data;
  }

  function withLock(fn) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const started = Date.now();
    let owned = null;
    while (!owned) {
      try {
        fs.mkdirSync(lockDir, { mode: 0o700 });
        const stat = fs.statSync(lockDir);
        const token = crypto.randomUUID();
        const ownerPath = path.join(lockDir, "owner.json");
        const fd = fs.openSync(ownerPath, "wx", 0o600);
        try {
          fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, acquiredAt: new Date().toISOString() }));
          fs.fsyncSync(fd);
        } finally { fs.closeSync(fd); }
        const dirFd = fs.openSync(path.dirname(lockDir), "r");
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
        owned = { dev: stat.dev, ino: stat.ino, token };
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
        if (Date.now() - started >= lockWaitMs) fail("NEXUS_RESERVATION_LOCK_TIMEOUT");
        wait(LOCK_POLL_MS);
      }
    }
    try { return fn(); }
    finally {
      try {
        const stat = fs.statSync(lockDir);
        const owner = JSON.parse(fs.readFileSync(path.join(lockDir, "owner.json"), "utf8"));
        if (stat.dev === owned.dev && stat.ino === owned.ino && owner.token === owned.token) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          const dirFd = fs.openSync(path.dirname(lockDir), "r");
          try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
        }
      } catch {}
    }
  }

  function persist(snapshot) {
    const temp = file + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
    let fd;
    try {
      fd = fs.openSync(temp, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(snapshot) + "\n", "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temp, file);
      const dirFd = fs.openSync(path.dirname(file), "r");
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(temp); } catch {}
      throw error;
    }
  }

  function mutate(fn) {
    return withLock(() => {
      const snapshot = readSnapshot();
      const result = fn(snapshot);
      snapshot.revision += 1;
      persist(snapshot);
      return clone(result);
    });
  }

  function configureBudget({ budgetKey, limit, unit } = {}) {
    if (!validId(budgetKey) || !/^[a-zA-Z0-9._:-]{1,128}$/.test(budgetKey)) fail("NEXUS_BUDGET_KEY_INVALID");
    if (!validAmount(limit)) fail("NEXUS_BUDGET_LIMIT_INVALID");
    if (typeof unit !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,31}$/.test(unit)) fail("NEXUS_BUDGET_UNIT_INVALID");
    return mutate(snapshot => {
      const current = snapshot.budgets[budgetKey];
      const committed = snapshot.reservations
        .filter(item => item.budgetKey === budgetKey)
        .reduce((sum, item) => sum + (item.state === "SETTLED" ? item.actualAmount : ACTIVE.has(item.state) ? item.amount : 0), 0);
      if (current && current.unit !== unit) fail("NEXUS_BUDGET_UNIT_IMMUTABLE");
      if (limit < committed) fail("NEXUS_BUDGET_LIMIT_BELOW_COMMITTED");
      snapshot.budgets[budgetKey] = { limit, unit, updatedAt: new Date().toISOString() };
      return snapshot.budgets[budgetKey];
    });
  }

  function reserve(input = {}) {
    const { operationId, taskId, taskVersion, envelopeHash, budgetKey, amount, unit } = input;
    if (!validId(operationId) || !validId(taskId)) fail("NEXUS_RESERVATION_IDENTITY_INVALID");
    if (!Number.isSafeInteger(taskVersion) || taskVersion < 1) fail("NEXUS_RESERVATION_TASK_VERSION_INVALID");
    if (!validHash(envelopeHash)) fail("NEXUS_RESERVATION_ENVELOPE_HASH_INVALID");
    if (!validId(budgetKey) || !validAmount(amount)) fail("NEXUS_RESERVATION_AMOUNT_INVALID");
    if (typeof unit !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,31}$/.test(unit)) fail("NEXUS_RESERVATION_UNIT_INVALID");

    return mutate(snapshot => {
      const existing = snapshot.reservations.find(item => item.operationId === operationId);
      const request = { operationId, taskId, taskVersion, envelopeHash, budgetKey, amount, unit };
      if (existing) {
        const original = Object.fromEntries(Object.keys(request).map(key => [key, existing[key]]));
        if (JSON.stringify(original) !== JSON.stringify(request)) fail("NEXUS_RESERVATION_IDEMPOTENCY_CONFLICT");
        return existing;
      }
      const budget = snapshot.budgets[budgetKey];
      if (!budget) fail("NEXUS_BUDGET_NOT_CONFIGURED");
      if (budget.unit !== unit) fail("NEXUS_BUDGET_UNIT_MISMATCH");
      const committed = snapshot.reservations
        .filter(item => item.budgetKey === budgetKey)
        .reduce((sum, item) => sum + (item.state === "SETTLED" ? item.actualAmount : ACTIVE.has(item.state) ? item.amount : 0), 0);
      if (committed + amount > budget.limit) fail("NEXUS_BUDGET_EXHAUSTED");
      const reservation = {
        schema: "samurai-nexus-execution-reservation/v1",
        reservationId: crypto.randomUUID(),
        ...request,
        state: "RESERVED",
        createdAt: new Date().toISOString(),
        dispatch: null,
        actualAmount: null,
        settlementEvidenceHash: null,
        releasedReason: null
      };
      snapshot.reservations.push(reservation);
      return reservation;
    });
  }

  function findByOperation(snapshot, operationId) {
    const item = snapshot.reservations.find(entry => entry.operationId === operationId);
    if (!item) fail("NEXUS_RESERVATION_NOT_FOUND");
    return item;
  }

  function assertTaskVersion(item, taskVersion) {
    if (!Number.isSafeInteger(taskVersion) || taskVersion !== item.taskVersion) {
      fail("NEXUS_RESERVATION_TASK_VERSION_CONFLICT");
    }
  }

  function recordDispatchIntent({ operationId, taskVersion, journalEventId, intentHash } = {}) {
    if (!validId(journalEventId) || !validHash(intentHash)) {
      fail("NEXUS_RESERVATION_DISPATCH_WITNESS_INVALID");
    }
    return mutate(snapshot => {
      const item = findByOperation(snapshot, operationId);
      assertTaskVersion(item, taskVersion);
      const identity = { journalEventId, intentHash };
      if (snapshot.reservations.some(other => other.operationId !== operationId &&
          other.dispatch && other.dispatch.journalEventId === journalEventId)) {
        fail("NEXUS_RESERVATION_JOURNAL_EVENT_ID_DUPLICATE");
      }
      if (item.state === "DISPATCH_INTENT_RECORDED" || item.state === "OUTCOME_UNKNOWN" || item.state === "SETTLED") {
        if (!item.dispatch || item.dispatch.journalEventId !== journalEventId ||
            item.dispatch.intentHash !== intentHash) fail("NEXUS_RESERVATION_DISPATCH_CONFLICT");
        return item;
      }
      if (item.state !== "RESERVED") fail("NEXUS_RESERVATION_STATE_INVALID");
      item.dispatch = { ...identity, journalSequence: null, journalHash: null };
      item.state = "DISPATCH_INTENT_RECORDED";
      item.dispatchRecordedAt = new Date().toISOString();
      return item;
    });
  }

  function bindJournalRecord({ operationId, taskVersion, journalEventId, journalSequence, journalHash } = {}) {
    if (!validId(journalEventId) || !Number.isSafeInteger(journalSequence) ||
        journalSequence < 1 || !validHash(journalHash)) {
      fail("NEXUS_RESERVATION_JOURNAL_BINDING_INVALID");
    }
    return mutate(snapshot => {
      const item = findByOperation(snapshot, operationId);
      assertTaskVersion(item, taskVersion);
      if (!["DISPATCH_INTENT_RECORDED", "OUTCOME_UNKNOWN", "SETTLED"].includes(item.state) ||
          !item.dispatch || item.dispatch.journalEventId !== journalEventId) {
        fail("NEXUS_RESERVATION_JOURNAL_BINDING_CONFLICT");
      }
      const binding = { journalEventId, journalSequence, journalHash };
      if (item.dispatch.journalSequence !== null || item.dispatch.journalHash !== null) {
        if (item.dispatch.journalSequence !== journalSequence || item.dispatch.journalHash !== journalHash) {
          fail("NEXUS_RESERVATION_JOURNAL_BINDING_CONFLICT");
        }
        return item;
      }
      item.dispatch.journalSequence = journalSequence;
      item.dispatch.journalHash = journalHash;
      item.journalBoundAt = new Date().toISOString();
      return item;
    });
  }

  function markOutcomeUnknown({ operationId, taskVersion, reason = "external_outcome_unresolved" } = {}) {
    return mutate(snapshot => {
      const item = findByOperation(snapshot, operationId);
      assertTaskVersion(item, taskVersion);
      if (item.state === "OUTCOME_UNKNOWN") return item;
      if (item.state !== "DISPATCH_INTENT_RECORDED") fail("NEXUS_RESERVATION_STATE_INVALID");
      item.state = "OUTCOME_UNKNOWN";
      item.unknownReason = String(reason).slice(0, 160);
      item.outcomeUnknownAt = new Date().toISOString();
      return item;
    });
  }

  function settle({ operationId, taskVersion, actualAmount, evidenceHash } = {}) {
    if (!validAmount(actualAmount) && actualAmount !== 0) fail("NEXUS_SETTLEMENT_AMOUNT_INVALID");
    if (!validHash(evidenceHash)) fail("NEXUS_SETTLEMENT_EVIDENCE_REQUIRED");
    return mutate(snapshot => {
      const item = findByOperation(snapshot, operationId);
      assertTaskVersion(item, taskVersion);
      if (item.state === "SETTLED") {
        if (item.actualAmount !== actualAmount || item.settlementEvidenceHash !== evidenceHash) {
          fail("NEXUS_SETTLEMENT_IDEMPOTENCY_CONFLICT");
        }
        return item;
      }
      if (!["DISPATCH_INTENT_RECORDED", "OUTCOME_UNKNOWN"].includes(item.state)) {
        fail("NEXUS_SETTLEMENT_STATE_INVALID");
      }
      if (!item.dispatch || !Number.isSafeInteger(item.dispatch.journalSequence) ||
          item.dispatch.journalSequence < 1 || !validHash(item.dispatch.journalHash)) {
        fail("NEXUS_SETTLEMENT_JOURNAL_BINDING_REQUIRED");
      }
      if (actualAmount > item.amount) fail("NEXUS_SETTLEMENT_EXCEEDS_RESERVATION");
      item.state = "SETTLED";
      item.actualAmount = actualAmount;
      item.settlementEvidenceHash = evidenceHash;
      item.settledAt = new Date().toISOString();
      return item;
    });
  }

  function release({ operationId, taskVersion, reason } = {}) {
    const allowedReasons = new Set(["PRE_DISPATCH_ABORT", "TASK_VERSION_CONFLICT", "ADMISSION_ABORTED"]);
    if (!allowedReasons.has(reason)) fail("NEXUS_RELEASE_REASON_INVALID");
    return mutate(snapshot => {
      const item = findByOperation(snapshot, operationId);
      assertTaskVersion(item, taskVersion);
      if (item.state === "RELEASED") {
        if (item.releasedReason !== reason) fail("NEXUS_RELEASE_IDEMPOTENCY_CONFLICT");
        return item;
      }
      if (item.state !== "RESERVED") fail("NEXUS_RESERVATION_RELEASE_AFTER_DISPATCH_BLOCKED");
      item.state = "RELEASED";
      item.releasedReason = reason;
      item.releasedAt = new Date().toISOString();
      return item;
    });
  }

  function get(operationId) {
    const snapshot = readSnapshot();
    const item = snapshot.reservations.find(entry => entry.operationId === operationId);
    return item ? clone(item) : null;
  }

  function list({ budgetKey, state, limit = 200 } = {}) {
    const snapshot = readSnapshot();
    const bounded = Math.max(1, Math.min(Number(limit) || 200, 1000));
    return snapshot.reservations
      .filter(item => (!budgetKey || item.budgetKey === budgetKey) && (!state || item.state === state))
      .slice(-bounded).map(clone);
  }

  function health() {
    try {
      const snapshot = readSnapshot();
      return {
        ok: true,
        backend: "atomic-json-file-exclusive-lock",
        multiProcessSafe: true,
        revision: snapshot.revision,
        budgets: Object.keys(snapshot.budgets).length,
        reservations: snapshot.reservations.length,
        activeReservations: snapshot.reservations.filter(item => ACTIVE.has(item.state)).length
      };
    } catch (error) {
      return { ok: false, backend: "atomic-json-file-exclusive-lock", error: error.code || "NEXUS_RESERVATION_STORE_UNAVAILABLE" };
    }
  }

  return Object.freeze({ configureBudget, reserve, recordDispatchIntent, bindJournalRecord, markOutcomeUnknown, settle, release, get, list, health, file });
}

module.exports = { createExecutionReservationLedger };
