# SAMURAI AccName browser fixtures

## Purpose

This page exercises the vendored WhatSock AccName prototype in a real browser DOM. It is a focused regression harness for accessible names and descriptions, especially hidden `aria-labelledby` references.

The fixture cases are adapted from the upstream repository's `test.js` regression coverage (cases 1–15) and extended with basic name/description checks. Upstream source: https://github.com/WhatSock/w3c-alternative-text-computation/blob/master/test.js

## Run

From the `core/` directory:

```sh
npx playwright test --config=gui-intelligence/fixtures/playwright.config.cjs
```

The Playwright configuration runs the fixture in Chromium and Firefox. The browser test loads `name-description-browser-tests.html`, which loads the vendored prototype at `../vendor/accname-prototype.js` and renders individual PASS/FAIL results.

You can also open `name-description-browser-tests.html` directly in a browser, but the Playwright run is the reproducible automated path.

## Latest recorded CI result

- GitHub Actions workflow: `SAMURAI AccName browser fixtures`
- Run: https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/48632765401
- Tested commit: `9b95deea8ea0154ea1a7341190c39f46639c977c`
- Environment: Ubuntu 24.04.5, Node.js 22.23.5, Playwright 1.56.1
- Chromium: 141.0.7390.37 — **23/23 assertions passed**
- Firefox: 142.0.1 — **23/23 assertions passed**
- GUI Intelligence Node unit tests: **11/11 passed**
- CI browser result: **2 browser tests passed**
- CI includes both the Node unit tests and Chromium/Firefox browser fixtures.

This verifies only the 23 focused fixtures against the vendored WhatSock 2.64 prototype in the browser versions above. It is not a general conformance result.

## Scope and limits

- 23 focused browser assertions are currently defined.
- These are not the complete upstream `docs/Name and Description Tests` directory.
- These are not the complete W3C AccName 1.2 testable statements.
- A passing result is evidence only for these fixtures, the tested browser versions, and the vendored prototype version.
- This harness does not test the SAMURAI Android AccessibilityService bridge, closed Shadow Roots, cross-origin frames, or native platform accessibility trees.
- Do not claim W3C AccName 1.2 conformance from this test page.

## Next validation steps

1. Compare the focused cases with the official W3C AccName test suite.
2. Add additional testable statements, retaining source references and expected outcomes.
3. Run the same cases against the SAMURAI integration layer, not only the vendored prototype.
4. Test Android accessibility output independently before claiming mobile support.
