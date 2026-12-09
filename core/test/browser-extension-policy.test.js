"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");

const extensionRoot = path.resolve(__dirname, "../../browser-extension");
const manifest = JSON.parse(fs.readFileSync(path.join(extensionRoot, "manifest.json"), "utf8"));

test("Chrome extension uses only user-triggered, least-privilege capture permissions", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "clipboardWrite"]);
  assert.equal(Object.hasOwn(manifest, "host_permissions"), false);
  assert.equal(Object.hasOwn(manifest, "content_scripts"), false);
  assert.equal(manifest.action.default_popup, "popup.html");
});

test("capture implementation does not use network APIs or read form values", () => {
  const source = fs.readFileSync(path.join(extensionRoot, "capture.js"), "utf8");
  assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|navigator\.sendBeacon/);
  assert.doesNotMatch(source, /\bnode\.value\b|\.value\s*;/);
  assert.match(source, /hasEmbeddedControlRisk/);
  assert.match(source, /isEditableSurface/);
  assert.match(source, /suppressed_editable_or_embedded_control_value_risk/);
  assert.match(source, /__SAMURAI_GUI_SNAPSHOT/);
});

test("injected capture and popup scripts parse without runtime execution", () => {
  for (const file of ["capture.js", "popup.js", "lib/composed-tree.js", "vendor/accname-prototype.js"]) {
    const source = fs.readFileSync(path.join(extensionRoot, file), "utf8");
    assert.doesNotThrow(() => new vm.Script(source, { filename: file }), file);
  }
});

test("browser extension vendor is byte-identical to the pinned Core vendor", () => {
  const vendor = fs.readFileSync(path.join(extensionRoot, "vendor", "accname-prototype.js"));
  const coreVendor = fs.readFileSync(path.resolve(extensionRoot, "../core/gui-intelligence/vendor/accname-prototype.js"));
  assert.deepEqual(vendor, coreVendor);
  const gitBlob = crypto.createHash("sha1")
    .update(Buffer.concat([Buffer.from("blob " + vendor.length + "\0"), vendor]))
    .digest("hex");
  assert.equal(gitBlob, "4eb5edaf2d29033ce897f81ea5cb44c857897704");
});
