# SAMURAI AccName browser fixtures

## Purpose

This page exercises the vendored WhatSock AccName prototype in a real browser DOM. It is a focused regression harness for accessible names and descriptions, especially hidden aria-labelledby references.

The fixture cases are adapted from the upstream repository's test.js regression coverage (cases 1–15) and extended with basic name/description checks. Upstream source: https://github.com/WhatSock/w3c-alternative-text-computation/blob/master/test.js

## Run

Open name-description-browser-tests.html in Chromium or Firefox from this directory, or serve the repository root over HTTP and open:

/core/gui-intelligence/fixtures/name-description-browser-tests.html

The page loads the vendored prototype at ../vendor/accname-prototype.js and renders PASS/FAIL results. Run it separately in each browser and retain the displayed totals and browser/version information in the audit record.

## Scope and limits

- 23 focused browser assertions are currently defined.
- These are not the complete upstream docs/Name and Description Tests directory.
- These are not the complete W3C testable statements.
- A passing result is evidence only for these fixtures, the tested browser version, and the vendored prototype version.
- No browser execution result is recorded by this commit. The fixture source was committed and read back from GitHub; execution remains NOT VERIFIED.
- This harness does not test the SAMURAI Android AccessibilityService bridge, closed Shadow Roots, cross-origin frames, or native platform accessibility trees.
- Do not claim W3C AccName 1.2 conformance from this test page.

## Expected workflow

1. Run in current Chromium and Firefox.
2. Record browser versions and all assertion outcomes.
3. Investigate any failures before changing algorithm behavior.
4. Add minimized regression cases to the Node test suite where a DOM test environment is available.
5. Compare relevant cases with the official W3C test suite before making a conformance claim.