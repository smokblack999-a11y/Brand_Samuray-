"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { processBusinessUpdate, getBusinessMessage } = require("../telegram-webhook");

const update = {
  business_message: {
    business_connection_id: "bc-1",
    chat: { id: 123 },
    message_id: 7,
    from: { id: 456 },
    text: "Нужна полировка Toyota Camry",
  },
};

test("rejects unsupported updates without claiming an event", async () => {
  assert.equal(getBusinessMessage({ business_message: { text: "x" } }), null);
  let claims = 0;
  const result = await processBusinessUpdate({
    update: { edited_message: { text: "ignored" } },
    claimEvent: () => { claims++; },
    analyze: async () => ({}),
    updateLead: () => ({}),
    sendBusinessMessage: async () => ({}),
  });
  assert.deepEqual(result, { ignored: true, reason: "unsupported_update" });
  assert.equal(claims, 0);
});

test("persists the event claim before analysis and completes the lead", async () => {
  const calls = [];
  const result = await processBusinessUpdate({
    update,
    claimEvent: (key, payload) => {
      calls.push("claim");
      assert.equal(key, "telegram:bc-1:123:7");
      assert.equal(payload.message, update.business_message.text);
      return { claimed: true, item: { id: "lead-1" } };
    },
    analyze: async text => {
      calls.push("analyze");
      assert.equal(text, update.business_message.text);
      return { lead: { score: 88 }, reply: "Когда удобно приехать?" };
    },
    updateLead: (id, patch) => {
      calls.push("update");
      assert.equal(id, "lead-1");
      assert.equal(patch.status, "completed");
      return { id };
    },
    sendBusinessMessage: async args => {
      calls.push("send");
      assert.equal(args.text, "Когда удобно приехать?");
    },
    autoReply: true,
  });
  assert.deepEqual(result, { processed: true, leadId: "lead-1" });
  assert.deepEqual(calls, ["claim", "analyze", "update", "send"]);
});

test("does not process a duplicate event twice", async () => {
  let analyzed = false;
  const result = await processBusinessUpdate({
    update,
    claimEvent: () => ({ claimed: false, item: { id: "lead-existing", status: "completed" } }),
    analyze: async () => { analyzed = true; return {}; },
    updateLead: () => { throw new Error("must not update"); },
    sendBusinessMessage: async () => { throw new Error("must not send"); },
  });
  assert.deepEqual(result, { duplicate: true, leadId: "lead-existing" });
  assert.equal(analyzed, false);
});

test("marks a claimed lead failed when analysis fails and propagates the error", async () => {
  let failurePatch;
  await assert.rejects(() => processBusinessUpdate({
    update,
    claimEvent: () => ({ claimed: true, item: { id: "lead-failed" } }),
    analyze: async () => { throw new Error("AI unavailable"); },
    updateLead: (id, patch) => { failurePatch = { id, ...patch }; return failurePatch; },
    sendBusinessMessage: async () => ({}),
  }), /AI unavailable/);
  assert.equal(failurePatch.id, "lead-failed");
  assert.equal(failurePatch.status, "failed");
});

test("keeps an in-flight event retryable instead of acknowledging it as complete", async () => {
  await assert.rejects(() => processBusinessUpdate({
    update,
    claimEvent: () => ({ claimed: false, item: { id: "lead-processing", status: "processing" } }),
    analyze: async () => { throw new Error("must not analyze"); },
    updateLead: () => { throw new Error("must not update"); },
    sendBusinessMessage: async () => { throw new Error("must not send"); },
  }), error => error.code === "EVENT_IN_PROGRESS");
});
