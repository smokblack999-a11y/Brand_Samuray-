"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-webhook-store-"));
process.env.DATA_DIR = dataDir;
process.env.TELEGRAM_EVENT_LEASE_MS = "1000";
const { claimEvent } = require("../store");
const file = path.join(dataDir, "leads.json");

test("event claim blocks active duplicates and reclaims expired processing leases", () => {
  const first = claimEvent("event-1", { message: "hello" });
  assert.equal(first.claimed, true);
  assert.equal(claimEvent("event-1").claimed, false);

  const rows = JSON.parse(fs.readFileSync(file, "utf8"));
  rows[0].updatedAt = new Date(Date.now() - 5000).toISOString();
  fs.writeFileSync(file, JSON.stringify(rows));

  const reclaimed = claimEvent("event-1");
  assert.equal(reclaimed.claimed, true);
  assert.equal(reclaimed.item.attemptCount, 2);
  assert.equal(claimEvent("event-1").claimed, false);
});

test("failed events can be reclaimed immediately", () => {
  const first = claimEvent("event-failed", { message: "retry me" });
  assert.equal(first.claimed, true);
  const rows = JSON.parse(fs.readFileSync(file, "utf8"));
  const item = rows.find(row => row.eventKey === "event-failed");
  item.status = "failed";
  item.updatedAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(rows));

  const retry = claimEvent("event-failed");
  assert.equal(retry.claimed, true);
  assert.equal(retry.item.status, "processing");
});

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
