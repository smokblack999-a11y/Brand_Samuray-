"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { canonicalize, signEnvelope, verifyEnvelopeSignature } = require("./device-signatures");

const pair = crypto.generateKeyPairSync("ed25519");
const privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
const publicPem = pair.publicKey.export({ type: "spki", format: "pem" });
const other = crypto.generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
const command = {
  schema: "samurai-device-command/v1",
  deviceId: "11111111-1111-4111-8111-111111111111",
  taskId: "22222222-2222-4222-8222-222222222222",
  commandId: "33333333-3333-4333-8333-333333333333",
  sequence: 1,
  issuedAt: 1_000,
  expiresAt: 10_000,
  action: "observe",
  snapshotEpoch: 0,
  payload: {}
};

test("canonical serialization is independent of object insertion order", () => {
  assert.equal(canonicalize({ z: 1, a: { y: true, x: null } }), canonicalize({ a: { x: null, y: true }, z: 1 }));
});
test("Ed25519 verifies a command signature from the trusted key", () => {
  const signature = signEnvelope(command, privatePem, "CORE_COMMAND");
  assert.equal(verifyEnvelopeSignature(command, signature, publicPem, "CORE_COMMAND"), true);
});
test("signature rejects payload tampering and a different public key", () => {
  const signature = signEnvelope(command, privatePem, "CORE_COMMAND");
  assert.equal(verifyEnvelopeSignature({ ...command, sequence: 2 }, signature, publicPem, "CORE_COMMAND"), false);
  assert.equal(verifyEnvelopeSignature(command, signature, other, "CORE_COMMAND"), false);
});
test("domain separation rejects a signature used for another message purpose", () => {
  const signature = signEnvelope(command, privatePem, "CORE_COMMAND");
  assert.equal(verifyEnvelopeSignature(command, signature, publicPem, "DEVICE_RESPONSE"), false);
});
test("malformed signatures and non-Ed25519 keys fail closed", () => {
  assert.equal(verifyEnvelopeSignature(command, "not-a-signature", publicPem, "CORE_COMMAND"), false);
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  assert.throws(() => signEnvelope(command, rsa, "CORE_COMMAND"), /SIGNATURE_KEY_ALGORITHM_INVALID/);
});
test("rejects unsupported serialization values and excessive complexity", () => {
  assert.throws(() => canonicalize({ value: undefined }), /SIGNED_ENVELOPE_VALUE_INVALID/);
  assert.throws(() => canonicalize({ value: NaN }), /SIGNED_ENVELOPE_VALUE_INVALID/);
  let nested = {};
  let cursor = nested;
  for (let i = 0; i < 35; i += 1) { cursor.next = {}; cursor = cursor.next; }
  assert.throws(() => canonicalize(nested), /SIGNED_ENVELOPE_TOO_COMPLEX/);
});
test("signature purpose must be explicitly allowlisted", () => {
  assert.throws(() => signEnvelope(command, privatePem, "ARBITRARY"), /SIGNATURE_PURPOSE_INVALID/);
});

test("rejects sparse arrays, symbol keys and accessor properties", () => {
  const sparse = [];
  sparse.length = 1;
  assert.throws(() => canonicalize(sparse), /SIGNED_ENVELOPE_VALUE_INVALID/);
  assert.throws(() => canonicalize({ [Symbol("hidden")]: "value" }), /SIGNED_ENVELOPE_VALUE_INVALID/);
  let invoked = false;
  const accessor = {};
  Object.defineProperty(accessor, "secret", { enumerable: true, get() { invoked = true; return "value"; } });
  assert.throws(() => canonicalize(accessor), /SIGNED_ENVELOPE_VALUE_INVALID/);
  assert.equal(invoked, false);
});
