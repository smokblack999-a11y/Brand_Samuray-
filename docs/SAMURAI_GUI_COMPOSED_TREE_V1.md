# SAMURAI GUI Intelligence — composed-tree inventory V1

## Implemented

The browser-side inventory now traverses the composed UI tree with bounded work:

- the document element and ordinary element children;
- open Shadow Roots exposed through `element.shadowRoot`;
- slot-assigned elements through `assignedElements({ flatten: true })`;
- slot fallback children when no assigned elements are present.

The traversal deduplicates element references, caps matched elements, caps visited nodes, and reports whether the result was truncated. Minimal DOM adapters without `documentElement` retain a bounded `querySelectorAll` compatibility path.

## Explicit limitations

- Closed Shadow Roots cannot be inspected from page JavaScript and are not traversed.
- This is inventory traversal, not a complete implementation of AccName 1.2's name/description traversal semantics.
- The vendored WhatSock 2.64 prototype still receives the Document as its computation context. IDREF references scoped inside a Shadow Root may therefore fail to resolve; this PR does not claim to fix that.
- Cross-origin frames require separate, origin-authorized frame bridges and are not traversed.
- CSS pseudo-element and platform accessibility-tree parity remain browser-dependent and unverified.

## Safety

Read-only only. No clicks, form submission, script injection, network requests, or page mutation. The traversal is bounded to avoid unbounded DOM walks. Page-derived strings remain untrusted input to downstream reasoning.
