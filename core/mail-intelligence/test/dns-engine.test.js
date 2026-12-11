"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { inspectDomain } = require("../dns-engine");

test("extracts MX, SPF, DMARC and keeps DKIM unknown without selectors", async () => {
  const resolver = {
    async resolveMx() { return [{ exchange: "mx.example.com", priority: 10 }]; },
    async resolveTxt(name) {
      if (name === "example.com") return [["v=spf1", " -all"], ["google-site-verification=abc"]];
      if (name === "_dmarc.example.com") return [["v=DMARC1; p=reject"]];
      const error = new Error("missing");
      error.code = "ENODATA";
      throw error;
    },
    async resolveNs() { return ["ns1.example.com"]; },
    async resolve4() { return ["192.0.2.10"]; }
  };
  const result = await inspectDomain("Example.com", { resolver });
  assert.equal(result.mx.status, "present");
  assert.equal(result.spf.status, "present");
  assert.equal(result.dmarc.status, "present");
  assert.deepEqual(result.dkim, { status: "not_checked", reason: "DKIM selectors are provider-specific and were not supplied" });
});

test("distinguishes absent DNS data from temporary DNS errors", async () => {
  const resolver = {
    async resolveMx() { const e = new Error("no data"); e.code = "ENODATA"; throw e; },
    async resolveTxt() { const e = new Error("timeout"); e.code = "ETIMEOUT"; throw e; },
    async resolveNs() { return ["ns.example.com"]; },
    async resolve4() { return ["192.0.2.11"]; }
  };
  const result = await inspectDomain("example.org", { resolver });
  assert.equal(result.mx.status, "absent");
  assert.equal(result.spf.status, "error");
});
