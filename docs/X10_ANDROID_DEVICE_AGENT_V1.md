# SAMURAI X10 Android Device Agent V1

## Resource selection
- Android's public AccessibilityService API is the native control substrate. It supports active-window UI inspection, semantic actions and gesture dispatch, subject to explicit user enablement and app/platform limitations. It is not an AI model.
- Google ARTEMIS is the strongest public reference found for reliable Android automation and test methodology. It is Apache-2.0, but SAMURAI does not embed or depend on it; benchmark claims are upstream-reported and must be reproduced independently.
- Open-AutoGLM is useful as a multimodal observe/plan/act reference, but its documented setup relies on a separate vision-model service or a large local GPU model, and a computer/ADB workflow. That does not fit the phone-only, no-paid-service target.
- whisper.cpp is a viable MIT-licensed local ASR backend for a later audio phase; model weights have separate license terms and A54 latency/memory must be measured before choosing a model.
- MediaPipe is Apache-2.0 and a candidate for local perception primitives, but does not replace a general screen-understanding model.
- No upstream agent source was copied into this implementation. The bridge is built against Android SDK APIs.

## Implemented
A native, user-enabled Android accessibility bridge for the SAMURAI X10 runtime:
- AccessibilityService is declared with only the required window/content event types, interactive window access and gesture capability.
- User must explicitly enable SamuraiOS Device Agent in Android Accessibility settings.
- Automation starts disabled; user must explicitly press **ЗАПУСТИТЬ DEVICE AGENT**.
- User must explicitly add each target app's package name to a local allowlist.
- Screen observation is on demand; accessibility events are not persisted and there is no background screen recording.
- Snapshots are bounded to 120 visible nodes and contain role, bounded label, bounds and interaction state.
- Editable/password field contents are redacted. Raw observations are not written to disk or logs.
- Action tokens are random, in-memory, tied to a single snapshot epoch and invalidated by a new observation or emergency stop.
- A click re-resolves the node path from the current active window and checks package, class, label signature, bounds, visibility and enabled state.
- Text entry is restricted to explicitly observed, editable, non-password fields; payloads are bounded to 2,048 characters and never logged or persisted.
- Scroll and swipe actions require a fresh snapshot, a package allowlist match and valid screen bounds.
- Emergency Stop persists a stopped flag and invalidates all pending tokens.
- Unit tests cover package-name validation and gesture boundary/duration checks; CI runs unit tests and builds the debug APK.

## Not implemented
- No connection yet from X10 task dispatcher to the Android bridge; this is a native control substrate, not a completed autonomous agent.
- No microphone capture, speech recognition, OCR/VLM inference, screenshot capture or MediaProjection.
- No arbitrary app access: only explicitly allowlisted packages can receive actions.
- Accessibility cannot inspect every custom-rendered surface. A future screenshot path must use Android's explicit MediaProjection consent flow.

## Verification boundary
GitHub Actions must pass before marking the Android source build as verified. A successful CI build does not replace installation and interaction testing on the Samsung Galaxy A54.
