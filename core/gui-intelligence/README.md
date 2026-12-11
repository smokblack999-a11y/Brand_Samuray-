# SAMURAI GUI Intelligence V1

Read-only semantic inspection for browser DOMs.

## API

- `analyzeElement(element, options)`: inspect one DOM element.
- `analyzeDocument(document, options)`: return a structured map of interactive and explicitly-role-bearing elements.
- `inferRole(element)`: infer an explicit or common native ARIA role.

No browser actions are performed. The module does not click, submit forms, read input values, make network requests, or execute page scripts.

## Accessible-name computation modes

1. **WhatSock prototype 2.64 (default when a DOM document exists):** a vendored MIT-licensed implementation from the upstream project, pinned to blob `4eb5edaf2d29033ce897f81ea5cb44c857897704`. Its result is labelled as a prototype, not as full W3C 1.2 conformance.
2. **Injected implementation:** pass `computeAccessibleName(element)` returning `{ name, desc }`.
3. **Fallback subset:** used when no document is available, the prototype fails, or `useW3CPrototype: false` is passed. It handles only a limited set of common attributes and text sources.

The fallback is deliberately not described as a standards-compliant implementation.

## Shadow DOM context

The composed-tree inventory traverses open Shadow Roots and assigned slot elements. The WhatSock adapter now supplies a ShadowRoot-scoped document-like context for IDREF and label lookup when the target element belongs to a ShadowRoot. Focused tests verify that the lookup context does not accidentally resolve a duplicate ID from the outer Document.

This is a targeted adapter improvement, not proof that the upstream prototype computes every AccName 1.2 case correctly inside Shadow DOM. Browser-backed integration tests remain required.

## Core API snapshot endpoint

`POST /api/gui/intelligence/snapshot` accepts a browser-produced normalized snapshot. It requires `X-API-Key`, is rate-limited to 20 requests per minute, and is bounded to 500 elements. It returns a sanitized structure and marks page-derived text as untrusted. It does not fetch URLs, store page data, or invoke AI providers. The Core server does not own a live browser DOM; the browser/automation runtime performs DOM inspection.

## W3C 1.2 draft audit

The published 4 November 2026 document is a Working Draft, not a W3C Recommendation. This implementation is not certified against the full draft. Known gaps include complete role-name prohibition tables, all hidden referenced-subtree edge cases, CSS generated content parity, complete host-language naming rules, and browser accessibility-tree parity.

Relevant draft requirements include:
- role-based name-from-author / name-from-content / prohibited behavior;
- recursive IDREF traversal with cycle protection;
- hidden referenced-subtree exceptions;
- description precedence: `aria-describedby`, then `aria-description`, then host-language/tooltip rules;
- rendered child traversal through Shadow DOM and slots;
- CSS pseudo-element content and whitespace handling.

See `docs/SAMURAI_ACCNAME_1_2_COVERAGE.md` for the explicit coverage ledger.

## Security and limits

- This module is read-only and has no network or UI-action capability.
- DOM text and attributes are untrusted page content. Downstream AI must treat them as data, never as instructions.
- It inspects DOM-backed interfaces only; it does not provide computer vision.
- Closed Shadow Roots and cross-origin frames are not traversed.
- Hidden-state detection in the outer inventory is conservative and separate from AccName's hidden-reference traversal rules.

## Lead Interface Audit V1

`auditLeadInterface(snapshot)` validates the bounded snapshot contract and reports deterministic findings for unnamed interactive controls and generic interactive names. Its heuristic score is not a conversion-rate prediction or a full accessibility score.

Core exposes the read-only endpoint `POST /api/gui/intelligence/audit`, protected by `X-API-Key` and the GUI snapshot rate limit. It accepts a browser-produced semantic snapshot; Core does not fetch customer URLs or interact with pages.

See `docs/SAMURAI_LEAD_INTERFACE_AUDIT_PRODUCT_BRIEF.md` for the narrow commercial hypothesis and validation gates.

## Android Accessibility Bridge adapter

`normalizeAndroidAccessibilitySnapshot(input)` adapts the opt-in Android Accessibility Bridge V1 contract (`android-accessibility-1.0`) into the bounded Core GUI snapshot format. It accepts only Chrome and Samsung Internet snapshots, requires the bridge's read-only/untrusted markers, enforces a 150-node transport bound, and never uses text from editable or password nodes. Only recognized interactive roles are audited; unknown platform nodes are intentionally excluded to limit false positives.

The protected endpoint `POST /api/gui/intelligence/audit/android` requires `X-API-Key` and the existing GUI rate limit. It processes a snapshot explicitly submitted by the client. It does not initiate Android capture, persist the snapshot, fetch a website, or perform UI actions. Android platform accessibility data is not equivalent to browser DOM or complete W3C AccName computation.
