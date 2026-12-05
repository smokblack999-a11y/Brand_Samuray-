"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSpecStreamAdapter } = require("./specstream-adapter");

function fakeResponse(data, status = 200) {
  const text = JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => String(Buffer.byteLength(text)) },
    text: async () => text
  };
}

test("requires a runtime key and per-request owner authorization", () => {
  assert.throws(() => createSpecStreamAdapter({}), { code: "API_KEY_REQUIRED" });
  assert.throws(() => createSpecStreamAdapter({ apiKey: "test" }), { code: "AUTHORIZATION_REQUIRED" });
});

test("denies provider calls before network access unless owner approves", async () => {
  let calls = 0;
  const adapter = createSpecStreamAdapter({
    apiKey: "test-secret",
    fetchImpl: async () => { calls++; return fakeResponse({}); },
    estimateCost: async () => 0.01,
    authorize: async () => false
  });
  await assert.rejects(
    adapter.search({ q: "Almaty auto detailing" }, { maxCostUsd: 0.01 }),
    { code: "OWNER_APPROVAL_REQUIRED" }
  );
  assert.equal(calls, 0);
});

test("uses only fixed HTTPS search endpoint and marks returned data unverified", async () => {
  let seen;
  const adapter = createSpecStreamAdapter({
    apiKey: "runtime-secret",
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return fakeResponse({ results: [{ title: "Supplier", url: "https://example.test" }] });
    },
    estimateCost: async () => 0.02,
    authorize: async request => request.operation === "web-search" && request.estimatedCostUsd === 0.02 && request.maxCostUsd === 0.02
  });
  const result = await adapter.search({ q: "Almaty supplier", limit: 5 }, { maxCostUsd: 0.02 });
  assert.equal(new URL(seen.url).origin, "https://api.specstream.ai");
  assert.equal(new URL(seen.url).pathname, "/v1/web-search");
  assert.equal(new URL(seen.url).searchParams.get("q"), "Almaty supplier");
  assert.equal(seen.init.method, "GET");
  assert.equal(seen.init.headers.Authorization, "Bearer runtime-secret");
  assert.equal(result.trust, "EXTERNAL_UNVERIFIED");
  assert.match(result.responseDigest, /^[a-f0-9]{64}$/);
  assert.equal(result.payload.results[0].title, "Supplier");
});

test("extract uses the fixed POST endpoint and JSON body", async () => {
  let seen;
  const adapter = createSpecStreamAdapter({
    apiKey: "runtime-secret",
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return fakeResponse({ documents: [] });
    },
    estimateCost: async () => 0.01,
    authorize: async request => request.operation === "extract"
  });
  await adapter.extract({ urls: ["https://supplier.example/catalog"] }, { maxCostUsd: 0.05 });
  assert.equal(new URL(seen.url).pathname, "/v1/extract");
  assert.equal(seen.init.method, "POST");
  assert.deepEqual(JSON.parse(seen.init.body), { urls: ["https://supplier.example/catalog"] });
});

test("rejects unknown endpoints, missing cost approval and non-object extract payload", async () => {
  const adapter = createSpecStreamAdapter({
    apiKey: "test",
    fetchImpl: async () => fakeResponse({}),
    estimateCost: async () => 0.01,
    authorize: async () => true
  });
  await assert.rejects(adapter.search({}, {}), { code: "COST_APPROVAL_REQUIRED" });
  await assert.rejects(adapter.extract("not-an-object", { maxCostUsd: 0.01 }), { code: "INVALID_REQUEST" });
});


test("blocks requests when estimate is missing or exceeds the approved ceiling", async () => {
  let calls = 0;
  const adapter = createSpecStreamAdapter({
    apiKey: "test",
    fetchImpl: async () => { calls++; return fakeResponse({}); },
    estimateCost: async () => 0.02,
    authorize: async () => true
  });
  await assert.rejects(adapter.search({}, { maxCostUsd: 0.01 }), { code: "COST_LIMIT_EXCEEDED" });
  assert.equal(calls, 0);
});

test("does not follow redirects and rejects oversized or invalid responses", async () => {
  const redirect = createSpecStreamAdapter({
    apiKey: "test",
    fetchImpl: async (_url, init) => {
      assert.equal(init.redirect, "error");
      return { ok: false, status: 302, headers: { get: () => "0" }, text: async () => "" };
    },
    estimateCost: async () => 0.01,
    authorize: async () => true
  });
  await assert.rejects(redirect.search({}, { maxCostUsd: 0.01 }), { code: "PROVIDER_HTTP_ERROR" });

  const invalid = createSpecStreamAdapter({
    apiKey: "test",
    fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => "2" }, text: async () => "{}{" }),
    estimateCost: async () => 0.01,
    authorize: async () => true
  });
  await assert.rejects(invalid.search({}, { maxCostUsd: 0.01 }), { code: "INVALID_PROVIDER_RESPONSE" });
});
