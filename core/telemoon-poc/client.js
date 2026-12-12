"use strict";

const DEFAULT_ENDPOINT = "https://mcp.telemoon.app/mcp";
const PROTOCOL_VERSION = "2025-03-26";
const READ_ONLY_TOOLS = new Set([
  "get_channel", "search_channels", "list_channels", "list_categories",
  "list_countries", "trending_posts", "trending_history", "channel_posts",
  "channel_popular_posts", "search_posts", "get_post", "channel_connections",
  "channel_mentions", "channel_ads", "find_similar_channels"
]);

function parseResponse(response, body) {
  const type = String(response.headers.get("content-type") || "").toLowerCase();
  if (type.includes("application/json")) return body ? JSON.parse(body) : {};
  if (type.includes("text/event-stream")) {
    const events = body.split(/\r?\n\r?\n/).filter(Boolean);
    const data = [];
    for (const event of events) {
      const payload = event.split(/\r?\n/).filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trim()).join("\n");
      if (payload && payload !== "[DONE]") data.push(payload);
    }
    if (!data.length) throw new Error("MCP_EMPTY_EVENT_STREAM");
    return JSON.parse(data[data.length - 1]);
  }
  throw new Error("MCP_UNSUPPORTED_CONTENT_TYPE");
}

class TelemoonMcpClient {
  constructor(options = {}) {
    this.endpoint = options.endpoint || DEFAULT_ENDPOINT;
    this.fetch = options.fetch || globalThis.fetch;
    this.authHeader = options.authHeader || process.env.TELEMOON_MCP_AUTH_HEADER || "";
    this.authValue = options.authValue || process.env.TELEMOON_MCP_AUTH_VALUE || "";
    this.timeoutMs = Math.max(1000, Number(options.timeoutMs || 15000));
    this.sessionId = null;
    this.requestId = 0;
    this.initialized = false;
    if (typeof this.fetch !== "function") throw new Error("FETCH_UNAVAILABLE");
    if (!/^https:\/\/mcp\.telemoon\.app\/mcp$/.test(this.endpoint)) {
      throw new Error("TELEMOON_ENDPOINT_NOT_ALLOWLISTED");
    }
    if (this.authHeader && !/^[A-Za-z0-9-]{1,64}$/.test(this.authHeader)) {
      throw new Error("INVALID_AUTH_HEADER_NAME");
    }
  }

  async request(method, params = {}, notification = false) {
    const id = notification ? undefined : ++this.requestId;
    const payload = { jsonrpc: "2.0", ...(id ? { id } : {}), method, ...(params ? { params } : {}) };
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream"
    };
    if (this.authHeader && this.authValue) headers[this.authHeader] = this.authValue;
    if (this.sessionId) headers["MCP-Session-Id"] = this.sessionId;
    if (this.initialized) headers["MCP-Protocol-Version"] = PROTOCOL_VERSION;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.fetch(this.endpoint, {
        method: "POST", headers, body: JSON.stringify(payload), signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status === 202 && notification) return {};
    if (!response.ok) {
      const error = new Error("MCP_HTTP_" + response.status);
      error.status = response.status;
      throw error;
    }
    const sid = response.headers.get("MCP-Session-Id");
    if (sid) this.sessionId = sid;
    if (notification) return {};
    const result = parseResponse(response, await response.text());
    if (result.error) {
      const error = new Error(result.error.message || "MCP_RPC_ERROR");
      error.code = result.error.code;
      throw error;
    }
    if (!Object.prototype.hasOwnProperty.call(result, "result")) throw new Error("MCP_MISSING_RESULT");
    return result.result;
  }

  async initialize() {
    if (this.initialized) return { initialized: true };
    const result = await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "samurai-telemoon-poc", version: "0.1.0" }
    });
    if (!result || !result.protocolVersion) throw new Error("MCP_INVALID_INITIALIZE_RESULT");
    this.initialized = true;
    await this.request("notifications/initialized", {}, true);
    return result;
  }

  async listTools() {
    if (!this.initialized) throw new Error("MCP_NOT_INITIALIZED");
    const result = await this.request("tools/list", {});
    if (!Array.isArray(result.tools)) throw new Error("MCP_INVALID_TOOLS_LIST");
    return result.tools;
  }

  async callReadOnlyTool(name, args = {}) {
    if (!READ_ONLY_TOOLS.has(name)) throw new Error("MCP_TOOL_NOT_ALLOWLISTED");
    if (!this.initialized) throw new Error("MCP_NOT_INITIALIZED");
    const result = await this.request("tools/call", { name, arguments: args });
    if (result.isError) throw new Error("MCP_TOOL_CALL_FAILED");
    return result;
  }
}

module.exports = { TelemoonMcpClient, READ_ONLY_TOOLS, DEFAULT_ENDPOINT, PROTOCOL_VERSION };
