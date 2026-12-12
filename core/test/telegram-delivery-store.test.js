"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TelegramDeliveryStore } = require("../telegram-delivery-store");

function fixture(t, leaseMs = 1_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-delivery-"));
  const dbPath = path.join(dir, "delivery.sqlite");
  const store = new TelegramDeliveryStore({ dbPath, leaseMs });
  store.dbPath = dbPath;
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
  store.markUnknown(eventKey, "request timed out", retry.claimToken, 1004);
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
  store.markSent(eventKey, claim.claimToken, 1002);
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
test("legacy reply_sending records import as unknown, never as retryable", t => {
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


test("separate SQLite connections observe one durable claim", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-delivery-shared-"));
  const dbPath = path.join(dir, "delivery.sqlite");
  const firstStore = new TelegramDeliveryStore({ dbPath, leaseMs: 1_000 });
  const secondStore = new TelegramDeliveryStore({ dbPath, leaseMs: 1_000 });
  t.after(() => {
    firstStore.close();
    secondStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const first = firstStore.claim("shared-connection-event", 1000);
  const second = secondStore.claim("shared-connection-event", 1001);
  assert.equal(first.claimed, true);
  assert.equal(second.claimed, false);
  assert.equal(second.item.state, "processing");
});

test("SQLite delivery state survives closing and reopening the database", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-delivery-reopen-"));
  const dbPath = path.join(dir, "delivery.sqlite");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const firstStore = new TelegramDeliveryStore({ dbPath });
  const claim = firstStore.claim("durable-event", 1000);
  firstStore.markAnalyzed("durable-event", {
    claimToken: claim.claimToken,
    leadId: "durable-lead",
    reply: "Hello",
    autoReply: true
  }, 1001);
  firstStore.close();

  const reopenedStore = new TelegramDeliveryStore({ dbPath });
  t.after(() => reopenedStore.close());
  const persisted = reopenedStore.get("durable-event");
  assert.equal(persisted.state, "reply_sending");
  assert.equal(persisted.delivery_state, "attempting");
  assert.equal(persisted.lead_id, "durable-lead");
});


test("lease heartbeat keeps a 65-second analysis owned by one worker", t => {
  const store = fixture(t, 30_000);
  const other = new TelegramDeliveryStore({ dbPath: store.dbPath, leaseMs: 30_000 });
  t.after(() => other.close());
  // A second Core instance must not reclaim the event while the first lease is renewed.
  const eventKey = "long-analysis";
  const claim = store.claim(eventKey, 1000);
  assert.equal(store.renewLease(eventKey, claim.claimToken, 25_000), true);
  assert.equal(store.renewLease(eventKey, claim.claimToken, 49_000), true);
  assert.equal(other.claim(eventKey, 66_000).claimed, false);
  store.markAnalyzed(eventKey, { claimToken: claim.claimToken, reply: null, autoReply: false }, 66_001);
  assert.equal(store.get(eventKey).state, "completed");
});

test("expired or replaced claims cannot complete a Telegram send", t => {
  const store = fixture(t, 1000);
  const eventKey = "stale-send-worker";
  const oldClaim = store.claim(eventKey, 1000);
  store.markAnalyzed(eventKey, { claimToken: oldClaim.claimToken, leadId: "lead", reply: "Hi", autoReply: true }, 1001);
  assert.throws(() => store.markSent(eventKey, oldClaim.claimToken, 2002), /not awaiting send confirmation/);
  assert.throws(() => store.markUnknown(eventKey, "late error", oldClaim.claimToken, 2002), /not awaiting send confirmation/);
  assert.equal(store.recoverExpired(2002).sendsQuarantined, 1);
  assert.equal(store.get(eventKey).state, "reply_unknown");
});

test("renewal requires the current, unexpired claim token", t => {
  const store = fixture(t, 1000);
  const claim = store.claim("renew-fence", 1000);
  assert.equal(store.renewLease("renew-fence", "wrong-token", 1100), false);
  assert.equal(store.renewLease("renew-fence", claim.claimToken, 1500), true);
  assert.equal(store.renewLease("renew-fence", claim.claimToken, 2600), false);
});
