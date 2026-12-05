"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createServer } = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createSqliteStore } = require("./sqlite-store");
const { createEvidenceRouter } = require("./core-router");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-wi-api-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createSqliteStore({ filePath: path.join(dir, "evidence.sqlite") });
  t.after(() => store.close());

  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use((req, _res, next) => { req.requestId = "test-request"; next(); });
  app.use("/api/web-intelligence", createEvidenceRouter({
    store,
    requireApiKey(req, res, next) {
      if (req.get("X-API-Key") !== "test-owner-key") {
        return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED" } });
      }
      next();
    }
  }));
  const server = createServer(app);
  t.after(() => new Promise(resolve => server.close(resolve)));
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => {
    resolve({
      store,
      baseUrl: "http://127.0.0.1:" + server.address().port + "/api/web-intelligence"
    });
  }));
}

function evidence(name, extra = {}) {
  return {
    title: "Supplier " + name,
    sourceUrl: "https://supplier.example/" + name,
    selectedText: "Product " + name + " price 12.50 USD",
    offer: { supplier: "Supplier Co", product: "Part", price: 12.5, currency: "USD" },
    ...extra
  };
}

function headers(withKey = true) {
  return {
    "Content-Type": "application/json",
    ...(withKey ? { "X-API-Key": "test-owner-key" } : {})
  };
}

test("Core Evidence API enforces API key and completes ingest, dedupe, read and audit verification", async t => {
  const { store, baseUrl } = await fixture(t);
  const denied = await fetch(baseUrl + "/health");
  assert.equal(denied.status, 401);

  const created = await fetch(baseUrl + "/evidence", {
    method: "POST", headers: headers(), body: JSON.stringify(evidence("pads"))
  });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.evidence.provider.id, "manual_import");
  assert.equal(createdBody.evidence.sourceTrust, "unverified");
  assert.equal(createdBody.evidence.status, "captured");

  const duplicate = await fetch(baseUrl + "/evidence", {
    method: "POST", headers: headers(), body: JSON.stringify(evidence("pads"))
  });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicates, 1);
  assert.equal(store.count(), 1);

  const listing = await fetch(baseUrl + "/evidence?limit=10", { headers: headers() });
  assert.equal(listing.status, 200);
  assert.equal((await listing.json()).evidence.length, 1);

  const audit = await fetch(baseUrl + "/audit/verify", { headers: headers() });
  assert.equal(audit.status, 200);
  assert.equal((await audit.json()).audit.valid, true);
});

test("batch endpoint validates every item before committing any record", async t => {
  const { store, baseUrl } = await fixture(t);
  const response = await fetch(baseUrl + "/evidence/batch", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      items: [
        evidence("valid"),
        evidence("invalid", { sourceUrl: "file:///etc/passwd" })
      ]
    })
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "UNSAFE_SOURCE_URL");
  assert.equal(store.count(), 0);
  assert.equal(store.listAudit(10).length, 0);
});

test("API rejects caller-supplied provider, trust and identity fields", async t => {
  const { store, baseUrl } = await fixture(t);
  const response = await fetch(baseUrl + "/evidence", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(evidence("spoof", {
      provider: { id: "trusted_provider", operation: "search" },
      sourceTrust: "verified"
    }))
  });
  assert.equal(response.status, 400);
  assert.equal(store.count(), 0);
});

test("API validates limits and distinguishes missing evidence", async t => {
  const { baseUrl } = await fixture(t);
  const invalidLimit = await fetch(baseUrl + "/evidence?limit=0", { headers: headers() });
  assert.equal(invalidLimit.status, 400);
  const missing = await fetch(baseUrl + "/evidence/aaaaaaaa", { headers: headers() });
  assert.equal(missing.status, 404);
});
