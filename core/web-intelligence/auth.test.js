"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const { createWebIntelligenceAuthenticator } = require("./auth");

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try { return await fn("http://127.0.0.1:" + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

const secretA = "A".repeat(48);
const secretB = "B".repeat(48);
const clients = JSON.stringify([
  { id: "shop-a", secret: secretA, tenantId: "tenant-a", permissions: ["read", "write"] },
  { id: "shop-b", secret: secretB, tenantId: "tenant-b", permissions: ["read"] }
]);

test("client credentials resolve only server-configured tenant identities", async () => {
  const auth = createWebIntelligenceAuthenticator({ clientsJson: clients });
  const app = express();
  app.use(auth.authenticate);
  app.get("/", (req, res) => res.json({ auth: req.auth }));
  await withServer(app, async base => {
    const response = await fetch(base + "/", { headers: { "X-API-Key": "sk_shop-a." + secretA, "X-Tenant-ID": "tenant-b" } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.auth.tenantId, "tenant-a");
    assert.deepEqual(body.auth.permissions, ["read", "write"]);
    assert.equal(body.auth.clientId, "shop-a");
  });
});

test("client cannot select tenant and invalid credentials fail closed", async () => {
  const auth = createWebIntelligenceAuthenticator({ clientsJson: clients });
  const app = express();
  app.use(auth.authenticate);
  app.get("/", (req, res) => res.json({ tenantId: req.auth.tenantId }));
  await withServer(app, async base => {
    const forged = await fetch(base + "/", { headers: { "X-API-Key": "sk_shop-a." + "Z".repeat(48), "X-Tenant-ID": "tenant-b" } });
    assert.equal(forged.status, 401);
    const unknown = await fetch(base + "/", { headers: { "X-API-Key": "sk_unknown." + secretA } });
    assert.equal(unknown.status, 401);
  });
});

test("legacy single-tenant key remains available only when no client registry is configured", async () => {
  const auth = createWebIntelligenceAuthenticator({ legacyApiKey: "legacy-" + "L".repeat(48), legacyTenantId: "legacy-tenant" });
  const app = express();
  app.use(auth.authenticate);
  app.get("/", (req, res) => res.json({ tenantId: req.auth.tenantId }));
  await withServer(app, async base => {
    const response = await fetch(base + "/", { headers: { "X-API-Key": "legacy-" + "L".repeat(48) } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).tenantId, "legacy-tenant");
  });
});

test("invalid client configuration is rejected before server startup", () => {
  assert.throws(() => createWebIntelligenceAuthenticator({ clientsJson: "{bad" }), { code: "AUTH_CLIENT_CONFIG_INVALID" });
  assert.throws(() => createWebIntelligenceAuthenticator({
    clientsJson: JSON.stringify([{ id: "bad", secret: "short", tenantId: "../escape", permissions: ["admin"] }])
  }), { code: "AUTH_CLIENT_CONFIG_INVALID" });
});

test("legacy key is disabled when a multi-client registry exists", async () => {
  const auth = createWebIntelligenceAuthenticator({
    clientsJson: clients,
    legacyApiKey: "legacy-" + "L".repeat(48),
    legacyTenantId: "legacy-tenant"
  });
  const app = express();
  app.use(auth.authenticate);
  app.get("/", (_req, res) => res.sendStatus(204));
  await withServer(app, async base => {
    const response = await fetch(base + "/", { headers: { "X-API-Key": "legacy-" + "L".repeat(48) } });
    assert.equal(response.status, 401);
  });
});


test("legacy mode preserves an existing non-empty Core API key without imposing a new format", async () => {
  const auth = createWebIntelligenceAuthenticator({ legacyApiKey: "existing-key", legacyTenantId: "legacy-tenant" });
  const app = express();
  app.use(auth.authenticate);
  app.get("/", (req, res) => res.json({ tenantId: req.auth.tenantId }));
  await withServer(app, async base => {
    const response = await fetch(base + "/", { headers: { "X-API-Key": "existing-key" } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).tenantId, "legacy-tenant");
  });
});
