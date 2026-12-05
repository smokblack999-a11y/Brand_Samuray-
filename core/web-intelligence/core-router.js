"use strict";

const express = require("express");
const { compareSupplierOffers } = require("./index");

const ALLOWED_INPUT_FIELDS = new Set(["title", "sourceUrl", "selectedText", "capturedAt", "offer"]);

function routeError(res, status, code, message, requestId) {
  return res.status(status).json({
    ok: false,
    error: { code, message, requestId: requestId || null }
  });
}

function mapManualEvidence(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    const error = new Error("Evidence item must be an object");
    error.code = "INVALID_EVIDENCE";
    throw error;
  }
  const unknown = Object.keys(input).filter(key => !ALLOWED_INPUT_FIELDS.has(key));
  if (unknown.length) {
    const error = new Error("Unsupported evidence fields: " + unknown.join(", "));
    error.code = "UNSUPPORTED_EVIDENCE_FIELDS";
    throw error;
  }
  return {
    ...input,
    provider: { id: "manual_import", operation: "manual" }
  };
}

function validationStatus(code) {
  if (code === "BATCH_LIMIT_EXCEEDED" || code === "RESULT_LIMIT_EXCEEDED") return 413;
  if (code === "STORE_CAPACITY_EXCEEDED") return 409;
  if (code === "AUDIT_CHAIN_INVALID" || code === "STORE_INTEGRITY_FAILED") return 503;
  if (typeof code === "string" && /^(INVALID|EMPTY|UNSAFE|UNSUPPORTED)_/.test(code)) return 400;
  return 500;
}

function createEvidenceRouter({ store, requireApiKey, rateLimit } = {}) {
  if (!store ||
      typeof store.addMany !== "function" ||
      typeof store.list !== "function" ||
      typeof store.getById !== "function" ||
      typeof store.count !== "function" ||
      typeof store.listAudit !== "function" ||
      typeof store.verifyAuditChain !== "function") {
    throw new TypeError("A transactional evidence store is required");
  }
  if (typeof requireApiKey !== "function") {
    throw new TypeError("Core API-key middleware is required");
  }

  const router = express.Router();
  router.use(requireApiKey);
  if (typeof rateLimit === "function") router.use(rateLimit);

  router.get("/health", (req, res) => {
    const audit = store.verifyAuditChain();
    if (!audit.valid) {
      return routeError(res, 503, "AUDIT_CHAIN_INVALID", "Evidence audit chain failed verification", req.requestId);
    }
    return res.json({
      ok: true,
      enabled: true,
      storage: "sqlite-wal",
      count: store.count(),
      audit: { valid: true, eventCount: audit.eventCount, headHash: audit.headHash },
      requestId: req.requestId
    });
  });

  router.post("/evidence", (req, res) => {
    try {
      const result = store.addMany([mapManualEvidence(req.body || {})])[0];
      return res.status(result.duplicate ? 200 : 201).json({
        ok: true,
        stored: result.duplicate ? 0 : 1,
        duplicates: result.duplicate ? 1 : 0,
        evidence: result.record,
        count: result.count,
        requestId: req.requestId
      });
    } catch (error) {
      const status = validationStatus(error.code);
      return routeError(res, status, error.code || "EVIDENCE_WRITE_FAILED",
        status === 500 ? "Evidence write failed" : error.message, req.requestId);
    }
  });

  router.post("/evidence/batch", (req, res) => {
    try {
      if (!req.body || !Array.isArray(req.body.items)) {
        return routeError(res, 400, "INVALID_BATCH", "Body must contain an items array", req.requestId);
      }
      if (req.body.items.length > 100) {
        return routeError(res, 413, "BATCH_LIMIT_EXCEEDED", "Evidence batch cannot exceed 100 records", req.requestId);
      }
      const inputs = req.body.items.map(mapManualEvidence);
      const results = store.addMany(inputs);
      const stored = results.filter(item => !item.duplicate).length;
      return res.status(200).json({
        ok: true,
        received: inputs.length,
        stored,
        duplicates: results.length - stored,
        evidence: results.map(item => item.record),
        count: store.count(),
        requestId: req.requestId
      });
    } catch (error) {
      const status = validationStatus(error.code);
      return routeError(res, status, error.code || "EVIDENCE_BATCH_FAILED",
        status === 500 ? "Evidence batch failed" : error.message, req.requestId);
    }
  });

  router.get("/evidence", (req, res) => {
    const limit = req.query.limit == null ? 100 : Number(req.query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) {
      return routeError(res, 400, "INVALID_LIMIT", "limit must be an integer from 1 to 5000", req.requestId);
    }
    return res.json({ ok: true, evidence: store.list(limit), count: store.count(), requestId: req.requestId });
  });

  router.get("/evidence/:id", (req, res) => {
    const id = String(req.params.id || "");
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(id)) {
      return routeError(res, 400, "INVALID_EVIDENCE_ID", "Evidence id is invalid", req.requestId);
    }
    const evidence = store.getById(id);
    if (!evidence) return routeError(res, 404, "EVIDENCE_NOT_FOUND", "Evidence record was not found", req.requestId);
    return res.json({ ok: true, evidence, requestId: req.requestId });
  });

  router.get("/offers/compare", (_req, res) => {
    return res.json({ ok: true, offers: compareSupplierOffers(store.list(5000)) });
  });

  router.get("/audit", (req, res) => {
    const limit = req.query.limit == null ? 100 : Number(req.query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) {
      return routeError(res, 400, "INVALID_LIMIT", "limit must be an integer from 1 to 5000", req.requestId);
    }
    return res.json({ ok: true, events: store.listAudit(limit), requestId: req.requestId });
  });

  router.get("/audit/verify", (req, res) => {
    const result = store.verifyAuditChain();
    return res.status(result.valid ? 200 : 503).json({ ok: result.valid, audit: result, requestId: req.requestId });
  });

  return router;
}

module.exports = { createEvidenceRouter, mapManualEvidence };
