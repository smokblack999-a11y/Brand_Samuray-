"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { normalizeEvidence } = require("./index");

const STORE_VERSION = 1;
const DEFAULT_MAX_RECORDS = 200;
const MAX_BATCH_RECORDS = 100;
const MAX_STORED_RECORDS = 5000;


const DEFAULT_LOCK_TIMEOUT_MS = 5000;
const DEFAULT_LOCK_POLL_MS = 25;

function sleepSync(milliseconds) {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(signal, 0, 0, milliseconds);
}

function storeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function readProcessStartToken(pid) {
  // Linux /proc stat field 22 distinguishes a live PID from a reused PID.
  // On platforms without procfs, return null and retain conservative diagnostics.
  try {
    const stat = fs.readFileSync("/proc/" + String(pid) + "/stat", "utf8");
    const close = stat.lastIndexOf(")");
    if (close < 0) return null;
    const fields = stat.slice(close + 1).trim().split(/\s+/);
    const startTime = fields[19];
    return /^\d+$/.test(startTime || "") ? startTime : null;
  } catch {
    return null;
  }
}

function createLocalStore(options = {}) {
  if (!options.filePath || typeof options.filePath !== "string") {
    throw storeError("STORE_PATH_REQUIRED", "An explicit local filePath is required");
  }
  const filePath = path.resolve(options.filePath);
  const maxRecords = Number.isSafeInteger(options.maxRecords) && options.maxRecords > 0
    ? Math.min(options.maxRecords, MAX_STORED_RECORDS)
    : DEFAULT_MAX_RECORDS;

  function readState() {
    let fd = null;
    let raw;

    try {
      const pathStat = fs.lstatSync(filePath);
      if (pathStat.isSymbolicLink()) {
        throw storeError("STORE_SYMLINK", "Evidence store must not be a symbolic link");
      }
      if (!pathStat.isFile()) {
        throw storeError("STORE_NOT_REGULAR_FILE", "Evidence store must be a regular file");
      }

      const noFollow = typeof fs.constants.O_NOFOLLOW === "number"
        ? fs.constants.O_NOFOLLOW
        : 0;
      fd = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
      if (!fs.fstatSync(fd).isFile()) {
        throw storeError("STORE_NOT_REGULAR_FILE", "Evidence store must be a regular file");
      }
      raw = fs.readFileSync(fd, "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") {
        return { version: STORE_VERSION, records: [] };
      }
      if (error && error.code === "ELOOP") {
        throw storeError("STORE_SYMLINK", "Evidence store must not be a symbolic link");
      }
      if (error && typeof error.code === "string" && error.code.startsWith("STORE_")) {
        throw error;
      }
      throw storeError("STORE_READ_FAILED", "Evidence store could not be read safely");
    } finally {
      if (fd !== null) fs.closeSync(fd);
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw storeError("STORE_CORRUPT", "Local evidence store is not valid JSON; refusing to overwrite it");
    }
    if (!parsed || parsed.version !== STORE_VERSION || !Array.isArray(parsed.records)) {
      throw storeError("STORE_SCHEMA_UNSUPPORTED", "Local evidence store has an unsupported schema");
    }
    if (parsed.records.length > MAX_STORED_RECORDS) {
      throw storeError("STORE_CORRUPT", "Local evidence store exceeds the hard record limit");
    }

    const ids = new Set();
    const hashes = new Set();
    for (const record of parsed.records) {
      let normalized;
      try {
        normalized = normalizeEvidence(record, { preserveId: true });
      } catch {
        throw storeError("STORE_CORRUPT", "Local evidence store contains an invalid evidence record");
      }
      if (
        !record ||
        typeof record !== "object" ||
        normalized.id !== record.id ||
        normalized.title !== record.title ||
        normalized.sourceUrl !== record.sourceUrl ||
        normalized.selectedText !== record.selectedText ||
        normalized.capturedAt !== record.capturedAt ||
        normalized.evidenceHash !== record.evidenceHash ||
        !/^[a-f0-9]{64}$/.test(String(record.evidenceHash || "")) ||
        !isDeepStrictEqual(normalized.offer, record.offer) ||
        !isDeepStrictEqual(normalized.provider, record.provider) ||
        record.status !== "captured" ||
        record.sourceTrust !== "unverified" ||
        ids.has(record.id) ||
        hashes.has(record.evidenceHash)
      ) {
        throw storeError("STORE_CORRUPT", "Local evidence store failed record-integrity validation");
      }
      ids.add(record.id);
      hashes.add(record.evidenceHash);
    }
    return parsed;
  }

  function writeState(state) {
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const tempPath = filePath + "." + crypto.randomUUID() + ".tmp";
    let fd = null;
    try {
      fd = fs.openSync(
        tempPath,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
        0o600
      );
      fs.writeFileSync(fd, JSON.stringify(state, null, 2) + String.fromCharCode(10), "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tempPath, filePath);
      try { fs.chmodSync(filePath, 0o600); } catch {}
      // Persist the directory entry where the platform/filesystem supports it.
      let directoryFd = null;
      try {
        directoryFd = fs.openSync(directory, fs.constants.O_RDONLY);
        fs.fsyncSync(directoryFd);
      } catch {
        // Some platforms do not allow fsync on directory descriptors.
      } finally {
        if (directoryFd !== null) fs.closeSync(directoryFd);
      }
    } finally {
      if (fd !== null) fs.closeSync(fd);
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    }
  }

  const lockPath = filePath + ".lock";
  const lockTimeoutMs = Number.isSafeInteger(options.lockTimeoutMs) && options.lockTimeoutMs >= 0
    ? Math.min(options.lockTimeoutMs, 60000)
    : DEFAULT_LOCK_TIMEOUT_MS;
  const lockPollMs = Number.isSafeInteger(options.lockPollMs) && options.lockPollMs > 0
    ? Math.min(options.lockPollMs, 250)
    : DEFAULT_LOCK_POLL_MS;

  function acquireWriterLock() {
    const token = crypto.randomUUID();
    const startedAt = Date.now();
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });

    while (true) {
      let fd = null;
      try {
        fd = fs.openSync(
          lockPath,
          fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
          0o600
        );
        const owner = JSON.stringify({
          version: 2,
          pid: process.pid,
          hostname: require("node:os").hostname(),
          processStartToken: readProcessStartToken(process.pid),
          token,
          acquiredAt: new Date().toISOString()
        });
        fs.writeFileSync(fd, owner, "utf8");
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = null;
        return token;
      } catch (error) {
        if (fd !== null) {
          try { fs.closeSync(fd); } catch {}
          // Fail closed. A partial lock is diagnosable and must not be removed
          // through a pathname that could have been replaced by another process.
        }
        if (!error || error.code !== "EEXIST") {
          throw storeError("STORE_LOCK_FAILED", "Could not acquire the evidence writer lock");
        }
        if (Date.now() - startedAt >= lockTimeoutMs) {
          throw storeError("STORE_LOCK_TIMEOUT", "Evidence store is busy; retry after the active writer finishes");
        }
        sleepSync(Math.min(lockPollMs, Math.max(1, lockTimeoutMs - (Date.now() - startedAt))));
      }
    }
  }

  async function acquireWriterLockAsync() {
    const token = crypto.randomUUID();
    const startedAt = Date.now();
    const directory = path.dirname(filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });

    while (true) {
      let fd = null;
      try {
        fd = fs.openSync(
          lockPath,
          fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
          0o600
        );
        const owner = JSON.stringify({
          version: 2,
          pid: process.pid,
          hostname: require("node:os").hostname(),
          processStartToken: readProcessStartToken(process.pid),
          token,
          acquiredAt: new Date().toISOString()
        });
        fs.writeFileSync(fd, owner, "utf8");
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = null;
        return token;
      } catch (error) {
        if (fd !== null) {
          try { fs.closeSync(fd); } catch {}
          // Fail closed. A partial lock is diagnosable and must not be removed
          // through a pathname that could have been replaced by another process.
        }
        if (!error || error.code !== "EEXIST") {
          throw storeError("STORE_LOCK_FAILED", "Could not acquire the evidence writer lock");
        }
        const elapsed = Date.now() - startedAt;
        if (elapsed >= lockTimeoutMs) {
          throw storeError("STORE_LOCK_TIMEOUT", "Evidence store is busy; retry after the active writer finishes");
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(lockPollMs, Math.max(1, lockTimeoutMs - elapsed))));
      }
    }
  }

  function releaseWriterLock(token) {
    let owner;
    try {
      const stat = fs.lstatSync(lockPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw storeError("STORE_LOCK_UNSAFE", "Evidence writer lock path is not a regular file");
      }
      const noFollow = typeof fs.constants.O_NOFOLLOW === "number"
        ? fs.constants.O_NOFOLLOW
        : 0;
      const fd = fs.openSync(lockPath, fs.constants.O_RDONLY | noFollow);
      try {
        if (!fs.fstatSync(fd).isFile()) {
          throw storeError("STORE_LOCK_UNSAFE", "Evidence writer lock must be a regular file");
        }
        owner = JSON.parse(fs.readFileSync(fd, "utf8"));
      } finally {
        fs.closeSync(fd);
      }
    } catch (error) {
      if (error && error.code && error.code.startsWith("STORE_")) throw error;
      throw storeError("STORE_LOCK_RELEASE_FAILED", "Could not verify evidence writer lock ownership");
    }
    if (!owner || owner.token !== token || owner.pid !== process.pid) {
      throw storeError("STORE_LOCK_OWNERSHIP_LOST", "Evidence writer lock ownership changed unexpectedly");
    }
    fs.unlinkSync(lockPath);
  }

  function inspectLock() {
    let stat;
    let owner;
    try {
      stat = fs.lstatSync(lockPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return Object.freeze({ locked: true, state: "unsafe", recoveryAllowed: false });
      }
      const noFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
      const fd = fs.openSync(lockPath, fs.constants.O_RDONLY | noFollow);
      try {
        if (!fs.fstatSync(fd).isFile()) {
          return Object.freeze({ locked: true, state: "unsafe", recoveryAllowed: false });
        }
        owner = JSON.parse(fs.readFileSync(fd, "utf8"));
      } finally {
        fs.closeSync(fd);
      }
    } catch (error) {
      if (error && error.code === "ENOENT") return Object.freeze({ locked: false, state: "unlocked", recoveryAllowed: false });
      if (error instanceof SyntaxError) return Object.freeze({ locked: true, state: "invalid", recoveryAllowed: false });
      return Object.freeze({ locked: true, state: "unknown", recoveryAllowed: false });
    }
    if (!owner || ![1, 2].includes(owner.version) || !Number.isSafeInteger(owner.pid) ||
        owner.pid <= 0 || typeof owner.hostname !== "string" ||
        typeof owner.acquiredAt !== "string" || !Number.isFinite(Date.parse(owner.acquiredAt)) ||
        typeof owner.token !== "string" ||
        (owner.version === 2 && !/^[a-f0-9-]{36}$/i.test(owner.token)) ||
        (owner.version === 2 && owner.processStartToken !== null &&
          (typeof owner.processStartToken !== "string" || !/^\\d+$/.test(owner.processStartToken)))) {
      return Object.freeze({ locked: true, state: "invalid", recoveryAllowed: false });
    }
    let processState = "unknown";
    if (owner.hostname === require("node:os").hostname()) {
      try {
        process.kill(owner.pid, 0);
        const currentStartToken = readProcessStartToken(owner.pid);
        if (owner.version === 2 && owner.processStartToken !== null) {
          processState = currentStartToken === null ? "unknown" :
            currentStartToken !== owner.processStartToken ? "not-running" : "alive";
        } else {
          processState = "alive";
        }
      } catch (error) {
        processState = error && error.code === "ESRCH" ? "not-running" :
          error && error.code === "EPERM" ? "alive" : "unknown";
      }
    }
    const state = processState === "alive" ? "active" :
      processState === "not-running" ? "stale-candidate" : "unknown-owner";
    return Object.freeze({
      locked: true,
      state,
      recoveryAllowed: false,
      owner: Object.freeze({
        pid: owner.pid,
        hostname: owner.hostname,
        acquiredAt: owner.acquiredAt,
        processState
      })
    });
  }

  function prepareBatch(inputs) {
    if (!Array.isArray(inputs)) {
      throw storeError("INVALID_BATCH", "Evidence batch must be an array");
    }
    if (inputs.length > MAX_BATCH_RECORDS) {
      throw storeError("BATCH_LIMIT_EXCEEDED", "Evidence batch cannot exceed 100 records");
    }
    if (inputs.length > maxRecords) {
      throw storeError(
        "BATCH_EXCEEDS_RETENTION_LIMIT",
        "Evidence batch cannot exceed the configured store retention limit"
      );
    }
    // Validate every item before acquiring a lock or touching persisted state.
    return inputs.map(input => normalizeEvidence(input));
  }

  function commitBatch(records) {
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
  }

  function addMany(inputs) {
    const records = prepareBatch(inputs);
    const lockToken = acquireWriterLock();
    try {
      return commitBatch(records);
    } finally {
      releaseWriterLock(lockToken);
    }
  }

  async function addManyAsync(inputs) {
    const records = prepareBatch(inputs);
    const lockToken = await acquireWriterLockAsync();
    try {
      return commitBatch(records);
    } finally {
      releaseWriterLock(lockToken);
    }
  }

  function integritySnapshot() {
    const state = readState();
    const canonical = JSON.stringify(state);
    return Object.freeze({
      valid: true,
      algorithm: "sha256",
      version: state.version,
      records: state.records.length,
      digest: crypto.createHash("sha256").update(canonical, "utf8").digest("hex"),
      checkedAt: new Date().toISOString()
    });
  }

  return Object.freeze({
    add(input) { return addMany([input])[0]; },
    addMany,
    addManyAsync,
    addAsync(input) { return addManyAsync([input]).then(results => results[0]); },
    list(limit = maxRecords) {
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
    },
    integritySnapshot,
    inspectLock
  });
}

module.exports = {
  createLocalStore,
  STORE_VERSION,
  DEFAULT_MAX_RECORDS,
  MAX_BATCH_RECORDS,
  DEFAULT_LOCK_TIMEOUT_MS,
  DEFAULT_LOCK_POLL_MS
};
