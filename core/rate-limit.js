"use strict";

function createRateLimiter({
  windowMs = 60_000,
  max = 30,
  keyGenerator = (req) => req.ip || "unknown",
  maxBuckets = 10000
} = {}) {
  const safeMaxBuckets = Number.isSafeInteger(maxBuckets) && maxBuckets > 0 ? Math.min(maxBuckets, 100000) : 10000;
  const buckets = new Map();
  let lastCleanupAt = 0;

  function cleanup(now, force = false) {
    if (!force && now - lastCleanupAt < 1000) return;
    lastCleanupAt = now;
    for (const [key, bucket] of buckets) {
      if (now - bucket.startedAt >= windowMs) buckets.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    const now = Date.now();
    cleanup(now);
    const key = String(keyGenerator(req));
    const bucket = buckets.get(key);

    if (!bucket || now - bucket.startedAt >= windowMs) {
      if (!bucket && buckets.size >= safeMaxBuckets) {
        cleanup(now, true);
        if (buckets.size >= safeMaxBuckets) {
          res.setHeader("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
          return res.status(503).json({
            ok: false,
            error: {
              code: "RATE_LIMIT_CAPACITY",
              message: "Rate limiter capacity reached; retry after the active window",
              requestId: req.requestId
            }
          });
        }
      }
      buckets.set(key, { startedAt: now, count: 1 });
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - 1)));
      return next();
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
          requestId: req.requestId
        }
      });
    }

    return next();
  };
}

module.exports = { createRateLimiter };
