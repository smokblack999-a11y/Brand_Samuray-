"use strict";

const express = require("express");
const { TENANT_ID } = require("./tenant-store");
const { createTenantStore } = require("./tenant-store");
const { createEvidencePipeline } = require("./evidence-pipeline");
const { compareSupplierOffers } = require("./index");

function apiError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function statusFor(error) {
  if ([
    "INVALID_QUERY", "INVALID_URLS", "INVALID_TENANT_ID", "INVALID_SOURCE_URL", "UNSAFE_SOURCE_URL",
    "EMPTY_TITLE", "EMPTY_SELECTEDTEXT", "INVALID_CAPTURE_TIME", "RESULT_LIMIT_EXCEEDED",
    "INVALID_EVIDENCE", "INVALID_TITLE", "INVALID_SELECTEDTEXT", "INVALID_OFFER", "INVALID_SUPPLIER",
    "INVALID_PRODUCT", "INVALID_PRICE", "INVALID_CURRENCY", "INVALID_MOQ", "INVALID_LEAD_TIME",
    "INVALID_PROVIDER_METADATA", "INVALID_PROVIDER_ID"
  ].includes(error.code)) return 400;
  if (["PROVIDER_NOT_FOUND", "PROVIDER_DISABLED", "CAPABILITY_UNSUPPORTED"].includes(error.code)) return 409;
  if (error.code === "FORBIDDEN") return 403;
  if (error.code === "REQUEST_ABORTED") return 499;
  if (error.code === "TENANT_CONTEXT_UNAVAILABLE") return 503;
  if (String(error.code || "").startsWith("STORE_") || String(error.code || "").startsWith("TENANT_STORE_")) return 503;
  return 502;
}

function createWebIntelligenceRouter({
  rootDir,
  registry,
  resolveTenant,
  authorize,
  maxRecords = 200,
  maxRequestBytes = 32768
} = {}) {
  if (typeof rootDir !== "string" || !rootDir.trim()) throw apiError("ROOT_REQUIRED", "Web Intelligence storage root is required");
  if (!registry || typeof registry.run !== "function" || typeof registry.list !== "function") {
    throw apiError("REGISTRY_REQUIRED", "A provider registry is required");
  }
  if (typeof resolveTenant !== "function") {
    throw apiError("TENANT_RESOLVER_REQUIRED", "A trusted tenant resolver is required");
  }

  const safeMaxRecords = Number.isSafeInteger(maxRecords) && maxRecords > 0 ? Math.min(maxRecords, 5000) : 200;
  const safeMaxRequestBytes = Number.isSafeInteger(maxRequestBytes) && maxRequestBytes > 0 ? Math.min(maxRequestBytes, 1024 * 1024) : 32768;
  const router = express.Router();

  function enforcePermission(req, permission) {
    if (typeof authorize === "function" && !authorize(req.auth, permission)) {
      throw apiError("FORBIDDEN", "The API client lacks the required permission");
    }
  }

  async function context(req) {
    let tenantId;
    try { tenantId = await resolveTenant(req); } catch {
      throw apiError("TENANT_CONTEXT_UNAVAILABLE", "Tenant context is unavailable");
    }
    if (typeof tenantId !== "string" || !TENANT_ID.test(tenantId)) {
      throw apiError("TENANT_CONTEXT_UNAVAILABLE", "Tenant context is unavailable");
    }
    const store = createTenantStore({ rootDir, tenantId, maxRecords: safeMaxRecords });
    return { tenantId, store, pipeline: createEvidencePipeline({ registry, store }) };
  }

  function checkBodySize(req) {
    const bytes = Buffer.isBuffer(req.rawBody) ? req.rawBody.length : Buffer.byteLength(JSON.stringify(req.body || {}), "utf8");
    if (bytes > safeMaxRequestBytes) throw apiError("REQUEST_TOO_LARGE", "Web Intelligence request body exceeds the configured limit");
  }

  function asyncRoute(handler) {
    return (req, res) => Promise.resolve().then(() => handler(req, res)).catch(error => {
      if (res.headersSent || res.destroyed) return;
      const status = error.code === "REQUEST_TOO_LARGE" ? 413 : statusFor(error);
      return res.status(status).json({
        ok: false,
        error: { code: error.code || "WEB_INTELLIGENCE_FAILED", message: status >= 500 ? "Web Intelligence request failed" : error.message },
        requestId: req.requestId || null
      });
    });
  }

  router.get("/health", asyncRoute(async (req, res) => {
    enforcePermission(req, "read");
    const { tenantId } = await context(req);
    return res.json({ ok: true, tenantId, providers: registry.list().map(item => ({ id: item.id, capabilities: item.capabilities, enabled: item.enabled })) });
  }));

  router.get("/evidence", asyncRoute(async (req, res) => {
    enforcePermission(req, "read");
    const { tenantId, store } = await context(req);
    const requested = Number(req.query.limit);
    const limit = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, safeMaxRecords) : Math.min(50, safeMaxRecords);
    return res.json({ ok: true, tenantId, count: store.count(), evidence: store.list(limit), requestId: req.requestId || null });
  }));

  router.post("/evidence", asyncRoute(async (req, res) => {
    enforcePermission(req, "write");
    checkBodySize(req);
    const { tenantId, store } = await context(req);
    const body = req.body || {};
    const result = await store.addAsync({
      title: body.title,
      sourceUrl: body.sourceUrl,
      selectedText: body.selectedText,
      capturedAt: body.capturedAt,
      offer: body.offer
    });
    return res.status(result.duplicate ? 200 : 201).json({
      ok: true,
      tenantId,
      evidence: result.record,
      duplicate: result.duplicate,
      count: result.count,
      requestId: req.requestId || null
    });
  }));

  router.get("/evidence/:id", asyncRoute(async (req, res) => {
    enforcePermission(req, "read");
    const { tenantId, store } = await context(req);
    const record = store.getById(req.params.id);
    if (!record) return res.status(404).json({ ok: false, error: { code: "EVIDENCE_NOT_FOUND", message: "Evidence not found" }, requestId: req.requestId || null });
    return res.json({ ok: true, tenantId, evidence: record, requestId: req.requestId || null });
  }));

  router.get("/offers", asyncRoute(async (req, res) => {
    enforcePermission(req, "read");
    const { tenantId, store } = await context(req);
    return res.json({ ok: true, tenantId, offers: compareSupplierOffers(store.list(safeMaxRecords)), requestId: req.requestId || null });
  }));

  router.get("/integrity", asyncRoute(async (req, res) => {
    enforcePermission(req, "read");
    const { tenantId, store } = await context(req);
    return res.json({ ok: true, tenantId, integrity: store.integritySnapshot(), writerLock: store.inspectLock(), requestId: req.requestId || null });
  }));

  async function runProvider(req, res, operation) {
    enforcePermission(req, "provider:" + operation);
    checkBodySize(req);
    const { tenantId, pipeline } = await context(req);
    const controller = new AbortController();
    const abort = () => { if (!controller.signal.aborted) controller.abort(); };
    const onResponseClose = () => { if (!res.writableEnded) abort(); };
    if (req.aborted || res.destroyed) abort();
    req.once("aborted", abort);
    res.once("close", onResponseClose);
    const runOptions = { signal: controller.signal, requestId: req.requestId || null };
    try {
      let result;
      if (operation === "search") {
        result = await pipeline.search(req.body?.providerId, req.body?.query, runOptions);
      } else {
        result = await pipeline.extract(req.body?.providerId, req.body?.urls, runOptions);
      }
      if (res.destroyed) return;
      return res.json({ ok: true, tenantId, result, requestId: req.requestId || null });
    } finally {
      req.removeListener("aborted", abort);
      res.removeListener("close", onResponseClose);
    }
  }

  router.post("/search", asyncRoute((req, res) => runProvider(req, res, "search")));
  router.post("/extract", asyncRoute((req, res) => runProvider(req, res, "extract")));

  return router;
}

module.exports = { createWebIntelligenceRouter };
