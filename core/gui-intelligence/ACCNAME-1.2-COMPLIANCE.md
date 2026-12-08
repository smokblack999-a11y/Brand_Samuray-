# W3C AccName 1.2 implementation audit

Audit baseline: W3C Accessible Name and Description Computation 1.2, Working Draft published 4 November 2026.

- Latest published document: https://www.w3.org/TR/accname-1.2/
- Pinned audit baseline: https://www.w3.org/TR/2026/WD-accname-1.2-20261104/
- Status: Working Draft. It is not a W3C Recommendation and can change.

## Current implementation

SAMURAI GUI Intelligence uses the WhatSock AccName Computation Prototype 2.64 as a vendored computation provider when a DOM document is available. The upstream source is pinned to Git blob `4eb5edaf2d29033ce897f81ea5cb44c857897704` and retains its MIT license header. The adapter exposes `name`, `desc`, errors, upstream version, and source provenance.

This is a prototype dependency, not a certification claim. The GUI analyzer reports computation failures and can fall back to its limited local heuristic. The fallback is not AccName-conformant.

## Draft requirements mapped to the current build

| W3C 1.2 area | Current status | Notes |
|---|---|---|
| Role nameFrom author / contents / prohibited | PARTIAL / NOT VERIFIED | Prototype computes roles, but the current branch has no complete WAI-ARIA 1.2 role metadata conformance suite. |
| Recursive aria-labelledby IDREF traversal | CODE EXISTS / NOT VERIFIED | Prototype has recursion and duplicate-reference tracking. Needs focused cycle and order tests against 1.2 examples. |
| Hidden referenced subtree exceptions | CODE EXISTS / NOT VERIFIED | Prototype includes hidden-node handling; regression tests against the 1.2 hidden traversal examples are still needed. |
| Embedded controls in labels | NOT VERIFIED | Must add tests for textbox values, selected options and range values. |
| Description precedence | CODE EXISTS / NOT VERIFIED | Prototype returns name and description. Add tests for aria-describedby, aria-description, host-language and title precedence. |
| Shadow root rendered children | NOT VERIFIED | Explicit traversal of attached shadow roots is not proven. |
| Slot assigned nodes | NOT VERIFIED | Explicit assigned-node traversal is not proven. |
| CSS ::marker / ::before / ::after | CODE EXISTS / NOT VERIFIED | Prototype has CSS generated-content handling; exact parity with the 4 November draft is not verified. |
| Cross-frame browsing contexts | NOT IMPLEMENTED | Must be handled by the browser capture layer with same-origin and permission boundaries. |

## Required conformance tests before claiming 1.2 support

1. Role prohibits naming at the root.
2. Role name-from-content and name-from-author behavior.
3. Multiple IDREF order, invalid IDREFs, self-reference and cycles.
4. Hidden referenced subtree versus hidden descendant not directly referenced.
5. Embedded textbox, combobox/listbox and range controls.
6. Description precedence, including empty first-applicable descriptions.
7. Shadow DOM and slot assigned nodes.
8. CSS generated content ordering and whitespace.
9. HTML-AAM host-language naming behavior.
10. Differential tests against browser accessibility APIs where available.

## Security and product boundaries

- DOM page content is untrusted input, never instructions.
- No automatic clicks, form submission, credential reads, or navigation.
- The Core snapshot endpoint accepts only bounded normalized data; it does not fetch user-supplied URLs or execute page scripts.
- A DOM semantic map is not computer vision and cannot infer visual-only controls absent from the DOM.
