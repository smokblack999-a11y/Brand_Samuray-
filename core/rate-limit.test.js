"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("./rate-limit");

test("rate limiter allows up to max requests and then returns 429", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyGenerator: () => "test" });
  const responses = [];
  const next = () => responses.push("next");
  const makeRes = () => ({
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  });

  const req = { requestId: "req-1" };
  let res = makeRes();
  limiter(req, res, next);
  res = makeRes();
  limiter(req, res, next);
  res = makeRes();
  limiter(req, res, next);

  assert.equal(res.statusCode, 429);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.error.code, "RATE_LIMITED");
  assert.equal(res.body.error.requestId, "req-1");
  assert.equal(res.headers["Retry-After"], "60");
  assert.equal(responses.length, 2);
});

test("rate limiter keeps different keys isolated", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 1, keyGenerator: (req) => req.ip });
  const next = () => {};
  const makeRes = () => ({ setHeader() {}, status(code) { this.statusCode = code; return this; }, json() { return this; } });

  const first = makeRes();
  limiter({ ip: "1.1.1.1", requestId: "a" }, first, next);
  const blocked = makeRes();
  limiter({ ip: "1.1.1.1", requestId: "b" }, blocked, next);
  const other = makeRes();
  limiter({ ip: "2.2.2.2", requestId: "c" }, other, next);

  assert.equal(blocked.statusCode, 429);
  assert.equal(other.statusCode, undefined);
});


test("rate limiter never grows its bucket map beyond configured capacity", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 5, maxBuckets: 2, keyGenerator: req => req.ip });
  const makeRes = () => ({
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  });
  const first = makeRes();
  limiter({ ip: "198.51.100.1" }, first, () => {});
  const second = makeRes();
  limiter({ ip: "198.51.100.2" }, second, () => {});
  const overflow = makeRes();
  let nextCalled = false;
  limiter({ ip: "198.51.100.3", requestId: "req-overflow" }, overflow, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(overflow.statusCode, 503);
  assert.equal(overflow.body.error.code, "RATE_LIMIT_CAPACITY");
  assert.equal(overflow.body.error.requestId, "req-overflow");
  assert.equal(overflow.headers["Retry-After"], "60");
});

test("rate limiter rejects malformed or oversized keys without storing them", () => {
  const limiter = createRateLimiter({ keyGenerator: req => req.key, maxBuckets: 2 });
  const makeRes = () => ({ setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
  for (const key of [null, {}, "", "x".repeat(257)]) {
    const res = makeRes();
    let nextCalled = false;
    limiter({ key }, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, "RATE_LIMIT_KEY_INVALID");
  }
});

test("rate limiter converts key generator exceptions to controlled responses", () => {
  const limiter = createRateLimiter({ keyGenerator: () => { throw new Error("internal detail"); } });
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  limiter({}, res, () => assert.fail("next must not run"));
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, "RATE_LIMIT_KEY_INVALID");
  assert.doesNotMatch(JSON.stringify(res.body), /internal detail/);
});

test("rate limiter validates capacity and threshold configuration", () => {
  assert.throws(() => createRateLimiter({ maxBuckets: 0 }), { message: "RATE_LIMIT_BUCKET_CAPACITY_INVALID" });
  assert.throws(() => createRateLimiter({ maxBuckets: 1_000_001 }), { message: "RATE_LIMIT_BUCKET_CAPACITY_INVALID" });
  assert.throws(() => createRateLimiter({ max: 0 }), { message: "RATE_LIMIT_MAX_INVALID" });
  assert.throws(() => createRateLimiter({ windowMs: 0 }), { message: "RATE_LIMIT_WINDOW_INVALID" });
  assert.throws(() => createRateLimiter({ keyGenerator: "not-a-function" }), { message: "RATE_LIMIT_KEY_GENERATOR_INVALID" });
});


test("rate limiter expires old identities and reuses bounded capacity", () => {
  let now = 0;
  const limiter = createRateLimiter({
    windowMs: 100,
    max: 2,
    maxBuckets: 1,
    keyGenerator: req => req.ip,
    clock: () => now
  });
  const makeRes = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  const first = makeRes();
  limiter({ ip: "old" }, first, () => {});
  now = 101;
  const replacement = makeRes();
  let nextCalled = false;
  limiter({ ip: "new" }, replacement, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(replacement.statusCode, undefined);
});

test("rate limiter fails closed if its monotonic clock is unavailable", () => {
  const limiter = createRateLimiter({ clock: () => Number.NaN });
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  let nextCalled = false;
  limiter({ ip: "test" }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, "RATE_LIMIT_CLOCK_UNAVAILABLE");
});
