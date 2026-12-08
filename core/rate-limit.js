"use strict";

const { performance } = require("node:perf_hooks");

const DEFAULT_MAX_BUCKETS = 10_000;
const MAX_KEY_LENGTH = 256;
const CLEANUP_INTERVAL_MS = 1_000;

function createRateLimiter({
  windowMs = 60_000,
  max = 30,
  maxBuckets = DEFAULT_MAX_BUCKETS,
  keyGenerator = (req) => req.ip || "unknown",
  clock = () => performance.now()
} = {}) {
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new Error("RATE_LIMIT_WINDOW_INVALID");
  if (!Number.isSafeInteger(max) || max < 1) throw new Error("RATE_LIMIT_MAX_INVALID");
  if (!Number.isSafeInteger(maxBuckets) || maxBuckets < 1 || maxBuckets > 1_000_000) {
    throw new Error("RATE_LIMIT_BUCKET_CAPACITY_INVALID");
  }
  if (typeof keyGenerator !== "function") throw new Error("RATE_LIMIT_KEY_GENERATOR_INVALID");
  if (typeof clock !== "function") throw new Error("RATE_LIMIT_CLOCK_INVALID");

  const buckets = new Map();
  let lastCleanupAt = Number.NEGATIVE_INFINITY;

  function cleanup(now) {
    if (now - lastCleanupAt < Math.min(windowMs, CLEANUP_INTERVAL_MS)) return;
    lastCleanupAt = now;
    for (const [key, bucket] of buckets) {
      if (now - bucket.startedAt >= windowMs) buckets.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    const now = clock();
    if (!Number.isFinite(now)) {
      return res.status(503).json({
        ok: false,
        error: { code: "RATE_LIMIT_CLOCK_UNAVAILABLE", message: "Rate limiting is temporarily unavailable", requestId: req.requestId || null }
      });
    }
    cleanup(now);

    let key;
    try {
      const generated = keyGenerator(req);
      if (typeof generated !== "string" && typeof generated !== "number") {
        return res.status(400).json({
          ok: false,
          error: { code: "RATE_LIMIT_KEY_INVALID", message: "Invalid rate-limit key", requestId: req.requestId || null }
        });
      }
      key = String(generated);
    } catch {
      return res.status(400).json({
        ok: false,
        error: { code: "RATE_LIMIT_KEY_INVALID", message: "Invalid rate-limit key", requestId: req.requestId || null }
      });
    }

    if (key.length < 1 || key.length > MAX_KEY_LENGTH) {
      return res.status(400).json({
        ok: false,
        error: { code: "RATE_LIMIT_KEY_INVALID", message: "Invalid rate-limit key", requestId: req.requestId || null }
      });
    }

    let bucket = buckets.get(key);
    if (bucket && now - bucket.startedAt >= windowMs) {
      buckets.delete(key);
      bucket = undefined;
    }
    if (!bucket) {
      if (buckets.size >= maxBuckets) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
        return res.status(503).json({
          ok: false,
          error: {
            code: "RATE_LIMIT_CAPACITY",
            message: "Rate-limit capacity is temporarily exhausted",
            requestId: req.requestId || null
          }
        });
      }
      bucket = { startedAt: now, count: 0 };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    const retryAfter = Math.max(1, Math.ceil((bucket.startedAt + windowMs - now) / 1000));
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));

    if (bucket.count > max) {
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        ok: false,
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests",
          requestId: req.requestId || null
        }
      });
    }

    return next();
  };
}

module.exports = { createRateLimiter, DEFAULT_MAX_BUCKETS, MAX_KEY_LENGTH, CLEANUP_INTERVAL_MS };
