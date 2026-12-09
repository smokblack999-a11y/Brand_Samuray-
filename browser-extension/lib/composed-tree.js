(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SamuraiCaptureCore = api;
})(globalThis, function () {
  "use strict";

  function collectInteractiveElements(doc, selector, options = {}) {
    const maxElements = Math.max(1, Math.min(Number(options.maxElements) || 300, 1000));
    const maxVisited = Math.max(1, Math.min(Number(options.maxVisited) || maxElements * 20, 12000));
    const elements = [];
    const seen = new Set();
    let visited = 0;
    let truncated = false;

    if (!doc || !doc.documentElement || typeof doc.documentElement.matches !== "function") {
      if (!doc || typeof doc.querySelectorAll !== "function") {
        throw new TypeError("document_query_selector_all_required");
      }
      const nodes = Array.from(doc.querySelectorAll(selector));
      return {
        elements: nodes.slice(0, maxElements),
        truncated: nodes.length > maxElements,
        visited: nodes.length,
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

      try {
        if (typeof node.matches === "function" && node.matches(selector)) {
          if (elements.length >= maxElements) {
            truncated = true;
            return;
          }
          elements.push(node);
        }
      } catch (_) {
        // Ignore malformed or unsupported selector behavior in unusual DOMs.
      }

      let children;
      if (node.shadowRoot && node.shadowRoot.mode !== "closed") {
        children = Array.from(node.shadowRoot.children || []);
      } else if (String(node.localName || node.tagName || "").toLowerCase() === "slot" &&
                 typeof node.assignedElements === "function") {
        let assigned = [];
        try { assigned = node.assignedElements({ flatten: true }) || []; } catch (_) {}
        children = assigned.length ? Array.from(assigned) : Array.from(node.children || []);
      } else {
        children = Array.from(node.children || []);
      }

      for (const child of children) {
        visit(child);
        if (truncated) break;
      }
    }

    visit(doc.documentElement);
    return {
      elements,
      truncated,
      visited,
      traversal: "composed-open-shadow-and-slots"
    };
  }

  return { collectInteractiveElements };
});
