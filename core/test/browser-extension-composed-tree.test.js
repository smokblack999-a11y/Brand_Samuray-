"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { collectInteractiveElements } = require("../../browser-extension/lib/composed-tree");

function element(name, children = [], options = {}) {
  const node = {
    nodeType: 1,
    localName: name,
    tagName: name.toUpperCase(),
    children,
    shadowRoot: options.shadowRoot || null,
    matches(selector) {
      return selector === "button,[role],input" &&
        (name === "button" || name === "input" || Boolean(options.role));
    },
    assignedElements() { return options.assigned || []; }
  };
  for (const child of children) child.parentElement = node;
  return node;
}

test("captures open ShadowRoot descendants but not unassigned light children", () => {
  const shadowButton = element("button");
  const lightButton = element("button");
  const host = element("x-widget", [lightButton], {
    shadowRoot: { mode: "open", children: [shadowButton] }
  });
  const doc = { documentElement: element("html", [host]) };
  const result = collectInteractiveElements(doc, "button,[role],input");
  assert.deepEqual(result.elements, [shadowButton]);
  assert.equal(result.truncated, false);
});

test("follows flattened assigned slot elements", () => {
  const assigned = element("button");
  const fallback = element("button");
  const slot = element("slot", [fallback], { assigned: [assigned] });
  const host = element("x-widget", [assigned, fallback], {
    shadowRoot: { mode: "open", children: [slot] }
  });
  const doc = { documentElement: element("html", [host]) };
  const result = collectInteractiveElements(doc, "button,[role],input");
  assert.deepEqual(result.elements, [assigned]);
});

test("enforces independent element and traversal budgets", () => {
  const doc = { documentElement: element("html", [element("button"), element("button"), element("button")]) };
  const byElements = collectInteractiveElements(doc, "button,[role],input", { maxElements: 2 });
  assert.equal(byElements.elements.length, 2);
  assert.equal(byElements.truncated, true);
  const byVisits = collectInteractiveElements(doc, "button,[role],input", { maxElements: 10, maxVisited: 2 });
  assert.equal(byVisits.visited, 2);
  assert.equal(byVisits.truncated, true);
});

test("preserves bounded querySelectorAll fallback for minimal DOM adapters", () => {
  const nodes = [element("button"), element("button")];
  const doc = { querySelectorAll() { return nodes; } };
  const result = collectInteractiveElements(doc, "button", { maxElements: 1 });
  assert.deepEqual(result.elements, [nodes[0]]);
  assert.equal(result.truncated, true);
  assert.equal(result.traversal, "document-query-selector-all");
});
