"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  digest, validateOperationHeaders, jobIdForOperation, assertSameOperation
} = require("./x11-operation-protocol");

const task = {
  url: "https://example.com/",
  steps: [{ action: "read", target: "main heading" }],
  allowedHosts: ["example.com"],
  intent: "read-only inspection"
};

test("operation envelope hash is canonical across object key order", () => {
  assert.equal(digest({ a: 1, b: { x: 2, y: 3 } }), digest({ b: { y: 3, x: 2 }, a: 1 }));
});

test("valid operation headers bind exact validated task and stable operation ID", () => {
  const operationId = "samurai-op-2026-0001";
  const envelopeHash = digest({
    schema: "samurai-x11-operation-envelope/v1",
    operationId,
    task
  });
  const envelope = validateOperationHeaders({ operationId, envelopeHash }, task);
  assert.equal(envelope.operationId, operationId);
  assert.equal(envelope.envelopeHash, envelopeHash);
  assert.match(jobIdForOperation(operationId), /^op_[a-f0-9]{48}$/);
});

test("partial, malformed and mismatched operation headers fail closed", () => {
  assert.throws(() => validateOperationHeaders({ operationId: "samurai-op-0001" }, task),
    /X11_OPERATION_HEADERS_INVALID/);
  assert.throws(() => validateOperationHeaders({
    operationId: "samurai-op-0001", envelopeHash: "sha256:" + "0".repeat(64)
  }, task), /X11_OPERATION_ENVELOPE_HASH_MISMATCH/);
  assert.throws(() => jobIdForOperation("../unsafe"), /X11_OPERATION_ID_INVALID/);
});

test("same operation ID with a different envelope is a conflict", () => {
  const operationId = "samurai-op-2026-0002";
  const first = validateOperationHeaders({
    operationId,
    envelopeHash: digest({ schema: "samurai-x11-operation-envelope/v1", operationId, task })
  }, task);
  assert.throws(() => assertSameOperation({
    operationId, envelopeHash: "sha256:" + "f".repeat(64)
  }, first), /X11_OPERATION_ID_CONFLICT/);
  assert.equal(assertSameOperation({
    operationId, envelopeHash: first.envelopeHash
  }, first).operationId, operationId);
});
