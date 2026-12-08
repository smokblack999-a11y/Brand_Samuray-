"use strict";

const MAX_ELEMENTS = 500;
const MAX_EVIDENCE_PER_ELEMENT = 10;

function boundedString(value, max, field) {
  if (value == null) return "";
  if (typeof value !== "string") throw Object.assign(new Error(field + "_must_be_string"), { code: "INVALID_GUI_SNAPSHOT" });
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

function optionalBoolean(value, field) {
  if (value == null) return false;
  if (typeof value !== "boolean") throw Object.assign(new Error(field + "_must_be_boolean"), { code: "INVALID_GUI_SNAPSHOT" });
  return value;
}

function normalizeSnapshot(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw Object.assign(new Error("snapshot_object_required"), { code: "INVALID_GUI_SNAPSHOT" });
  }
  if (input.schemaVersion !== "1.0" || input.engine !== "samurai-gui-intelligence" || input.readOnly !== true) {
    throw Object.assign(new Error("unsupported_snapshot_contract"), { code: "INVALID_GUI_SNAPSHOT" });
  }
  if (!Array.isArray(input.elements)) {
    throw Object.assign(new Error("elements_array_required"), { code: "INVALID_GUI_SNAPSHOT" });
  }
  if (input.elements.length > MAX_ELEMENTS) {
    throw Object.assign(new Error("too_many_elements"), { code: "GUI_SNAPSHOT_TOO_LARGE" });
  }

  const elements = input.elements.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw Object.assign(new Error("element_" + index + "_must_be_object"), { code: "INVALID_GUI_SNAPSHOT" });
    }
    const evidence = item.evidence == null ? [] : item.evidence;
    if (!Array.isArray(evidence) || evidence.length > MAX_EVIDENCE_PER_ELEMENT) {
      throw Object.assign(new Error("element_" + index + "_invalid_evidence"), { code: "INVALID_GUI_SNAPSHOT" });
    }
    return {
      tag: boundedString(item.tag, 40, "tag"),
      role: boundedString(item.role, 60, "role"),
      name: boundedString(item.name, 300, "name"),
      nameSource: boundedString(item.nameSource, 80, "nameSource"),
      description: boundedString(item.description, 500, "description"),
      computationError: boundedString(item.computationError, 160, "computationError"),
      hidden: optionalBoolean(item.hidden, "hidden"),
      disabled: optionalBoolean(item.disabled, "disabled"),
      required: optionalBoolean(item.required, "required"),
      type: boundedString(item.type, 30, "type"),
      id: boundedString(item.id, 100, "id"),
      evidence: evidence.map((entry, evidenceIndex) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          throw Object.assign(new Error("element_" + index + "_evidence_" + evidenceIndex + "_invalid"), { code: "INVALID_GUI_SNAPSHOT" });
        }
        return {
          source: boundedString(entry.source, 80, "evidence.source"),
          attribute: boundedString(entry.attribute, 80, "evidence.attribute"),
          version: boundedString(entry.version, 30, "evidence.version"),
          sourceBlob: boundedString(entry.sourceBlob, 40, "evidence.sourceBlob")
        };
      })
    };
  });

  const visible = elements.filter(item => !item.hidden);
  const unnamed = visible.filter(item => (item.role || item.tag) && !item.name);
  const countsByRole = {};
  for (const item of visible) {
    if (item.role) countsByRole[item.role] = (countsByRole[item.role] || 0) + 1;
  }

  return {
    schemaVersion: "1.0",
    engine: "samurai-gui-intelligence",
    readOnly: true,
    untrustedPageContent: true,
    totalElements: elements.length,
    visibleElements: visible.length,
    unnamedCount: unnamed.length,
    countsByRole,
    elements
  };
}

module.exports = { normalizeSnapshot, MAX_ELEMENTS };
