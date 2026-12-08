"use strict";

const express = require("express");
const { createOwnerAuthProtection } = require("./owner-auth-middleware");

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
    return router;
  }
  if (typeof authorization.stageKeyRotation !== "function" ||
      typeof authorization.activateKeyRotation !== "function") {
    throw new Error("OWNER_SECURITY_GATEWAY_CONFIG_INVALID");
  }

  const [rateLimit, ownerAuth] = createOwnerAuthProtection({
    authorization, windowMs, max, maxBuckets
  });
  const protect = [rateLimit, (req, res, next) => {
    const middleware = ownerAuth;
    // Production always requires verified HTTPS; the override exists for isolated tests.
    if (requireSecureTransport) return middleware(req, res, next);
    const secureRequest = Object.create(req);
    Object.defineProperty(secureRequest, "secure", { value: true });
    return middleware(secureRequest, res, next);
  }];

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

  return router;
}

module.exports = { createOwnerSecurityRouter };
