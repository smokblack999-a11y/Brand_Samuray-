"use strict";

const DEFAULT_BASE_URL = "http://127.0.0.1:11434";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function localBaseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || DEFAULT_BASE_URL));
  } catch {
    throw Object.assign(new Error("invalid_ollama_base_url"), { code: "INVALID_OLLAMA_BASE_URL" });
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname) ||
      url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw Object.assign(new Error("ollama_must_use_loopback_http"), { code: "LOCAL_OLLAMA_ONLY" });
  }
  return url.origin;
}

module.exports = { DEFAULT_BASE_URL, localBaseUrl };
