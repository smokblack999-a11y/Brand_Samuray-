"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeDomain } = require("../domain-normalizer");

test("normalizes case and a trailing root dot", () => {
  assert.equal(normalizeDomain(" EXAMPLE.COM. "), "example.com");
});

test("converts internationalized hostnames to ASCII", () => {
  assert.equal(normalizeDomain("bücher.de"), "xn--bcher-kva.de");
});

test("rejects URLs, email addresses, IPs, wildcards and malformed labels", () => {
  for (const value of ["https://example.com", "a@example.com", "127.0.0.1", "*.example.com", "bad..example.com", "localhost", "example.com/path"]) {
    assert.throws(() => normalizeDomain(value), { code: "INVALID_DOMAIN" });
  }
});
