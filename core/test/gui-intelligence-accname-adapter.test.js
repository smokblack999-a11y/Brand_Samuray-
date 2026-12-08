"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const adapter = require("../gui-intelligence/accname-adapter");

test("records exact upstream prototype provenance", () => {
  assert.equal(adapter.upstreamVersion, "2.64");
  assert.equal(adapter.upstreamSource, "WhatSock/w3c-alternative-text-computation");
  assert.match(adapter.upstreamBlob, /^[a-f0-9]{40}$/);
});

test("fails closed when no owner document is available", () => {
  const result = adapter.computeAccessibleName({ nodeType: 1 });
  assert.equal(result.error, "document_required");
  assert.equal(result.name, "");
  assert.equal(result.version, "2.64");
});
