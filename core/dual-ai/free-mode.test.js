"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getStatus, createFreeSession } = require("./free-mode");
const { localBaseUrl } = require("./ollama-policy");

function response(models, ok = true) {
  return { ok, json: async () => ({ models: models.map(name => ({ name })) }) };
}

test("free mode accepts only loopback Ollama endpoints", () => {
  assert.equal(localBaseUrl("http://127.0.0.1:11434"), "http://127.0.0.1:11434");
  assert.equal(localBaseUrl("http://localhost:11434/"), "http://localhost:11434");
  assert.throws(() => localBaseUrl("https://api.example.com"), error => error.code === "LOCAL_OLLAMA_ONLY");
  assert.throws(() => localBaseUrl("http://192.168.1.10:11434"), error => error.code === "LOCAL_OLLAMA_ONLY");
  assert.throws(() => localBaseUrl("http://user:pass@127.0.0.1:11434"), error => error.code === "LOCAL_OLLAMA_ONLY");
});

test("status reports installed local models and disables HTTP redirects", async () => {
  const status = await getStatus({
    env: { OLLAMA_BASE_URL: "http://127.0.0.1:11434" },
    fetchImpl: async (url, options) => {
      assert.equal(url, "http://127.0.0.1:11434/api/tags");
      assert.equal(options.redirect, "error");
      return response(["qwen2.5:3b", "llama3.2:3b"]);
    }
  });
  assert.equal(status.ready, true);
  assert.deepEqual(status.models, ["qwen2.5:3b", "llama3.2:3b"]);
});

test("status fails closed when Ollama is unavailable or has no models", async () => {
  const offline = await getStatus({
    env: { OLLAMA_BASE_URL: "http://127.0.0.1:11434" },
    fetchImpl: async () => { throw new Error("offline"); }
  });
  assert.equal(offline.ready, false);
  assert.equal(offline.code, "OLLAMA_UNAVAILABLE");

  const empty = await getStatus({
    env: { OLLAMA_BASE_URL: "http://127.0.0.1:11434" },
    fetchImpl: async () => response([])
  });
  assert.equal(empty.reachable, true);
  assert.equal(empty.ready, false);
  assert.equal(empty.code, "NO_LOCAL_MODELS");
});

test("free session pins both agents to installed local Ollama models", async () => {
  let captured;
  const result = await createFreeSession(
    { task: "Explain a test metric.", modelA: "qwen2.5:3b", modelB: "llama3.2:3b" },
    { create: value => { captured = value; return { id: "test-session", ...value }; } },
    {
      env: { OLLAMA_BASE_URL: "http://127.0.0.1:11434" },
      fetchImpl: async () => response(["qwen2.5:3b", "llama3.2:3b"])
    }
  );
  assert.equal(captured.a.provider, "ollama");
  assert.equal(captured.b.provider, "ollama");
  assert.equal(captured.a.model, "qwen2.5:3b");
  assert.equal(captured.b.model, "llama3.2:3b");
  assert.equal(captured.a.localOnly, true);
  assert.equal(captured.b.localOnly, true);
  assert.equal(result.mode, "local-only");
  assert.equal(result.modelDiversity, true);
});

test("free session rejects models that are not installed locally", async () => {
  await assert.rejects(
    createFreeSession(
      { task: "Test task", modelA: "paid-cloud-model" },
      { create: () => { throw new Error("must_not_create"); } },
      {
        env: { OLLAMA_BASE_URL: "http://127.0.0.1:11434" },
        fetchImpl: async () => response(["qwen2.5:3b"])
      }
    ),
    error => error.code === "MODEL_A_NOT_INSTALLED"
  );
});
