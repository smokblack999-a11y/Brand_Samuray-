"use strict";

// SAMURAI Trust Kernel P0: verify externally signed CI/Sandbox attestations.
// This module deliberately does not mint attestations or trust caller-supplied booleans.
const crypto = require("node:crypto");

const SCHEMA = "samurai-attestation/v1";
const MAX_CLOCK_SKEW_MS = 60_000;

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function canonicalize(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("ATTESTATION_NON_CANONICAL_NUMBER");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map(key => JSON.stringify(key) + ":" + canonicalize(value[key])).join(",") + "}";
  }
  fail("ATTESTATION_UNSUPPORTED_VALUE");
}

function validateShape(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail("ATTESTATION_PAYLOAD_REQUIRED");
  const required = ["schema", "issuer", "audience", "repository", "commitSha", "runId", "kind", "conclusion", "issuedAt", "expiresAt", "nonce"];
  for (const field of required) {
    if (payload[field] === undefined || payload[field] === null || payload[field] === "") fail("ATTESTATION_FIELD_MISSING:" + field);
  }
  if (payload.schema !== SCHEMA) fail("ATTESTATION_SCHEMA_INVALID");
  if (!["ci", "sandbox"].includes(payload.kind)) fail("ATTESTATION_KIND_INVALID");
  if (!["success", "failure"].includes(payload.conclusion)) fail("ATTESTATION_CONCLUSION_INVALID");
  if (!/^[0-9a-f]{40,64}$/i.test(String(payload.commitSha))) fail("ATTESTATION_COMMIT_INVALID");
  if (!Number.isSafeInteger(Number(payload.runId)) || Number(payload.runId) <= 0) fail("ATTESTATION_RUN_ID_INVALID");
  if (typeof payload.nonce !== "string" || payload.nonce.length < 16 || payload.nonce.length > 256) fail("ATTESTATION_NONCE_INVALID");
  if (!Number.isFinite(Date.parse(payload.issuedAt)) || !Number.isFinite(Date.parse(payload.expiresAt))) fail("ATTESTATION_TIME_INVALID");
  if (Date.parse(payload.expiresAt) <= Date.parse(payload.issuedAt)) fail("ATTESTATION_EXPIRY_INVALID");
}

function verifyAttestation(envelope, options = {}) {
  if (!envelope || typeof envelope !== "object") fail("ATTESTATION_ENVELOPE_REQUIRED");
  const payload = envelope.payload;
  const signature = envelope.signature;
  validateShape(payload);

  const publicKey = options.publicKey || process.env.SAMURAI_TRUST_ATTESTATION_PUBLIC_KEY;
  if (!publicKey) fail("TRUST_PUBLIC_KEY_NOT_CONFIGURED");
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]+$/.test(signature)) fail("ATTESTATION_SIGNATURE_MISSING");

  const now = options.now === undefined ? Date.now() : Number(options.now);
  const issued = Date.parse(payload.issuedAt);
  const expires = Date.parse(payload.expiresAt);
  if (issued > now + MAX_CLOCK_SKEW_MS) fail("ATTESTATION_ISSUED_IN_FUTURE");
  if (expires <= now) fail("ATTESTATION_EXPIRED");
  if (issued > expires) fail("ATTESTATION_TIME_ORDER_INVALID");

  if (options.audience && payload.audience !== options.audience) fail("ATTESTATION_AUDIENCE_MISMATCH");
  if (options.repository && payload.repository !== options.repository) fail("ATTESTATION_REPOSITORY_MISMATCH");
  if (options.commitSha && payload.commitSha !== options.commitSha) fail("ATTESTATION_COMMIT_MISMATCH");
  if (options.kind && payload.kind !== options.kind) fail("ATTESTATION_KIND_MISMATCH");
  if (options.issuer && payload.issuer !== options.issuer) fail("ATTESTATION_ISSUER_MISMATCH");

  let key;
  try { key = crypto.createPublicKey(publicKey); } catch { fail("TRUST_PUBLIC_KEY_INVALID"); }
  let valid = false;
  try {
    valid = crypto.verify(null, Buffer.from(canonicalize(payload), "utf8"), key, Buffer.from(signature, "base64url"));
  } catch { valid = false; }
  if (!valid) fail("ATTESTATION_SIGNATURE_INVALID");

  // Consume the nonce only after authenticity is established; storage must be durable and atomic.
  if (typeof options.consumeNonce !== "function") fail("ATTESTATION_REPLAY_STORE_REQUIRED");
  if (options.consumeNonce(payload.issuer, payload.nonce, payload.expiresAt) !== true) fail("ATTESTATION_REPLAY_OR_NONCE_STORE_FAILURE");

  return Object.freeze({
    verified: true,
    schema: SCHEMA,
    issuer: payload.issuer,
    audience: payload.audience,
    repository: payload.repository,
    commitSha: payload.commitSha,
    runId: Number(payload.runId),
    kind: payload.kind,
    conclusion: payload.conclusion,
    nonce: payload.nonce,
    expiresAt: payload.expiresAt,
    payloadHash: crypto.createHash("sha256").update(canonicalize(payload)).digest("hex")
  });
}

module.exports = { SCHEMA, canonicalize, validateShape, verifyAttestation };
