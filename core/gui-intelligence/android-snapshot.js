"use strict";

const MAX_NODES = 500;
const ALLOWED_PACKAGES = new Set(["com.android.chrome", "com.sec.android.app.sbrowser"]);

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function boundedString(value, max, field) {
  if (value == null) return "";
  if (typeof value !== "string") fail("INVALID_ANDROID_GUI_SNAPSHOT");
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function requiredBoolean(value, field) {
  if (typeof value !== "boolean") fail("INVALID_ANDROID_GUI_SNAPSHOT");
  return value;
}

function finiteInteger(value, field, min, max) {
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

  const packageName = boundedString(input.packageName, 120, "packageName");
  if (!ALLOWED_PACKAGES.has(packageName)) fail("UNSUPPORTED_ANDROID_GUI_PACKAGE");
  if (!Array.isArray(input.nodes)) fail("INVALID_ANDROID_GUI_SNAPSHOT");
  if (input.nodes.length > MAX_NODES) fail("ANDROID_GUI_SNAPSHOT_TOO_LARGE");
  if (input.nodes.length === 0) fail("INVALID_ANDROID_GUI_SNAPSHOT");
  const capturedAt = finiteInteger(input.capturedAt, "capturedAt", 1, Number.MAX_SAFE_INTEGER);
  const truncated = requiredBoolean(input.truncated, "truncated");
  if (input.nodeCount !== input.nodes.length) fail("INVALID_ANDROID_GUI_SNAPSHOT");

  const nodes = input.nodes.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) fail("INVALID_ANDROID_GUI_SNAPSHOT");
    const nodePackage = boundedString(item.packageName, 120, "node.packageName");
    if (nodePackage !== packageName) fail("INVALID_ANDROID_GUI_SNAPSHOT");
    const editable = requiredBoolean(item.editable, "editable");
    const password = requiredBoolean(item.password, "password");
    const textRedacted = requiredBoolean(item.textRedacted, "textRedacted");
    const text = boundedString(item.text, 300, "text");
    const contentDescription = boundedString(item.contentDescription, 300, "contentDescription");
    if ((editable || password) && (!textRedacted || text || contentDescription)) {
      fail("ANDROID_GUI_SENSITIVE_TEXT_NOT_REDACTED");
    }
    const bounds = item.bounds;
    if (!bounds || typeof bounds !== "object" || Array.isArray(bounds)) fail("INVALID_ANDROID_GUI_SNAPSHOT");
    const left = finiteInteger(bounds.left, "bounds.left", -10000000, 10000000);
    const top = finiteInteger(bounds.top, "bounds.top", -10000000, 10000000);
    const right = finiteInteger(bounds.right, "bounds.right", -10000000, 10000000);
    const bottom = finiteInteger(bounds.bottom, "bounds.bottom", -10000000, 10000000);
    if (right < left || bottom < top) fail("INVALID_ANDROID_GUI_SNAPSHOT");

    return {
      className: boundedString(item.className, 120, "className"),
      role: boundedString(item.role, 40, "role"),
      packageName: nodePackage,
      viewId: boundedString(item.viewId, 180, "viewId"),
      text,
      contentDescription,
      textRedacted,
      password,
      editable,
      clickable: requiredBoolean(item.clickable, "clickable"),
      enabled: requiredBoolean(item.enabled, "enabled"),
      focusable: requiredBoolean(item.focusable, "focusable"),
      focused: requiredBoolean(item.focused, "focused"),
      checkable: requiredBoolean(item.checkable, "checkable"),
      checked: requiredBoolean(item.checked, "checked"),
      selected: requiredBoolean(item.selected, "selected"),
      scrollable: requiredBoolean(item.scrollable, "scrollable"),
      visibleToUser: requiredBoolean(item.visibleToUser, "visibleToUser"),
      depth: finiteInteger(item.depth, "depth", 0, 24),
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
