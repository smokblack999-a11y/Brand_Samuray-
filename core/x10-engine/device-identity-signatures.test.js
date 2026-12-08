"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { deviceIdentitySigningBytes, verifyDeviceIdentityProof } = require("./device-identity-signatures");

function fixture() {
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const der = pair.publicKey.export({ type: "spki", format: "der" });
  const publicKeyX509Base64Url = der.toString("base64url");
  const keyId = crypto.createHash("sha256").update(der).digest("hex");
  const envelope = {
    schema: "samurai-device-identity-proof/v1",
    deviceId: "11111111-1111-4111-8111-111111111111",
    challengeId: "22222222-2222-4222-8222-222222222222",
    issuedAt: 1_000,
    nonce: "test-nonce"
  };
  const signatureBase64Url = crypto.sign("sha256", deviceIdentitySigningBytes(envelope), pair.privateKey).toString("base64url");
  return { pair, envelope, publicKeyX509Base64Url, keyId, signatureBase64Url };
}

test("accepts a valid Android P-256 identity proof and matching key fingerprint", () => {
  const f = fixture();
  assert.equal(verifyDeviceIdentityProof(f), true);
});

test("rejects payload tampering and signatures from another P-256 key", () => {
  const f = fixture();
  assert.equal(verifyDeviceIdentityProof({ ...f, envelope: { ...f.envelope, nonce: "changed" } }), false);
  const other = fixture();
  assert.equal(verifyDeviceIdentityProof({ ...f, publicKeyX509Base64Url: other.publicKeyX509Base64Url }), false);
});

test("rejects key fingerprint substitution", () => {
  const f = fixture();
  assert.equal(verifyDeviceIdentityProof({ ...f, keyId: "0".repeat(64) }), false);
});

test("rejects Ed25519 and non-P-256 public keys", () => {
  const f = fixture();
  const ed = crypto.generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "der" });
  const edId = crypto.createHash("sha256").update(ed).digest("hex");
  assert.equal(verifyDeviceIdentityProof({
    ...f, publicKeyX509Base64Url: ed.toString("base64url"), keyId: edId
  }), false);

  const p384 = crypto.generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  const p384Der = p384.publicKey.export({ type: "spki", format: "der" });
  const p384Id = crypto.createHash("sha256").update(p384Der).digest("hex");
  assert.equal(verifyDeviceIdentityProof({
    ...f, publicKeyX509Base64Url: p384Der.toString("base64url"), keyId: p384Id
  }), false);
});

test("rejects malformed, oversized and non-canonical base64url signatures", () => {
  const f = fixture();
  assert.equal(verifyDeviceIdentityProof({ ...f, signatureBase64Url: "!" }), false);
  assert.equal(verifyDeviceIdentityProof({ ...f, signatureBase64Url: "A".repeat(257) }), false);
  assert.equal(verifyDeviceIdentityProof({ ...f, publicKeyX509Base64Url: "abc=" }), false);
});

test("device identity domain cannot be substituted with owner authorization domain", () => {
  const f = fixture();
  const ownerDomainBytes = Buffer.concat([
    Buffer.from("SAMURAI-X10\0OWNER_AUTH\0v1\0", "utf8"),
    Buffer.from(JSON.stringify(f.envelope), "utf8")
  ]);
  const ownerSignature = crypto.sign("sha256", ownerDomainBytes, f.pair.privateKey).toString("base64url");
  assert.equal(verifyDeviceIdentityProof({ ...f, signatureBase64Url: ownerSignature }), false);
});

test("rejects invalid envelope values and oversized canonical payloads", () => {
  const f = fixture();
  assert.throws(() => deviceIdentitySigningBytes({ invalid: undefined }));
  assert.throws(() => deviceIdentitySigningBytes({ value: "x".repeat(256 * 1024) }));
});
