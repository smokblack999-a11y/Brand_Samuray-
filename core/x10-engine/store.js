"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Atomics, Int32Array, SharedArrayBuffer } = globalThis;

const LOCK_WAIT_MS = 3000;
const LOCK_POLL_MS = 15;
const MAX_STORE_BYTES = 5 * 1024 * 1024;

function createStore(filePath, options = {}) {
  const file = path.resolve(filePath);
  const dir = path.dirname(file);
  const lockDir = file + ".lock";
  const waitMs = Math.max(100, Math.min(Number(options.lockWaitMs) || LOCK_WAIT_MS, 15000));

  function ensure() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(file)) {
      try {
        fs.writeFileSync(file, JSON.stringify({ schema: "samurai-x10-store/v1", tasks: {} }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
  }

  function withLock(operation) {
    ensure();
    const started = Date.now();
    let acquired = false;
    while (!acquired) {
      let lockCreated = false;
      try {
        fs.mkdirSync(lockDir, { mode: 0o700 });
        lockCreated = true;
        fs.writeFileSync(path.join(lockDir, "owner.json"), JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }), { mode: 0o600, flag: "wx" });
        acquired = true;
      } catch (error) {
        if (lockCreated) {
          try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch {}
        }
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
        if (Date.now() - started >= waitMs) {
          const lockError = new Error("X10_STORE_LOCK_TIMEOUT");
          lockError.code = "X10_STORE_LOCK_TIMEOUT";
          throw lockError;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_POLL_MS);
      }
    }
    try {
      return operation();
    } finally {
      try {
        fs.rmSync(lockDir, { recursive: true, force: true });
      } catch {
        // Keep the original operation result/error; a leftover lock fails closed on next write.
      }
    }
  }

  function read() {
    ensure();
    const stat = fs.statSync(file);
    if (stat.size > MAX_STORE_BYTES) {
      const error = new Error("X10_STORE_TOO_LARGE");
      error.code = "X10_STORE_TOO_LARGE";
      throw error;
    }
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      const error = new Error("X10_STORE_CORRUPT");
      error.code = "X10_STORE_CORRUPT";
      throw error;
    }
    if (!data || data.schema !== "samurai-x10-store/v1" || !data.tasks || typeof data.tasks !== "object" || Array.isArray(data.tasks)) {
      const error = new Error("X10_STORE_SCHEMA_INVALID");
      error.code = "X10_STORE_SCHEMA_INVALID";
      throw error;
    }
    // Backward-compatible in-memory migration for tasks written before CAS versions existed.
    for (const task of Object.values(data.tasks)) {
      if (task && !Number.isInteger(task.version)) task.version = 1;
    }
    return data;
  }

  function write(data) {
    const temp = file + "." + process.pid + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
      try { fs.chmodSync(file, 0o600); } catch {}
    } finally {
      try { fs.rmSync(temp, { force: true }); } catch {}
    }
  }

  function create(task) {
    return withLock(() => {
      const data = read();
      if (data.tasks[task.id]) throw new Error("X10_TASK_ALREADY_EXISTS");
      task.version = 1;
      data.tasks[task.id] = task;
      write(data);
      return task;
    });
  }

  function get(id) {
    return read().tasks[String(id)] || null;
  }

  function update(task) {
    return withLock(() => {
      const data = read();
      const current = data.tasks[task.id];
      if (!current) throw new Error("X10_TASK_NOT_FOUND");
      const expectedVersion = Number.isInteger(task.version) ? task.version : null;
      if (expectedVersion === null || expectedVersion !== current.version) {
        const conflict = new Error("X10_TASK_VERSION_CONFLICT");
        conflict.code = "X10_TASK_VERSION_CONFLICT";
        conflict.expectedVersion = expectedVersion;
        conflict.actualVersion = current.version;
        throw conflict;
      }
      task.version = current.version + 1;
      data.tasks[task.id] = task;
      write(data);
      return task;
    });
  }

  function claimTask(id, expectedState, owner) {
    return withLock(() => {
      const data = read();
      const task = data.tasks[String(id)];
      if (!task || task.state !== expectedState) return null;
      task.state = "PLANNING";
      task.version = (Number.isInteger(task.version) ? task.version : 1) + 1;
      task.claimOwner = owner;
      task.updatedAt = owner.claimedAt;
      write(data);
      return task;
    });
  }

  function list(limit = 50) {
    const n = Math.max(1, Math.min(Number(limit) || 50, 200));
    return Object.values(read().tasks).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, n);
  }

  function health() {
    ensure();
    const stat = fs.statSync(file);
    return {
      ok: true,
      persistent: true,
      atomicReplace: true,
      multiProcessSafe: true,
      locking: "EXCLUSIVE_DIRECTORY_LOCK",
      storeBytes: stat.size,
      maxStoreBytes: MAX_STORE_BYTES,
      mode: (stat.mode & 0o777).toString(8)
    };
  }

  return { create, get, update, claimTask, list, health, file };
}

module.exports = { createStore };
