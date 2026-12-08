"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const prototype = require("./vendor/accname-prototype");
const { computeAccessibleName } = require("./accname-adapter");

test("adapter passes a ShadowRoot-scoped document context to WhatSock", () => {
  const original = prototype.calcNames;
  const shadowRoot = {
    nodeType: 11,
    querySelectorAll() { return []; }
  };
  const document = {
    nodeType: 9,
    defaultView: null,
    body: null,
    getElementById() { return null; },
    querySelectorAll() { return []; }
  };
  const node = {
    ownerDocument: document,
    getRootNode() { return shadowRoot; }
  };
  let received;
  prototype.calcNames = (_node, _callback, _visual, overrides) => {
    received = overrides.document;
    return { name: "Save", desc: "Save changes" };
  };
  try {
    const result = computeAccessibleName(node, { document });
    assert.equal(result.name, "Save");
    assert.equal(result.desc, "Save changes");
    assert.notEqual(received, document);
    assert.equal(received.getElementById("not-present"), null);
  } finally {
    prototype.calcNames = original;
  }
});
