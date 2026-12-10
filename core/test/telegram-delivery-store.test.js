"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TelegramDeliveryStore } = require("../telegram-delivery-store");

function fixture(t, leaseMs = 1_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-delivery-"));
  const store = new TelegramDeliveryStore({ dbPath: path.join(dir, "delivery.sqlite"), leaseMs });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

test("SQLite claim is unique and duplicate updates cannot claim twice", t => {
  const store = fixture(t);
  const first = store.claim("telegram:bc:chat:1", 1000);
  const duplicate = store.claim("telegram:bc:chat:1", 1001);
  assert.equal(first.claimed, true);
  assert.equal(duplicate.claimed, false);
  assert.equal(duplicate.item.state, "processing");
});

test("analysis failure is retryable, but send ambiguity is quarantined", t => {
  const store = fixture(t);
  const eventKey = "telegram:bc:chat:2";
  const first = store.claim(eventKey, 1000);
  assert.equal(first.claimed, true);
  store.markFailed(eventKey, "AI unavailable", first.claimToken, 1001);
  const retry = store.claim(eventKey, 1002);
  assert.equal(retry.claimed, true);
  store.markAnalyzed(eventKey, { claimToken: retry.claimToken, leadId: "lead-2", reply: "Hello", autoReply: true }, 1003);
  store.markUnknown(eventKey, "request timed out", 1004);
  const duplicate = store.claim(eventKey, 1005);
  assert.equal(duplicate.claimed, false);
  assert.equal(duplicate.item.state, "reply_unknown");
  assert.equal(duplicate.item.delivery_state, "unknown");
});

test("successful send transitions to sent and blocks duplicate delivery", t => {
  const store = fixture(t);
  const eventKey = "telegram:bc:chat:3";
  const claim = store.claim(eventKey, 1000);
  store.markAnalyzed(eventKey, { claimToken: claim.claimToken, leadId: "lead-3", reply: "Hello", autoReply: true }, 1001);
  store.markSent(eventKey, 1002);
  const duplicate = store.claim(eventKey, 1003);
  assert.equal(duplicate.claimed, false);
  assert.equal(duplicate.item.state, "completed");
  assert.equal(duplicate.item.delivery_state, "sent");
});

test("expired analysis lease is retryable; expired send lease becomes unknown", t => {
  const store = fixture(t, 1000);
  const analysisClaim = store.claim("analysis-expired", 1000);
  const sendClaim = store.claim("send-expired", 1000);
  store.markAnalyzed("send-expired", { claimToken: sendClaim.claimToken, leadId: "lead-4", reply: "Hello", autoReply: true }, 1000);

  const recovered = store.recoverExpired(2001);
  assert.equal(recovered.processingFailed, 1);
  assert.equal(recovered.sendsQuarantined, 1);
  assert.equal(store.get("analysis-expired").state, "failed");
  assert.equal(store.get("send-expired").state, "reply_unknown");
  assert.equal(store.claim("analysis-expired", 2002).claimed, true);
  assert.equal(store.claim("send-expired", 2002).claimed, false);
});


test("expired lease fences off a stale worker", t => {
  const store = fixture(t, 1000);
  const oldClaim = store.claim("fenced-event", 1000);
  const newClaim = store.claim("fenced-event", 2001);
  assert.equal(newClaim.claimed, true);
  assert.notEqual(oldClaim.claimToken, newClaim.claimToken);
  assert.throws(
    () => store.markAnalyzed("fenced-event", { claimToken: oldClaim.claimToken, reply: "stale", autoReply: true }, 2002),
    /lease was lost/
  );
  store.markAnalyzed("fenced-event", { claimToken: newClaim.claimToken, reply: null, autoReply: false }, 2003);
  assert.equal(store.get("fenced-event").state, "completed");
});
\ntest("legacy reply_sending records import as unknown, never as retryable", t => {
  const store = fixture(t);
  const imported = store.importLegacy([
    { id: "old-1", eventKey: "legacy-sending", status: "reply_sending", reply: "Hello" },
    { id: "old-2", eventKey: "legacy-sent", status: "completed", replyDelivery: "sent" }
  ]);
  assert.equal(imported, 2);
  assert.equal(store.get("legacy-sending").state, "reply_unknown");
  assert.equal(store.get("legacy-sent").delivery_state, "sent");
  assert.equal(store.claim("legacy-sending", 1000).claimed, false);
});
