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


test("rate limiter bounds attacker-controlled key cardinality", () => {
  const limiter = createRateLimiter({ windowMs: 60000, max: 2, maxBuckets: 2 });
  const call = ip => {
    const res = {
      setHeader() {},
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
    let next = false;
    limiter({ ip }, res, () => { next = true; });
    return { res, next };
  };

  assert.equal(call("192.0.2.1").next, true);
  assert.equal(call("192.0.2.2").next, true);
  const saturated = call("192.0.2.3");
  assert.equal(saturated.next, false);
  assert.equal(saturated.res.statusCode, 503);
  assert.equal(saturated.res.body.error.code, "RATE_LIMIT_CAPACITY");
  assert.equal(call("192.0.2.1").next, true);
  const firstKey = call("192.0.2.1");
  assert.equal(firstKey.next, false);
  assert.equal(firstKey.res.statusCode, 429);
});


test("tenant quota is shared across API keys and client IPs for the same tenant", () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 1,
    keyGenerator: req => req.auth.tenantId
  });
  const call = req => {
    const res = {
      setHeader() {},
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
    let next = false;
    limiter(req, res, () => { next = true; });
    return { res, next };
  };
  const first = call({ auth: { tenantId: "tenant-a", clientId: "key-1" }, ip: "192.0.2.1" });
  const sameTenant = call({ auth: { tenantId: "tenant-a", clientId: "key-2" }, ip: "192.0.2.2" });
  const otherTenant = call({ auth: { tenantId: "tenant-b", clientId: "key-3" }, ip: "192.0.2.3" });
  assert.equal(first.next, true);
  assert.equal(sameTenant.res.statusCode, 429);
  assert.equal(otherTenant.next, true);
});


test("pre-authentication limiter blocks invalid credential floods before auth runs", () => {
  const limiter = createRateLimiter({ windowMs: 60000, max: 2, keyGenerator: req => req.ip });
  let authCalls = 0;
  const auth = (_req, _res, next) => { authCalls += 1; next(); };
  const run = ip => {
    const req = { ip, requestId: "preauth-test" };
    const res = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
    let next = false;
    limiter(req, res, () => auth(req, res, () => { next = true; }));
    return { res, next };
  };
  assert.equal(run("198.51.100.7").next, true);
  assert.equal(run("198.51.100.7").next, true);
  const blocked = run("198.51.100.7");
  assert.equal(blocked.next, false);
  assert.equal(blocked.res.statusCode, 429);
  assert.equal(authCalls, 2);
});
