"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMailStore } = require("../sqlite-store");
const { createMailRouter } = require("../api");
const {
  parseMaxAgeDays,
  getFreshness,
  getProtocolReadiness,
  listProviderEligibility,
  getProviderEligibility
} = require("../provider-eligibility");

test("eligibility engine classifies all 18 providers without claiming mailbox availability", () => {
  const result = listProviderEligibility({ now: "2026-12-11T00:00:00.000Z" });
  assert.equal(result.count, 18);
  assert.equal(result.snapshotCheckedAt, "2026-12-09");
  assert.equal(result.sourceListProvenance, "unknown");
  assert.equal(result.providers.find(item => item.domain === "bluewin.ch").decision, "SIGNUP_PATH_DOCUMENTED_NOT_GUARANTEED");
  assert.equal(result.providers.find(item => item.domain === "comcast.net").decision, "CLOSED_TO_NEW_SIGNUPS");
  assert.equal(result.providers.find(item => item.domain === "tele2.nl").decision, "SERVICE_DISCONTINUED");
  assert.equal(result.providers.find(item => item.domain === "earthlink.net").decision, "UNKNOWN");
  assert.ok(result.providers.every(item => item.sources.length > 0));
  assert.ok(result.providers.every(item => item.cost.status === "NOT_STRUCTURED_IN_EVIDENCE"));
  assert.ok(result.providers.every(item => item.freshness.status === "FRESH"));
});

test("freshness uses the snapshot date and flags stale or future-dated evidence", () => {
  assert.deepEqual(getFreshness("2026-12-01", "2026-12-11T12:00:00.000Z", 30), {
    status: "FRESH", ageDays: 10, reviewRequired: false, recheckAfter: "2026-12-31"
  });
  assert.equal(getFreshness("2026-10-01", "2026-12-11T12:00:00.000Z", 30).status, "STALE");
  assert.equal(getFreshness("2026-12-12", "2026-12-11T12:00:00.000Z", 30).status, "FUTURE_DATED");
  assert.equal(getFreshness("bad-date", "2026-12-11T12:00:00.000Z", 30).status, "UNKNOWN_DATE");
});

test("max age validation rejects invalid thresholds", () => {
  assert.equal(parseMaxAgeDays("30"), 30);
  assert.throws(() => parseMaxAgeDays(0), { code: "INVALID_MAX_AGE_DAYS" });
  assert.throws(() => parseMaxAgeDays("30.5"), { code: "INVALID_MAX_AGE_DAYS" });
  assert.throws(() => parseMaxAgeDays(366), { code: "INVALID_MAX_AGE_DAYS" });
});

test("protocol readiness distinguishes documented settings from unresolved hosts", () => {
  assert.equal(getProtocolReadiness({
    imap: { status: "officially_documented", server: "imap.example.com" },
    smtp: { status: "documented_in_provider_community", server: "smtp.example.com" }
  }), "IMAP_AND_SMTP_SETTINGS_DOCUMENTED");
  assert.equal(getProtocolReadiness({
    imap: { status: "officially_documented", server: null },
    smtp: { status: "officially_documented", server: null }
  }), "PROTOCOL_HOST_UNRESOLVED");
  assert.equal(getProtocolReadiness({
    imap: { status: "officially_documented_host_unresolved", server: null },
    smtp: { status: "officially_documented_host_unresolved", server: null }
  }), "PROTOCOL_HOST_UNRESOLVED");
  assert.equal(getProtocolReadiness({ imap: { status: "officially_documented", server: "imap.example.com" } }), "PARTIAL_PROTOCOL_SETTINGS");
  assert.equal(getProtocolReadiness({}), "PROTOCOL_SETTINGS_NOT_DOCUMENTED");
  assert.equal(getProtocolReadiness({
    imap: { status: "not_documented_in_official_setup_guide" }
  }), "PROTOCOL_SETTINGS_NOT_DOCUMENTED");
});

test("single-provider lookup normalizes domains and returns null for unknown domains", () => {
  assert.equal(getProviderEligibility(" BLUEWIN.CH. ", { now: "2026-12-11T00:00:00.000Z" }).domain, "bluewin.ch");
  assert.equal(getProviderEligibility("not-listed.example"), null);
});

test("eligibility API exposes list and single-domain evaluations", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-mail-eligibility-"));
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

  const list = await fetch(base + "/mail/providers/eligibility?maxAgeDays=30");
  assert.equal(list.status, 200);
  const payload = await list.json();
  assert.equal(payload.count, 18);
  assert.equal(payload.providers.find(item => item.domain === "bluewin.ch").decision, "SIGNUP_PATH_DOCUMENTED_NOT_GUARANTEED");

  const one = await fetch(base + "/mail/providers/eligibility/tele2.nl");
  assert.equal(one.status, 200);
  assert.equal((await one.json()).provider.decision, "SERVICE_DISCONTINUED");

  const missing = await fetch(base + "/mail/providers/eligibility/missing.example");
  assert.equal(missing.status, 404);

  const invalid = await fetch(base + "/mail/providers/eligibility/bluewin.ch?maxAgeDays=0");
  assert.equal(invalid.status, 400);
});
