"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const trust = require("./trust-kernel");

function fixture(overrides = {}) {
  const pair = crypto.generateKeyPairSync("ed25519");
  const now = Date.now();
  const payload = {
    schema: trust.SCHEMA,
    issuer: "samurai-ci",
    audience: "samurai-agent-control",
    repository: "smokblack999-a11y/Brand_Samuray-",
    commitSha: "a".repeat(40),
    runId: 12345,
    kind: "ci",
    conclusion: "success",
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 60_000).toISOString(),
    nonce: "nonce-value-long-enough-123",
    ...overrides
  };
  const signature = crypto.sign(null, Buffer.from(trust.canonicalize(payload)), pair.privateKey).toString("base64url");
  return { pair, envelope: { payload, signature }, now };
}

function options(f, extra = {}) {
  return {
    publicKey: f.pair.publicKey,
    now: f.now,
    audience: "samurai-agent-control",
    repository: "smokblack999-a11y/Brand_Samuray-",
    commitSha: "a".repeat(40),
    kind: "ci",
    consumeNonce: () => true,
    ...extra
  };
}

test("verifies an Ed25519 attestation bound to audience, repository and commit", () => {
  const f = fixture();
  const result = trust.verifyAttestation(f.envelope, options(f));
  assert.equal(result.verified, true);
  assert.equal(result.runId, 12345);
  assert.equal(result.kind, "ci");
  assert.equal(result.payloadHash.length, 64);
});

test("rejects a caller-provided success boolean without a signed envelope", () => {
  const f = fixture();
  assert.throws(() => trust.verifyAttestation({ passed: true }, options(f)), { code: "ATTESTATION_PAYLOAD_REQUIRED" });
});

test("rejects tampering after signing", () => {
  const f = fixture();
  f.envelope.payload.conclusion = "failure";
  assert.throws(() => trust.verifyAttestation(f.envelope, options(f)), { code: "ATTESTATION_SIGNATURE_INVALID" });
});

test("rejects wrong commit, audience, repository and kind", () => {
  const f = fixture();
  assert.throws(() => trust.verifyAttestation(f.envelope, options(f, { commitSha: "b".repeat(40) })), { code: "ATTESTATION_COMMIT_MISMATCH" });
  assert.throws(() => trust.verifyAttestation(f.envelope, options(f, { audience: "other" })), { code: "ATTESTATION_AUDIENCE_MISMATCH" });
  assert.throws(() => trust.verifyAttestation(f.envelope, options(f, { repository: "other/repo" })), { code: "ATTESTATION_REPOSITORY_MISMATCH" });
  assert.throws(() => trust.verifyAttestation(f.envelope, options(f, { kind: "sandbox" })), { code: "ATTESTATION_KIND_MISMATCH" });
});

test("fails closed without a durable replay-store callback", () => {
  const f = fixture();
  const o = options(f);
  delete o.consumeNonce;
  assert.throws(() => trust.verifyAttestation(f.envelope, o), { code: "ATTESTATION_REPLAY_STORE_REQUIRED" });
});

test("rejects expired and future-issued attestations", () => {
  const expired = fixture({ issuedAt: new Date(Date.now() - 120_000).toISOString(), expiresAt: new Date(Date.now() - 60_000).toISOString() });
  assert.throws(() => trust.verifyAttestation(expired.envelope, options(expired)), { code: "ATTESTATION_EXPIRED" });
  const future = fixture({ issuedAt: new Date(Date.now() + 120_000).toISOString(), expiresAt: new Date(Date.now() + 180_000).toISOString() });
  assert.throws(() => trust.verifyAttestation(future.envelope, options(future)), { code: "ATTESTATION_ISSUED_IN_FUTURE" });
});

test("does not consume a nonce for an invalid signature", () => {
  const f = fixture();
  let consumed = false;
  f.envelope.signature = "AAAA";
  assert.throws(() => trust.verifyAttestation(f.envelope, options(f, {
    consumeNonce: () => { consumed = true; return true; }
  })), { code: "ATTESTATION_SIGNATURE_INVALID" });
  assert.equal(consumed, false);
});
