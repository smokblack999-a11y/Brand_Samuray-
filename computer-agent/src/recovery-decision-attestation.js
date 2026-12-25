"use strict";

const crypto = require("node:crypto");
const { canonical } = require("./evidence-trust-store");

const SCHEMA = "samurai-x10-recovery-decision-attestation/v1";
const MAX_TTL_MS = 2 * 60 * 1000;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function parseTime(value, code) {
  if (typeof value !== "string") fail(code);
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) fail(code);
  return time;
}

function validateDecision(decision) {
  if (!decision || typeof decision !== "object" || Array.isArray(decision) ||
      decision.schema !== "samurai-x10-recovery-decision/v1" ||
      typeof decision.jobId !== "string" || !decision.jobId.trim() ||
      !/^sha256:[a-f0-9]{64}$/.test(decision.operationFingerprint || "") ||
      !/^sha256:[a-f0-9]{64}$/.test(decision.targetFingerprint || "") ||
      !["confirmed_applied", "confirmed_not_applied", "ambiguous", "conflict"].includes(decision.decision) ||
      !["continue_from_confirmed_result", "owner_review_required", "halt_and_escalate"].includes(decision.action) ||
      decision.retryAuthorized !== false || decision.externalWritesAllowed !== false ||
      decision.browserReplayAllowed !== false ||
      !decision.ledgerHead || !Number.isSafeInteger(decision.ledgerHead.sequence) ||
      decision.ledgerHead.sequence < 1 || !/^[a-f0-9]{64}$/.test(decision.ledgerHead.hash || "")) {
    fail("RECOVERY_ATTESTATION_DECISION_INVALID");
  }
  return decision;
}

function createRecoveryDecisionSigner({ privateKeyPem, keyId, clock = Date.now, ttlMs = 60_000 } = {}) {
  if (typeof keyId !== "string" || !keyId.trim() || keyId.length > 128 ||
      typeof privateKeyPem !== "string" || !privateKeyPem.trim() || privateKeyPem.length > 8192) {
    fail("RECOVERY_ATTESTATION_SIGNER_CONFIG_INVALID");
  }
  let privateKey;
  try { privateKey = crypto.createPrivateKey(privateKeyPem); } catch { fail("RECOVERY_ATTESTATION_SIGNER_KEY_INVALID"); }
  if (privateKey.asymmetricKeyType !== "ed25519") fail("RECOVERY_ATTESTATION_SIGNER_KEY_INVALID");
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > MAX_TTL_MS) {
    fail("RECOVERY_ATTESTATION_TTL_INVALID");
  }

  function sign(decision) {
    validateDecision(decision);
    const now = Number(clock());
    if (!Number.isSafeInteger(now)) fail("RECOVERY_ATTESTATION_CLOCK_INVALID");
    const payload = {
      schema: SCHEMA,
      keyId,
      attestationId: crypto.randomUUID(),
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
      decision
    };
    const signature = crypto.sign(null, Buffer.from(canonical(payload)), privateKey).toString("base64url");
    return Object.freeze({ ...payload, signature });
  }

  return Object.freeze({ sign });
}

function createRecoveryDecisionVerifier({ publicKeyPem, keyId, clock = Date.now } = {}) {
  if (typeof keyId !== "string" || !keyId.trim() || keyId.length > 128 ||
      typeof publicKeyPem !== "string" || !publicKeyPem.trim() || publicKeyPem.length > 8192) {
    fail("RECOVERY_ATTESTATION_VERIFIER_CONFIG_INVALID");
  }
  let publicKey;
  try { publicKey = crypto.createPublicKey(publicKeyPem); } catch { fail("RECOVERY_ATTESTATION_VERIFIER_KEY_INVALID"); }
  if (publicKey.asymmetricKeyType !== "ed25519") fail("RECOVERY_ATTESTATION_VERIFIER_KEY_INVALID");

  function verify(attestation) {
    const required = ["schema", "keyId", "attestationId", "issuedAt", "expiresAt", "decision", "signature"];
    if (!attestation || typeof attestation !== "object" || Array.isArray(attestation) ||
        Object.keys(attestation).length !== required.length ||
        required.some(key => !Object.hasOwn(attestation, key))) {
      fail("RECOVERY_ATTESTATION_FIELDS_INVALID");
    }
    if (attestation.schema !== SCHEMA || attestation.keyId !== keyId ||
        typeof attestation.attestationId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(attestation.attestationId)) {
      fail("RECOVERY_ATTESTATION_KEY_MISMATCH");
    }
    const issued = parseTime(attestation.issuedAt, "RECOVERY_ATTESTATION_TIME_INVALID");
    const expires = parseTime(attestation.expiresAt, "RECOVERY_ATTESTATION_TIME_INVALID");
    const now = Number(clock());
    if (!Number.isSafeInteger(now) || issued > now || expires <= now ||
        expires <= issued || expires - issued > MAX_TTL_MS) {
      fail("RECOVERY_ATTESTATION_EXPIRED_OR_INVALID");
    }
    validateDecision(attestation.decision);
    if (typeof attestation.signature !== "string" ||
        !/^[A-Za-z0-9_-]+$/.test(attestation.signature)) {
      fail("RECOVERY_ATTESTATION_SIGNATURE_INVALID");
    }
    const signature = Buffer.from(attestation.signature, "base64url");
    if (signature.length !== 64 || signature.toString("base64url") !== attestation.signature) {
      fail("RECOVERY_ATTESTATION_SIGNATURE_INVALID");
    }
    const payload = {
      schema: attestation.schema,
      keyId: attestation.keyId,
      attestationId: attestation.attestationId,
      issuedAt: attestation.issuedAt,
      expiresAt: attestation.expiresAt,
      decision: attestation.decision
    };
    if (!crypto.verify(null, Buffer.from(canonical(payload)), publicKey, signature)) {
      fail("RECOVERY_ATTESTATION_SIGNATURE_INVALID");
    }
    return Object.freeze(attestation.decision);
  }

  return Object.freeze({ verify });
}

module.exports = { SCHEMA, createRecoveryDecisionSigner, createRecoveryDecisionVerifier };
