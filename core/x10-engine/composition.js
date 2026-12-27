"use strict";

const path = require("node:path");
const { createStore } = require("./store");
const { createEngine } = require("./engine");
const { createExecutionCoordinator } = require("./execution-coordinator");
const { createExecutionReservationLedger } = require("../nexus-execution-reservations");
const { createExecutionJournal } = require("../../computer-agent/src/execution-journal");

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function parsePositiveInteger(value, code) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) fail(code);
  return parsed;
}

/**
 * Core-process composition root for X10/NEXUS coordination.
 *
 * This deliberately owns a Core-local execution journal. The Computer Agent
 * keeps its separate process-local journal; no cross-process shared-journal
 * or end-to-end transaction claim is made here.
 */
function createX10Runtime(options = {}) {
  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(__dirname, "..", "data"));
  const enabled = options.executionCoordinationEnabled === true ||
    (options.executionCoordinationEnabled === undefined &&
      String(process.env.X10_EXECUTION_COORDINATION_ENABLED || "").toLowerCase() === "true");
  const browserAdapter = options.browserAdapter || null;

  if (!enabled) {
    const engine = createEngine({ dataDir, browserAdapter, store: options.taskStore });
    return Object.freeze({
      engine,
      coordination: Object.freeze({ enabled: false, mode: "DISABLED", journalScope: "none" })
    });
  }

  const budgetKey = String(options.budgetKey || process.env.X10_EXECUTION_BUDGET_KEY || "").trim();
  const unit = String(options.budgetUnit || process.env.X10_EXECUTION_BUDGET_UNIT || "").trim();
  const limit = parsePositiveInteger(
    options.budgetLimit === undefined ? process.env.X10_EXECUTION_BUDGET_LIMIT : options.budgetLimit,
    "X10_EXECUTION_BUDGET_LIMIT_INVALID"
  );
  if (!/^[a-zA-Z0-9._:-]{1,80}$/.test(budgetKey)) fail("X10_EXECUTION_BUDGET_KEY_INVALID");
  if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,31}$/.test(unit)) fail("X10_EXECUTION_BUDGET_UNIT_INVALID");

  const taskStore = options.taskStore || createStore(path.join(dataDir, "x10-engine.json"));
  const reservationLedger = options.reservationLedger ||
    createExecutionReservationLedger(options.reservationFile || path.join(dataDir, "nexus-execution-reservations.json"));
  const executionJournal = options.executionJournal ||
    createExecutionJournal(options.journalFile || path.join(dataDir, "x11-execution-journal.jsonl"));

  reservationLedger.configureBudget({ budgetKey, limit, unit });
  const executionCoordinator = createExecutionCoordinator({
    taskStore,
    reservationLedger,
    executionJournal
  });
  const engine = createEngine({
    dataDir,
    store: taskStore,
    browserAdapter,
    executionCoordinationEnabled: true,
    executionCoordinator
  });

  const coordination = {
    enabled: true,
    mode: "OPT_IN_READ_ONLY_RESOURCE_METERING",
    journalScope: "CORE_PROCESS_LOCAL",
    budgetKey,
    budgetLimit: limit,
    budgetUnit: unit,
    get reservationLedger() { return reservationLedger.health(); },
    get executionJournal() { return executionJournal.health(); }
  };

  return Object.freeze({ engine, coordination: Object.freeze(coordination) });
}

module.exports = { createX10Runtime };
