"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzeElement, analyzeDocument, inferRole } = require("../gui-intelligence");

function element(tagName, attrs = {}, props = {}) {
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    attributes: attrs,
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; },
    textContent: props.textContent || "",
    innerText: props.innerText || props.textContent || "",
    ownerDocument: props.ownerDocument || null,
    style: props.style || {},
    ...props
  };
}

test("uses aria-label as accessible-name evidence", () => {
  const button = element("button", { "aria-label": "Open menu" });
  const result = analyzeElement(button);
  assert.equal(result.name, "Open menu");
  assert.equal(result.nameSource, "aria-label");
  assert.equal(result.role, "button");
});

test("resolves aria-labelledby before aria-label", () => {
  const label = element("span", {}, { textContent: "Search records" });
  const doc = { getElementById(id) { return id === "search-label" ? label : null; } };
  const input = element("input", { id: "search", type: "search", "aria-labelledby": "search-label", "aria-label": "Ignored" }, { ownerDocument: doc });
  const result = analyzeElement(input, { document: doc });
  assert.equal(result.name, "Search records");
  assert.equal(result.nameSource, "aria-labelledby");
});

test("does not expose hidden elements in the document map", () => {
  const visible = element("button", { "aria-label": "Save" });
  const hidden = element("button", { "aria-label": "Secret", "aria-hidden": "true" });
  const doc = { querySelectorAll() { return [visible, hidden]; } };
  const result = analyzeDocument(doc);
  assert.equal(result.totalVisibleSemanticElements, 1);
  assert.equal(result.elements[0].name, "Save");
});

test("reports unnamed controls instead of inventing labels", () => {
  const control = element("button");
  const result = analyzeDocument({ querySelectorAll() { return [control]; } });
  assert.equal(result.unnamedCount, 1);
  assert.equal(result.elements[0].name, "");
  assert.equal(result.elements[0].nameSource, "missing");
});

test("supports injected W3C computation without claiming native completeness", () => {
  const button = element("button");
  const result = analyzeDocument({ querySelectorAll() { return [button]; } }, {
    computeAccessibleName: () => ({ name: "Computed action", desc: "More detail" })
  });
  assert.equal(result.mode, "injected-accname");
  assert.equal(result.elements[0].name, "Computed action");
  assert.equal(result.elements[0].description, "More detail");
});

test("infers common native roles", () => {
  assert.equal(inferRole(element("a", { href: "/home" })), "link");
  assert.equal(inferRole(element("input", { type: "checkbox" })), "checkbox");
  assert.equal(inferRole(element("textarea")), "textbox");
});


test("fallback resolves aria-describedby IDREF text in declared order", () => {
  const help = element("p", {}, { textContent: "Use at least eight characters." });
  const hint = element("p", {}, { textContent: "Do not share your password." });
  const doc = { getElementById(id) { return id === "help" ? help : id === "hint" ? hint : null; } };
  const input = element("input", { type: "text", "aria-describedby": "help hint", "aria-description": "Lower priority" }, { ownerDocument: doc });
  const result = analyzeElement(input, { document: doc, useW3CPrototype: false });
  assert.equal(result.description, "Use at least eight characters. Do not share your password.");
});

test("fallback uses aria-description when aria-describedby resolves no text", () => {
  const input = element("input", { type: "text", "aria-describedby": "missing", "aria-description": "A useful hint" });
  const result = analyzeElement(input, { useW3CPrototype: false });
  assert.equal(result.description, "A useful hint");
});

test("fallback applies aria-description before title and avoids duplicating title used as name", () => {
  const first = element("button", { "aria-description": "Saves current changes", title: "Tooltip" });
  const firstResult = analyzeElement(first, { useW3CPrototype: false });
  assert.equal(firstResult.description, "Saves current changes");

  const second = element("button", { title: "Close dialog" });
  const secondResult = analyzeElement(second, { useW3CPrototype: false });
  assert.equal(secondResult.name, "Close dialog");
  assert.equal(secondResult.description, "");
});

test("fallback IDREF resolution remains inside the target ShadowRoot", () => {
  const insideLabel = element("span", { id: "label" }, { textContent: "Inside label" });
  const outsideLabel = element("span", { id: "label" }, { textContent: "Outside label" });
  const insideHelp = element("p", { id: "help" }, { textContent: "Inside help" });
  const outsideHelp = element("p", { id: "help" }, { textContent: "Outside help" });
  const shadowRoot = {
    nodeType: 11,
    querySelectorAll(selector) { return selector === "[id]" ? [insideLabel, insideHelp] : []; }
  };
  const doc = {
    nodeType: 9,
    defaultView: null,
    getElementById(id) { return id === "label" ? outsideLabel : id === "help" ? outsideHelp : null; },
    querySelectorAll() { return [outsideLabel, outsideHelp]; }
  };
  const button = element("button", { "aria-labelledby": "label", "aria-describedby": "help" }, {
    ownerDocument: doc,
    getRootNode() { return shadowRoot; }
  });
  const result = analyzeElement(button, { document: doc, useW3CPrototype: false });
  assert.equal(result.name, "Inside label");
  assert.equal(result.description, "Inside help");
});

test("adapter failure fallback also uses the target ShadowRoot IDREF scope", () => {
  const inside = element("span", { id: "label" }, { textContent: "Shadow label" });
  const outside = element("span", { id: "label" }, { textContent: "Document label" });
  const shadowRoot = { nodeType: 11, querySelectorAll(selector) { return selector === "[id]" ? [inside] : []; } };
  const doc = { nodeType: 9, getElementById() { return outside; }, querySelectorAll() { return [outside]; } };
  const button = element("button", { "aria-labelledby": "label" }, {
    ownerDocument: doc,
    getRootNode() { return shadowRoot; }
  });
  const result = analyzeElement(button, {
    document: doc,
    computeAccessibleName: () => ({ name: "", error: "prototype_error" })
  });
  assert.equal(result.name, "Shadow label");
  assert.equal(result.computationError, "prototype_error");
});
