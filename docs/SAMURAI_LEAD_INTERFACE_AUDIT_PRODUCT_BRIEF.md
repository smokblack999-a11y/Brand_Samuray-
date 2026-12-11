# SAMURAI Lead Interface Audit — Product Brief V1

## Product thesis

Sell a narrow, measurable service to automotive service businesses: inspect their website and lead/order interface, identify controls that customers or automation agents cannot reliably understand, and deliver a prioritized repair report. The initial product is an audit + implementation service, not a generic autonomous browser agent.

The current engine can inspect browser-produced semantic snapshots. V1 adds deterministic checks for:
- interactive controls without accessible names;
- interactive controls with clearly generic labels such as "Click here", "More", or a bare "Button"/"Link". Conventional labels like "Submit" and "Continue" are intentionally not flagged without more form context.

The engine does not infer conversion losses, claim WCAG/W3C conformance, submit forms, inspect payments, or change customer websites.

## Initial customer

Kazakhstan auto-service, detailing, tire, and car-care businesses that receive leads through a website or web form and/or Telegram. Start with one vertical and one city; do not build a broad SaaS before paid validation.

## Offer to test

1. A fixed-scope interface audit of one lead/order journey.
2. A prioritized report with element-level evidence and suggested fixes.
3. Optional implementation of approved fixes.
4. Later: recurring monitoring after website changes.

Sell the outcome as fewer confusing or inaccessible steps and more reliable lead capture. Do not promise a conversion uplift until controlled customer data demonstrates it.

## Commercial hypotheses — not verified market prices

- First 3 pilot audits: free or low-cost only in exchange for access, permission to measure, and a written case-study approval.
- Paid one-off audit hypothesis: 20,000–50,000 KZT.
- Audit + approved fixes hypothesis: 60,000–150,000 KZT.
- Monitoring hypothesis after demonstrated value: 10,000–25,000 KZT/month.

These are test prices, not validated willingness-to-pay or revenue forecasts. No paid APIs or infrastructure are required for the deterministic V1 engine.

## MVP acceptance gates

1. At least 5 real business interfaces audited with written permission.
2. Every finding reproducible from the supplied snapshot and linked to an exact element index.
3. Manual review confirms at least 80% of high-severity findings are genuine defects; false positives are recorded.
4. At least 2 businesses agree to a paid remediation pilot before investing in SaaS packaging.
5. Any claimed conversion improvement is measured against a baseline and a defined observation window.

## Measurement

Track: audited journeys, total interactive controls, unnamed controls, ambiguous controls, manually confirmed defects, false-positive rate, time-to-fix, lead-form completion rate before/after (only where the customer provides reliable analytics), paid pilot conversion, and recurring retention.

## Architecture

Browser/extension/authorized automation runtime -> read-only semantic snapshot -> Core snapshot normalizer -> deterministic Lead Interface Audit -> JSON findings -> human-reviewed report.

The Core server must not fetch arbitrary customer URLs. The browser runtime owns page access. Snapshot text is untrusted data. No page content may override system policy or tool permissions.

## Explicit non-goals for V1

- No autonomous clicks, form submission, payments, or account changes.
- No credential capture or storage.
- No claim of complete WCAG 2.2 or W3C AccName 1.2 conformance.
- No AI provider dependency.
- No dashboard or SaaS billing until paid demand is demonstrated.

## Current implementation status

- CODE EXISTS: read-only semantic DOM inventory and normalized snapshot contract.
- CODE EXISTS: focused WhatSock AccName browser fixtures.
- VERIFIED: 23/23 focused fixtures passed in Chromium and Firefox in GitHub Actions run 48619863195.
- VERIFIED: GUI Intelligence unit tests and the protected audit API integration test passed; the API test confirms requests without `X-API-Key` are rejected and authenticated requests return the expected finding.
- VERIFIED: full Core CI and Core X22 CI passed on final product-code revision `e75e1e952be960fc610a6f91362a34826c5f6dd7` (runs 48654897675 and 48654897677).
- VERIFIED: Android debug APK build passed on the same revision (run 48654897608); this is a CI build result, not a device-installation test.
- VERIFIED: 23/23 focused browser fixtures passed in Chromium and Firefox in run 48654421656. A fresh browser run for the final false-positive refinement is still in progress (run 48654897736).
- BLOCKED for production deployment pending dependency remediation: read-only npm audit reported 2 high-severity findings, `ethers` (direct) and transitive `ws`; the audit metadata indicates a major-version change for the suggested ethers fix. No forced downgrade or dependency mutation was applied.
- NOT IMPLEMENTED: browser collector/extension, customer report UI, authorized live-site pilot, payment, recurring monitoring.

## Android capture integration status

- CODE EXISTS in the separate Android bridge PR #250: on-demand, read-only Chrome/Samsung Internet accessibility-tree capture, in-memory only, with editable/password redaction and bounded traversal.
- CODE EXISTS on branch `feat/samurai-android-audit-adapter-v1-20261211`: strict adapter from `android-accessibility-1.0` to the Core semantic snapshot contract, plus a protected Android audit endpoint.
- CODE EXISTS: Android app now exposes explicit snapshot load, local clear, and a confirmation dialog before POST to `/api/gui/intelligence/audit/android`; it warns that visible UI labels may contain personal data. No background upload or automatic capture is used.
- Transport guard: the integration caps capture at 150 nodes and refuses payloads above 240 KiB; Core's JSON parser limit is 256 KiB. Large/complex pages may therefore require a shorter page or smaller viewport before capture.
- NOT VERIFIED: Android APK build on this integration commit, physical Samsung Galaxy A54 capture quality, role mapping coverage, and live end-to-end submission against a deployed Core.
- Important limitation: Android accessibility nodes are not a browser DOM. Unknown roles are excluded rather than guessed; the resulting audit can miss links and browser-specific controls.
