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
  assert.match(source, /\[role=searchbox\]/);
  assert.match(source, /"searchbox"/);
  assert.match(source, /fallbackName\(node, scope, !editableSurface && !embeddedControlRisk\)/);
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


test("capture never exports text from nested contenteditable or ARIA searchbox surfaces", () => {
  const { collectInteractiveElements } = require("../../browser-extension/lib/composed-tree");
  let document;

  function makeNode(localName, options = {}) {
    const attrs = options.attrs || {};
    const children = options.children || [];
    const node = {
      nodeType: 1,
      localName,
      tagName: localName.toUpperCase(),
      children,
      parentElement: null,
      hidden: false,
      inert: false,
      disabled: false,
      required: false,
      isContentEditable: Boolean(options.isContentEditable),
      type: options.type || "",
      id: attrs.id || "",
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
      },
      hasAttribute(name) {
        return Object.prototype.hasOwnProperty.call(attrs, name);
      },
      matches(selector) {
        const rules = selector.split(",").map(value => value.trim());
        return rules.some(rule => {
          if (rule === "button") return localName === "button";
          if (rule === "[role]") return Object.prototype.hasOwnProperty.call(attrs, "role");
          if (rule === "[contenteditable]") return this.hasAttribute("contenteditable");
          if (rule === "[contenteditable]:not([contenteditable=false])") {
            return this.hasAttribute("contenteditable") && String(attrs.contenteditable).toLowerCase() !== "false";
          }
          const roleMatch = rule.match(/^\[role=([^\]]+)\]$/);
          return Boolean(roleMatch && attrs.role === roleMatch[1]);
        });
      },
      getRootNode() { return document; },
      getBoundingClientRect() { return { width: 120, height: 28 }; },
      get textContent() {
        return [options.text || "", ...children.map(child => child.textContent)].filter(Boolean).join(" ");
      }
    };
    for (const child of children) child.parentElement = node;
    return node;
  }

  const searchbox = makeNode("div", {
    attrs: { role: "searchbox" },
    text: "PRIVATE_SEARCH_QUERY_9481"
  });
  const editable = makeNode("div", {
    attrs: { contenteditable: "" },
    isContentEditable: true,
    text: "PRIVATE_EDITABLE_TEXT_7264"
  });
  const searchButton = makeNode("button", { children: [searchbox] });
  const editButton = makeNode("button", { children: [editable] });
  const body = makeNode("body", { children: [searchButton, editButton] });
  const html = makeNode("html", { children: [body] });
  document = {
    nodeType: 9,
    documentElement: html,
    body,
    title: "SAMURAI capture test",
    getElementById() { return null; },
    querySelectorAll() { return []; }
  };

  const context = {
    document,
    window: {
      getComputedStyle() {
        return { display: "block", visibility: "visible", contentVisibility: "visible" };
      }
    },
    location: { origin: "https://example.invalid" },
    TextEncoder,
    SamuraiCaptureCore: { collectInteractiveElements }
  };
  vm.createContext(context);
  const captureSource = fs.readFileSync(path.join(extensionRoot, "capture.js"), "utf8");
  vm.runInContext(captureSource, context, { filename: "capture.js" });

  const snapshot = context.__SAMURAI_GUI_SNAPSHOT;
  assert.ok(snapshot && Array.isArray(snapshot.elements), JSON.stringify(snapshot));
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes("PRIVATE_SEARCH_QUERY_9481"), false);
  assert.equal(serialized.includes("PRIVATE_EDITABLE_TEXT_7264"), false);
  assert.equal(snapshot.elements.some(item => item.role === "searchbox" && item.name), false);
});
