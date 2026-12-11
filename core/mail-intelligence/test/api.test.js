"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createMailStore } = require("../sqlite-store");
const { createMailRouter } = require("../api");

test("router registers domains and returns stored DNS scan results", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-mail-api-"));
  const store = createMailStore({ filePath: path.join(dir, "mail.sqlite") });
  const app = express();
  app.use(express.json());
  app.use("/mail", createMailRouter({
    store,
    inspectDomain: async domain => ({
      domain,
      checkedAt: new Date().toISOString(),
      mx: { status: "present", records: [] },
      spf: { status: "absent", records: [] },
      dmarc: { status: "absent", records: [] }
    })
  }));
  const server = app.listen(0);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;

  const created = await fetch(base + "/mail/domains", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ domain: "example.com" })
  });
  assert.equal(created.status, 201);

  const scanned = await fetch(base + "/mail/domains/example.com/scan", { method: "POST" });
  assert.equal(scanned.status, 200);
  const payload = await scanned.json();
  assert.equal(payload.scan.mx.status, "present");

  const fetched = await fetch(base + "/mail/domains/example.com");
  assert.equal(fetched.status, 200);
  const fetchedPayload = await fetched.json();
  assert.equal(fetchedPayload.latestScan.domain, "example.com");
  assert.equal(fetchedPayload.securityAudit.numericScore, null);
  assert.equal(fetchedPayload.compatibility.imap.status, "unknown");
});

test("router rejects unknown domains for scan", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-mail-api-missing-"));
  const store = createMailStore({ filePath: path.join(dir, "mail.sqlite") });
  const app = express();
  app.use("/mail", createMailRouter({ store, inspectDomain: async () => { throw new Error("should not run"); } }));
  const server = app.listen(0);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const response = await fetch("http://127.0.0.1:" + server.address().port + "/mail/domains/example.com/scan", { method: "POST" });
  assert.equal(response.status, 404);
});
