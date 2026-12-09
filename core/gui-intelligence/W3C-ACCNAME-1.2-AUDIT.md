# W3C AccName 1.2 implementation audit

Audit target: W3C Accessible Name and Description Computation 1.2, published Working Draft dated 4 November 2026.
Status: Working Draft, not a Recommendation. This repository does not claim full conformance.

| Draft requirement / area | Current implementation | Status |
|---|---|---|
| Name from author / content / prohibited roles | Delegated to WhatSock prototype 2.64; no complete role-table conformance proof | PARTIAL |
| aria-labelledby ordered IDREF recursion | Prototype contains recursive reference handling; focused local tests cover basic IDREF precedence, not full recursive cases | PARTIAL |
| Cycles / repeated-node protection | Prototype contains traversal protection; dedicated W3C-derived cycle fixtures still required | CODE EXISTS; NOT FULLY VERIFIED |
| Hidden referenced subtree exceptions | Prototype includes hidden/labelled-by handling; all 1.2 edge cases are not verified | PARTIAL |
| aria-describedby description recursion | Prototype computes descriptions; fallback resolves IDREFs in order; complete precedence and recursion still need conformance tests | PARTIAL |
| aria-description | Prototype and fallback include aria-description; fallback precedence tests exist | CODE EXISTS; PARTIAL |
| Host-language labels / alt / title | Prototype implements host-language text alternatives; full host-language matrix not verified | PARTIAL |
| CSS ::before / ::after / ::marker | Prototype has pseudo-element text hooks; behavior depends on browser style APIs | PARTIAL; BROWSER TESTS REQUIRED |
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
