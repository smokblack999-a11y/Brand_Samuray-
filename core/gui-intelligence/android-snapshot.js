"use strict";

const MAX_NODES = 500;
const ALLOWED_PACKAGES = new Set(["com.android.chrome", "com.sec.android.app.sbrowser"]);

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function boundedString(value, max) {
  if (value == null) return "";
  if (typeof value !== "string") fail("INVALID_ANDROID_GUI_SNAPSHOT");
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function requiredBoolean(value) {
  if (typeof value !== "boolean") fail("INVALID_ANDROID_GUI_SNAPSHOT");
  return value;
}

function finiteInteger(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail("INVALID_ANDROID_GUI_SNAPSHOT");
  return value;
}

function normalizeAndroidSnapshot(input, now = Date.now()) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("INVALID_ANDROID_GUI_SNAPSHOT");
  if (input.ok !== true ||
      input.schemaVersion !== "android-accessibility-1.0" ||
      input.source !== "samurai-android-accessibility-service" ||
      input.readOnly !== true ||
      input.untrustedUiContent !== true) {
    fail("INVALID_ANDROID_GUI_SNAPSHOT");
  }

  const packageName = boundedString(input.packageName, 120);
  if (!ALLOWED_PACKAGES.has(packageName)) fail("UNSUPPORTED_ANDROID_GUI_PACKAGE");
  if (!Array.isArray(input.nodes)) fail("INVALID_ANDROID_GUI_SNAPSHOT");
  if (input.nodes.length > MAX_NODES) fail("ANDROID_GUI_SNAPSHOT_TOO_LARGE");
  if (input.nodes.length === 0) fail("INVALID_ANDROID_GUI_SNAPSHOT");
  const capturedAt = finiteInteger(input.capturedAt, 1, Number.MAX_SAFE_INTEGER);
  const truncated = requiredBoolean(input.truncated);
  if (input.nodeCount !== input.nodes.length) fail("INVALID_ANDROID_GUI_SNAPSHOT");

  const nodes = input.nodes.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) fail("INVALID_ANDROID_GUI_SNAPSHOT");
    const nodePackage = boundedString(item.packageName, 120);
    if (nodePackage !== packageName) fail("INVALID_ANDROID_GUI_SNAPSHOT");
    const editable = requiredBoolean(item.editable);
    const password = requiredBoolean(item.password);
    const textRedacted = requiredBoolean(item.textRedacted);
    const text = boundedString(item.text, 300);
    const contentDescription = boundedString(item.contentDescription, 300);
    if ((editable || password) && (!textRedacted || text || contentDescription)) {
      fail("ANDROID_GUI_SENSITIVE_TEXT_NOT_REDACTED");
    }
    if (item.visibleToUser !== true) fail("ANDROID_GUI_HIDDEN_NODE_REJECTED");
    const bounds = item.bounds;
    if (!bounds || typeof bounds !== "object" || Array.isArray(bounds)) fail("INVALID_ANDROID_GUI_SNAPSHOT");
    const left = finiteInteger(bounds.left, -10000000, 10000000);
    const top = finiteInteger(bounds.top, -10000000, 10000000);
    const right = finiteInteger(bounds.right, -10000000, 10000000);
    const bottom = finiteInteger(bounds.bottom, -10000000, 10000000);
    if (right < left || bottom < top) fail("INVALID_ANDROID_GUI_SNAPSHOT");

    return {
      className: boundedString(item.className, 120),
      role: boundedString(item.role, 40),
      packageName: nodePackage,
      viewId: boundedString(item.viewId, 180),
      text,
      contentDescription,
      textRedacted,
      password,
      editable,
      clickable: requiredBoolean(item.clickable),
      enabled: requiredBoolean(item.enabled),
      focusable: requiredBoolean(item.focusable),
      focused: requiredBoolean(item.focused),
      checkable: requiredBoolean(item.checkable),
      checked: requiredBoolean(item.checked),
      selected: requiredBoolean(item.selected),
      scrollable: requiredBoolean(item.scrollable),
      visibleToUser: true,
      depth: finiteInteger(item.depth, 0, 24),
      bounds: { left, top, right, bottom }
    };
  });

  return {
    schemaVersion: "android-accessibility-1.0",
    source: "samurai-android-accessibility-service",
    readOnly: true,
    untrustedUiContent: true,
    clientTimestampUnverified: true,
    clientCapturedAt: capturedAt,
    serverReceivedAt: now,
    packageName,
    nodeCount: nodes.length,
    truncated,
    nodes
  };
}

module.exports = { normalizeAndroidSnapshot, MAX_NODES, ALLOWED_PACKAGES };
