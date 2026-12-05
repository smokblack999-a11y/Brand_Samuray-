"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { ProviderRegistry } = require("./provider-registry");
const { createTenantStore } = require("./tenant-store");
const { createWebIntelligenceRouter } = require("./core-router");

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try { return await fn("http://127.0.0.1:" + address.port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function sample(title, sourceUrl) {
  return { title, sourceUrl, selectedText: title + " selected offer", offer: { supplier: "Supplier", product: "Part", price: 120, currency: "KZT" } };
}

test("tenant stores isolate evidence and reject path-like tenant IDs", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-tenant-store-"));
  try {
    const alpha = createTenantStore({ rootDir, tenantId: "tenant-alpha" });
    const beta = createTenantStore({ rootDir, tenantId: "tenant-beta" });
    const created = alpha.add(sample("Alpha offer", "https://alpha.example/item"));
    assert.equal(alpha.count(), 1);
    assert.equal(beta.count(), 0);
    assert.equal(beta.getById(created.record.id), null);
    assert.throws(() => createTenantStore({ rootDir, tenantId: "../escape" }), { code: "INVALID_TENANT_ID" });
    const directories = fs.readdirSync(rootDir);
    assert.equal(directories.length, 2);
    assert.ok(directories.every(name => /^[a-f0-9]{64}$/.test(name)));
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Core router refuses requests without trusted tenant context", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-web-router-"));
  try {
    const registry = new ProviderRegistry();
    const app = express();
    app.use(express.json());
    app.use("/api/web-intelligence", createWebIntelligenceRouter({
      rootDir, registry, resolveTenant: req => req.auth?.tenantId || null
    }));
    await withServer(app, async base => {
      const response = await fetch(base + "/api/web-intelligence/evidence");
      assert.equal(response.status, 503);
      const body = await response.json();
      assert.equal(body.error.code, "TENANT_CONTEXT_UNAVAILABLE");
    });
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test("authenticated Core API captures provider evidence and returns integrity receipt", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-web-router-"));
  try {
    const registry = new ProviderRegistry();
    registry.register({
      id: "test_supplier",
      capabilities: ["search"],
      search: async query => [sample("Offer for " + query, "https://supplier.example/" + encodeURIComponent(query))]
    }, { enabled: true });
    const app = express();
    app.use(express.json());
    app.use("/api/web-intelligence", (req, res, next) => {
      if (req.get("X-Test-Auth") !== "valid") return res.status(401).json({ ok: false });
      req.auth = { tenantId: "customer-001" };
      next();
    }, createWebIntelligenceRouter({
      rootDir, registry, resolveTenant: req => req.auth.tenantId
    }));
    await withServer(app, async base => {
      const denied = await fetch(base + "/api/web-intelligence/evidence");
      assert.equal(denied.status, 401);
      const captured = await fetch(base + "/api/web-intelligence/search", {
        method: "POST",
        headers: { "content-type": "application/json", "X-Test-Auth": "valid" },
        body: JSON.stringify({ providerId: "test_supplier", query: "brake pads" })
      });
      assert.equal(captured.status, 200);
      const captureBody = await captured.json();
      assert.equal(captureBody.result.stored, 1);
      assert.equal(captureBody.result.evidence[0].sourceTrust, "unverified");

      const evidence = await fetch(base + "/api/web-intelligence/evidence", { headers: { "X-Test-Auth": "valid" } });
      assert.equal(evidence.status, 200);
      const evidenceBody = await evidence.json();
      assert.equal(evidenceBody.count, 1);
      assert.equal(evidenceBody.evidence[0].title, "Offer for brake pads");

      const integrity = await fetch(base + "/api/web-intelligence/integrity", { headers: { "X-Test-Auth": "valid" } });
      assert.equal(integrity.status, 200);
      const integrityBody = await integrity.json();
      assert.equal(integrityBody.integrity.valid, true);
      assert.equal(integrityBody.integrity.records, 1);
      assert.match(integrityBody.integrity.digest, /^[a-f0-9]{64}$/);
    });
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test("Core router enforces provider disabled state and request body ceiling", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-web-router-"));
  try {
    const registry = new ProviderRegistry();
    registry.register({ id: "disabled_source", capabilities: ["search"], search: async () => [] });
    const app = express();
    app.use(express.json({ limit: "128kb" }));
    app.use("/api/web-intelligence", createWebIntelligenceRouter({
      rootDir, registry, resolveTenant: () => "tenant-safe", maxRequestBytes: 128
    }));
    await withServer(app, async base => {
      const disabled = await fetch(base + "/api/web-intelligence/search", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ providerId: "disabled_source", query: "test" })
      });
      assert.equal(disabled.status, 409);
      const oversized = await fetch(base + "/api/web-intelligence/search", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ providerId: "disabled_source", query: "x".repeat(512) })
      });
      assert.equal(oversized.status, 413);
    });
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});


test("Core API accepts manual evidence without activating any provider", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-web-manual-"));
  try {
    const registry = new ProviderRegistry();
    const app = express();
    app.use(express.json());
    app.use("/api/web-intelligence", createWebIntelligenceRouter({
      rootDir, registry, resolveTenant: () => "manual-capture-tenant"
    }));
    await withServer(app, async base => {
      const response = await fetch(base + "/api/web-intelligence/evidence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sample("Manually captured listing", "https://parts.example/catalog"))
      });
      assert.equal(response.status, 201);
      const body = await response.json();
      assert.equal(body.duplicate, false);
      assert.equal(body.evidence.sourceTrust, "unverified");
      assert.equal(body.count, 1);
      const duplicate = await fetch(base + "/api/web-intelligence/evidence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sample("Manually captured listing", "https://parts.example/catalog"))
      });
      assert.equal((await duplicate.json()).duplicate, true);
    });
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});


test("manual capture cannot forge evidence ID or provider provenance", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-web-forgery-"));
  try {
    const app = express();
    app.use(express.json());
    app.use("/api/web-intelligence", createWebIntelligenceRouter({
      rootDir, registry: new ProviderRegistry(), resolveTenant: () => "tenant-forgery"
    }));
    await withServer(app, async base => {
      const payload = {
        ...sample("Owner supplied evidence", "https://parts.example/item"),
        id: "attacker-fixed-id",
        provider: { id: "trusted_provider", operation: "extract" },
        sourceTrust: "verified",
        status: "verified"
      };
      const first = await fetch(base + "/api/web-intelligence/evidence", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
      });
      assert.equal(first.status, 201);
      const firstBody = await first.json();
      assert.notEqual(firstBody.evidence.id, "attacker-fixed-id");
      assert.equal(firstBody.evidence.provider, null);
      assert.equal(firstBody.evidence.sourceTrust, "unverified");
      assert.equal(firstBody.evidence.status, "captured");

      const duplicate = await fetch(base + "/api/web-intelligence/evidence", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
      });
      assert.equal(duplicate.status, 200);
      assert.equal((await duplicate.json()).duplicate, true);

      const invalid = await fetch(base + "/api/web-intelligence/evidence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...sample("Bad offer", "https://parts.example/bad"), offer: { price: -1, currency: "KZT" } })
      });
      assert.equal(invalid.status, 400);
    });
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test("tenant directories are owner-only on POSIX systems", () => {
  if (process.platform === "win32") return;
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-tenant-mode-"));
  try {
    createTenantStore({ rootDir, tenantId: "permission-check" });
    assert.equal(fs.statSync(rootDir).mode & 0o077, 0);
    const tenantDir = path.join(rootDir, fs.readdirSync(rootDir)[0]);
    assert.equal(fs.statSync(tenantDir).mode & 0o077, 0);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
