"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { normalizeEvidence } = require("./index");

const SCHEMA_VERSION = 1;
const DEFAULT_MAX_RECORDS = 5000;
const MAX_BATCH_SIZE = 100;
const GENESIS_HASH = "0".repeat(64);

function storeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function loadDatabaseSync() {
  try {
    const sqlite = require("node:sqlite");
    if (typeof sqlite.DatabaseSync !== "function") throw new Error("DatabaseSync is unavailable");
    return sqlite.DatabaseSync;
  } catch {
    throw storeError(
      "SQLITE_UNAVAILABLE",
      "The transactional Web Intelligence store requires Node.js 22.5+ with the built-in node:sqlite module"
    );
  }
}

function hashAuditEvent(event) {
  return crypto.createHash("sha256").update(JSON.stringify({
    seq: event.seq,
    action: event.action,
    evidenceId: event.evidenceId,
    evidenceHash: event.evidenceHash,
    occurredAt: event.occurredAt,
    previousHash: event.previousHash
  }), "utf8").digest("hex");
}

function createSqliteStore(options = {}) {
  if (typeof options.filePath !== "string" || !options.filePath.trim()) {
    throw storeError("STORE_PATH_REQUIRED", "An explicit SQLite filePath is required");
  }
  const filePath = path.resolve(options.filePath);
  if (filePath === path.parse(filePath).root) {
    throw storeError("INVALID_STORE_PATH", "SQLite filePath must identify a file, not a filesystem root");
  }
  const maxRecords = Number.isSafeInteger(options.maxRecords) && options.maxRecords > 0
    ? Math.min(options.maxRecords, 100000)
    : DEFAULT_MAX_RECORDS;
  const busyTimeoutMs = Number.isSafeInteger(options.busyTimeoutMs) && options.busyTimeoutMs >= 0
    ? Math.min(options.busyTimeoutMs, 30000)
    : 10000;

  const DatabaseSync = loadDatabaseSync();
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  try {
    if (fs.lstatSync(filePath).isSymbolicLink()) {
      throw storeError("INVALID_STORE_PATH", "SQLite database symlink paths are not allowed");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const db = new DatabaseSync(filePath);
  let closed = false;

  function ensureOpen() {
    if (closed) throw storeError("STORE_CLOSED", "SQLite evidence store is closed");
  }

  function rollbackQuietly() {
    try { db.exec("ROLLBACK"); } catch {}
  }

  try {
    db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA trusted_schema = OFF");
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = FULL");

    const versionRow = db.prepare("PRAGMA user_version").get();
    const version = Number(versionRow.user_version);
    if (version > SCHEMA_VERSION) {
      throw storeError("STORE_SCHEMA_UNSUPPORTED", `SQLite evidence schema ${version} is newer than supported schema ${SCHEMA_VERSION}`);
    }

    if (version === 0) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec(`
          CREATE TABLE IF NOT EXISTS evidence_records (
            id TEXT PRIMARY KEY NOT NULL,
            evidence_hash TEXT NOT NULL UNIQUE,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS evidence_records_created_at_idx
            ON evidence_records(created_at DESC);
          CREATE TABLE IF NOT EXISTS audit_events (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            action TEXT NOT NULL,
            evidence_id TEXT NOT NULL,
            evidence_hash TEXT NOT NULL,
            occurred_at TEXT NOT NULL,
            previous_hash TEXT NOT NULL,
            event_hash TEXT NOT NULL UNIQUE
          );
          CREATE TRIGGER IF NOT EXISTS evidence_audit_no_update
            BEFORE UPDATE ON audit_events
            BEGIN SELECT RAISE(ABORT, 'AUDIT_APPEND_ONLY'); END;
          CREATE TRIGGER IF NOT EXISTS evidence_audit_no_delete
            BEFORE DELETE ON audit_events
            BEGIN SELECT RAISE(ABORT, 'AUDIT_APPEND_ONLY'); END;
          PRAGMA user_version = ${SCHEMA_VERSION};
        `);
        db.exec("COMMIT");
      } catch (error) {
        rollbackQuietly();
        throw error;
      }
    }

    const check = db.prepare("PRAGMA quick_check").get();
    if (!check || check.quick_check !== "ok") {
      throw storeError("STORE_INTEGRITY_FAILED", "SQLite quick_check reported database corruption");
    }
    try { fs.chmodSync(filePath, 0o600); } catch {}

    const initialAudit = verifyAuditChain();
    if (!initialAudit.valid) {
      throw storeError("AUDIT_CHAIN_INVALID", "Evidence audit chain failed verification; refusing to serve this store");
    }
  } catch (error) {
    try { db.close(); } catch {}
    closed = true;
    throw error;
  }

  const selectByHash = db.prepare("SELECT payload_json FROM evidence_records WHERE evidence_hash = ?");
  const selectById = db.prepare("SELECT payload_json FROM evidence_records WHERE id = ?");
  const insertEvidence = db.prepare(
    "INSERT INTO evidence_records(id, evidence_hash, payload_json, created_at) VALUES (?, ?, ?, ?)"
  );
  const selectCount = db.prepare("SELECT COUNT(*) AS count FROM evidence_records");
  const selectLatestAudit = db.prepare(
    "SELECT seq, event_hash FROM audit_events ORDER BY seq DESC LIMIT 1"
  );
  const insertAudit = db.prepare(`
    INSERT INTO audit_events(action, evidence_id, evidence_hash, occurred_at, previous_hash, event_hash)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  function addMany(inputs) {
    ensureOpen();
    if (!Array.isArray(inputs)) throw storeError("INVALID_BATCH", "Evidence batch must be an array");
    if (inputs.length > MAX_BATCH_SIZE) throw storeError("BATCH_LIMIT_EXCEEDED", `Evidence batch cannot exceed ${MAX_BATCH_SIZE} records`);
    const records = inputs.map(input => normalizeEvidence(input));
    if (records.length === 0) return [];

    db.exec("BEGIN IMMEDIATE");
    let inTransaction = true;
    try {
      const currentCount = Number(selectCount.get().count);
      const known = new Map();
      const newRecords = [];
      const stagedResults = [];

      for (const record of records) {
        let existing = known.get(record.evidenceHash);
        if (!existing) {
          const row = selectByHash.get(record.evidenceHash);
          if (row) existing = JSON.parse(row.payload_json);
        }
        if (existing) {
          known.set(record.evidenceHash, existing);
          stagedResults.push({ record: existing, duplicate: true });
        } else {
          known.set(record.evidenceHash, record);
          newRecords.push(record);
          stagedResults.push({ record, duplicate: false });
        }
      }

      if (currentCount + newRecords.length > maxRecords) {
        throw storeError("STORE_CAPACITY_EXCEEDED", `Evidence store capacity (${maxRecords}) would be exceeded; archive or raise the configured limit before retrying`);
      }

      let latest = selectLatestAudit.get();
      let previousHash = latest ? String(latest.event_hash) : GENESIS_HASH;
      let nextSeq = latest ? Number(latest.seq) + 1 : 1;

      for (const record of newRecords) {
        const occurredAt = new Date().toISOString();
        insertEvidence.run(record.id, record.evidenceHash, JSON.stringify(record), occurredAt);
        const event = {
          seq: nextSeq,
          action: "evidence.created",
          evidenceId: record.id,
          evidenceHash: record.evidenceHash,
          occurredAt,
          previousHash
        };
        const eventHash = hashAuditEvent(event);
        insertAudit.run(event.action, event.evidenceId, event.evidenceHash, event.occurredAt, event.previousHash, eventHash);
        previousHash = eventHash;
        nextSeq += 1;
      }

      db.exec("COMMIT");
      inTransaction = false;
      const finalCount = Number(selectCount.get().count);
      return stagedResults.map(result => ({ ...result, count: finalCount }));
    } catch (error) {
      if (inTransaction) rollbackQuietly();
      throw error;
    }
  }

  function safeLimit(input, fallback = 100, max = maxRecords) {
    const value = Number(input);
    return Number.isSafeInteger(value) && value > 0 ? Math.min(value, max) : fallback;
  }

  function list(limit = 100) {
    ensureOpen();
    const rows = db.prepare(
      "SELECT payload_json FROM evidence_records ORDER BY rowid DESC LIMIT ?"
    ).all(safeLimit(limit));
    return rows.map(row => JSON.parse(row.payload_json));
  }

  function getById(id) {
    ensureOpen();
    if (typeof id !== "string" || !id) return null;
    const row = selectById.get(id);
    return row ? JSON.parse(row.payload_json) : null;
  }

  function count() {
    ensureOpen();
    return Number(selectCount.get().count);
  }

  function listAudit(limit = 100) {
    ensureOpen();
    const rows = db.prepare(`
      SELECT seq, action, evidence_id AS evidenceId, evidence_hash AS evidenceHash,
             occurred_at AS occurredAt, previous_hash AS previousHash, event_hash AS eventHash
      FROM audit_events ORDER BY seq DESC LIMIT ?
    `).all(safeLimit(limit, 100, 5000));
    return rows.map(row => ({ ...row, seq: Number(row.seq) }));
  }

  function verifyAuditChain() {
    ensureOpen();
    const rows = db.prepare(`
      SELECT seq, action, evidence_id AS evidenceId, evidence_hash AS evidenceHash,
             occurred_at AS occurredAt, previous_hash AS previousHash, event_hash AS eventHash
      FROM audit_events ORDER BY seq ASC
    `).all();
    let previousHash = GENESIS_HASH;
    let previousSeq = 0;
    for (const row of rows) {
      const event = {
        seq: Number(row.seq),
        action: row.action,
        evidenceId: row.evidenceId,
        evidenceHash: row.evidenceHash,
        occurredAt: row.occurredAt,
        previousHash: row.previousHash
      };
      if (event.seq !== previousSeq + 1 || event.previousHash !== previousHash || hashAuditEvent(event) !== row.eventHash) {
        return {
          valid: false,
          eventCount: rows.length,
          verifiedThrough: previousSeq,
          headHash: previousHash,
          failedSequence: event.seq
        };
      }
      previousSeq = event.seq;
      previousHash = row.eventHash;
    }
    return { valid: true, eventCount: rows.length, verifiedThrough: previousSeq, headHash: previousHash, failedSequence: null };
  }

  function close() {
    if (closed) return;
    db.close();
    closed = true;
  }

  return Object.freeze({
    add(input) { return addMany([input])[0]; },
    addMany,
    list,
    getById,
    count,
    listAudit,
    verifyAuditChain,
    close,
    filePath,
    maxRecords
  });
}

module.exports = {
  createSqliteStore,
  SCHEMA_VERSION,
  DEFAULT_MAX_RECORDS,
  MAX_BATCH_SIZE,
  hashAuditEvent
};
