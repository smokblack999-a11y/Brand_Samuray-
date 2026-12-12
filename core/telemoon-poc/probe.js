"use strict";

const { TelemoonMcpClient } = require("./client");

async function main() {
  if (!process.env.TELEMOON_MCP_AUTH_HEADER || !process.env.TELEMOON_MCP_AUTH_VALUE) {
    throw new Error("Set TELEMOON_MCP_AUTH_HEADER and TELEMOON_MCP_AUTH_VALUE in a local untracked environment.");
  }

  const client = new TelemoonMcpClient();
  const initialized = await client.initialize();
  const tools = await client.listTools();

  const report = {
    status: "LIVE_HANDSHAKE_VERIFIED",
    endpoint: "https://mcp.telemoon.app/mcp",
    protocolVersion: initialized.protocolVersion,
    serverInfo: initialized.serverInfo || null,
    toolCount: tools.length,
    tools: tools.map(tool => ({
      name: tool.name,
      description: tool.description || "",
      inputSchema: tool.inputSchema || null
    }))
  };

  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}

main().catch(error => {
  process.stderr.write(JSON.stringify({
    status: "LIVE_HANDSHAKE_FAILED",
    code: error.code || null,
    message: error.message || "Unknown error"
  }) + "\n");
  process.exitCode = 1;
});
