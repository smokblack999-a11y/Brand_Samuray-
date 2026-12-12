"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TelegramDeliveryStore } = require("../telegram-delivery-store");
const { reconcileLeadRows } = require("../telegram-delivery-projection");

function fixture(t, leaseMs = 1_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-projection-"));
  const dbPath = path.join(dir, "delivery.sqlite");
  const store = new TelegramDeliveryStore({ dbPath, leaseMs });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

test("crash after SQLite claim but before JSON write is recovered from the durable seed", t => {
  const store = fixture(t, 1_000);
  const eventKey = "telegram:bc:chat:seed";
  const seed = {
    id: "lead-seed-1",
    source: "telegram_business",
    businessConnectionId: "bc",
    chatId: 55,
    messageId: 7,
    customer: 99,
    message: "Need a quote",
    status: "processing",
    eventKey
  };

  const claim = store.claim(eventKey, 1_000, seed);
  assert.equal(claim.claimed, true);
  assert.equal(store.listAll()[0].lead_seed_json.includes("lead-seed-1"), true);
  store.recoverExpired(2_001);

  const rebuilt = reconcileLeadRows([], store.listAll());
  assert.equal(rebuilt.created, 1);
  assert.equal(rebuilt.missing, 0);
  assert.equal(rebuilt.rows[0].id, "lead-seed-1");
  assert.equal(rebuilt.rows[0].message, "Need a quote");
  assert.equal(rebuilt.rows[0].status, "failed");
});

test("crash after analyzed SQLite commit restores JSON CRM fields", t => {
  const store = fixture(t, 30_000);
  const eventKey = "telegram:bc:chat:projection";
  const seed = {
    id: "lead-projection-1",
    source: "telegram_business",
    chatId: 77,
    message: "Need detailing",
    status: "processing",
    eventKey
  };
  const claim = store.claim(eventKey, 1_000, seed);
  assert.equal(claim.claimed, true);

  const staleJson = [{ ...seed, status: "processing", score: 0 }];
  store.markAnalyzed(eventKey, {
    claimToken: claim.claimToken,
    leadId: seed.id,
    lead: { score: 91, intent: "hot", service: "detailing" },
    reply: "Can you send the car model?",
    autoReply: true
  }, 1_001);

  const reopened = new TelegramDeliveryStore({ dbPath: store.dbPath, leaseMs: 30_000 });
  t.after(() => reopened.close());
  const rebuilt = reconcileLeadRows(staleJson, reopened.listAll());
  assert.equal(rebuilt.changed, 1);
  assert.equal(rebuilt.rows[0].score, 91);
  assert.equal(rebuilt.rows[0].intent, "hot");
  assert.equal(rebuilt.rows[0].status, "reply_sending");
  assert.equal(rebuilt.rows[0].replyDelivery, "attempting");
  assert.equal(rebuilt.rows[0].reply, "Can you send the car model?");

  reopened.markSent(eventKey, claim.claimToken, 1_002);
  const sent = reconcileLeadRows(rebuilt.rows, reopened.listAll()).rows[0];
  assert.equal(sent.status, "completed");
  assert.equal(sent.replyDelivery, "sent");
  assert.equal(sent.replySentAt, new Date(1_002).toISOString());
});

test("projection reconciliation creates missing rows and is idempotent", t => {
  const event = {
    event_key: "legacy:event",
    lead_id: "legacy-lead",
    lead_seed_json: JSON.stringify({ id: "legacy-lead", message: "hello" }),
    payload_json: JSON.stringify({ lead: { score: 50 }, reply: null }),
    state: "completed",
    delivery_state: "not_started",
    error: null,
    created_at: new Date(1_000).toISOString(),
    updated_at: new Date(2_000).toISOString()
  };
  const first = reconcileLeadRows([], [event]);
  assert.equal(first.created, 1);
  const second = reconcileLeadRows(first.rows, [event]);
  assert.equal(second.changed, 0);
  assert.equal(second.reconciled, 1);
});
