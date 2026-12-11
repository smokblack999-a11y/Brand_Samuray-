"use strict";

const MAX_NODES = 150;
const ALLOWED_PACKAGES = new Set([
  "com.android.chrome",
  "com.sec.android.app.sbrowser"
]);
const ROLE_MAP = new Map([
  ["button", "button"],
  ["textbox", "textbox"],
  ["checkbox", "checkbox"],
  ["radio", "radio"],
  ["switch", "switch"],
  ["slider", "slider"],
  ["combobox", "combobox"]
]);

function invalid(code, message) {
  return Object.assign(new Error(message), { code });
}

function boundedString(value, limit, field) {
  if (value == null) return "";
  if (typeof value !== "string") throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", field + "_must_be_string");
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit);
}

function requiredBoolean(value, field) {
  if (typeof value !== "boolean") throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", field + "_must_be_boolean");
  return value;
}

function normalizeAndroidAccessibilitySnapshot(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", "snapshot_object_required");
  }
  if (
    input.ok !== true ||
    input.schemaVersion !== "android-accessibility-1.0" ||
    input.source !== "samurai-android-accessibility-service" ||
    input.readOnly !== true ||
    input.untrustedUiContent !== true
  ) {
    throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", "unsupported_android_snapshot_contract");
  }

  const packageName = boundedString(input.packageName, 120, "packageName");
  if (!ALLOWED_PACKAGES.has(packageName)) {
    throw invalid("UNSUPPORTED_ANDROID_BROWSER", "unsupported_active_package");
  }
  if (!Array.isArray(input.nodes)) {
    throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", "nodes_array_required");
  }
  if (input.nodes.length > MAX_NODES) {
    throw invalid("GUI_SNAPSHOT_TOO_LARGE", "too_many_android_nodes");
  }
  if (!Number.isInteger(input.nodeCount) || input.nodeCount !== input.nodes.length) {
    throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", "node_count_mismatch");
  }
  if (typeof input.capturedAt !== "number" || !Number.isFinite(input.capturedAt) || input.capturedAt <= 0) {
    throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", "captured_at_invalid");
  }
  const truncated = requiredBoolean(input.truncated, "truncated");

  const elements = [];
  for (let index = 0; index < input.nodes.length; index += 1) {
    const node = input.nodes[index];
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      throw invalid("INVALID_ANDROID_ACCESSIBILITY_SNAPSHOT", "node_" + index + "_must_be_object");
    }

    const role = ROLE_MAP.get(boundedString(node.role, 40, "role"));
    if (!role) continue;

    const textRedacted = requiredBoolean(node.textRedacted, "textRedacted");
    const password = requiredBoolean(node.password, "password");
    const editable = requiredBoolean(node.editable, "editable");
    const enabled = requiredBoolean(node.enabled, "enabled");
    const visibleToUser = requiredBoolean(node.visibleToUser, "visibleToUser");

    const contentDescription = boundedString(node.contentDescription, 300, "contentDescription");
    const text = boundedString(node.text, 300, "text");
    const sensitive = textRedacted || password || editable;
    // Editable/password values are never used as names. A distinct contentDescription
    // may still be the control's accessible label and is shown to the user before upload.
    const name = contentDescription || (sensitive ? "" : text);
    const nameAttribute = contentDescription ? "contentDescription" : sensitive ? "redacted" : text ? "text" : "none";
    const className = boundedString(node.className, 120, "className");
    const classLeaf = className.split(/[.$]/).filter(Boolean).pop() || "android-node";

    elements.push({
      tag: classLeaf.toLowerCase().slice(0, 40),
      role,
      name,
      description: "",
      hidden: !visibleToUser,
      disabled: !enabled,
      required: false,
      type: className,
      id: boundedString(node.viewId, 180, "viewId"),
      evidence: [{
        source: "android-accessibility-node",
        attribute: nameAttribute,
        version: "android-accessibility-1.0",
        sourceBlob: ""
      }]
    });
  }

  return {
    schemaVersion: "1.0",
    engine: "samurai-gui-intelligence",
    readOnly: true,
    untrustedPageContent: true,
    source: "android-accessibility-adapter",
    sourcePackage: packageName,
    capturedAt: input.capturedAt,
    sourceNodeCount: input.nodeCount,
    sourceTruncated: truncated,
    elements
  };
}

module.exports = {
  normalizeAndroidAccessibilitySnapshot,
  ALLOWED_PACKAGES,
  MAX_NODES
};
