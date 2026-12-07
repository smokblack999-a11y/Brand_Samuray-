"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateDeviceCommand } = require("./device-protocol");

const ids = {
  deviceId: "11111111-1111-4111-8111-111111111111",
  taskId: "22222222-2222-4222-8222-222222222222",
  commandId: "33333333-3333-4333-8333-333333333333",
  token: "44444444-4444-4444-8444-444444444444"
};
function command(action = "observe", payload = {}, snapshotEpoch = 0, overrides = {}) {
  return {
    schema: "samurai-device-command/v1",
    deviceId: ids.deviceId,
    taskId: ids.taskId,
    commandId: ids.commandId,
    sequence: 1,
    issuedAt: 1_000,
    expiresAt: 10_000,
    action,
    snapshotEpoch,
    payload,
    ...overrides
  };
}
const nowMs = 5_000;

test("accepts a bounded observe command", () => {
  assert.deepEqual(validateDeviceCommand(command(), { nowMs }), { ok: true, code: "VALID" });
});
test("accepts each explicitly supported action with strict payload", () => {
  const samples = [
    command("click", { token: ids.token }, 2),
    command("type_text", { token: ids.token, text: "hello" }, 2),
    command("scroll", { token: ids.token, direction: "forward" }, 2),
    command("swipe", { x1: 10, y1: 10, x2: 80, y2: 80, width: 1080, height: 2340, durationMs: 300 }, 2),
    command("emergency_stop", {}, 0)
  ];
  for (const sample of samples) assert.equal(validateDeviceCommand(sample, { nowMs }).ok, true);
});
test("rejects unknown fields and unsupported actions", () => {
  assert.equal(validateDeviceCommand({ ...command(), admin: true }, { nowMs }).code, "COMMAND_SCHEMA_INVALID");
  assert.equal(validateDeviceCommand(command("shell", {}), { nowMs }).code, "COMMAND_ACTION_UNSUPPORTED");
});
test("rejects malformed identifiers, non-monotonic sequence values and epochs", () => {
  assert.equal(validateDeviceCommand(command("click", { token: ids.token }, 1, { deviceId: "device" }), { nowMs }).code, "COMMAND_ID_INVALID");
  assert.equal(validateDeviceCommand(command("observe", {}, 0, { sequence: 0 }), { nowMs }).code, "COMMAND_SEQUENCE_INVALID");
  assert.equal(validateDeviceCommand(command("click", { token: ids.token }, -1), { nowMs }).code, "COMMAND_EPOCH_INVALID");
});
test("rejects expired, excessively long-lived and future-issued commands", () => {
  assert.equal(validateDeviceCommand(command("observe", {}, 0, { expiresAt: nowMs }), { nowMs }).code, "COMMAND_EXPIRED");
  assert.equal(validateDeviceCommand(command("observe", {}, 0, { expiresAt: 20_001 }), { nowMs }).code, "COMMAND_TTL_TOO_LONG");
  assert.equal(validateDeviceCommand(command("observe", {}, 0, { issuedAt: 40_001, expiresAt: 45_000 }), { nowMs }).code, "COMMAND_ISSUED_IN_FUTURE");
});
test("rejects text injection boundaries and excessive input", () => {
  assert.equal(validateDeviceCommand(command("type_text", { token: ids.token, text: "x".repeat(2049) }, 1), { nowMs }).code, "COMMAND_PAYLOAD_INVALID");
  assert.equal(validateDeviceCommand(command("type_text", { token: ids.token, text: "a\u0000b" }, 1), { nowMs }).code, "COMMAND_PAYLOAD_INVALID");
});
test("rejects out-of-bounds, non-finite and too-short swipes", () => {
  const bad = [
    { x1: -1, y1: 10, x2: 80, y2: 80, width: 1080, height: 2340, durationMs: 300 },
    { x1: 10, y1: 10, x2: 80, y2: 80, width: 1080, height: 2340, durationMs: 1201 },
    { x1: 10, y1: 10, x2: 11, y2: 11, width: 1080, height: 2340, durationMs: 300 },
    { x1: Infinity, y1: 10, x2: 80, y2: 80, width: 1080, height: 2340, durationMs: 300 }
  ];
  for (const payload of bad) assert.equal(validateDeviceCommand(command("swipe", payload, 1), { nowMs }).code, "COMMAND_PAYLOAD_INVALID");
});
test("does not claim to authenticate, authorize or consume replay sequence", () => {
  const first = command();
  const second = { ...first };
  assert.equal(validateDeviceCommand(first, { nowMs }).ok, true);
  assert.equal(validateDeviceCommand(second, { nowMs }).ok, true);
});
