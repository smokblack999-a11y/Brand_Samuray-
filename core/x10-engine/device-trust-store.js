"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function fail(code) { const error = new Error(code); error.code = code; throw error; }
function validateId(value, code) {
  if (typeof value !== "string" || value.length < 1 || value.length > 128 || /[\u0000-\u001f]/.test(value)) fail(code);
}
function publicKeyInfo(publicKeyPem) {
  if (typeof publicKeyPem !== "string" || publicKeyPem.length < 1 || publicKeyPem.length > 8192) fail("DEVICE_PUBLIC_KEY_INVALID");
  let key;
  try { key = crypto.createPublicKey(publicKeyPem); } catch { fail("DEVICE_PUBLIC_KEY_INVALID"); }
  if (key.asymmetricKeyType !== "ed25519" || key.type !== "public") fail("DEVICE_PUBLIC_KEY_ALGORITHM_INVALID");
  const der = key.export({ type: "spki", format: "der" });
  return { pem: key.export({ type: "spki", format: "pem" }), keyId: crypto.createHash("sha256").update(der).digest("hex") };
}

/**
 * SQLite-backed device trust and replay ledger.
 * registerDevice() is an owner-approval boundary. Callers MUST authenticate the
 * owner and complete a separate proof-of-possession pairing flow before invoking it.
 */
function createDeviceTrustStore(filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) fail("DEVICE_STORE_PATH_INVALID");
  const file = path.resolve(filePath);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;");
  db.exec("CREATE TABLE IF NOT EXISTS devices (device_id TEXT PRIMARY KEY, key_id TEXT NOT NULL UNIQUE, public_key_pem TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')), approved_by TEXT NOT NULL, created_at_ms INTEGER NOT NULL, revoked_at_ms INTEGER, last_sequence INTEGER NOT NULL DEFAULT 0 CHECK(last_sequence>=0));");
  db.exec("CREATE TABLE IF NOT EXISTS consumed_commands (command_id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(device_id), task_id TEXT NOT NULL, sequence INTEGER NOT NULL CHECK(sequence>0), expires_at_ms INTEGER NOT NULL, consumed_at_ms INTEGER NOT NULL, UNIQUE(device_id,sequence));");
  db.exec("CREATE INDEX IF NOT EXISTS consumed_commands_expiry_idx ON consumed_commands(expires_at_ms);");
  try { fs.chmodSync(file, 0o600); } catch {}

  const selectDevice = db.prepare("SELECT device_id,key_id,public_key_pem,status,approved_by,created_at_ms,revoked_at_ms,last_sequence FROM devices WHERE device_id=?");
  const insertDevice = db.prepare("INSERT INTO devices(device_id,key_id,public_key_pem,status,approved_by,created_at_ms,last_sequence) VALUES(?,?,?,'ACTIVE',?,?,0)");
  const updateRevoke = db.prepare("UPDATE devices SET status='REVOKED',revoked_at_ms=? WHERE device_id=? AND status='ACTIVE'");

  function registerDevice(input) {
    if (!input || typeof input !== "object") fail("DEVICE_REGISTRATION_INVALID");
    validateId(input.deviceId, "DEVICE_ID_INVALID");
    validateId(input.approvedBy, "DEVICE_APPROVER_INVALID");
    const nowMs = Number.isSafeInteger(input.nowMs) ? input.nowMs : Date.now();
    const key = publicKeyInfo(input.publicKeyPem);
    try { insertDevice.run(input.deviceId,key.keyId,key.pem,input.approvedBy,nowMs); }
    catch (error) { if (String(error.message).includes("UNIQUE")) fail("DEVICE_ALREADY_REGISTERED"); throw error; }
    return { deviceId: input.deviceId, keyId: key.keyId, status: "ACTIVE", approvedBy: input.approvedBy, createdAtMs: nowMs };
  }

  function revokeDevice(deviceId, nowMs = Date.now()) {
    validateId(deviceId, "DEVICE_ID_INVALID");
    if (!Number.isSafeInteger(nowMs)) fail("DEVICE_TIME_INVALID");
    const result = updateRevoke.run(nowMs,deviceId);
    if (Number(result.changes) !== 1) fail("DEVICE_NOT_ACTIVE");
    return { deviceId, status: "REVOKED", revokedAtMs: nowMs };
  }
  function getDevice(deviceId) {
    validateId(deviceId, "DEVICE_ID_INVALID");
    const row = selectDevice.get(deviceId);
    return row ? { ...row } : null;
  }

  function consumeCommand(input) {
    if (!input || typeof input !== "object") fail("COMMAND_LEDGER_INPUT_INVALID");
    validateId(input.deviceId, "DEVICE_ID_INVALID");
    validateId(input.commandId, "COMMAND_ID_INVALID");
    validateId(input.taskId, "TASK_ID_INVALID");
    if (!Number.isSafeInteger(input.sequence) || input.sequence < 1 || !Number.isSafeInteger(input.expiresAtMs) || !Number.isSafeInteger(input.nowMs)) fail("COMMAND_LEDGER_FIELDS_INVALID");
    if (input.expiresAtMs <= input.nowMs) fail("COMMAND_EXPIRED");

    db.exec("BEGIN IMMEDIATE");
    try {
      const device = selectDevice.get(input.deviceId);
      if (!device) fail("DEVICE_NOT_REGISTERED");
      if (device.status !== "ACTIVE") fail("DEVICE_REVOKED");
      if (input.sequence <= device.last_sequence) fail("COMMAND_SEQUENCE_REPLAY");
      try {
        db.prepare("INSERT INTO consumed_commands(command_id,device_id,task_id,sequence,expires_at_ms,consumed_at_ms) VALUES(?,?,?,?,?,?)")
          .run(input.commandId,input.deviceId,input.taskId,input.sequence,input.expiresAtMs,input.nowMs);
      } catch (error) { if (String(error.message).includes("UNIQUE")) fail("COMMAND_REPLAY"); throw error; }
      const updated = db.prepare("UPDATE devices SET last_sequence=? WHERE device_id=? AND status='ACTIVE' AND last_sequence<?")
        .run(input.sequence,input.deviceId,input.sequence);
      if (Number(updated.changes) !== 1) fail("COMMAND_SEQUENCE_REPLAY");
      db.exec("COMMIT");
      return { accepted: true, deviceId: input.deviceId, commandId: input.commandId, sequence: input.sequence };
    } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
  }

  function health() {
    return { ok: true, backend: "sqlite", transactional: true, fileMode: (fs.statSync(file).mode & 0o777).toString(8) };
  }
  return { registerDevice, revokeDevice, getDevice, consumeCommand, health, close: () => db.close(), file };
}
module.exports = { createDeviceTrustStore, publicKeyInfo };
