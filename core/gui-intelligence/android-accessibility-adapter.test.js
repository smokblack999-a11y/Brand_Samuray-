"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeAndroidAccessibilitySnapshot } = require("./android-accessibility-adapter");
const { auditLeadInterface } = require("./lead-interface-audit");

function androidSnapshot(nodes, overrides = {}) {
  return {
    ok: true,
    schemaVersion: "android-accessibility-1.0",
    source: "samurai-android-accessibility-service",
    readOnly: true,
    untrustedUiContent: true,
    capturedAt: 1796970000000,
    packageName: "com.android.chrome",
    nodeCount: nodes.length,
    truncated: false,
    nodes,
    ...overrides
  };
}

function node(overrides = {}) {
  return {
    className: "android.widget.Button",
    role: "button",
    packageName: "com.android.chrome",
    viewId: "booking.submit",
    text: "Book a service",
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
    depth: 2,
    bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    ...overrides
  };
}

test("converts the Android bridge contract into a bounded Core snapshot", () => {
  const result = normalizeAndroidAccessibilitySnapshot(androidSnapshot([
    node(),
    node({ role: "unknown", text: "decorative content" })
  ]));
  assert.equal(result.engine, "samurai-gui-intelligence");
  assert.equal(result.readOnly, true);
  assert.equal(result.untrustedPageContent, true);
  assert.equal(result.sourceNodeCount, 2);
  assert.equal(result.elements.length, 1);
  assert.equal(result.elements[0].role, "button");
  assert.equal(result.elements[0].name, "Book a service");
  assert.equal(result.elements[0].evidence[0].source, "android-accessibility-node");
});

test("prefers contentDescription and never uses redacted editable or password text", () => {
  const result = normalizeAndroidAccessibilitySnapshot(androidSnapshot([
    node({ text: "Ignored visible text", contentDescription: "Schedule a service" }),
    node({ role: "textbox", text: "customer@example.com", contentDescription: "Email address", editable: true }),
    node({ role: "textbox", text: "secret", password: true }),
    node({ role: "textbox", text: "must not leak", textRedacted: true })
  ]));
  assert.equal(result.elements[0].name, "Schedule a service");
  assert.equal(result.elements[1].name, "Email address");
  assert.equal(result.elements[2].name, "");
  assert.equal(result.elements[3].name, "");
  assert.equal(result.elements[3].evidence[0].attribute, "redacted");
});

test("preserves hidden and disabled states for the audit filter", () => {
  const result = normalizeAndroidAccessibilitySnapshot(androidSnapshot([
    node({ visibleToUser: false, text: "" }),
    node({ enabled: false, text: "Unavailable" })
  ]));
  assert.equal(result.elements[0].hidden, true);
  assert.equal(result.elements[1].disabled, true);
  const audit = auditLeadInterface(result);
  assert.equal(audit.auditedControls, 1);
  assert.equal(audit.issueCount, 0);
});

test("rejects unsupported packages, malformed contracts, and inconsistent counts", () => {
  assert.throws(() => normalizeAndroidAccessibilitySnapshot(androidSnapshot([], { packageName: "com.example.app" })), { code: "UNSUPPORTED_ANDROID_BROWSER" });
  assert.throws(() => normalizeAndroidAccessibilitySnapshot(androidSnapshot([], { readOnly: false })), { code: "INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT" });
  assert.throws(() => normalizeAndroidAccessibilitySnapshot(androidSnapshot([node()], { nodeCount: 0 })), { code: "INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT" });
  assert.throws(() => normalizeAndroidAccessibilitySnapshot(androidSnapshot([node({ enabled: "yes" })])), { code: "INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT" });
});

test("rejects snapshots exceeding the 150-node transport bound", () => {
  const nodes = Array.from({ length: 151 }, () => node());
  assert.throws(() => normalizeAndroidAccessibilitySnapshot(androidSnapshot(nodes)), { code: "GUI_SNAPSHOT_TOO_LARGE" });
});

test("flags unnamed recognized Android controls but excludes unknown node roles", () => {
  const result = normalizeAndroidAccessibilitySnapshot(androidSnapshot([
    node({ text: "", contentDescription: "" }),
    node({ role: "unknown", text: "" })
  ]));
  const audit = auditLeadInterface(result);
  assert.equal(audit.auditedControls, 1);
  assert.equal(audit.issueCount, 1);
  assert.equal(audit.issues[0].code, "unnamed-interactive-control");
});
