"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createComputationContext } = require("./computation-context");

function element(id) {
  return { getAttribute(name) { return name === "id" ? id : null; } };
}

test("ShadowRoot ID lookup stays within the element tree scope", () => {
  const inside = element("label");
  const outside = element("label");
  const shadowRoot = {
    nodeType: 11,
    querySelectorAll(selector) { return selector === "[id]" ? [inside] : []; }
  };
  const document = {
    nodeType: 9,
    defaultView: { marker: "window" },
    body: { marker: "body" },
    getElementById() { return outside; },
    querySelectorAll() { return [outside]; }
  };
  const node = { getRootNode() { return shadowRoot; } };
  const context = createComputationContext(node, document);

  assert.equal(context.getElementById("label"), inside);
  assert.notEqual(context.getElementById("label"), outside);
  assert.equal(context.defaultView, document.defaultView);
  assert.equal(context.body, document.body);
});

test("ShadowRoot lookup does not fall through to a duplicate document ID", () => {
  const outside = element("outside-only");
  const shadowRoot = { nodeType: 11, querySelectorAll() { return []; } };
  const document = {
    nodeType: 9,
    getElementById() { return outside; },
    querySelectorAll() { return [outside]; }
  };
  const context = createComputationContext({ getRootNode() { return shadowRoot; } }, document);
  assert.equal(context.getElementById("outside-only"), null);
});

test("Document-scoped elements retain the original document context", () => {
  const document = { nodeType: 9 };
  const node = { getRootNode() { return document; } };
  assert.equal(createComputationContext(node, document), document);
});

test("elements without getRootNode retain the original document context", () => {
  const document = { nodeType: 9 };
  assert.equal(createComputationContext({}, document), document);
});


test("ShadowRoot querySelector does not fall through to the outer Document", () => {
  const inside = { marker: "inside" };
  const outside = { marker: "outside" };
  const shadowRoot = {
    nodeType: 11,
    querySelector(selector) { return selector === "label[for]" ? inside : null; },
    querySelectorAll() { return [inside]; }
  };
  const document = {
    nodeType: 9,
    querySelector() { return outside; },
    querySelectorAll() { return [outside]; }
  };
  const context = createComputationContext({ getRootNode() { return shadowRoot; } }, document);
  assert.equal(context.querySelector("label[for]"), inside);
  assert.notEqual(context.querySelector("label[for]"), outside);
});
