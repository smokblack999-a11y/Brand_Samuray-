import test from "node:test";
import assert from "node:assert/strict";
import { Hamylion } from "./index.js";

test("connect fetches one-use ticket and sends it in the first websocket frame", async () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  const calls = [];
  let socket;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ ticket: "one-time-ticket-value-12345678901234567890" }) };
  };
  globalThis.WebSocket = class {
    constructor(url) { this.url = url; this.sent = []; socket = this; }
    send(value) { this.sent.push(value); }
  };

  try {
    const client = new Hamylion({ baseUrl: "https://api.example.test", apiKey: "private-api-key" });
    const result = await client.connect({ wsUrl: "wss://ws.example.test/v1/ws" });
    assert.equal(result, socket);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.example.test/v1/ws-ticket");
    assert.equal(calls[0].options.headers["X-API-Key"], "private-api-key");
    assert.equal(socket.url, "wss://ws.example.test/v1/ws");
    socket.onopen();
    assert.deepEqual(JSON.parse(socket.sent[0]), {
      type: "auth",
      ticket: "one-time-ticket-value-12345678901234567890",
    });
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("connect refuses credentials and query strings in websocket URLs", async () => {
  const originalFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = async () => { fetched = true; throw new Error("must not fetch"); };
  try {
    const client = new Hamylion({ baseUrl: "https://api.example.test", apiKey: "private-api-key" });
    await assert.rejects(
      client.connect({ wsUrl: "wss://ws.example.test/v1/ws?api_key=leak" }),
      /without credentials, query, or fragment/,
    );
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
