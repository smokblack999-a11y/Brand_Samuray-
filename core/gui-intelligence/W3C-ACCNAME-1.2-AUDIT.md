# W3C AccName 1.2 implementation audit

Audit target: W3C Accessible Name and Description Computation 1.2, published Working Draft dated 4 November 2026.
Status: Working Draft, not a Recommendation. This repository does not claim full conformance.

| Draft requirement / area | Current implementation | Status |
|---|---|---|
| Name from author / content / prohibited roles | Delegated to WhatSock prototype 2.64; presentation-role prohibition has Chromium/Firefox fixture; complete role-table proof absent | PARTIAL; ONE ROLE BROWSER-TESTED |
| aria-labelledby ordered IDREF recursion | Prototype contains recursive reference handling; ordered IDREF and cycle fixtures pass in Chromium/Firefox | PARTIAL; SELECTED CASES BROWSER-TESTED |
| Cycles / repeated-node protection | Two-node cyclic IDREF fixture terminates and preserves reachable label text in Chromium/Firefox | CODE EXISTS; SELECTED CYCLE CASE BROWSER-TESTED |
| Hidden referenced subtree exceptions | Directly referenced hidden label fixture passes in Chromium/Firefox; nested hidden-subtree exceptions remain unverified | PARTIAL; BASIC CASE BROWSER-TESTED |
| aria-describedby description recursion | ShadowRoot-scoped description lookup is browser-tested; recursive description and full precedence matrix remain unverified | PARTIAL |
| aria-description | Prototype and fallback include aria-description; fallback precedence tests exist | CODE EXISTS; PARTIAL |
| Host-language labels / alt / title | Prototype implements host-language text alternatives; full host-language matrix not verified | PARTIAL |
| CSS ::before / ::after / ::marker | Prototype has pseudo-element text hooks; behavior depends on browser style APIs | PARTIAL; BROWSER TESTS REQUIRED |
| Embedded controls | Embedded textbox value in a referenced label fixture passes in Chromium/Firefox; combobox/listbox/range cases remain unverified | PARTIAL; ONE CONTROL TYPE BROWSER-TESTED |
| Open ShadowRoot inventory | Composed-tree layer traverses open Shadow Roots | CODE EXISTS; UNIT TESTED |
| Assigned slot inventory | Composed-tree layer traverses assigned slot elements | CODE EXISTS; UNIT TESTED |
| ShadowRoot-scoped IDREF lookup | Adapter supplies a tree-scope context; fallback name/description IDREF lookup also uses that context | CODE EXISTS; UNIT TESTED |
| Closed Shadow Roots | Not accessible through ordinary page DOM APIs | NOT IMPLEMENTED / PLATFORM LIMIT |
| content-visibility:hidden | No complete explicit handling verified | NOT IMPLEMENTED / UNVERIFIED |
| Cross-frame traversal | Not provided by GUI inventory | NOT IMPLEMENTED |
| Accessibility tree parity | DOM algorithm only; not browser platform accessibility tree | NOT IMPLEMENTED |

## Required next verification

1. Run the full Core test suite on the exact final PR head.
2. Add W3C-derived fixtures for self-reference/cycles, hidden referenced nodes, prohibited roles, host-language names, and whitespace.
3. Run browser-backed tests in Chromium and Firefox, including real Shadow DOM and slots.
4. Compare results against official W3C test cases and browser accessibility snapshots.
5. Do not label the module W3C 1.2 conformant until the applicable test suite passes.

## Design boundary

The Core server is Node.js and does not own a live browser DOM. DOM computation belongs in a browser/automation runtime. The Core API accepts a bounded, normalized snapshot from that runtime; it must not pretend to recompute browser DOM semantics from arbitrary HTML or fetch arbitrary user URLs (SSRF risk).
