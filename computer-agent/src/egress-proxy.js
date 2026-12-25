"use strict";

const http = require("node:http");
const net = require("node:net");
const { resolvePublicAddresses, normalizeHost } = require("./firewall");

/**
 * Minimal HTTPS CONNECT proxy. It resolves once and connects to that exact IP,
 * preventing Chromium from performing a second DNS lookup after policy checks.
 * It deliberately supports only allowlisted HTTPS on port 443.
 */
function startEgressProxy({ allowedHosts, host = "127.0.0.1", port = 0, lookup } = {}) {
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) throw new Error("EGRESS_ALLOWLIST_REQUIRED");
  const allow = new Set(allowedHosts.map(normalizeHost));
  const server = http.createServer((_req, res) => {
    res.writeHead(403, { "Connection": "close" });
    res.end("EGRESS_CONNECT_ONLY");
  });

  server.on("connect", async (req, client, head) => {
    let target;
    try {
      target = new URL("https://" + req.url);
      if (target.username || target.password || target.pathname !== "/" ||
          (target.port && target.port !== "443") || !allow.has(normalizeHost(target.hostname))) {
        throw new Error("EGRESS_TARGET_DENIED");
      }
      const hostname = normalizeHost(target.hostname);
      const records = await resolvePublicAddresses(hostname, lookup);
      const selected = records[0];
      const upstream = net.connect({ host: selected.address, port: 443, family: selected.family });
      const timeout = setTimeout(() => upstream.destroy(new Error("EGRESS_CONNECT_TIMEOUT")), 10000);
      upstream.once("connect", () => {
        clearTimeout(timeout);
        client.write("HTTP/1.1 200 Connection Established\r\nProxy-Agent: SAMURAI-Egress-Guard\r\n\r\n");
        if (head?.length) upstream.write(head);
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.once("error", () => {
        clearTimeout(timeout);
        if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      });
      client.once("close", () => upstream.destroy());
    } catch {
      if (!client.destroyed) client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    }
  });

  server.on("clientError", (_error, socket) => {
    if (!socket.destroyed) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      const address = server.address();
      resolve({
        url: `http://${host}:${address.port}`,
        close: () => new Promise((done, fail) => server.close(error => error ? fail(error) : done()))
      });
    });
  });
}

module.exports = { startEgressProxy };
