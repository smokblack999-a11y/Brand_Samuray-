"use strict";

const crypto = require("node:crypto");

function fail(code) { throw Object.assign(new Error(code), { code }); }

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ":" + canonical(value[key])
  ).join(",") + "}";
}

function digest(value) {
  return "sha256:" + crypto.createHash("sha256").update(canonical(value), "utf8").digest("hex");
}

function validateOperationHeaders(headers, validatedTask) {
  const operationId = String(headers.operationId || "");
  const suppliedHash = String(headers.envelopeHash || "");
  const hasOperation = Boolean(operationId);
  const hasHash = Boolean(suppliedHash);
  if (!hasOperation && !hasHash) return null;
  if (!hasOperation || !hasHash ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(operationId) ||
      !/^sha256:[a-f0-9]{64}$/.test(suppliedHash)) {
    fail("X11_OPERATION_HEADERS_INVALID");
  }
  const expectedHash = digest({
    schema: "samurai-x11-operation-envelope/v1",
    operationId,
    task: validatedTask
  });
  if (suppliedHash !== expectedHash) fail("X11_OPERATION_ENVELOPE_HASH_MISMATCH");
  return Object.freeze({
    schema: "samurai-x11-operation-envelope/v1",
    operationId,
    envelopeHash: expectedHash
  });
}

function jobIdForOperation(operationId) {
  if (typeof operationId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(operationId)) {
    fail("X11_OPERATION_ID_INVALID");
  }
  return "op_" + crypto.createHash("sha256").update(operationId, "utf8").digest("hex").slice(0, 48);
}

function assertSameOperation(existing, envelope) {
  if (!existing || !envelope ||
      existing.operationId !== envelope.operationId ||
      existing.envelopeHash !== envelope.envelopeHash) {
    fail("X11_OPERATION_ID_CONFLICT");
  }
  return existing;
}

module.exports = { canonical, digest, validateOperationHeaders, jobIdForOperation, assertSameOperation };
