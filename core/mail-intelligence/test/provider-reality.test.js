"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createMailStore } = require("../sqlite-store");
const { createMailRouter } = require("../api");
const { listProviderReality, getProviderReality } = require("../provider-reality");

test("provider reality evidence contains 18 unique domains with provenance and sources", () => {
  const evidence = listProviderReality();
  assert.equal(evidence.checkedAt, "2026-12-09");
  assert.equal(evidence.providers.length, 18);
  assert.equal(new Set(evidence.providers.map(item => item.domain)).size, 18);
  for (const provider of evidence.providers) {
    assert.equal(typeof provider.domain, "string");
    assert.equal(typeof provider.provider, "string");
    assert.ok(provider.newMailbox && typeof provider.newMailbox.status === "string");
    assert.ok(Array.isArray(provider.sourceUrls) && provider.sourceUrls.length > 0);
    assert.ok(provider.sourceUrls.every(url => url.startsWith("https://")));
  }
  assert.equal(evidence.sourceListProvenance, "unknown");
  assert.deepEqual(
    evidence.unresolvedNames.map(item => item.name).sort(),
    ["Arcor", "KPN", "Virgin Media"]
  );
});

test("provider lookup normalizes domain names without claiming mailbox existence", () => {
  const provider = getProviderReality("  SFR.FR. ");
  assert.equal(provider.domain, "sfr.fr");
  assert.equal(provider.newMailbox.status, "provider_customer_required");
  assert.equal(getProviderReality("unknown.example"), null);
});

test("provider reality API returns the snapshot and individual evidence", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-mail-reality-"));
  const store = createMailStore({ filePath: path.join(dir, "mail.sqlite") });
  const app = express();
  app.use("/mail", createMailRouter({ store }));
  const server = app.listen(0);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;

  const listResponse = await fetch(base + "/mail/providers/reality");
  assert.equal(listResponse.status, 200);
  const list = await listResponse.json();
  assert.equal(list.count, 18);
  assert.equal(list.sourceListProvenance, "unknown");

  const oneResponse = await fetch(base + "/mail/providers/reality/tele2.nl");
  assert.equal(oneResponse.status, 200);
  const one = await oneResponse.json();
  assert.equal(one.provider.newMailbox.status, "discontinued");

  const missingResponse = await fetch(base + "/mail/providers/reality/not-in-list.example");
  assert.equal(missingResponse.status, 404);

  const invalidResponse = await fetch(base + "/mail/providers/reality/not-an-email@example.com");
  assert.equal(invalidResponse.status, 400);
});
