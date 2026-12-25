"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { startEgressProxy } = require("../src/egress-proxy");

function connect(port, authority) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write("CONNECT " + authority + " HTTP/1.1\r\nHost: " + authority + "\r\n\r\n");
    });
    let data = "";
    socket.on("data", chunk => {
      data += chunk.toString();
      if (data.includes("\r\n\r\n")) {
        socket.destroy();
        resolve(data);
      }
    });
    socket.on("error", reject);
    setTimeout(() => {
      socket.destroy();
      reject(new Error("TEST_TIMEOUT"));
    }, 2000).unref();
  });
}

test("proxy denies non-allowlisted hosts and non-443 ports before DNS", async t => {
  const proxy = await startEgressProxy({
    allowedHosts: ["example.com"],
    lookup: async () => { throw new Error("DNS_MUST_NOT_RUN"); }
  });
  t.after(() => proxy.close());
  const port = Number(new URL(proxy.url).port);
  assert.match(await connect(port, "not-example.com:443"), /403 Forbidden/);
  assert.match(await connect(port, "example.com:8443"), /403 Forbidden/);
});

test("proxy rejects private DNS answers before opening an upstream socket", async t => {
  const proxy = await startEgressProxy({
    allowedHosts: ["example.com"],
    lookup: async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.169.254", family: 4 }
    ]
  });
  t.after(() => proxy.close());
  const port = Number(new URL(proxy.url).port);
  assert.match(await connect(port, "example.com:443"), /403 Forbidden/);
});
