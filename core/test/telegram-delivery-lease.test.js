"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TelegramDeliveryStore } = require("../telegram-delivery-store");
const { startDeliveryLeaseHeartbeat } = require("../telegram-delivery-heartbeat");

test("lease loss aborts the worker signal and prevents further owned work", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samurai-heartbeat-"));
  const dbPath = path.join(dir, "delivery.sqlite");
  const store = new TelegramDeliveryStore({ dbPath, leaseMs: 1_000 });
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const claim = store.claim("heartbeat-loss", Date.now());
  const logs = [];
  const heartbeat = startDeliveryLeaseHeartbeat({
    deliveryStore: store,
    eventKey: "heartbeat-loss",
    claimToken: claim.claimToken,
    requestId: "test-request",
    logger: line => logs.push(line)
  });
  t.after(() => heartbeat.stop());

  store.db.prepare("UPDATE telegram_delivery_events SET claim_token=? WHERE event_key=?")
    .run("replacement-token", "heartbeat-loss");

  await new Promise(resolve => setTimeout(resolve, 450));
  assert.equal(heartbeat.isLost(), true);
  assert.equal(heartbeat.signal.aborted, true);
  assert.throws(() => heartbeat.assertOwned(), error => error.code === "DELIVERY_LEASE_LOST");
  assert.equal(logs.length, 1);
});
