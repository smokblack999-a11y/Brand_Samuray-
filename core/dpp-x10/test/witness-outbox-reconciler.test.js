"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWitnessOutboxReconciler } = require("../witness-outbox-reconciler");

function harness({ inspection = { state: "ABSENT" }, receipt = { signature: "signed" }, valid = true } = {}) {
  const events = new Map();
  const calls = [];
  const store = {
    async claimWitnessEvents() {
      return [{
        eventId: "dpp:product:1#1",
        payload: { schema: "samurai-dpp-witness-event/v1" },
        contentHash: "a".repeat(64),
        previousContentHash: "0".repeat(64),
        attempts: 1
      }];
    },
    async finishWitnessEvent(input) {
      calls.push(input);
      events.set(input.eventId, { status: input.status, receipt: input.receipt ?? null });
      return true;
    },
    async getWitnessEvent(id) {
      const item = events.get(id);
      return item ? { status: item.status } : null;
    }
  };
  const witness = {
    async inspect() { return inspection; },
    async attest() { return receipt; },
    async verifyReceipt() { return valid; }
  };
  return { store, witness, calls };
}

test("reconciler anchors only after cryptographic receipt verifier returns true", async () => {
  const h = harness();
  const result = await createWitnessOutboxReconciler(h).reconcile();
  assert.deepEqual(result, { claimed: 1, anchored: 1, pending: 0, conflict: 0, rollbackDetected: 0 });
  assert.equal(h.calls[0].status, "ANCHORED");
  assert.deepEqual(h.calls[0].receipt, { signature: "signed" });
});

test("unverified witness receipt never becomes ANCHORED", async () => {
  const h = harness({ valid: false });
  const result = await createWitnessOutboxReconciler(h).reconcile();
  assert.equal(result.anchored, 0);
  assert.equal(result.conflict, 1);
  assert.equal(h.calls[0].status, "CONFLICT");
  assert.equal(h.calls[0].errorCode, "WITNESS_RECEIPT_UNVERIFIED");
});

test("witness rollback signal becomes terminal ROLLBACK_DETECTED", async () => {
  const h = harness({ inspection: { state: "ROLLBACK_DETECTED" } });
  const result = await createWitnessOutboxReconciler(h).reconcile();
  assert.equal(result.rollbackDetected, 1);
  assert.equal(h.calls[0].status, "ROLLBACK_DETECTED");
});

test("witness divergence becomes CONFLICT without attempting an anchor", async () => {
  const h = harness({ inspection: { state: "CONFLICT" } });
  const result = await createWitnessOutboxReconciler(h).reconcile();
  assert.equal(result.conflict, 1);
  assert.equal(h.calls[0].status, "CONFLICT");
});

test("temporary witness outage returns event to PENDING", async () => {
  const h = harness();
  h.witness.inspect = async () => { throw Object.assign(new Error("offline"), { code: "WITNESS_OFFLINE" }); };
  const result = await createWitnessOutboxReconciler(h).reconcile();
  assert.equal(result.pending, 1);
  assert.equal(h.calls[0].status, "PENDING");
  assert.equal(h.calls[0].errorCode, "WITNESS_OFFLINE");
});

test("invalid witness client contract is rejected", () => {
  assert.throws(() => createWitnessOutboxReconciler(), { code: "DPP_WITNESS_STORE_CONTRACT_INVALID" });
  assert.throws(() => createWitnessOutboxReconciler({
    store: { claimWitnessEvents() {}, finishWitnessEvent() {} }, witness: {}
  }), { code: "DPP_WITNESS_CLIENT_CONTRACT_INVALID" });
});
