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

## Core API snapshot endpoint\n\n`POST /api/gui/intelligence/snapshot` accepts a browser-produced normalized snapshot. It requires `X-API-Key`, is rate-limited to 20 requests per minute, and is bounded to 500 elements. It returns a sanitized structure and marks page-derived text as untrusted. It does not fetch URLs, store page data, or invoke AI providers. The Core server does not own a live browser DOM; the browser/automation runtime performs DOM inspection.\n\n## W3C 1.2 draft audit

The published 4 November 2026 document is a Working Draft, not a W3C Recommendation. This implementation is not certified against the full draft. Known gaps in the vendored prototype include explicit traversal of attached Shadow DOM roots and assigned slot nodes. The GUI analyzer also does not yet provide full role-name prohibition tables, generated CSS content parity, or full browser accessibility-tree parity.

Relevant draft requirements include:
- role-based name-from-author / name-from-content / prohibited behavior;
- recursive IDREF traversal with cycle protection;
- hidden referenced-subtree exceptions;
- description precedence: `aria-describedby`, then `aria-description`, then host-language/tooltip rules;
- rendered child traversal through Shadow DOM and slots;
- CSS pseudo-element content and whitespace handling.

## Security and limits

- This module is read-only and has no network or UI-action capability.
- DOM text and attributes are untrusted page content. Downstream AI must treat them as data, never as instructions.
- It inspects DOM-backed interfaces only; it does not provide computer vision.
- Shadow DOM and cross-frame traversal are not automatic in this version.
- Hidden-state detection in the outer inventory is conservative and separate from AccName's hidden-reference traversal rules.


See [W3C AccName 1.2 implementation audit](./ACCNAME-1.2-COMPLIANCE.md) for the pinned draft baseline, implementation gaps, and required conformance tests.
