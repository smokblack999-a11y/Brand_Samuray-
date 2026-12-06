"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRedisRestQuotaStore, RATE_LIMIT_SCRIPT } = require("./redis-rest-quota");

function response(body, { ok = true, status = 200, contentLength = "0" } = {}) {
  return {
    ok, status,
    headers: { get(name) { return name.toLowerCase() === "content-length" ? contentLength : null; } },
    async text() { return JSON.stringify(body); }
  };
}

test("Redis REST quota uses one atomic EVAL with hashed tenant key", async () => {
  let request;
  const store = createRedisRestQuotaStore({
    url: "https://samurai-test.upstash.io",
    token: "secret-token-value-that-is-long-enough",
    fetchImpl: async (url, options) => {
      request = { url, options, command: JSON.parse(options.body) };
      return response({ result: [1, 3, 12000, 7] });
    }
  });
  const result = await store.consume({ key: "tenant:customer-private-name", windowMs: 60000, max: 10 });
  assert.equal(result.allowed, true);
  assert.equal(result.count, 3);
  assert.equal(result.remaining, 7);
  assert.equal(request.url, "https://samurai-test.upstash.io/");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers.Authorization, "Bearer secret-token-value-that-is-long-enough");
  assert.equal(request.command[0], "EVAL");
  assert.equal(request.command[1], RATE_LIMIT_SCRIPT);
  assert.equal(request.command[2], 1);
  assert.match(request.command[3], /^samurai:wi:quota:v1:\\{[a-f0-9]{64}\\}$/);
  assert.equal(request.command[3].includes("customer-private-name"), false);
  assert.equal(request.command[4], 60000);
  assert.equal(request.command[5], 10);
});

test("Redis REST quota denies over-limit requests using server-returned retry window", async () => {
  const store = createRedisRestQuotaStore({
    url: "https://samurai-test.upstash.io",
    token: "secret-token-value-that-is-long-enough",
    fetchImpl: async () => response({ result: [0, 10, 17500, 0] })
  });
  const result = await store.consume({ key: "tenant:a", windowMs: 60000, max: 10 });
  assert.equal(result.allowed, false);
  assert.equal(result.count, 10);
  assert.equal(result.retryAfterMs, 17500);
  assert.equal(result.remaining, 0);
});

test("Redis REST quota fails closed on HTTP, Redis and malformed responses", async t => {
  const cases = [
    { name: "HTTP error", fetchImpl: async () => response({}, { ok: false }), code: "REDIS_QUOTA_HTTP_ERROR" },
    { name: "Redis error", fetchImpl: async () => response({ error: "WRONGPASS private server detail" }), code: "REDIS_QUOTA_RESPONSE_INVALID" },
    { name: "malformed result", fetchImpl: async () => response({ result: [1, "bad", 1000, 1] }), code: "REDIS_QUOTA_RESPONSE_INVALID" },
    { name: "oversized body", fetchImpl: async () => response({ result: [1, 1, 1, 1] }, { contentLength: "99999" }), code: "REDIS_QUOTA_RESPONSE_TOO_LARGE" },
    { name: "network failure", fetchImpl: async () => { throw new Error("private endpoint detail"); }, code: "REDIS_QUOTA_UNAVAILABLE" }
  ];
  for (const item of cases) {
    await t.test(item.name, async () => {
      const store = createRedisRestQuotaStore({
        url: "https://samurai-test.upstash.io",
        token: "secret-token-value-that-is-long-enough",
        fetchImpl: item.fetchImpl
      });
      await assert.rejects(store.consume({ key: "tenant:a", windowMs: 60000, max: 2 }), error => {
        assert.equal(error.code, item.code);
        assert.equal(error.message.includes("private"), false);
        return true;
      });
    });
  }
});

test("Redis REST quota rejects unsafe endpoints and incomplete configuration", () => {
  assert.throws(() => createRedisRestQuotaStore({ url: "http://redis.example.com", token: "secret-token-value-that-is-long-enough" }), error => error.code === "REDIS_QUOTA_URL_UNSAFE");
  assert.throws(() => createRedisRestQuotaStore({ url: "https://127.0.0.1", token: "secret-token-value-that-is-long-enough" }), error => error.code === "REDIS_QUOTA_URL_UNSAFE");
  assert.throws(() => createRedisRestQuotaStore({ url: "https://redis.example.com/path", token: "secret-token-value-that-is-long-enough" }), error => error.code === "REDIS_QUOTA_URL_UNSAFE");
  assert.throws(() => createRedisRestQuotaStore({ url: "https://redis.example.com" }), error => error.code === "REDIS_QUOTA_CONFIG_REQUIRED");
});
