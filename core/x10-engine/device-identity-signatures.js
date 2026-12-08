"use strict";

const crypto = require("node:crypto");
const { canonicalize } = require("./device-signatures");

const MAX_PUBLIC_KEY_CHARS = 16_384;
const MAX_SIGNATURE_CHARS = 256;
const MAX_CANONICAL_BYTES = 256 * 1024;
const DOMAIN = Buffer.from("SAMURAI-X10\0DEVICE_IDENTITY_PROOF\0v1\0", "utf8");

function decodeBase64Url(value, maxChars, code) {
  if (typeof value !== "string" || value.length < 1 || value.length > maxChars ||
      !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(code);
  }
  const decoded = Buffer.from(value, "base64url");
  if (decoded.length === 0 || decoded.toString("base64url") !== value) {
    throw new Error(code);
  }
  return decoded;
}

function loadP256PublicKey(publicKeyX509Base64Url) {
  const der = decodeBase64Url(publicKeyX509Base64Url, MAX_PUBLIC_KEY_CHARS, "DEVICE_PUBLIC_KEY_INVALID");
  const key = crypto.createPublicKey({ key: der, format: "der", type: "spki" });
  if (key.type !== "public" || key.asymmetricKeyType !== "ec" ||
      key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("DEVICE_PUBLIC_KEY_ALGORITHM_INVALID");
  }
  return { key, der };
}

function deviceIdentitySigningBytes(envelope) {
  const canonical = Buffer.from(canonicalize(envelope), "utf8");
  if (canonical.length === 0 || canonical.length > MAX_CANONICAL_BYTES) {
    throw new Error("DEVICE_SIGNED_ENVELOPE_SIZE_INVALID");
  }
  return Buffer.concat([DOMAIN, canonical]);
}

/**
 * Verify the AndroidKeyStore P-256/SHA-256 device identity proof.
 * Owner authorization remains Ed25519 and is deliberately not changed here.
 */
function verifyDeviceIdentityProof({
  envelope,
  signatureBase64Url,
  publicKeyX509Base64Url,
  keyId
} = {}) {
  try {
    if (typeof keyId !== "string" || !/^[a-f0-9]{64}$/.test(keyId)) return false;
    const signature = decodeBase64Url(signatureBase64Url, MAX_SIGNATURE_CHARS, "DEVICE_SIGNATURE_INVALID");
    if (signature.length < 8 || signature.length > 80) return false;

    const { key, der } = loadP256PublicKey(publicKeyX509Base64Url);
    const expectedKeyId = crypto.createHash("sha256").update(der).digest("hex");
    if (keyId !== expectedKeyId) return false;

    return crypto.verify("sha256", deviceIdentitySigningBytes(envelope), key, signature);
  } catch {
    return false;
  }
}

module.exports = { deviceIdentitySigningBytes, verifyDeviceIdentityProof };
