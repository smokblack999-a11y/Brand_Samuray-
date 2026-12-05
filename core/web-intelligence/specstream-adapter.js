"use strict";

const crypto = require("node:crypto");

const API_ORIGIN = "https://api.specstream.ai";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const ALLOWED = new Map([
  ["/v1/web-search", "GET"],
  ["/v1/extract", "POST"]
]);

function adapterError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function validateCost(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 100) {
    throw adapterError("COST_APPROVAL_REQUIRED", "A positive per-request maxCostUsd (<= 100) is required");
  }
  return value;
}

function safeJson(value) {
  try { return JSON.stringify(value); }
  catch { throw adapterError("INVALID_REQUEST", "Request payload must be JSON serializable"); }
}

function createSpecStreamAdapter(options = {}) {
  const apiKey = typeof options.apiKey === "string" ? options.apiKey.trim() : "";
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const authorize = options.authorize;

  if (!apiKey) throw adapterError("API_KEY_REQUIRED", "SpecStream API key must be supplied at runtime");
  if (typeof fetchImpl !== "function") throw adapterError("FETCH_UNAVAILABLE", "A fetch implementation is required");
  if (typeof authorize !== "function") {
    throw adapterError("AUTHORIZATION_REQUIRED", "A per-request owner authorization callback is required");
  }

  async function request(path, input = {}) {
    const method = ALLOWED.get(path);
    if (!method) throw adapterError("ENDPOINT_NOT_ALLOWED", "SpecStream endpoint is not in the adapter allowlist");
    const maxCostUsd = validateCost(input.maxCostUsd);
    const payload = input.payload == null ? null : input.payload;
    if (method === "GET" && payload !== null) {
      throw adapterError("INVALID_REQUEST", "GET requests cannot include a payload");
    }
    if (method === "POST" && (!payload || typeof payload !== "object" || Array.isArray(payload))) {
      throw adapterError("INVALID_REQUEST", "Extract payload must be an object");
    }

    const approval = await authorize(Object.freeze({
      provider: "specstream",
      operation: path === "/v1/web-search" ? "web-search" : "extract",
      method,
      endpoint: path,
      maxCostUsd,
      currency: "USD"
    }));
    if (approval !== true) throw adapterError("OWNER_APPROVAL_REQUIRED", "Owner did not authorize this provider request");

    const url = new URL(path, API_ORIGIN);
    if (input.params != null) {
      if (method !== "GET" || typeof input.params !== "object" || Array.isArray(input.params)) {
        throw adapterError("INVALID_REQUEST", "Query params are supported only as a GET object");
      }
      for (const [key, value] of Object.entries(input.params)) {
        if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
          throw adapterError("INVALID_REQUEST", "Query parameter values must be scalar");
        }
        url.searchParams.set(key, String(value));
      }
    }

    const body = payload === null ? undefined : safeJson(payload);
    const response = await fetchImpl(url.toString(), {
      method,
      headers: {
        Authorization: "Bearer " + apiKey,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(15000),
      redirect: "error"
    });

    const contentLength = Number(response.headers && response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      throw adapterError("RESPONSE_TOO_LARGE", "SpecStream response exceeds the 2 MiB limit");
    }
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) {
      throw adapterError("RESPONSE_TOO_LARGE", "SpecStream response exceeds the 2 MiB limit");
    }
    if (!response.ok) {
      throw adapterError("PROVIDER_HTTP_ERROR", "SpecStream request failed with HTTP " + response.status);
    }

    let data;
    try { data = JSON.parse(text); }
    catch { throw adapterError("INVALID_PROVIDER_RESPONSE", "SpecStream returned invalid JSON"); }

    const observedAt = new Date().toISOString();
    const digest = crypto.createHash("sha256").update(text, "utf8").digest("hex");
    return Object.freeze({
      provider: "specstream",
      endpoint: path,
      observedAt,
      responseDigest: digest,
      trust: "EXTERNAL_UNVERIFIED",
      payload: data
    });
  }

  return Object.freeze({
    search(params, approval) {
      return request("/v1/web-search", { params, maxCostUsd: approval && approval.maxCostUsd });
    },
    extract(payload, approval) {
      return request("/v1/extract", { payload, maxCostUsd: approval && approval.maxCostUsd });
    }
  });
}

module.exports = { createSpecStreamAdapter, API_ORIGIN, MAX_RESPONSE_BYTES };
