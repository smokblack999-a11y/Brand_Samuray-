# W3C AccName 1.2 implementation audit

Audit target: W3C Accessible Name and Description Computation 1.2, published Working Draft dated 4 November 2026.
Status: draft specification; not a Recommendation. The W3C page identifies the 1.1 document as the latest Recommendation.

| Draft requirement / area | Current implementation | Status |
|---|---|---|
| Name from author / content / prohibited roles | Delegated to WhatSock prototype 2.64; no explicit full role-table conformance proof | PARTIAL |
| aria-labelledby ordered IDREF recursion | Prototype contains recursive reference handling; no full conformance suite run | PARTIAL |
| Cycles / repeated-node protection | Prototype tracks traversed nodes | CODE EXISTS; TEST NOT RUN |
| Hidden referenced subtree exceptions | Prototype includes hidden/labelled-by handling; full 1.2 scenarios not verified | PARTIAL |
| aria-describedby description recursion | Prototype includes described-by traversal; precedence scenarios not fully verified | PARTIAL |
| aria-description | Source contains aria-description handling | CODE EXISTS; TEST NOT RUN |
| Host-language labels / alt / title | Prototype implements host-language text alternatives | PARTIAL |
| CSS ::before / ::after / ::marker | Prototype has pseudo-element text hooks | PARTIAL; browser-dependent |
| Shadow root child traversal | No explicit shadowRoot traversal in vendored source | NOT IMPLEMENTED |
| Slot assigned-node traversal | No explicit assignedNodes traversal in vendored source | NOT IMPLEMENTED |
| content-visibility:hidden | No explicit handling found in vendored source | NOT IMPLEMENTED / UNVERIFIED |
| Cross-frame traversal | Not provided by GUI inventory | NOT IMPLEMENTED |
| Accessibility tree parity | DOM algorithm only; not browser platform accessibility tree | NOT IMPLEMENTED |

## Required next verification

1. Run `node --test` from `core/` in CI or a local checkout.
2. Add browser-backed fixtures for hidden referenced labels, cyclic IDREFs, prohibited roles, description precedence, Shadow DOM and slots.
3. Compare outputs against W3C AccName test cases and browser accessibility snapshots.
4. Do not label the module W3C 1.2 conformant until the applicable test suite passes.

## Design boundary

The Core server is Node.js and does not own a live browser DOM. The DOM computation belongs in a browser/automation runtime. A future Core API should accept a bounded, normalized snapshot produced by that runtime; it must not pretend to recompute browser DOM semantics from arbitrary HTML or fetch arbitrary user URLs (SSRF risk).
