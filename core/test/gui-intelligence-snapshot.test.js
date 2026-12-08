"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeSnapshot } = require("../gui-intelligence/snapshot");

function snapshot(elements) {
  return { schemaVersion: "1.0", engine: "samurai-gui-intelligence", readOnly: true, elements };
}

test("normalizes a browser-produced UI map and counts unnamed controls", () => {
  const result = normalizeSnapshot(snapshot([
    { tag: "button", role: "button", name: "Save", hidden: false },
    { tag: "input", role: "textbox", name: "", hidden: false }
  ]));
  assert.equal(result.visibleElements, 2);
  assert.equal(result.unnamedCount, 1);
  assert.equal(result.untrustedPageContent, true);
  assert.equal(result.countsByRole.button, 1);
});

test("rejects snapshots without the exact read-only contract", () => {
  assert.throws(() => normalizeSnapshot({ schemaVersion: "1.0", engine: "other", readOnly: true, elements: [] }), { code: "INVALID_GUI_SNAPSHOT" });
});

test("rejects excessive element counts", () => {
  assert.throws(() => normalizeSnapshot(snapshot(Array.from({ length: 501 }, () => ({})))), { code: "GUI_SNAPSHOT_TOO_LARGE" });
});

test("rejects wrong field types and strips control characters", () => {
  assert.throws(() => normalizeSnapshot(snapshot([{ tag: 5 }])), { code: "INVALID_GUI_SNAPSHOT" });
  const result = normalizeSnapshot(snapshot([{ tag: "button\u0000", role: "button", name: "Go" }]));
  assert.equal(result.elements[0].tag, "button");
  const provenance = normalizeSnapshot(snapshot([{ tag: "button", evidence: [{ source: "WhatSock", version: "2.64", sourceBlob: "4eb5edaf2d29033ce897f81ea5cb44c857897704" }] }]));
  assert.equal(provenance.elements[0].evidence[0].sourceBlob, "4eb5edaf2d29033ce897f81ea5cb44c857897704");
});

test("does not pass through arbitrary properties or raw page URLs", () => {
  const result = normalizeSnapshot(snapshot([{ tag: "button", role: "button", name: "Go", href: "https://internal.example", value: "secret" }]));
  assert.equal(Object.prototype.hasOwnProperty.call(result.elements[0], "href"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.elements[0], "value"), false);
});


test("preserves bounded computation diagnostics", () => {
  const result = normalizeSnapshot(snapshot([{ tag: "button", computationError: "prototype_error" }]));
  assert.equal(result.elements[0].computationError, "prototype_error");
});
