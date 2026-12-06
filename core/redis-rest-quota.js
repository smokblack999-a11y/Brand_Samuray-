"use strict";

const crypto = require("node:crypto");
const net = require("node:net");

const RATE_LIMIT_SCRIPT = [
  "#!lua flags=allow-key-locking",
  "local t = redis.call('TIME')",
  "local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)",
  "local window = tonumber(ARGV[1])",
  "local max = tonumber(ARGV[2])",
  "local started = tonumber(redis.call('HGET', KEYS[1], 'startedAt') or '0')",
  "if started <= 0 or now < started or now - started >= window then",
  "  started = now",
  "  redis.call('HSET', KEYS[1], 'startedAt', started, 'count', 0)",
  "  redis.call('PEXPIRE', KEYS[1], window)",
  "end",
  "local count = tonumber(redis.call('HGET', KEYS[1], 'count') or '0')",
  "if count >= max then",
  "  return {0, count, math.max(1, started + window - now), math.max(0, max - count)}",
  "end",
  "count = count + 1",
  "redis.call('HSET', KEYS[1], 'count', count)",
  "return {1, count, math.max(1, started + window - now), math.max(0, max - count)}"
].join("\n");

function redisQuotaError(code) {
  const error = new Error("Redis REST quota operation failed");
  error.code = code;
  return error;
}

function createRedisRestQuotaStore({ url, token, fetchImpl = globalThis.fetch, timeoutMs = 2500, namespace = "samurai:wi:quota:v1" } = {}) {
  if (typeof url !== "string" || !url.trim() || typeof token !== "string" || token.length < 16) {
    throw redisQuotaError("REDIS_QUOTA_CONFIG_REQUIRED");
  }
  let endpoint;
  try { endpoint = new URL(url); } catch { throw redisQuotaError("REDIS_QUOTA_URL_INVALID"); }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || (endpoint.pathname !== "/" && endpoint.pathname !== "") ||
      net.isIP(endpoint.hostname) || endpoint.hostname === "localhost" ||
      endpoint.hostname.endsWith(".localhost") || endpoint.hostname.endsWith(".local")) {
    throw redisQuotaError("REDIS_QUOTA_URL_UNSAFE");
  }
  if (typeof fetchImpl !== "function") throw redisQuotaError("REDIS_QUOTA_FETCH_UNAVAILABLE");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 10000) throw redisQuotaError("REDIS_QUOTA_TIMEOUT_INVALID");
  if (typeof namespace !== "string" || !/^[a-zA-Z0-9:_-]{1,64}$/.test(namespace)) throw redisQuotaError("REDIS_QUOTA_NAMESPACE_INVALID");

  async function consume({ key, windowMs, max } = {}) {
    if (typeof key !== "string" || !key || key.length > 512 ||
        !Number.isSafeInteger(windowMs) || windowMs < 1000 || windowMs > 3600000 ||
        !Number.isSafeInteger(max) || max < 1 || max > 100000) {
      throw redisQuotaError("REDIS_QUOTA_ARGUMENT_INVALID");
    }
    const digest = crypto.createHash("sha256").update(key, "utf8").digest("hex");
    const redisKey = namespace + ":{" + digest + "}";
    let response;
    try {
      response = await fetchImpl(endpoint.toString(), {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(["EVAL", RATE_LIMIT_SCRIPT, 1, redisKey, windowMs, max]),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs)
      });
      const contentLength = Number(response.headers?.get?.("content-length") || 0);
      if (contentLength > 4096) throw redisQuotaError("REDIS_QUOTA_RESPONSE_TOO_LARGE");
      if (!response.ok) throw redisQuotaError("REDIS_QUOTA_HTTP_ERROR");
      const raw = await response.text();
      if (raw.length > 4096) throw redisQuotaError("REDIS_QUOTA_RESPONSE_TOO_LARGE");
      let payload;
      try { payload = JSON.parse(raw); } catch { throw redisQuotaError("REDIS_QUOTA_RESPONSE_INVALID"); }
      if (!payload || Object.prototype.hasOwnProperty.call(payload, "error") ||
          !Array.isArray(payload.result) || payload.result.length !== 4) {
        throw redisQuotaError("REDIS_QUOTA_RESPONSE_INVALID");
      }
      const [allowed, count, retryAfterMs, remaining] = payload.result;
      if (![allowed, count, retryAfterMs, remaining].every(Number.isSafeInteger) ||
          ![0, 1].includes(allowed) || count < 0 || retryAfterMs < 1 || remaining < 0) {
        throw redisQuotaError("REDIS_QUOTA_RESPONSE_INVALID");
      }
      return { allowed: allowed === 1, count, retryAfterMs, remaining, capacity: false };
    } catch (error) {
      if (error && error.code && error.code.startsWith("REDIS_QUOTA_")) throw error;
      throw redisQuotaError("REDIS_QUOTA_UNAVAILABLE");
    }
  }

  return Object.freeze({ consume, endpoint: endpoint.origin });
}

module.exports = { createRedisRestQuotaStore, RATE_LIMIT_SCRIPT };
