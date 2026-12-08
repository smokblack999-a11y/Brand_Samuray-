"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { collectComposedElements } = require("./composed-tree");

function el(name, children = [], options = {}) {
  const node = {
    nodeType: 1,
    localName: name,
    tagName: name.toUpperCase(),
    children,
    shadowRoot: options.shadowRoot || null,
    matches(selector) {
      if (selector === "button,[role]") return name === "button" || Boolean(options.role);
      return name === selector;
    },
    assignedElements() {
      return options.assigned || [];
    }
  };
  for (const child of children) child.parentElement = node;
  return node;
}

test("collects interactive elements from open shadow roots", () => {
  const innerButton = el("button");
  const shadowRoot = { mode: "open", children: [innerButton] };
  const host = el("x-widget", [], { shadowRoot });
  const html = el("html", [host]);
  const doc = { documentElement: html, querySelectorAll() { return []; } };
  const result = collectComposedElements(doc, "button,[role]");
  assert.deepEqual(result.elements, [innerButton]);
  assert.equal(result.traversal, "composed-open-shadow-and-slots");
  assert.equal(result.truncated, false);
});

test("follows assigned slot elements and excludes unassigned light-DOM children", () => {
  const assigned = el("button");
  const unassigned = el("button");
  const slot = el("slot", [], { assigned: [assigned] });
  const shadowRoot = { mode: "open", children: [slot] };
  const host = el("x-widget", [assigned, unassigned], { shadowRoot });
  const html = el("html", [host]);
  const doc = { documentElement: html, querySelectorAll() { return []; } };
  const result = collectComposedElements(doc, "button,[role]");
  assert.deepEqual(result.elements, [assigned]);
});

test("bounds both result count and traversal work", () => {
  const buttons = [el("button"), el("button"), el("button")];
  const html = el("html", buttons);
  const doc = { documentElement: html, querySelectorAll() { return []; } };
  const byCount = collectComposedElements(doc, "button,[role]", { maxElements: 2 });
  assert.equal(byCount.elements.length, 2);
  assert.equal(byCount.truncated, true);
  const byTraversal = collectComposedElements(doc, "button,[role]", { maxElements: 10, maxVisited: 2 });
  assert.equal(byTraversal.truncated, true);
});

test("uses bounded querySelectorAll compatibility path for minimal DOM adapters", () => {
  const nodes = [el("button"), el("button")];
  const doc = { querySelectorAll() { return nodes; } };
  const result = collectComposedElements(doc, "button", { maxElements: 1 });
  assert.deepEqual(result.elements, [nodes[0]]);
  assert.equal(result.truncated, true);
  assert.equal(result.traversal, "document-query-selector-all");
});

const { analyzeDocument } = require("./index");

test("analyzeDocument includes composed-tree controls in its semantic map", () => {
  function control(name) {
    return {
      nodeType: 1,
      localName: name,
      tagName: name.toUpperCase(),
      children: [],
      style: {},
      textContent: name === "button" ? "Open" : "",
      innerText: name === "button" ? "Open" : "",
      getAttribute(key) { return key === "aria-label" ? "Open panel" : null; },
      matches(selector) { return name === "button" && selector.includes("button"); }
    };
  }
  const shadowButton = control("button");
  const host = {
    nodeType: 1,
    localName: "x-panel",
    tagName: "X-PANEL",
    children: [],
    shadowRoot: { mode: "open", children: [shadowButton] },
    style: {},
    getAttribute() { return null; },
    matches() { return false; }
  };
  const html = {
    nodeType: 1,
    localName: "html",
    tagName: "HTML",
    children: [host],
    style: {},
    getAttribute() { return null; },
    matches() { return false; }
  };
  const doc = {
    documentElement: html,
    querySelectorAll() { return []; },
    defaultView: null
  };
  const result = analyzeDocument(doc, { useW3CPrototype: false });
  assert.equal(result.traversal, "composed-open-shadow-and-slots");
  assert.equal(result.totalVisibleSemanticElements, 1);
  assert.equal(result.elements[0].name, "Open panel");
  assert.equal(result.elements[0].role, "button");
});
