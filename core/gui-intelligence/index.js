"use strict";

const accnameAdapter = require("./accname-adapter");
const { collectComposedElements } = require("./composed-tree");
const { createComputationContext } = require("./computation-context");

/**
 * SAMURAI GUI Intelligence V1
 * Read-only semantic UI inspection. No clicks, network calls, or form submission.
 * Uses an injected W3C AccName implementation when supplied; otherwise uses
 * a deliberately limited, evidence-reporting fallback (not full AccName).
 */

const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[role]",
  "[tabindex]"
].join(",");

const MAX_NODES_DEFAULT = 2000;
const MAX_TEXT_DEFAULT = 500;

function cleanText(value, limit = MAX_TEXT_DEFAULT) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
}

function getAttr(node, name) {
  if (!node || typeof node.getAttribute !== "function") return "";
  return cleanText(node.getAttribute(name) || "");
}

function isHidden(node, win) {
  if (!node || node.nodeType !== 1) return true;
  if (node.hidden || getAttr(node, "aria-hidden").toLowerCase() === "true" ||
      !!node.inert || getAttr(node, "inert") !== "") return true;
  const style = node.style || {};
  if (style.display === "none" || style.visibility === "hidden") return true;
  if (win && typeof win.getComputedStyle === "function") {
    try {
      const computed = win.getComputedStyle(node);
      if (computed && (computed.display === "none" || computed.visibility === "hidden")) return true;
    } catch (_) { /* detached or cross-realm node */ }
  }
  return false;
}

function textOf(node) {
  return cleanText(node && (node.innerText || node.textContent || ""));
}

function fallbackName(node, doc) {
  const evidence = [];
  const labelledBy = getAttr(node, "aria-labelledby");
  if (labelledBy && doc && typeof doc.getElementById === "function") {
    const parts = labelledBy.split(/\s+/).map(id => doc.getElementById(id)).filter(Boolean);
    const value = cleanText(parts.map(textOf).join(" "));
    if (value) return { name: value, source: "aria-labelledby", evidence: parts.map(n => ({ source: "referenced-text", text: textOf(n) })) };
  }

  const ariaLabel = getAttr(node, "aria-label");
  if (ariaLabel) return { name: ariaLabel, source: "aria-label", evidence: [{ source: "attribute", attribute: "aria-label" }] };

  const tag = String(node.tagName || "").toLowerCase();
  if (tag === "img") {
    const alt = getAttr(node, "alt");
    if (alt) return { name: alt, source: "alt", evidence: [{ source: "attribute", attribute: "alt" }] };
  }

  if (tag === "input" || tag === "select" || tag === "textarea") {
    const id = getAttr(node, "id");
    if (id && doc && typeof doc.querySelector === "function") {
      try {
        const label = doc.querySelector('label[for="' + id.replace(/["\\]/g, "\\$&") + '"]');
        const labelText = textOf(label);
        if (labelText) return { name: labelText, source: "label[for]", evidence: [{ source: "associated-label" }] };
      } catch (_) { /* selector may be unsupported by a minimal DOM */ }
    }
    if (tag === "input" || tag === "textarea") {
      const placeholder = getAttr(node, "placeholder");
      if (placeholder) return { name: placeholder, source: "placeholder", evidence: [{ source: "attribute", attribute: "placeholder" }] };
    }
  }

  const content = textOf(node);
  if (content) return { name: content, source: "content", evidence: [{ source: "text-content" }] };

  const title = getAttr(node, "title");
  if (title) return { name: title, source: "title", evidence: [{ source: "attribute", attribute: "title" }] };

  return { name: "", source: "missing", evidence: [] };
}


function fallbackDescription(node, doc, nameSource) {
  const describedBy = getAttr(node, "aria-describedby");
  if (describedBy && doc && typeof doc.getElementById === "function") {
    const value = cleanText(describedBy.split(/\s+/)
      .map(id => doc.getElementById(id))
      .filter(Boolean)
      .map(textOf)
      .join(" "));
    if (value) return value;
  }

  const ariaDescription = getAttr(node, "aria-description");
  if (ariaDescription) return ariaDescription;

  if (nameSource !== "title") return getAttr(node, "title");
  return "";
}

function inferRole(node) {
  const explicit = getAttr(node, "role").split(/\s+/)[0];
  if (explicit) return explicit;
  const tag = String(node.tagName || "").toLowerCase();
  if (tag === "button") return "button";
  if (tag === "a" && getAttr(node, "href")) return "link";
  if (tag === "textarea") return "textbox";
  if (tag === "select") return getAttr(node, "multiple") !== "" ? "listbox" : "combobox";
  if (tag === "input") {
    const type = (getAttr(node, "type") || "text").toLowerCase();
    if (["button", "submit", "reset", "image"].includes(type)) return "button";
    if (type === "checkbox") return "checkbox";
    if (type === "radio") return "radio";
    if (type === "search") return "searchbox";
    if (type === "hidden") return "";
    return "textbox";
  }
  if (tag === "summary") return "button";
  return "";
}

function analyzeElement(node, options = {}) {
  if (!node || node.nodeType !== 1) throw new TypeError("element_node_required");
  const doc = options.document || node.ownerDocument || null;
  const win = options.window || (doc && doc.defaultView) || null;
  const computationDoc = doc ? createComputationContext(node, doc) : null;
  const computeName = typeof options.computeAccessibleName === "function"
    ? options.computeAccessibleName
    : (doc && options.useW3CPrototype !== false ? (element) => accnameAdapter.computeAccessibleName(element, { document: doc }) : null);
  let naming;
  if (computeName) {
    const computed = computeName(node);
    if (computed && !computed.error) {
      naming = {
        name: cleanText(computed.name),
        source: computed.source ? "whatsock-accname-prototype-" + computed.version : "injected-w3c-accname",
        evidence: [{ source: computed.source || "external-accname-computation", version: computed.version || null, sourceBlob: computed.sourceBlob || null }],
        description: cleanText(computed.desc || computed.description)
      };
    } else {
      naming = fallbackName(node, computationDoc);
      naming.error = computed && computed.error ? cleanText(computed.error) : "accname_computation_failed";
      naming.description = fallbackDescription(node, computationDoc, naming.source);
    }
  } else {
    naming = fallbackName(node, computationDoc);
    naming.description = fallbackDescription(node, computationDoc, naming.source);
  }
  const tag = String(node.tagName || "").toLowerCase();
  const type = tag === "input" ? (getAttr(node, "type") || "text").toLowerCase() : "";
  return {
    tag,
    role: inferRole(node),
    name: naming.name,
    nameSource: naming.source,
    description: naming.description || "",
    computationError: naming.error || "",
    hidden: isHidden(node, win),
    disabled: !!node.disabled || getAttr(node, "aria-disabled").toLowerCase() === "true",
    required: !!node.required || getAttr(node, "aria-required").toLowerCase() === "true",
    type,
    id: getAttr(node, "id"),
    evidence: naming.evidence
  };
}

function analyzeDocument(doc, options = {}) {
  if (!doc || typeof doc.querySelectorAll !== "function") throw new TypeError("document_query_selector_all_required");
  const maxNodes = Math.max(1, Math.min(Number(options.maxNodes) || MAX_NODES_DEFAULT, 10000));
  const collected = collectComposedElements(doc, options.selector || INTERACTIVE_SELECTOR, {
    maxElements: maxNodes,
    maxVisited: options.maxVisited
  });
  const nodes = collected.elements;
  const elements = nodes.map(node => analyzeElement(node, { ...options, document: doc }))
    .filter(item => !item.hidden && (item.role || item.name));
  const unnamed = elements.filter(item => !item.name);
  const countsByRole = {};
  for (const item of elements) {
    if (item.role) countsByRole[item.role] = (countsByRole[item.role] || 0) + 1;
  }
  return {
    schemaVersion: "1.0",
    engine: "samurai-gui-intelligence",
    mode: options.computeAccessibleName ? "injected-accname" : (doc && options.useW3CPrototype !== false ? "whatsock-prototype-2.64" : "fallback-subset"),
    readOnly: true,
    truncated: collected.truncated,
    traversal: collected.traversal,
    totalInspected: nodes.length,
    totalVisibleSemanticElements: elements.length,
    unnamedCount: unnamed.length,
    countsByRole,
    elements
  };
}

const { auditLeadInterface } = require("./lead-interface-audit");
const { normalizeAndroidAccessibilitySnapshot } = require("./android-accessibility-adapter");

module.exports = { analyzeElement, analyzeDocument, inferRole, isHidden, auditLeadInterface, normalizeAndroidAccessibilitySnapshot };
