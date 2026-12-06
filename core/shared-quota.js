"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

function quotaError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createSharedQuotaStore({ filePath, lockTimeoutMs = 3000, maxBuckets = 50000, clock = Date.now } = {}) {
  if (typeof filePath !== "string" || !filePath.trim()) throw quotaError("QUOTA_PATH_REQUIRED", "A shared quota file path is required");
  if (!Number.isSafeInteger(lockTimeoutMs) || lockTimeoutMs < 100 || lockTimeoutMs > 30000) throw quotaError("QUOTA_LOCK_TIMEOUT_INVALID", "Quota lock timeout must be between 100 and 30000 ms");
  if (!Number.isSafeInteger(maxBuckets) || maxBuckets < 100 || maxBuckets > 500000) throw quotaError("QUOTA_BUCKET_LIMIT_INVALID", "Quota bucket limit must be between 100 and 500000");

  const target = path.resolve(filePath);
  const directory = path.dirname(target);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dirStat = fs.lstatSync(directory);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw quotaError("QUOTA_DIRECTORY_UNSAFE", "Quota directory must be a real directory");
  if (process.platform !== "win32") {
    if (typeof process.getuid === "function" && dirStat.uid !== process.getuid()) throw quotaError("QUOTA_DIRECTORY_OWNER", "Quota directory must be owned by the Core process user");
    fs.chmodSync(directory, 0o700);
    if ((fs.statSync(directory).mode & 0o077) !== 0) throw quotaError("QUOTA_DIRECTORY_PERMISSIONS", "Quota directory must be private (0700)");
  }

  const lockPath = target + ".lock";
  const hostname = os.hostname();

  async function acquireLock() {
    const deadline = clock() + lockTimeoutMs;
    const token = crypto.randomUUID();
    while (clock() <= deadline) {
      let handle;
      try {
        handle = await fsp.open(lockPath, "wx", 0o600);
        await handle.writeFile(JSON.stringify({ version: 1, pid: process.pid, hostname, token, acquiredAt: new Date(clock()).toISOString() }), "utf8");
        await handle.sync();
        return { token, handle };
      } catch (error) {
        if (handle) {
          try { await handle.close(); } catch {}
          // Do not unlink a possibly replaced or partially initialized lock path.
        }
        if (!error || error.code !== "EEXIST") throw quotaError("QUOTA_LOCK_FAILED", "Could not acquire shared quota lock");
        try {
          const stat = await fsp.lstat(lockPath);
          if (stat.isSymbolicLink() || !stat.isFile()) throw quotaError("QUOTA_LOCK_UNSAFE", "Quota lock path is unsafe");
        } catch (inspectError) {
          if (inspectError.code === "ENOENT") continue;
          if (inspectError.code && inspectError.code.startsWith("QUOTA_")) throw inspectError;
          throw quotaError("QUOTA_LOCK_UNKNOWN", "Could not safely inspect shared quota lock");
        }
        await new Promise(resolve => setTimeout(resolve, 15));
      }
    }
    throw quotaError("QUOTA_LOCK_BUSY", "Shared quota lock is busy; request failed closed");
  }

  async function releaseLock(lock) {
    try {
      const handle = await fsp.open(lockPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      try {
        const openedStat = await handle.stat();
        if (!openedStat.isFile()) return;
        const raw = await handle.readFile("utf8");
        const owner = JSON.parse(raw);
        const pathStat = await fsp.lstat(lockPath);
        if (owner && owner.token === lock.token && !pathStat.isSymbolicLink() &&
            pathStat.dev === openedStat.dev && pathStat.ino === openedStat.ino) {
          await handle.close();
          await fsp.unlink(lockPath);
          return;
        }
      } finally {
        try { await handle.close(); } catch {}
      }
    } catch {
      // A lock that cannot be proven to belong to this writer is never removed.
    }
  }

  async function readState() {
    let handle;
    try {
      handle = await fsp.open(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const stat = await handle.stat();
      if (!stat.isFile()) throw quotaError("QUOTA_STATE_UNSAFE", "Quota state must be a regular file");
      if (typeof process.getuid === "function" && stat.uid !== process.getuid()) throw quotaError("QUOTA_STATE_OWNER", "Quota state has an unexpected owner");
      const raw = await handle.readFile("utf8");
      const state = JSON.parse(raw);
      if (!state || state.version !== 1 || !state.buckets || typeof state.buckets !== "object" || Array.isArray(state.buckets)) {
        throw quotaError("QUOTA_STATE_INVALID", "Shared quota state has an unsupported schema");
      }
      return state;
    } catch (error) {
      if (error.code === "ENOENT") return { version: 1, buckets: {} };
      if (error instanceof SyntaxError) throw quotaError("QUOTA_STATE_INVALID", "Shared quota state is corrupt; refusing to reset counters");
      throw error;
    } finally {
      if (handle) try { await handle.close(); } catch {}
    }
  }

  async function writeState(state) {
    const temporary = target + "." + crypto.randomUUID() + ".tmp";
    let handle;
    try {
      handle = await fsp.open(temporary, "wx", 0o600);
      await handle.writeFile(JSON.stringify(state), "utf8");
      await handle.sync();
      await handle.close();
      handle = null;
      await fsp.rename(temporary, target);
      try {
        const dir = await fsp.open(directory, "r");
        try { await dir.sync(); } finally { await dir.close(); }
      } catch {}
    } catch {
      if (handle) try { await handle.close(); } catch {}
      try { await fsp.unlink(temporary); } catch {}
      throw quotaError("QUOTA_STATE_WRITE_FAILED", "Could not persist shared quota counters");
    }
  }

  async function consume({ key, windowMs, max } = {}) {
    if (typeof key !== "string" || !key || key.length > 512 ||
        !Number.isSafeInteger(windowMs) || windowMs < 1000 || windowMs > 3600000 ||
        !Number.isSafeInteger(max) || max < 1 || max > 100000) {
      throw quotaError("QUOTA_ARGUMENT_INVALID", "Invalid shared quota request");
    }
    const lock = await acquireLock();
    try {
      const now = clock();
      const state = await readState();
      const buckets = state.buckets;
      const entries = Object.entries(buckets);
      if (entries.length > maxBuckets) throw quotaError("QUOTA_STATE_INVALID", "Shared quota state exceeds its configured bucket bound");
      for (const [storedKey, bucket] of entries) {
        if (!/^[a-f0-9]{64}$/.test(storedKey) || !bucket || typeof bucket !== "object" ||
            !Number.isSafeInteger(bucket.startedAt) || bucket.startedAt < 0 ||
            !Number.isSafeInteger(bucket.count) || bucket.count < 0 ||
            !Number.isSafeInteger(bucket.windowMs) || bucket.windowMs < 1000 || bucket.windowMs > 3600000) {
          throw quotaError("QUOTA_STATE_INVALID", "Shared quota state contains an invalid bucket; refusing to reset counters");
        }
      }
      const bucketKey = crypto.createHash("sha256").update(key, "utf8").digest("hex");
      for (const [storedKey, bucket] of entries) {
        if (now >= bucket.startedAt && now - bucket.startedAt >= bucket.windowMs) delete buckets[storedKey];
      }
      let bucket = buckets[bucketKey];
      if (!bucket || now >= bucket.startedAt && now - bucket.startedAt >= bucket.windowMs) {
        if (!bucket && Object.keys(buckets).length >= maxBuckets) {
          await writeState({ version: 1, buckets });
          return { allowed: false, capacity: true, count: 0, remaining: 0, retryAfterMs: windowMs };
        }
        bucket = { startedAt: now, windowMs, count: 0 };
        buckets[bucketKey] = bucket;
      }
      bucket.count += 1;
      const retryAfterMs = Math.max(1, bucket.startedAt + bucket.windowMs - now);
      await writeState({ version: 1, buckets });
      return { allowed: bucket.count <= max, capacity: false, count: bucket.count,
        remaining: Math.max(0, max - bucket.count), retryAfterMs };
    } finally {
      await releaseLock(lock);
    }
  }

  return Object.freeze({ consume, filePath: target, maxBuckets });
}

function createSharedRateLimiter({ store, windowMs, max, keyGenerator = req => req.ip || "unknown" } = {}) {
  if (!store || typeof store.consume !== "function") throw quotaError("QUOTA_STORE_REQUIRED", "A shared quota store is required");
  return async function sharedRateLimit(req, res, next) {
    try {
      const result = await store.consume({ key: String(keyGenerator(req)), windowMs, max });
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      if (!result.allowed) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
        const capacity = result.capacity === true;
        return res.status(capacity ? 503 : 429).json({
          ok: false,
          error: {
            code: capacity ? "RATE_LIMIT_CAPACITY" : "RATE_LIMITED",
            message: capacity ? "Shared quota capacity reached; retry after the active window" : "Too many requests",
            requestId: req.requestId
          }
        });
      }
      return next();
    } catch (error) {
      res.setHeader("Retry-After", "1");
      return res.status(503).json({
        ok: false,
        error: { code: error.code || "QUOTA_STORE_UNAVAILABLE", message: "Shared quota service is unavailable; request failed closed", requestId: req.requestId }
      });
    }
  };
}

module.exports = { createSharedQuotaStore, createSharedRateLimiter };
