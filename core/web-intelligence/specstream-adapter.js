"use strict";

const crypto = require("node:crypto");
const net = require("node:net");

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
  const estimateCost = options.estimateCost;
  const approvedExtractHosts = new Set((Array.isArray(options.approvedExtractHosts) ? options.approvedExtractHosts : [])
    .filter(host => typeof host === "string")
    .map(host => host.trim().toLowerCase())
    .filter(Boolean));

  if (!apiKey) throw adapterError("API_KEY_REQUIRED", "SpecStream API key must be supplied at runtime");
  if (typeof fetchImpl !== "function") throw adapterError("FETCH_UNAVAILABLE", "A fetch implementation is required");
  if (typeof authorize !== "function") {
    throw adapterError("AUTHORIZATION_REQUIRED", "A per-request owner authorization callback is required");
  }
  if (typeof estimateCost !== "function") {
    throw adapterError("COST_ESTIMATOR_REQUIRED", "A local per-request cost estimator is required");
  }

  async function request(path, input = {}) {
    const method = ALLOWED.get(path);
    if (!method) throw adapterError("ENDPOINT_NOT_ALLOWED", "SpecStream endpoint is not in the adapter allowlist");
    const maxCostUsd = validateCost(input.maxCostUsd);
    const payload = input.payload == null ? null : input.payload;
    if (method === "GET" && payload !== null) {
      throw adapterError("INVALID_REQUEST", "GET requests cannot include a payload");
    }
    if (method === "POST") {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw adapterError("INVALID_REQUEST", "Extract payload must be an object");
      }
      if (!Array.isArray(payload.urls) || payload.urls.length < 1 || payload.urls.length > 20) {
        throw adapterError("INVALID_EXTRACT_URLS", "Extract requires 1 to 20 explicitly approved URLs");
      }
      for (const value of payload.urls) {
        let url;
        try { url = new URL(value); }
        catch { throw adapterError("INVALID_EXTRACT_URL", "Every extract URL must be absolute HTTP(S)"); }
        const host = url.hostname.toLowerCase();
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
            net.isIP(host) || host === "localhost" || host.endsWith(".localhost") ||
            host.endsWith(".local") || !approvedExtractHosts.has(host)) {
          throw adapterError("EXTRACT_HOST_NOT_APPROVED", "Extract URL host is not explicitly approved");
        }
      }
    }

    const operation = path === "/v1/web-search" ? "web-search" : "extract";
    const estimatedCostUsd = await estimateCost(Object.freeze({ operation, method, endpoint: path, params: input.params || null, payload }));
    if (typeof estimatedCostUsd !== "number" || !Number.isFinite(estimatedCostUsd) || estimatedCostUsd <= 0) {
      throw adapterError("COST_ESTIMATE_UNAVAILABLE", "A positive finite cost estimate is required; request blocked");
    }
    if (estimatedCostUsd > maxCostUsd) {
      throw adapterError("COST_LIMIT_EXCEEDED", "Estimated provider cost exceeds the approved per-request ceiling");
    }
    const approval = await authorize(Object.freeze({
      provider: "specstream",
      operation,
      method,
      endpoint: path,
      estimatedCostUsd,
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
    let text;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          total += part.value.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            await reader.cancel();
            throw adapterError("RESPONSE_TOO_LARGE", "SpecStream response exceeds the 2 MiB limit");
          }
          chunks.push(Buffer.from(part.value));
        }
      } finally {
        reader.releaseLock();
      }
      text = Buffer.concat(chunks, total).toString("utf8");
    } else {
      text = await response.text();
      if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) {
        throw adapterError("RESPONSE_TOO_LARGE", "SpecStream response exceeds the 2 MiB limit");
      }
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
