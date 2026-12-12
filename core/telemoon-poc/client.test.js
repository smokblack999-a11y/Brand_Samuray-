"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { TelemoonMcpClient } = require("./client");

function response(payload, extraHeaders = {}) {
  return {
    ok: true, status: 200,
    headers: { get(name) {
      if (name.toLowerCase() === "content-type") return "application/json";
      const key = Object.keys(extraHeaders).find(k => k.toLowerCase() === name.toLowerCase());
      return key ? extraHeaders[key] : null;
    }},
    async text() { return JSON.stringify(payload); }
  };
}

test("initializes, lists tools and calls an allowlisted read-only tool", async () => {
  const calls = [];
  const fetch = async (_url, init) => {
    const request = JSON.parse(init.body);
    calls.push(request);
    if (request.method === "initialize") {
      return response({ jsonrpc: "2.0", id: request.id, result: {
        protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "test", version: "1" }
      }}, { "MCP-Session-Id": "test-session" });
    }
    if (request.method === "notifications/initialized") return { ...response({}), status: 202 };
    if (request.method === "tools/list") return response({
      jsonrpc: "2.0", id: request.id, result: { tools: [{ name: "search_channels" }] }
    });
    if (request.method === "tools/call") return response({
      jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text: "ok" }] }
    });
    throw new Error("unexpected method");
  };
  const client = new TelemoonMcpClient({ fetch });
  await client.initialize();
  const tools = await client.listTools();
  const result = await client.callReadOnlyTool("search_channels", { query: "детейлинг Алматы" });
  assert.equal(tools[0].name, "search_channels");
  assert.equal(result.content[0].text, "ok");
  assert.equal(calls.length, 4);
  assert.equal(calls[0].method, "initialize");
  assert.equal(calls[1].method, "notifications/initialized");
  assert.equal(calls[2].method, "tools/list");
  assert.equal(calls[3].method, "tools/call");
  assert.equal(calls[2].headers, undefined);
});

test("rejects non-allowlisted tools before network access", async () => {
  let networkCalls = 0;
  const client = new TelemoonMcpClient({ fetch: async () => { networkCalls += 1; } });
  client.initialized = true;
  await assert.rejects(client.callReadOnlyTool("send_message", {}), /MCP_TOOL_NOT_ALLOWLISTED/);
  assert.equal(networkCalls, 0);
});

test("rejects non-Telemoon endpoints", () => {
  assert.throws(() => new TelemoonMcpClient({
    endpoint: "https://example.com/mcp", fetch: async () => response({})
  }), /TELEMOON_ENDPOINT_NOT_ALLOWLISTED/);
});

test("requires initialization before listing tools", async () => {
  const client = new TelemoonMcpClient({ fetch: async () => response({}) });
  await assert.rejects(client.listTools(), /MCP_NOT_INITIALIZED/);
});
