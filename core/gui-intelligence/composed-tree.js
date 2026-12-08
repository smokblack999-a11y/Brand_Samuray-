"use strict";

function collectComposedElements(doc, selector, options = {}) {
  const maxElements = Math.max(1, Math.min(Number(options.maxElements) || 2000, 10000));
  const maxVisited = Math.max(maxElements, Math.min(Number(options.maxVisited) || maxElements * 20, 200000));
  const elements = [];
  const seen = new Set();
  let visited = 0;
  let truncated = false;

  // A real browser Document has documentElement and Element.matches.
  // Minimal test doubles retain the previous querySelectorAll-only path.
  if (!doc || !doc.documentElement || typeof doc.documentElement.matches !== "function") {
    if (!doc || typeof doc.querySelectorAll !== "function") {
      throw new TypeError("document_query_selector_all_required");
    }
    const nodes = Array.from(doc.querySelectorAll(selector));
    return {
      elements: nodes.slice(0, maxElements),
      truncated: nodes.length > maxElements,
      traversal: "document-query-selector-all"
    };
  }

  function visit(node) {
    if (!node || node.nodeType !== 1 || seen.has(node) || truncated) return;
    if (visited >= maxVisited) {
      truncated = true;
      return;
    }
    seen.add(node);
    visited += 1;

    if (node.matches(selector)) {
      if (elements.length >= maxElements) {
        truncated = true;
        return;
      }
      elements.push(node);
    }

    let children;
    if (node.shadowRoot && node.shadowRoot.mode !== "closed") {
      // Open shadow roots replace the host's light-DOM children in the
      // composed tree. Slotted light-DOM nodes are reached at their slots.
      children = Array.from(node.shadowRoot.children || []);
    } else if (String(node.localName || node.tagName || "").toLowerCase() === "slot" &&
               typeof node.assignedElements === "function") {
      const assigned = node.assignedElements({ flatten: true });
      children = assigned && assigned.length
        ? Array.from(assigned)
        : Array.from(node.children || []);
    } else {
      children = Array.from(node.children || []);
    }

    for (const child of children) visit(child);
  }

  visit(doc.documentElement);
  return {
    elements,
    truncated,
    traversal: "composed-open-shadow-and-slots",
    visited
  };
}

module.exports = { collectComposedElements };
