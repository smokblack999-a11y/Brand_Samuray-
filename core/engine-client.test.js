"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { resolveEngineRoute, engineBaseUrl, callEngine } = require("./engine-client");

test("gateway route map grants only least-privilege scopes", () => {
  assert.deepEqual(resolveEngineRoute("GET", "/api/tasks"), { scope: "tasks:read", taskId: null });
  assert.deepEqual(resolveEngineRoute("POST", "/api/tasks"), { scope: "tasks:create", taskId: null });
  assert.deepEqual(resolveEngineRoute("POST", "/api/tasks/abc123/run"), { scope: "tasks:run", taskId: "abc123" });
  assert.deepEqual(resolveEngineRoute("POST", "/api/tasks/abc123/approve?approved=false"), { scope: "tasks:approve", taskId: "abc123", approved: false });
  assert.deepEqual(resolveEngineRoute("POST", "/api/tasks/abc123/approve?approved=true"), { scope: "tasks:approve", taskId: "abc123", approved: true });
  assert.throws(() => resolveEngineRoute("POST", "/api/tasks/abc123/approve"), /explicit/);
  assert.throws(() => resolveEngineRoute("POST", "/api/tasks/abc123/run?approved=true"), /not valid/);
  assert.deepEqual(resolveEngineRoute("GET", "/api/tasks/abc123/events"), { scope: "tasks:read", taskId: "abc123" });
  assert.throws(() => resolveEngineRoute("DELETE", "/api/tasks/abc123"), /not allowed/);
  assert.throws(() => resolveEngineRoute("POST", "/api/tasks/abc123/unknown"), /not allowed/);
  assert.throws(() => resolveEngineRoute("POST", "/api/tasks/abc123/approve?approved=true&other=1"), /not allowed/);
});

test("Engine URL rejects insecure non-loopback and URL injection", () => {
  assert.equal(engineBaseUrl("http://127.0.0.1:8088"), "http://127.0.0.1:8088");
  assert.throws(() => engineBaseUrl("http://example.com"), /HTTPS/);
  assert.throws(() => engineBaseUrl("https://user:pass@example.com"), /credentials/);
  assert.throws(() => engineBaseUrl("https://example.com/path"), /origin/);
});

test("gateway signs a fresh one-use assertion for each request", async () => {
  const pair = crypto.generateKeyPairSync("ed25519");
  const privateKeyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
  const seen = [];
  const fakeFetch = async (url, options) => {
    seen.push({ url, options });
    return { ok: true, status: 200, text: async () => JSON.stringify({ accepted: true }) };
  };
  const signing = { privateKeyPem, keyId: "test-key", issuer: "samurai-core", audience: "samurai-engine" };
  const first = await callEngine("POST", "/api/tasks", { name: "demo" }, {
    baseUrl: "http://127.0.0.1:8088", fetchImpl: fakeFetch, signing
  });
  const second = await callEngine("POST", "/api/tasks", { name: "demo" }, {
    baseUrl: "http://127.0.0.1:8088", fetchImpl: fakeFetch, signing
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.accepted, true);
  const tokenA = seen[0].options.headers.authorization.slice(7);
  const tokenB = seen[1].options.headers.authorization.slice(7);
  assert.notEqual(tokenA, tokenB);
  const [h, p, s] = tokenA.split(".");
  assert.equal(crypto.verify(null, Buffer.from(h + "." + p), pair.publicKey, Buffer.from(s, "base64url")), true);
  const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  assert.equal(claims.scope, "tasks:create");
  assert.equal(claims.task_id, undefined);
});
