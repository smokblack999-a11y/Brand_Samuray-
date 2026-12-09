(() => {
  "use strict";

  const MAX_ELEMENTS = 300;
  const MAX_VISITED = 6000;
  const MAX_TEXT = 300;
  const MAX_JSON_BYTES = 180 * 1024;
  const UPSTREAM_VERSION = "2.64";
  const UPSTREAM_SOURCE = "WhatSock/w3c-alternative-text-computation";
  const UPSTREAM_BLOB = "4eb5edaf2d29033ce897f81ea5cb44c857897704";
  const SELECTOR = [
    "button", "a[href]", "input:not([type=hidden])", "select", "textarea",
    "summary", "[role]", "[tabindex]", "[contenteditable]"
  ].join(",");

  const clean = (value, limit = MAX_TEXT) =>
    String(value == null ? "" : value)
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, limit);

  function treeScope(node) {
    let root = null;
    try { root = node.getRootNode(); } catch (_) {}
    if (!root || root.nodeType === 9 || root.nodeType !== 11 || !root.host) return document;

    const querySelectorAll = typeof root.querySelectorAll === "function"
      ? root.querySelectorAll.bind(root)
      : document.querySelectorAll.bind(document);

    return {
      getElementById(id) {
        if (!id) return null;
        if (typeof root.getElementById === "function") {
          const found = root.getElementById(id);
          if (found) return found;
        }
        for (const candidate of Array.from(querySelectorAll("[id]") || [])) {
          if (candidate.getAttribute("id") === id) return candidate;
        }
        return null;
      },
      querySelectorAll,
      defaultView: window,
      body: document.body
    };
  }

  const CONTROL_SELECTOR = [
    "input", "select", "textarea", "[contenteditable]",
    "[role=textbox]", "[role=searchbox]", "[role=combobox]", "[role=listbox]",
    "[role=spinbutton]", "[role=slider]", "[role=scrollbar]"
  ].join(",");

  function isEditableSurface(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = node.localName;
    if (tag === "textarea" || tag === "select" || node.isContentEditable) return true;
    const role = clean(node.getAttribute("role"), 80).toLowerCase().split(/\s+/)[0];
    if (["textbox", "searchbox", "combobox", "listbox", "spinbutton", "slider", "scrollbar"].includes(role)) return true;
    if (tag === "input") {
      const type = (node.type || "text").toLowerCase();
      return !["button", "submit", "reset", "image", "hidden"].includes(type);
    }
    return false;
  }

  function hasControlInSubtree(root, includeRoot = true, budget = 1000) {
    const stack = [root];
    const seen = new Set();
    let visited = 0;
    while (stack.length && visited < budget) {
      const node = stack.pop();
      if (!node || node.nodeType !== 1 || seen.has(node)) continue;
      seen.add(node);
      visited += 1;
      if ((includeRoot || node !== root) && node.matches && node.matches(CONTROL_SELECTOR)) return true;
      let children = [];
      if (node.shadowRoot && node.shadowRoot.mode !== "closed") {
        children = Array.from(node.shadowRoot.children || []);
      } else if (node.localName === "slot" && typeof node.assignedElements === "function") {
        let assigned = [];
        try { assigned = node.assignedElements({ flatten: true }) || []; } catch (_) {}
        children = assigned.length ? Array.from(assigned) : Array.from(node.children || []);
      } else {
        children = Array.from(node.children || []);
      }
      stack.push(...children);
    }
    // If the budget is exhausted, be conservative and suppress prototype computation.
    return stack.length > 0;
  }

  function hasEmbeddedControlRisk(node) {
    if (hasControlInSubtree(node, false)) return true;
    const seen = new Set([node]);
    const queue = [{ node, depth: 0 }];
    let inspected = 0;
    while (queue.length && inspected < 100) {
      const current = queue.shift();
      if (current.depth >= 8) continue;
      const scope = treeScope(current.node);
      for (const relation of ["aria-labelledby", "aria-describedby"]) {
        const ids = clean(current.node.getAttribute(relation) || "", 1000).split(/\s+/).filter(Boolean);
        for (const id of ids) {
          const target = scope.getElementById ? scope.getElementById(id) : null;
          if (!target || seen.has(target)) continue;
          seen.add(target);
          inspected += 1;
          if (hasControlInSubtree(target, true)) return true;
          queue.push({ node: target, depth: current.depth + 1 });
        }
      }
    }
    return queue.length > 0;
  }

  function safeTextContent(node) {
    return clean(node && node.textContent || "");
  }

  function fallbackName(node, scope, allowContent = true) {
    const labelledBy = clean(node.getAttribute("aria-labelledby") || "", 1000);
    if (labelledBy) {
      const parts = labelledBy.split(/\s+/)
        .map(id => scope.getElementById && scope.getElementById(id))
        .filter(Boolean)
        .filter(target => !hasControlInSubtree(target, true))
        .map(safeTextContent)
        .filter(Boolean);
      if (parts.length) return { name: clean(parts.join(" ")), source: "safe-aria-labelledby-text" };
    }
    const ariaLabel = clean(node.getAttribute("aria-label"));
    if (ariaLabel) return { name: ariaLabel, source: "aria-label" };

    const tag = node.localName;
    if (tag === "img" || tag === "area") {
      const alt = clean(node.getAttribute("alt"));
      if (alt) return { name: alt, source: "alt" };
    }
    if (["input", "select", "textarea"].includes(tag)) {
      const id = node.id;
      if (id) {
        const labels = Array.from(node.labels || []).filter(label => !hasControlInSubtree(label, true));
        const labelText = labels.map(safeTextContent).filter(Boolean).join(" ");
        if (labelText) return { name: clean(labelText), source: "associated-label-text" };
      }
      const placeholder = clean(node.getAttribute("placeholder"));
      if (placeholder) return { name: placeholder, source: "placeholder" };
    }
    const content = allowContent ? safeTextContent(node) : "";
    if (content) return { name: content, source: "text-content" };
    const title = clean(node.getAttribute("title"));
    if (title) return { name: title, source: "title" };
    return { name: "", source: "missing" };
  }

  function inferRole(node) {
    const explicit = clean(node.getAttribute("role"), 80).split(/\s+/)[0];
    if (explicit) return explicit;
    const tag = node.localName;
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "a" && node.hasAttribute("href")) return "link";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return node.multiple ? "listbox" : "combobox";
    if (tag === "img") return "img";
    if (tag === "nav") return "navigation";
    if (tag === "main") return "main";
    if (tag === "header") return "banner";
    if (tag === "footer") return "contentinfo";
    if (tag === "input") {
      const type = (node.type || "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "search") return "searchbox";
      if (type === "range") return "slider";
      if (type === "hidden") return "";
      return "textbox";
    }
    if (node.isContentEditable) return "textbox";
    return "";
  }

  function isVisible(node) {
    const seen = new Set();
    let current = node;
    while (current && current.nodeType === 1 && !seen.has(current)) {
      seen.add(current);
      if (current.hidden || current.inert || current.getAttribute("aria-hidden") === "true") return false;
      const style = window.getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden" || style.contentVisibility === "hidden") return false;
      if (current.parentElement) {
        current = current.parentElement;
      } else {
        // Continue across a ShadowRoot boundary so a hidden/inert host is honored.
        let root = null;
        try { root = current.getRootNode(); } catch (_) {}
        current = root && root.host ? root.host : null;
      }
    }
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function describe(node) {
    const tag = clean(node.localName, 40);
    const role = inferRole(node);
    const type = tag === "input" ? clean(node.type || "text", 30) : "";
    const hidden = !isVisible(node);
    const scope = treeScope(node);
    let name = { name: "", source: "missing" };
    let description = "";
    let computationError = "";

    const editableSurface = isEditableSurface(node);
    const embeddedControlRisk = hasEmbeddedControlRisk(node);
    if (!hidden && !editableSurface && !embeddedControlRisk && typeof window.calcNames === "function") {
      try {
        const result = window.calcNames(node, null, false, { document: scope });
        if (result && !result.error) {
          name = { name: clean(result.name), source: "whatsock-prototype-" + UPSTREAM_VERSION };
          description = clean(result.desc);
        } else {
          computationError = "prototype_no_result";
        }
      } catch (_) {
        computationError = "prototype_exception";
      }
    } else if (!hidden && (editableSurface || embeddedControlRisk)) {
      computationError = "suppressed_editable_or_embedded_control_value_risk";
    }

    if (!name.name && !hidden) name = fallbackName(node, scope, !editableSurface && !embeddedControlRisk);
    if (!description && !hidden) {
      const describedBy = clean(node.getAttribute("aria-describedby") || "", 1000);
      if (describedBy) {
        description = clean(describedBy.split(/\s+/)
          .map(id => scope.getElementById && scope.getElementById(id))
          .filter(Boolean)
          .filter(target => !hasControlInSubtree(target, true))
          .map(safeTextContent).filter(Boolean).join(" "));
      }
      if (!description) description = clean(node.getAttribute("aria-description"));
      if (!description) description = clean(node.getAttribute("title"));
    }

    return {
      tag,
      role,
      name: name.name,
      nameSource: name.source,
      description,
      hidden,
      disabled: !!node.disabled || node.getAttribute("aria-disabled") === "true",
      required: !!node.required || node.getAttribute("aria-required") === "true",
      type,
      id: clean(node.id, 100),
      computationError,
      evidence: name.source.startsWith("whatsock-prototype")
        ? [{ source: UPSTREAM_SOURCE, version: UPSTREAM_VERSION, sourceBlob: UPSTREAM_BLOB }]
        : [{ source: name.source }]
    };
  }

  function capture() {
    const collected = globalThis.SamuraiCaptureCore.collectInteractiveElements(document, SELECTOR, {
      maxElements: MAX_ELEMENTS,
      maxVisited: MAX_VISITED
    });
    const elements = collected.elements.map(describe)
      .filter(item => !item.hidden && (item.role || item.name));

    const snapshot = {
      schemaVersion: "1.0",
      engine: "samurai-gui-intelligence",
      mode: "browser-extension-read-only",
      computation: "WhatSock 2.64 prototype with conservative sensitive-control fallback",
      readOnly: true,
      untrustedPageContent: true,
      capturedAt: Date.now(),
      pageOrigin: clean(location.origin, 160),
      pageTitle: clean(document.title, 200),
      traversal: collected.traversal,
      truncated: collected.truncated,
      totalInspected: collected.visited,
      totalVisibleSemanticElements: elements.length,
      elements
    };

    while (elements.length && new TextEncoder().encode(JSON.stringify(snapshot)).length > MAX_JSON_BYTES) {
      elements.pop();
      snapshot.truncated = true;
      snapshot.totalVisibleSemanticElements = elements.length;
    }
    snapshot.truncated = snapshot.truncated || collected.truncated;
    return snapshot;
  }

  try {
    globalThis.__SAMURAI_GUI_SNAPSHOT = capture();
  } catch (error) {
    globalThis.__SAMURAI_GUI_SNAPSHOT = {
      ok: false,
      error: "CAPTURE_FAILED",
      readOnly: true,
      detail: clean(error && error.message, 180)
    };
  }
})();
