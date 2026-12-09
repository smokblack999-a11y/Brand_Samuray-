"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { complete } = require("./providers");

test("local-only Ollama inference rejects non-loopback endpoint before network access", async () => {
  const previousUrl = process.env.OLLAMA_BASE_URL;
  const previousFetch = globalThis.fetch;
  let called = false;
  process.env.OLLAMA_BASE_URL = "https://example.com";
  globalThis.fetch = async () => {
    called = true;
    throw new Error("network_must_not_be_called");
  };
  try {
    await assert.rejects(
      complete({ provider: "ollama", model: "test", instructions: "system", input: "task", localOnly: true }),
      error => error.code === "LOCAL_OLLAMA_ONLY"
    );
    assert.equal(called, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = previousUrl;
  }
});

test("local-only Ollama inference refuses redirects", async () => {
  const previousUrl = process.env.OLLAMA_BASE_URL;
  const previousFetch = globalThis.fetch;
  let requestOptions;
  process.env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";
  globalThis.fetch = async (_url, options) => {
    requestOptions = options;
    return { ok: true, json: async () => ({ message: { content: "local response" } }) };
  };
  try {
    const result = await complete({
      provider: "ollama", model: "test", instructions: "system", input: "task", localOnly: true
    });
    assert.equal(result, "local response");
    assert.equal(requestOptions.redirect, "error");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = previousUrl;
  }
});
