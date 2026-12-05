"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { normalizeEvidence } = require("./index");

const STORE_VERSION = 1;
const DEFAULT_MAX_RECORDS = 200;

function storeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createLocalStore(options = {}) {
  if (!options.filePath || typeof options.filePath !== "string") {
    throw storeError("STORE_PATH_REQUIRED", "An explicit local filePath is required");
  }
  const filePath = path.resolve(options.filePath);
  const maxRecords = Number.isSafeInteger(options.maxRecords) && options.maxRecords > 0
    ? Math.min(options.maxRecords, 5000)
    : DEFAULT_MAX_RECORDS;

  function readState() {
    if (!fs.existsSync(filePath)) return { version: STORE_VERSION, records: [] };
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      throw storeError("STORE_CORRUPT", "Local evidence store is not valid JSON; refusing to overwrite it");
    }
    if (!parsed || parsed.version !== STORE_VERSION || !Array.isArray(parsed.records)) {
      throw storeError("STORE_SCHEMA_UNSUPPORTED", "Local evidence store has an unsupported schema");
    }
    return parsed;
  }

  function writeState(state) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const tempPath = filePath + "." + crypto.randomUUID() + ".tmp";
    try {
      fs.writeFileSync(tempPath, JSON.stringify(state, null, 2) + String.fromCharCode(10), { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(tempPath, filePath);
      try { fs.chmodSync(filePath, 0o600); } catch {}
    } finally {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    }
  }

    add(input) {
      return this.addMany([input])[0];
    },
    addMany(inputs) {
      if (!Array.isArray(inputs)) throw storeError("INVALID_BATCH", "Evidence batch must be an array");
      if (inputs.length > 100) throw storeError("BATCH_LIMIT_EXCEEDED", "Evidence batch cannot exceed 100 records");
      // Normalize the complete batch before reading or writing. A malformed item
      // must never leave a partially persisted batch.
      const records = inputs.map(input => normalizeEvidence(input));
      const state = readState();
      const known = new Map(state.records.map(item => [item.evidenceHash, item]));
      const results = [];
      let changed = false;
      for (const record of records) {
        const existing = known.get(record.evidenceHash);
        if (existing) {
          results.push({ record: existing, duplicate: true });
          continue;
        }
        known.set(record.evidenceHash, record);
        state.records.unshift(record);
        results.push({ record, duplicate: false });
        changed = true;
      }
      if (changed) {
        state.records = state.records.slice(0, maxRecords);
        writeState(state);
      }
      return results.map(result => ({ ...result, count: state.records.length }));
    },
  return Object.freeze({
    add(input) { return addMany([input])[0]; },\n    addMany,\n    list(limit = maxRecords) {
      const safeLimit = Number.isSafeInteger(Number(limit)) && Number(limit) > 0
        ? Math.min(Number(limit), maxRecords)
        : maxRecords;
      return readState().records.slice(0, safeLimit);
    },
    getById(id) {
      return readState().records.find(item => item.id === id) || null;
    },
    count() {
      return readState().records.length;
    }
  });
}

module.exports = { createLocalStore, STORE_VERSION, DEFAULT_MAX_RECORDS };
