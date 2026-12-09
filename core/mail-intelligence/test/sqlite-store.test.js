"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMailStore } = require("../sqlite-store");
const { KNOWN_DOMAIN_SEEDS, seedKnownDomains } = require("../provider-registry");

test("persists domains, deduplicates and stores scan history", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-mail-"));
  const filePath = path.join(dir, "mail.sqlite");
  const store = createMailStore({ filePath });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const first = store.addDomain({ domain: "EXAMPLE.COM", source: "test" });
  const second = store.addDomain({ domain: "example.com", source: "test" });
  assert.equal(first.id, second.id);
  assert.equal(store.listDomains().length, 1);

  const result = {
    domain: "example.com",
    checkedAt: new Date().toISOString(),
    mx: { status: "present", records: [] },
    spf: { status: "absent", records: [] },
    dmarc: { status: "present", records: [] }
  };
  store.recordScan("example.com", result);
  assert.equal(store.getDomain("example.com").mx_status, "present");
  assert.equal(store.getLatestScan("example.com").domain, "example.com");
});

test("requires an explicit database path and rejects malformed domains", () => {
  assert.throws(() => createMailStore(), { code: "STORE_PATH_REQUIRED" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-mail-invalid-"));
  const store = createMailStore({ filePath: path.join(dir, "mail.sqlite") });
  try {
    assert.throws(() => store.addDomain({ domain: "not a domain" }), { code: "INVALID_DOMAIN" });
    assert.equal(store.listDomains().length, 0);
    assert.ok(KNOWN_DOMAIN_SEEDS.length >= 15);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("seed registry preserves unknown provenance and deduplicates its candidates", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-mail-seed-"));
  const store = createMailStore({ filePath: path.join(dir, "mail.sqlite") });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const seeded = seedKnownDomains(store);
  assert.equal(seeded.length, KNOWN_DOMAIN_SEEDS.length);
  assert.ok(seeded.every(item => item.provenance_status === "unknown"));
  assert.equal(store.listDomains().length, KNOWN_DOMAIN_SEEDS.length);
  seedKnownDomains(store);
  assert.equal(store.listDomains().length, KNOWN_DOMAIN_SEEDS.length);
});
