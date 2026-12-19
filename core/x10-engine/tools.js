"use strict";

const os = require("node:os");

function createToolRegistry({ store, browserAdapter = null }) {
  const tools = new Map();
  tools.set("core.health", {
    risk: "READ_ONLY",
    enabled: true,
    idempotent: true,
    timeoutMs: 3000,
    run: async () => {
      const load = os.loadavg();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const storage = store.health();
      return {
        ok: true,
        service: "SAMURAI X10 Engine",
        runtime: { node: process.version, platform: process.platform, arch: process.arch },
        process: { uptimeSeconds: Math.floor(process.uptime()), memoryRssBytes: process.memoryUsage().rss },
        host: {
          cpuCount: os.cpus().length,
          loadAverage: load.map(value => Number(value.toFixed(2))),
          memoryTotalBytes: totalMem,
          memoryFreeBytes: freeMem,
          memoryUsedPercent: Number(((1 - freeMem / totalMem) * 100).toFixed(1))
        },
        persistence: storage
      };
    }
  });
  if (browserAdapter && typeof browserAdapter.run === "function") {
    tools.set("browser.read", {
      risk: "READ_ONLY",
      enabled: true,
      idempotent: false,
      timeoutMs: 60000,
      // Preserve task context so cancellation and deadlines reach the browser adapter.
      run: async (input, context = {}) => browserAdapter.run(input, context)
    });
  }
  return tools;
}

module.exports = { createToolRegistry };
