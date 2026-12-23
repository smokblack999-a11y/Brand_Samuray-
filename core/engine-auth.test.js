"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createEngineAssertion, publicKeyBase64url } = require("./engine-auth");

function setup() {
  const pair = crypto.generateKeyPairSync("ed25519");
  const privateKeyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
  return { pair, privateKeyPem };
}

function decode(segment) {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
}

test("Core issues EdDSA assertion with bounded TTL and expected audience", () => {
  const { pair, privateKeyPem } = setup();
  const token = createEngineAssertion({
    scope: "tasks:run",
    taskId: "task-123",
    now: 1000,
    ttlSeconds: 45,
    privateKeyPem,
    keyId: "core-key-1",
    issuer: "samurai-core",
    audience: "samurai-engine"
  });
  const [head, body, signature] = token.split(".");
  const input = head + "." + body;
  assert.equal(crypto.verify(null, Buffer.from(input), pair.publicKey, Buffer.from(signature, "base64url")), true);
  assert.deepEqual(decode(head), { alg: "EdDSA", typ: "JWT", kid: "core-key-1" });
  const claims = decode(body);
  assert.equal(claims.iss, "samurai-core");
  assert.equal(claims.aud, "samurai-engine");
  assert.equal(claims.scope, "tasks:run");
  assert.equal(claims.task_id, "task-123");
  assert.equal(claims.iat, 1000);
  assert.equal(claims.exp - claims.iat, 45);
  assert.match(claims.jti, /^[A-Za-z0-9_-]{16,128}$/);
});

test("approval assertions carry an explicit boolean decision", () => {
  const { privateKeyPem } = setup();
  const base = { privateKeyPem, keyId: "core-key-1", now: 1000, scope: "tasks:approve", taskId: "task-123" };
  for (const approved of [true, false]) {
    const token = createEngineAssertion({ ...base, approved });
    const claims = decode(token.split(".")[1]);
    assert.equal(claims.approved, approved);
  }
  assert.throws(() => createEngineAssertion(base), /explicit boolean/);
  assert.throws(() => createEngineAssertion({ ...base, approved: "true" }), /explicit boolean/);
  assert.throws(() => createEngineAssertion({ ...base, scope: "tasks:run", approved: true }), /only valid/);
});

test("Core refuses unsupported scope, invalid TTL and invalid task IDs", () => {
  const { privateKeyPem } = setup();
  const base = { privateKeyPem, keyId: "core-key-1", now: 1000 };
  assert.throws(() => createEngineAssertion({ ...base, scope: "admin:*" }), /scope/);
  assert.throws(() => createEngineAssertion({ ...base, scope: "tasks:run", ttlSeconds: 61 }), /TTL/);
  assert.throws(() => createEngineAssertion({ ...base, scope: "tasks:run", taskId: "../bad" }), /task ID/);
});

test("public key export matches Engine raw Ed25519 key format", () => {
  const { pair } = setup();
  const raw = Buffer.from(publicKeyBase64url(pair.privateKey), "base64url");
  assert.equal(raw.length, 32);
  assert.deepEqual(raw, pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32));
});
