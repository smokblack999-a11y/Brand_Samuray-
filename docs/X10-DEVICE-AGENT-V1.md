# SAMURAI X10 Android Device Agent V1

## Purpose

A first device-side perception and action slice for the existing X10 launcher branch.

## Included in this branch

- Push-to-talk only; no wake word, background microphone, continuous capture, or audio persistence.
- Android SpeechRecognizer.createOnDeviceSpeechRecognizer only. If Android does not report an on-device recognizer, the feature stops; it does not silently use a cloud recognizer.
- Runtime microphone permission is requested only after the user presses Push to Talk.
- Screen observation is on-demand and uses the active application Accessibility tree, not screenshots or OCR.
- An opt-in floating control panel uses Android TYPE_ACCESSIBILITY_OVERLAY so the owner can switch to another app while the accessibility service inspects that app's interactive window.
- The accessibility service has no event-processing loop and does not store or transmit screen text.
- One action type: ACTION_CLICK against one enabled, visible, clickable control with an exact, unique accessible label from a fresh tree.
- A separate user confirmation is required for each click.
- The click confirmation is bound to the app package and a SHA-256 fingerprint of the observed control labels, roles, enabled states, and bounds; if the foreground app or visible UI changes, the click is blocked.
- Ambiguous targets, oversized trees, stale targets, sensitive text, and high-risk labels fail closed.
- Password/editable input nodes are excluded from observation.

## Current limitations

- Android on-device Russian speech availability and accuracy are device/provider dependent and still require physical Galaxy A54 testing.
- Kazakh speech recognition is not enabled in this V1.
- Accessibility observations are structured UI labels and bounds; no pixel screenshot OCR or VLM is included.
- No autonomous multi-step task planner is connected to Android actions yet.
- No text entry, swipe, gesture, navigation, notification reading, payment, send, delete, installation, or permission-grant actions.
- Android settings must be used by the owner to explicitly enable this Accessibility Service.
- The owner must separately grant microphone permission before launching the floating voice panel.

## Verification boundary

Passing Gradle tests/build proves compilation and policy-unit behavior only. It does not prove the physical microphone, local ASR language pack, Samsung accessibility tree coverage, or successful action dispatch on a real A54. Those require device acceptance testing.

## Safe Mission Loop (V1.1)

- The owner may speak or enter a route of 1–3 exact accessible button labels, separated by `|` or newlines (voice grammar: “Самурай, выполни маршрут: Settings | Display”). The owner must explicitly confirm the route.
- After confirmation, a five-second switch window lets the owner foreground the target app.
- The mission is limited to one external app package; it will not execute against the SAMURAI launcher itself. Voice-started missions are additionally bound to the package and screen fingerprint observed when the route was confirmed.
- Before each click, the agent rescans the active Accessibility tree, rejects truncated trees, requires one exact enabled match, and applies the high-risk/sensitive-target blocklist.
- After each dispatched click, it waits 900 ms and rescans. It advances only when the same app remains foregrounded and the accessible-control fingerprint changes.
- Missing/ambiguous targets, no visible change, app switches, service disconnects, and user stop all halt the mission. No action is retried.
- Maximum three clicks per mission. No typing, gestures, coordinates, payments, messaging, deletion, publishing, installation, or permission granting.
- This is a deterministic label-route executor, not yet a visual-language-model planner. It does not use screenshots/OCR and has not been physically verified on a device.
