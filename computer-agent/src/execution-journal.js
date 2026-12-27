"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SCHEMA = "samurai-x11-execution-event/v1";
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_EVENT_BYTES = 8192;
const LOCK_WAIT_MS = 5000;
const LOCK_POLL_MS = 20;

function fail(code) { throw Object.assign(new Error(code), { code }); }
function wait(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function createExecutionJournal(filePath = process.env.COMPUTER_AGENT_EXECUTION_JOURNAL ||
  path.join(__dirname, "..", "data", "x11-execution-journal.jsonl"), options = {}) {
  const file = path.resolve(filePath);
  const lockDir = file + ".lock";
  const lockWaitMs = Math.max(100, Math.min(Number(options.lockWaitMs) || LOCK_WAIT_MS, 30000));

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
        owned = { dev: stat.dev, ino: stat.ino, token };
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
        if (Date.now() - started >= lockWaitMs) fail("X11_JOURNAL_LOCK_TIMEOUT");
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
        }
      } catch {}
    }
  }

  function readRecords() {
    if (!fs.existsSync(file)) return [];
    const stat = fs.statSync(file);
    if (stat.size > MAX_BYTES) fail("X11_JOURNAL_TOO_LARGE");
    const raw = fs.readFileSync(file, "utf8");
    if (!raw) return [];
    const lines = raw.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    return lines.map((line) => {
      try { return JSON.parse(line); }
      catch { fail("X11_JOURNAL_CORRUPT"); }
    });
  }

  function verify() {
    const records = readRecords();
    let previousHash = "GENESIS";
    const pending = new Map();
    const eventIds = new Set();
    for (let i = 0; i < records.length; i += 1) {
      const record = records[i];
      if (!record || record.schema !== SCHEMA || record.sequence !== i + 1 ||
          typeof record.jobId !== "string" || !record.jobId ||
          typeof record.eventId !== "string" || !record.eventId || eventIds.has(record.eventId) ||
          typeof record.type !== "string" || !/^[A-Z][A-Z0-9_]{1,63}$/.test(record.type) ||
          record.previousHash !== previousHash || typeof record.hash !== "string") {
        return { ok: false, reason: "X11_JOURNAL_RECORD_INVALID", records: records.length };
      }
      eventIds.add(record.eventId);
      const operationId = record.details && record.details.operationId;
      const operationKey = record.jobId + ":" + operationId;
      if (record.type === "DISPATCH_INTENT_RECORDED") {
        if (typeof operationId !== "string" || !operationId || pending.has(operationKey)) {
          return { ok: false, reason: "X11_JOURNAL_OPERATION_ID_INVALID", records: records.length };
        }
        pending.set(operationKey, { jobId: record.jobId, operationId, action: record.details.action || null, sequence: record.sequence });
      } else if (record.type === "ACTION_RESULT_RECORDED") {
        if (typeof operationId !== "string" || !pending.has(operationKey)) {
          return { ok: false, reason: "X11_JOURNAL_RESULT_WITHOUT_INTENT", records: records.length };
        }
        pending.delete(operationKey);
      }
      const { hash, ...body } = record;
      const expected = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
      if (hash !== expected) return { ok: false, reason: "X11_JOURNAL_HASH_MISMATCH", records: records.length };
      previousHash = hash;
    }
    return { ok: true, records: records.length, head: previousHash, unresolvedIntents: Array.from(pending.values()) };
  }

  // Take a stable, verified startup view while holding the same lock used by append().
  // This prevents recovery from classifying a partial append or a moving journal head.
  function recoverySnapshot() {
    return withLock(() => {
      const integrity = verify();
      if (!integrity.ok) return { ...integrity, jobs: {} };
      const jobs = Object.create(null);
      for (const record of readRecords()) {
        if (!jobs[record.jobId]) jobs[record.jobId] = {
          attemptStarted: false,
          dispatchCount: 0,
          resultCount: 0
        };
        const state = jobs[record.jobId];
        if (record.type === "ATTEMPT_STARTED") state.attemptStarted = true;
        if (record.type === "DISPATCH_INTENT_RECORDED") state.dispatchCount += 1;
        if (record.type === "ACTION_RESULT_RECORDED") state.resultCount += 1;
      }
      return { ...integrity, jobs };
    });
  }

  function append({ jobId, type, details = {}, eventId: requestedEventId = null } = {}) {
    if (typeof jobId !== "string" || !jobId || jobId.length > 128) fail("X11_JOURNAL_JOB_ID_INVALID");
    if (typeof type !== "string" || !/^[A-Z][A-Z0-9_]{1,63}$/.test(type)) fail("X11_JOURNAL_EVENT_TYPE_INVALID");
    if (!details || typeof details !== "object" || Array.isArray(details)) fail("X11_JOURNAL_DETAILS_INVALID");
    if (requestedEventId !== null && (typeof requestedEventId !== "string" || !requestedEventId || requestedEventId.length > 128)) {
      fail("X11_JOURNAL_EVENT_ID_INVALID");
    }
    const safeDetails = JSON.parse(JSON.stringify(details));
    const detailBytes = Buffer.byteLength(JSON.stringify(safeDetails), "utf8");
    if (detailBytes > MAX_EVENT_BYTES) fail("X11_JOURNAL_EVENT_TOO_LARGE");

    return withLock(() => {
      const current = verify();
      if (!current.ok) fail("X11_JOURNAL_INTEGRITY_FAILURE");
      if (type === "DISPATCH_INTENT_RECORDED") {
        if (typeof safeDetails.operationId !== "string" || !safeDetails.operationId ||
            current.unresolvedIntents.some(item => item.jobId === jobId && item.operationId === safeDetails.operationId)) {
          fail("X11_JOURNAL_OPERATION_ID_INVALID");
        }
      }
      if (type === "ACTION_RESULT_RECORDED") {
        if (typeof safeDetails.operationId !== "string" ||
            !current.unresolvedIntents.some(item => item.jobId === jobId && item.operationId === safeDetails.operationId)) {
          fail("X11_JOURNAL_RESULT_WITHOUT_INTENT");
        }
      }
      const eventId = requestedEventId || crypto.randomUUID();
      if (readRecords().some(record => record.eventId === eventId)) fail("X11_JOURNAL_EVENT_ID_DUPLICATE");
      const body = {
        schema: SCHEMA,
        sequence: current.records + 1,
        eventId,
        jobId,
        type,
        actor: "computer-agent-runtime",
        occurredAt: new Date().toISOString(),
        previousHash: current.head,
        details: safeDetails
      };
      const record = { ...body, hash: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex") };
      const fd = fs.openSync(file, "a", 0o600);
      try {
        fs.writeSync(fd, JSON.stringify(record) + "\n", null, "utf8");
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      const dirFd = fs.openSync(path.dirname(file), "r");
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      return { sequence: record.sequence, hash: record.hash, eventId: record.eventId };
    });
  }

  function health() {
    try { return { ...verify(), backend: "append-only-jsonl-fsync", file }; }
    catch (error) { return { ok: false, backend: "append-only-jsonl-fsync", error: error.code || "X11_JOURNAL_UNAVAILABLE" }; }
  }

  return { append, verify, recoverySnapshot, read: readRecords, health, file };
}

module.exports = { createExecutionJournal };
