"use strict";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["observe", "click", "type_text", "scroll", "swipe", "emergency_stop"]);
const MAX_TTL_MS = 15_000;
const MAX_FUTURE_SKEW_MS = 30_000;
const MAX_TEXT_CHARS = 2_048;

function result(ok, code) { return ok ? { ok: true, code: "VALID" } : { ok: false, code }; }
function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function fail(code) { return result(false, code); }

/**
 * Validate the bounded, versioned device command shape.
 *
 * Security boundary: this function does NOT authenticate the sender, authorize a
 * device/task relationship, persist sequence numbers, or prevent replay by itself.
 * Callers must verify a device signature, check task ownership and atomically consume
 * the sequence number before forwarding a command to Android.
 */
function validateDeviceCommand(envelope, options = {}) {
  const keys = ["schema", "deviceId", "taskId", "commandId", "sequence", "issuedAt", "expiresAt", "action", "snapshotEpoch", "payload"];
  if (!exactKeys(envelope, keys)) return fail("COMMAND_SCHEMA_INVALID");
  if (envelope.schema !== "samurai-device-command/v1") return fail("COMMAND_VERSION_UNSUPPORTED");
  if (![envelope.deviceId, envelope.taskId, envelope.commandId].every(value => typeof value === "string" && UUID.test(value))) {
    return fail("COMMAND_ID_INVALID");
  }
  if (!Number.isSafeInteger(envelope.sequence) || envelope.sequence < 1) return fail("COMMAND_SEQUENCE_INVALID");
  if (!Number.isSafeInteger(envelope.snapshotEpoch) || envelope.snapshotEpoch < 0) return fail("COMMAND_EPOCH_INVALID");
  if (!Number.isSafeInteger(envelope.issuedAt) || !Number.isSafeInteger(envelope.expiresAt)) return fail("COMMAND_TIME_INVALID");

  const now = Number.isSafeInteger(options.nowMs) ? options.nowMs : Date.now();
  if (envelope.issuedAt > now + MAX_FUTURE_SKEW_MS) return fail("COMMAND_ISSUED_IN_FUTURE");
  if (envelope.expiresAt <= now || envelope.expiresAt <= envelope.issuedAt) return fail("COMMAND_EXPIRED");
  if (envelope.expiresAt - envelope.issuedAt > MAX_TTL_MS) return fail("COMMAND_TTL_TOO_LONG");

  if (!ACTIONS.has(envelope.action)) return fail("COMMAND_ACTION_UNSUPPORTED");
  const p = envelope.payload;
  if (!p || typeof p !== "object" || Array.isArray(p)) return fail("COMMAND_PAYLOAD_INVALID");

  switch (envelope.action) {
    case "observe":
    case "emergency_stop":
      if (!exactKeys(p, [])) return fail("COMMAND_PAYLOAD_INVALID");
      if (envelope.action === "observe" && envelope.snapshotEpoch !== 0) return fail("COMMAND_EPOCH_INVALID");
      break;
    case "click":
      if (!exactKeys(p, ["token"]) || typeof p.token !== "string" || !UUID.test(p.token) || envelope.snapshotEpoch < 1) {
        return fail("COMMAND_PAYLOAD_INVALID");
      }
      break;
    case "type_text":
      if (!exactKeys(p, ["token", "text"]) || typeof p.token !== "string" || !UUID.test(p.token) ||
          typeof p.text !== "string" || p.text.length < 1 || p.text.length > MAX_TEXT_CHARS ||
          p.text.includes("\u0000") || envelope.snapshotEpoch < 1) {
        return fail("COMMAND_PAYLOAD_INVALID");
      }
      break;
    case "scroll":
      if (!exactKeys(p, ["token", "direction"]) || typeof p.token !== "string" || !UUID.test(p.token) ||
          !["forward", "backward"].includes(p.direction) || envelope.snapshotEpoch < 1) {
        return fail("COMMAND_PAYLOAD_INVALID");
      }
      break;
    case "swipe": {
      if (!exactKeys(p, ["x1", "y1", "x2", "y2", "width", "height", "durationMs"]) || envelope.snapshotEpoch < 1) {
        return fail("COMMAND_PAYLOAD_INVALID");
      }
      const values = [p.x1, p.y1, p.x2, p.y2, p.width, p.height];
      if (values.some(value => typeof value !== "number" || !Number.isFinite(value)) ||
          !Number.isSafeInteger(p.width) || !Number.isSafeInteger(p.height) ||
          p.width < 1 || p.height < 1 || p.width > 20_000 || p.height > 20_000 ||
          p.x1 < 0 || p.y1 < 0 || p.x2 < 0 || p.y2 < 0 ||
          p.x1 >= p.width || p.x2 >= p.width || p.y1 >= p.height || p.y2 >= p.height ||
          !Number.isSafeInteger(p.durationMs) || p.durationMs < 120 || p.durationMs > 1_200 ||
          Math.hypot(p.x2 - p.x1, p.y2 - p.y1) < 24) {
        return fail("COMMAND_PAYLOAD_INVALID");
      }
      break;
    }
  }
  return result(true);
}

module.exports = { ACTIONS, MAX_TTL_MS, MAX_TEXT_CHARS, validateDeviceCommand };
