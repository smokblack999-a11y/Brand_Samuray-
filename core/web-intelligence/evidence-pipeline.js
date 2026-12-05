"use strict";

const { normalizeEvidence } = require("./index");

function err(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw err("REQUEST_ABORTED", "Evidence capture was cancelled before persistence");
  }
}

function createEvidencePipeline({ registry, store, maxResults = 25 } = {}) {
  if (!registry || typeof registry.run !== "function") {
    throw err("REGISTRY_REQUIRED", "Provider registry is required");
  }
  if (!store || typeof store.addMany !== "function" || typeof store.count !== "function") {
    throw err("STORE_REQUIRED", "Store must support atomic addMany() and count()");
  }

  const limit = Number.isSafeInteger(maxResults) && maxResults > 0
    ? Math.min(maxResults, 100)
    : 25;

  function prepare(item, providerId, operation) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw err("INVALID_PROVIDER_RESULT", "Result must be an object");
    }
    return normalizeEvidence({
      title: item.title,
      sourceUrl: item.sourceUrl || item.url,
      selectedText: item.selectedText || item.text || item.content,
      capturedAt: item.capturedAt,
      offer: item.offer,
      provider: { id: providerId, operation }
    });
  }

  async function capture(providerId, operation, input, runOptions = {}) {
    const options = runOptions && typeof runOptions === "object" ? runOptions : {};
    const signal = options.signal;

    // The registry also enforces cancellation. This local fence protects the
    // commit boundary if a provider resolves immediately before caller abort.
    throwIfAborted(signal);
    const raw = await registry.run(providerId, operation, input, options);
    throwIfAborted(signal);

    if (!Array.isArray(raw)) {
      throw err("INVALID_PROVIDER_RESPONSE", "Provider must return an array");
    }
    if (raw.length > limit) {
      throw err("RESULT_LIMIT_EXCEEDED", "Provider exceeded the result limit");
    }

    const prepared = raw.map(item => prepare(item, providerId, operation));
    throwIfAborted(signal);

    // addMany is synchronous for the local store: after this final cancellation
    // fence, the batch commit runs without an event-loop interleaving window.
    const results = typeof store.addManyAsync === "function"
      ? await store.addManyAsync(prepared)
      : store.addMany(prepared);
    if (
      !Array.isArray(results) ||
      results.length !== prepared.length ||
      results.some(result =>
        !result ||
        typeof result !== "object" ||
        typeof result.duplicate !== "boolean" ||
        !result.record ||
        typeof result.record !== "object" ||
        typeof result.record.id !== "string" ||
        !/^[a-f0-9]{64}$/.test(String(result.record.evidenceHash || ""))
      )
    ) {
      throw err(
        "STORE_BATCH_CONTRACT_VIOLATION",
        "Store addMany() must return one valid evidence result per input record"
      );
    }

    const count = store.count();
    if (!Number.isSafeInteger(count) || count < 0) {
      throw err("STORE_COUNT_CONTRACT_VIOLATION", "Store count() must return a non-negative safe integer");
    }

    return {
      providerId,
      operation,
      received: raw.length,
      stored: results.filter(result => !result.duplicate).length,
      duplicates: results.filter(result => result.duplicate).length,
      count,
      evidence: results.map(result => result.record)
    };
  }

  return Object.freeze({
    search(providerId, query, runOptions) {
      if (typeof query !== "string" || !query.trim() || query.trim().length > 2000) {
        throw err("INVALID_QUERY", "Query must contain 1-2000 characters");
      }
      return capture(providerId, "search", query.trim(), runOptions);
    },
    extract(providerId, urls, runOptions) {
      if (!Array.isArray(urls) || !urls.length || urls.some(value => typeof value !== "string")) {
        throw err("INVALID_URLS", "Expected a non-empty URL array");
      }
      if (urls.length > limit) {
        throw err("RESULT_LIMIT_EXCEEDED", "Too many URLs requested");
      }
      return capture(providerId, "extract", [...urls], runOptions);
    }
  });
}

module.exports = { createEvidencePipeline };
