"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeAndroidSnapshot } = require("../gui-intelligence/android-snapshot");

function node(overrides = {}) {
  return {
    className: "android.widget.Button",
    role: "button",
    packageName: "com.android.chrome",
    viewId: "toolbar.save",
    text: "Save",
    contentDescription: "",
    textRedacted: false,
    password: false,
    editable: false,
    clickable: true,
    enabled: true,
    focusable: true,
    focused: false,
    checkable: false,
    checked: false,
    selected: false,
    scrollable: false,
    visibleToUser: true,
    depth: 1,
    bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    ...overrides
  };
}

function snapshot(nodes = [node()], overrides = {}) {
  return {
    ok: true,
    schemaVersion: "android-accessibility-1.0",
    source: "samurai-android-accessibility-service",
    readOnly: true,
    untrustedUiContent: true,
    capturedAt: 1760000000000,
    packageName: "com.android.chrome",
    nodeCount: nodes.length,
    truncated: false,
    nodes,
    ...overrides
  };
}

test("normalizes a bounded browser accessibility snapshot", () => {
  const result = normalizeAndroidSnapshot(snapshot(), 1760000001000);
  assert.equal(result.nodeCount, 1);
  assert.equal(result.untrustedUiContent, true);
  assert.equal(result.clientTimestampUnverified, true);
  assert.equal(result.serverReceivedAt, 1760000001000);
  assert.equal(result.nodes[0].text, "Save");
});

test("rejects unsupported packages and malformed read-only contracts", () => {
  assert.throws(() => normalizeAndroidSnapshot(snapshot([node()], { packageName: "com.example.app" })), { code: "UNSUPPORTED_ANDROID_GUI_PACKAGE" });
  assert.throws(() => normalizeAndroidSnapshot(snapshot([node()], { readOnly: false })), { code: "INVALID_ANDROID_GUI_SNAPSHOT" });
});

test("rejects sensitive text even when the client claims redaction", () => {
  const password = node({ editable: true, password: true, textRedacted: true, text: "secret" });
  assert.throws(() => normalizeAndroidSnapshot(snapshot([password])), { code: "ANDROID_GUI_SENSITIVE_TEXT_NOT_REDACTED" });
  const redacted = node({ editable: true, textRedacted: true, text: "", contentDescription: "" });
  assert.equal(normalizeAndroidSnapshot(snapshot([redacted])).nodes[0].text, "");
});

test("rejects count mismatch, excessive nodes, and invalid bounds", () => {
  assert.throws(() => normalizeAndroidSnapshot(snapshot([node()], { nodeCount: 2 })), { code: "INVALID_ANDROID_GUI_SNAPSHOT" });
  assert.throws(() => normalizeAndroidSnapshot(snapshot(Array.from({ length: 501 }, () => node()))), { code: "ANDROID_GUI_SNAPSHOT_TOO_LARGE" });
  assert.throws(() => normalizeAndroidSnapshot(snapshot([node({ bounds: { left: 10, top: 0, right: 2, bottom: 1 } })])), { code: "INVALID_ANDROID_GUI_SNAPSHOT" });
});

test("strips unrecognized fields and bounds text", () => {
  const result = normalizeAndroidSnapshot(snapshot([node({ text: "x".repeat(500), href: "https://internal.invalid" })]));
  assert.equal(result.nodes[0].text.length, 300);
  assert.equal(Object.hasOwn(result.nodes[0], "href"), false);
});
