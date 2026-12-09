"use strict";

/**
 * WhatSock 2.64 expects a document-like context for IDREF and label lookup.
 * For elements inside an open ShadowRoot, provide a tree-scope context so
 * duplicate IDs outside that root cannot capture aria-labelledby references.
 * This is an adapter boundary, not a claim of full AccName 1.2 conformance.
 */
function createComputationContext(node, document) {
  let root = null;
  try {
    root = node && typeof node.getRootNode === "function" ? node.getRootNode() : null;
  } catch (_) {
    root = null;
  }

  if (!root || root === document || root.nodeType === 9 || root.nodeType !== 11) {
    return document;
  }

  const querySelectorAll = typeof root.querySelectorAll === "function"
    ? root.querySelectorAll.bind(root)
    : (typeof document.querySelectorAll === "function" ? document.querySelectorAll.bind(document) : () => []);

  function getElementById(id) {
    if (typeof id !== "string" || !id) return null;
    if (typeof root.getElementById === "function") {
      const found = root.getElementById(id);
      if (found) return found;
    }
    // Avoid interpolating an untrusted ID into a CSS selector.
    const candidates = querySelectorAll("[id]");
    for (const candidate of Array.from(candidates || [])) {
      if (candidate && candidate.getAttribute && candidate.getAttribute("id") === id) return candidate;
    }
    return null;
  }

  const querySelector = typeof root.querySelector === "function"
    ? root.querySelector.bind(root)
    : (selector) => Array.from(querySelectorAll(selector) || [])[0] || null;

  return {
    getElementById,
    querySelector,
    querySelectorAll,
    defaultView: document && document.defaultView || null,
    // Keep the document body available to upstream visibility helpers. A
    // ShadowRoot's own parent chain still terminates at its tree-scope root.
    body: document && document.body || null
  };
}

module.exports = { createComputationContext };
