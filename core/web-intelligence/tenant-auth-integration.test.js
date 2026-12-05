"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const http = require("node:http");
const { ProviderRegistry } = require("./provider-registry");
const { createWebIntelligenceAuthenticator } = require("./auth");
const { createWebIntelligenceRouter } = require("./core-router");

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try { return await fn("http://127.0.0.1:" + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test("tenant client auth enforces read/write scopes and isolates tenant evidence", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-tenant-auth-integration-"));
  const secretA = "A".repeat(48);
  const secretB = "B".repeat(48);
  const auth = createWebIntelligenceAuthenticator({
    clientsJson: JSON.stringify([
      { id: "writer-a", secret: secretA, tenantId: "tenant-a", permissions: ["read", "write"] },
      { id: "reader-b", secret: secretB, tenantId: "tenant-b", permissions: ["read"] }
    ])
  });
  const app = express();
  app.use(express.json());
  app.use("/api/v1/web-intelligence",
    auth.authenticate,
    createWebIntelligenceRouter({
      rootDir,
      registry: new ProviderRegistry(),
      resolveTenant: req => req.auth.tenantId,
      authorize: auth.authorize
    })
  );
  const headersA = { "content-type": "application/json", "X-API-Key": "sk_writer-a." + secretA };
  const headersB = { "content-type": "application/json", "X-API-Key": "sk_reader-b." + secretB };
  try {
    await withServer(app, async base => {
      const writeA = await fetch(base + "/api/v1/web-intelligence/evidence", {
        method: "POST", headers: headersA,
        body: JSON.stringify({
          title: "Tenant A part", sourceUrl: "https://supplier-a.example/part",
          selectedText: "Tenant A private quote"
        })
      });
      assert.equal(writeA.status, 201);
      const deniedWriteB = await fetch(base + "/api/v1/web-intelligence/evidence", {
        method: "POST", headers: headersB,
        body: JSON.stringify({
          title: "Tenant B part", sourceUrl: "https://supplier-b.example/part",
          selectedText: "Should not persist"
        })
      });
      assert.equal(deniedWriteB.status, 403);
      const readB = await fetch(base + "/api/v1/web-intelligence/evidence", { headers: headersB });
      assert.equal(readB.status, 200);
      const bodyB = await readB.json();
      assert.equal(bodyB.tenantId, "tenant-b");
      assert.equal(bodyB.count, 0);
      const readA = await fetch(base + "/api/v1/web-intelligence/evidence", {
        headers: { "X-API-Key": "sk_writer-a." + secretA }
      });
      assert.equal((await readA.json()).count, 1);
    });
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
