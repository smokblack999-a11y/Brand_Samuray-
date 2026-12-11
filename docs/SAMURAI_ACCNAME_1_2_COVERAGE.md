# AccName 1.2 implementation coverage — SAMURAI

This file is a coverage ledger, not a conformance claim. The W3C AccName 1.2 document is a Working Draft; this repository does not claim full conformance.

## Implemented or partially addressed

| Area | State | Evidence |
|---|---|---|
| Vendored WhatSock prototype 2.64 | CODE EXISTS | Pinned upstream source blob in accname-adapter.js |
| Open ShadowRoot inventory traversal | CODE EXISTS | composed-tree.js and composed-tree.test.js |
| Assigned slot inventory traversal | CODE EXISTS | composed-tree.test.js |
| ShadowRoot-scoped IDREF lookup adapter | CODE EXISTS | computation-context.js, computation-context.test.js, adapter context test |
| Fallback name/description IDREF lookup scoped to ShadowRoot | CODE EXISTS | gui-intelligence.test.js regression fixtures |
| Core normalized snapshot API | CODE EXISTS | snapshot.js and Core route |
| Selected AccName edge fixtures | VERIFIED IN CHROMIUM + FIREFOX | browser runner: direct hidden reference, two-node IDREF cycle, presentation role prohibition, embedded textbox value; plus ShadowRoot IDREF and slot inventory |

## Not yet verified against W3C 1.2

- Full role/name-from-author/name-from-content/prohibited-role tables; only the `presentation` prohibition has a focused browser fixture.
- Full recursive name/description matrix; selected two-node cycle and directly referenced hidden-node fixtures pass, but nested hidden-subtree and recursive description cases remain unverified.
- CSS generated content (::before, ::after, ::marker) parity.
- SVG and all host-language naming rules; only an embedded textbox-value fixture is covered so far.
- Browser accessibility-tree parity across engines.
- Cross-origin iframe traversal and closed ShadowRoot visibility.
- Complete official W3C test-suite pass.
- Full recursive fallback implementation: the fallback remains deliberately partial and is not a substitute for the WhatSock adapter.

## Security and provenance boundary

- DOM-derived strings and attributes are untrusted page content, not instructions.
- The Core snapshot endpoint sanitizes shape and size; it does not prove that a browser actually observed the submitted DOM.
- A future runtime bridge must attach a per-capture nonce, document/frame identity, capture timestamp, and digest over a canonical snapshot. The receiver must validate bounds and freshness. A digest alone does not authenticate the browser or make page content trustworthy.
- No action execution is included in this stage.

## Required next gates

1. Run focused unit tests and the full Core test suite on the exact PR head.
2. Expand browser fixtures for nested hidden references, self-reference, description recursion/precedence, combobox/listbox/range embedded controls, host-language names, and whitespace.
3. Add CSS generated-content and broader prohibited-role fixtures; compare against official W3C test cases and browser accessibility snapshots.
4. Implement runtime transport only after capture provenance and origin/frame policy are specified.
