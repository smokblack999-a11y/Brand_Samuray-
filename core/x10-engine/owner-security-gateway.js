"use strict";

const express = require("express");
const { createOwnerAuthMiddleware } = require("./owner-auth-middleware");
const { createRateLimiter } = require("../rate-limit");

function exactBody(body, fields) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const actual = Object.keys(body).sort();
  const expected = [...fields].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function sendError(res, status, code, message, requestId) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ ok: false, error: { code, message, requestId: requestId || null } });
}

function createOwnerSecurityRouter({
  authorization = null,
  recovery = null,
  windowMs = 60_000,
  max = 10,
  maxBuckets = 2_048,
  requireSecureTransport = true
} = {}) {
  const router = express.Router();
  const unavailable = (_req, res) => sendError(
    res, 503, "OWNER_AUTH_NOT_CONFIGURED",
    "Owner authorization is not configured", _req.requestId
  );

  if (!authorization) {
    router.post("/key-rotation/stage", unavailable);
    router.post("/key-rotation/activate", unavailable);
    router.post("/recovery/challenge", unavailable);
    router.post("/recovery/complete", unavailable);
    return router;
  }
  if (typeof authorization.stageKeyRotation !== "function" ||
      typeof authorization.activateKeyRotation !== "function") {
    throw new Error("OWNER_SECURITY_GATEWAY_CONFIG_INVALID");
  }

  const rateLimit = createRateLimiter({
    windowMs, max, maxBuckets,
    keyGenerator: req => req.ip || req.socket?.remoteAddress || "unknown"
  });
  const ownerAuth = createOwnerAuthMiddleware({ authorization, requireSecureTransport });
  const protect = [rateLimit, ownerAuth];

  router.post("/key-rotation/stage", ...protect, (req, res) => {
    if (!exactBody(req.body, [
      "envelope", "currentOwnerSignature",
      "newOwnerPublicKeyPem", "newOwnerProofSignature"
    ])) {
      return sendError(res, 400, "OWNER_ROTATION_BODY_INVALID",
        "Invalid key-rotation request body", req.requestId);
    }
    try {
      const result = authorization.stageKeyRotation(req.body);
      res.setHeader("Cache-Control", "no-store");
      return res.status(201).json({ ok: true, rotation: result, requestId: req.requestId });
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "OWNER_ROTATION_FAILED";
      const status = code === "OWNER_KEY_NOT_ACTIVE" ? 409 :
        code === "OWNER_ROTATION_ALREADY_EXISTS" ? 409 : 400;
      return sendError(res, status, code, "Owner key rotation was rejected", req.requestId);
    }
  });

  router.post("/key-rotation/activate", ...protect, (req, res) => {
    if (!exactBody(req.body, ["envelope", "ownerSignature"])) {
      return sendError(res, 400, "OWNER_ACTIVATION_BODY_INVALID",
        "Invalid key-activation request body", req.requestId);
    }
    try {
      const result = authorization.activateKeyRotation(req.body);
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ ok: true, rotation: result, requestId: req.requestId });
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "OWNER_ROTATION_ACTIVATION_FAILED";
      const status = ["OWNER_KEY_NOT_ACTIVE", "OWNER_ROTATION_NOT_PENDING",
        "OWNER_ROTATION_EXPIRED", "OWNER_ROTATION_STATE_CONFLICT"].includes(code) ? 409 : 400;
      return sendError(res, status, code, "Owner key activation was rejected", req.requestId);
    }
  });


  const recoveryUnavailable = (_req, res) => sendError(
    res, 503, "OWNER_RECOVERY_NOT_CONFIGURED",
    "Owner recovery is not configured", _req.requestId
  );
  if (!recovery) {
    router.post("/recovery/challenge", recoveryUnavailable);
    router.post("/recovery/complete", recoveryUnavailable);
    return router;
  }
  if (typeof recovery.createAuthenticatedChallenge !== "function" ||
      typeof recovery.recover !== "function") {
    throw new Error("OWNER_RECOVERY_GATEWAY_CONFIG_INVALID");
  }

  const recoveryChallengeLimit = createRateLimiter({
    windowMs: 900_000, max: 3, maxBuckets,
    keyGenerator: req => req.ip || req.socket?.remoteAddress || "unknown"
  });
  const recoveryCompleteLimit = createRateLimiter({
    windowMs: 900_000, max: 3, maxBuckets,
    keyGenerator: req => req.ip || req.socket?.remoteAddress || "unknown"
  });

  router.post("/recovery/challenge", recoveryChallengeLimit, (req, res) => {
    if (!exactBody(req.body, ["requestEnvelope", "recoverySignature"])) {
      return sendError(res, 400, "OWNER_RECOVERY_CHALLENGE_BODY_INVALID",
        "Invalid recovery challenge request", req.requestId);
    }
    try {
      const challenge = recovery.createAuthenticatedChallenge(req.body);
      res.setHeader("Cache-Control", "no-store");
      return res.status(201).json({ ok: true, challenge, requestId: req.requestId });
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "OWNER_RECOVERY_CHALLENGE_FAILED";
      const status = code === "OWNER_RECOVERY_CHALLENGE_REQUEST_SIGNATURE_INVALID" ? 401 :
        ["OWNER_RECOVERY_PENDING_LIMIT", "OWNER_RECOVERY_CHALLENGE_RATE_LIMITED"].includes(code) ? 429 :
        code === "OWNER_RECOVERY_CHALLENGE_REQUEST_REPLAY" ? 409 :
        ["OWNER_RECOVERY_SET_NOT_READY", "OWNER_RECOVERY_CLOCK_ROLLBACK"].includes(code) ? 409 : 400;
      return sendError(res, status, code, "Recovery challenge request was rejected", req.requestId);
    }
  });

  router.post("/recovery/complete", recoveryCompleteLimit, (req, res) => {
    if (!exactBody(req.body, [
      "challenge", "proofEnvelope", "recoverySignatures",
      "newOwnerPublicKeyPem", "newOwnerProofSignature"
    ])) {
      return sendError(res, 400, "OWNER_RECOVERY_COMPLETE_BODY_INVALID",
        "Invalid owner recovery request", req.requestId);
    }
    try {
      const result = recovery.recover(req.body);
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ ok: true, recovery: result, requestId: req.requestId });
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "OWNER_RECOVERY_FAILED";
      const status = ["OWNER_RECOVERY_CHALLENGE_USED_OR_EXPIRED", "OWNER_RECOVERY_NEW_KEY_EXISTS",
        "OWNER_RECOVERY_STATE_CONFLICT"].includes(code) ? 409 :
        ["OWNER_RECOVERY_SIGNATURE_INVALID", "OWNER_RECOVERY_NEW_KEY_PROOF_INVALID"].includes(code) ? 401 :
        400;
      return sendError(res, status, code, "Owner recovery was rejected", req.requestId);
    }
  });

  return router;
}

module.exports = { createOwnerSecurityRouter };
