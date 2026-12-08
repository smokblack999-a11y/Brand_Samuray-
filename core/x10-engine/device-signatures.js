"use strict";

const crypto = require("node:crypto");

const PURPOSES = new Set(["CORE_COMMAND", "DEVICE_RESPONSE", "DEVICE_PAIRING", "OWNER_AUTH", "OWNER_KEY_ROTATION", "OWNER_RECOVERY", "OWNER_RECOVERY_CHALLENGE_REQUEST"]);
const MAX_KEY_PEM_CHARS = 8_192;
const MAX_CANONICAL_BYTES = 256 * 1024;
const MAX_DEPTH = 32;
const MAX_NODES = 10_000;

function canonicalize(value, state = { depth: 0, nodes: 0 }) {
  state.nodes += 1;
  if (state.nodes > MAX_NODES || state.depth > MAX_DEPTH) throw new Error("SIGNED_ENVELOPE_TOO_COMPLEX");
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);

  if (Array.isArray(value)) {
    const names = Reflect.ownKeys(value);
    if (names.some(key => typeof key === "symbol") || names.length !== value.length + 1) {
      throw new Error("SIGNED_ENVELOPE_VALUE_INVALID");
    }
    state.depth += 1;
    const items = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("SIGNED_ENVELOPE_VALUE_INVALID");
      }
      items.push(canonicalize(descriptor.value, state));
    }
    state.depth -= 1;
    return "[" + items.join(",") + "]";
  }

  if (!value || typeof value !== "object" ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new Error("SIGNED_ENVELOPE_VALUE_INVALID");
  }

  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.some(key => typeof key === "symbol")) throw new Error("SIGNED_ENVELOPE_VALUE_INVALID");
  state.depth += 1;
  const keys = ownKeys.sort();
  const fields = keys.map(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new Error("SIGNED_ENVELOPE_VALUE_INVALID");
    }
    return JSON.stringify(key) + ":" + canonicalize(descriptor.value, state);
  });
  state.depth -= 1;
  return "{" + fields.join(",") + "}";
}

function signedBytes(envelope, purpose) {
  if (!PURPOSES.has(purpose)) throw new Error("SIGNATURE_PURPOSE_INVALID");
  const body = Buffer.from(canonicalize(envelope), "utf8");
  if (body.length > MAX_CANONICAL_BYTES) throw new Error("SIGNED_ENVELOPE_TOO_LARGE");
  return Buffer.concat([Buffer.from("SAMURAI-X10\0" + purpose + "\0v1\0", "utf8"), body]);
}

function loadKey(pem, kind) {
  if (typeof pem !== "string" || pem.length < 1 || pem.length > MAX_KEY_PEM_CHARS) {
    throw new Error("SIGNATURE_KEY_INVALID");
  }
  const key = kind === "private" ? crypto.createPrivateKey(pem) : crypto.createPublicKey(pem);
  if (key.asymmetricKeyType !== "ed25519" || (kind === "private" && key.type !== "private") ||
      (kind === "public" && key.type !== "public")) {
    throw new Error("SIGNATURE_KEY_ALGORITHM_INVALID");
  }
  return key;
}

function signEnvelope(envelope, privateKeyPem, purpose) {
  const key = loadKey(privateKeyPem, "private");
  return crypto.sign(null, signedBytes(envelope, purpose), key).toString("base64url");
}

function verifyEnvelopeSignature(envelope, signature, publicKeyPem, purpose) {
  try {
    if (typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
    const bytes = Buffer.from(signature, "base64url");
    if (bytes.length !== 64 || bytes.toString("base64url") !== signature) return false;
    const key = loadKey(publicKeyPem, "public");
    return crypto.verify(null, signedBytes(envelope, purpose), key, bytes);
  } catch {
    return false;
  }
}


const DEVICE_IDENTITY_DOMAIN = Buffer.from("SAMURAI-X10\\0DEVICE_IDENTITY_PROOF\\0v1\\0", "utf8");
function verifyDeviceIdentityProof(canonicalPayload, signatureBase64Url, publicKeyX509Base64Url, expectedKeyId) {
  try {
    if (!Buffer.isBuffer(canonicalPayload) && !(canonicalPayload instanceof Uint8Array)) return false;
    const payload = Buffer.from(canonicalPayload);
    if (payload.length < 1 || payload.length > MAX_CANONICAL_BYTES) return false;
    if (typeof signatureBase64Url !== "string" || !/^[A-Za-z0-9_-]+$/.test(signatureBase64Url)) return false;
    const signature = Buffer.from(signatureBase64Url, "base64url");
    if (signature.length < 8 || signature.length > 80 || signature.toString("base64url") !== signatureBase64Url) return false;
    if (typeof publicKeyX509Base64Url !== "string" || publicKeyX509Base64Url.length < 1 ||
        publicKeyX509Base64Url.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(publicKeyX509Base64Url)) return false;
    const publicDer = Buffer.from(publicKeyX509Base64Url, "base64url");
    if (publicDer.length < 64 || publicDer.length > 1536 || publicDer.toString("base64url") !== publicKeyX509Base64Url) return false;
    if (typeof expectedKeyId !== "string" || !/^[a-f0-9]{64}$/.test(expectedKeyId)) return false;
    const keyId = crypto.createHash("sha256").update(publicDer).digest("hex");
    if (keyId !== expectedKeyId) return false;
    const key = crypto.createPublicKey({ key: publicDer, format: "der", type: "spki" });
    if (key.type !== "public" || key.asymmetricKeyType !== "ec" ||
        key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return false;
    return crypto.verify("sha256", Buffer.concat([DEVICE_IDENTITY_DOMAIN, payload]), key, signature);
  } catch { return false; }
}

module.exports = { PURPOSES, canonicalize, signEnvelope, verifyEnvelopeSignature, verifyDeviceIdentityProof };
