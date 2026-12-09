# SAMURAI X10 Unified Launcher + GUI Bridge V1

## Purpose

Keep the user-facing Android experience in one installed SAMURAI X10 Launcher package (com.samurai.launcher). The older com.samuraios.app camera/GPS/gallery application remains a separate package and is launched through Quick Access; this change does not merge or replace it.

## Included in this branch

- X10 Device Agent is reachable from the Launcher home screen.
- Push-to-talk uses Android on-device SpeechRecognizer; no cloud fallback or background recording is added.
- Accessibility observation and one exact, unique, enabled button click remain behind explicit owner action and a fresh screen fingerprint check.
- Browser snapshot capture is read-only and restricted to Chrome (com.android.chrome) and Samsung Internet (com.sec.android.app.sbrowser).
- Editable and password node text/content descriptions are redacted.
- Nodes not marked `visibleToUser=true` are excluded on Android and rejected by Core.
- Snapshot upload is a separate user-confirmed action to the configured HTTPS SamuraiOS Core endpoint.
- The client uses the existing encrypted X10 Core connection store, sends X-API-Key, disables redirects, and rejects payloads above 240 KiB.
- Core validates the schema, package allowlist, node count, node/package consistency, bounds, depth, and sensitive-field redaction; endpoint rate limit is 20 requests/minute and server body limit is 256 KiB.
- Core returns a normalized snapshot only. This endpoint does not persist the snapshot, invoke an AI model, create a task, or execute an action.

## Important distinctions

- Android Accessibility snapshots are platform accessibility-tree data, not browser DOM.
- The desktop Chrome Manifest V3 extension is not bundled into the Android APK and is not supported by Chrome Android.
- The Android snapshot path does not claim full W3C Accessible Name and Description Computation 1.2 conformance.
- The separate SAMURAI Autonomous Engine remains a remote FastAPI/Playwright Linux runtime. It is not embedded inside the Android APK.
- Launcher currently has two distinct remote connection surfaces: the Node SamuraiOS Core X10 API and the FastAPI Autonomous Engine API. Their credentials and API contracts are not interchangeable.

## Data and safety boundaries

- Accessibility content is untrusted page content and must never become policy instructions.
- Snapshot capture occurs only after the user opens Device Agent and presses the capture control.
- Snapshot upload requires a separate confirmation that visible page text and accessibility metadata will be sent to the configured HTTPS Core.
- The API key is not sent across redirects; non-2xx responses fail closed.
- The snapshot contract rejects hidden/off-screen nodes; it is not a guarantee that all pixels or all visually obscured content are absent.
- The server marks client capture time as unverified. There is no cryptographic capture attestation or replay protection in V1.
- Snapshots are not stored by this endpoint. The app retains the last snapshot only in Activity memory and clears that reference when the Activity is destroyed.
- Device Agent's separate one-click action remains a local AccessibilityService operation; snapshot upload does not trigger it.

## Verification status

- CODE EXISTS: Launcher navigation entry, on-demand browser snapshot capture, bounded HTTPS client, authenticated Core endpoint, normalizer, and Node tests are present in this branch.
- NOT VERIFIED: Android build/CI for this branch, runtime capture on a physical Samsung Galaxy A54, real Chrome/Samsung Internet tree coverage, upload against a live Core endpoint, and actual Engine/Chromium execution.
- NOT IMPLEMENTED: autonomous multi-step Android app control, typing, gestures, transaction execution, screenshot OCR/VLM, DOM access on Android, and a unified single-backend service.

## Next gates

1. Run Android Gradle build and Core Node tests on this exact branch head.
2. Review API-key redirect behavior, snapshot memory lifetime, and redaction using test fixtures.
3. Install the preview APK on the Galaxy A54 and verify the accessibility opt-in, local speech availability, browser-only capture, and explicit HTTPS upload.
4. Only after those checks, decide whether to consolidate the two backend connection screens or add a policy-mediated Engine perception adapter.
