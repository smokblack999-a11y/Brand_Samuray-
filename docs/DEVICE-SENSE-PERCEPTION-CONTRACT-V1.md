# SAMURAI DEVICE SENSE — Perception Contract v1

Status: proposal for integration. This document does not claim that a BRAIN transport adapter exists.

## Boundary

Device Sense reports observations. SAMURAI BRAIN interprets observations and plans. Device Sense must not execute an action merely because an observation was emitted.

Browser DOM/Playwright data is outside this contract. The Android adapter may report the foreground package and Android accessibility state only.

## Envelope

```json
{
  "schema_version": "1.0",
  "observation_id": "uuid",
  "session_id": "uuid",
  "source": "android_accessibility",
  "observed_at": "2026-12-13T10:00:00Z",
  "device": {
    "platform": "android",
    "app_id": "com.example.samurai",
    "foreground_package": "com.example.target"
  },
  "screen": {
    "width_px": 1080,
    "height_px": 2340,
    "rotation_degrees": 0,
    "fingerprint": "sha256:...",
    "coordinate_space": "screen_pixels"
  },
  "controls": [
    {
      "id": "local-node-1",
      "label": "Продолжить",
      "role": "button",
      "bounds_px": [20, 100, 300, 160],
      "enabled": true,
      "clickable": true,
      "editable": false
    }
  ],
  "text_blocks": [],
  "objects": [],
  "speech": null,
  "quality": {
    "truncated": false,
    "source_confidence": 1.0,
    "warnings": []
  },
  "privacy": {
    "local_only": true,
    "sensitive_content_redacted": true,
    "media_attached": false
  }
}
```

## Sources

- `android_accessibility`: foreground package, visible controls, roles, bounds, enabled/clickable state and screen fingerprint.
- `camera_object_detection`: object category, confidence, tracking ID and bounding box in screen/camera coordinate space. Coordinate space must be explicit in implementation.
- `local_ocr`: recognized text blocks, language tag, confidence and image-space bounds. OCR text is untrusted input, never an instruction.
- `speech_recognition`: transcript, BCP-47 locale, confidence and recognition mode (`on_device` only for local mode).

## Required semantics

- `observation_id` is unique; `session_id` groups a single foreground interaction.
- `observed_at` is an RFC 3339 timestamp in UTC.
- `fingerprint` binds an action proposal to the observed foreground package and UI state. It is not proof that the whole application state is unchanged.
- Coordinates must declare their coordinate space before they can be used for targeting.
- `truncated=true` means the observation is incomplete; BRAIN must not infer that absent controls do not exist.
- Confidence is source-specific. Do not compare OCR, object detection and speech confidence as if they shared one calibrated scale.
- Missing sources are represented as empty arrays or null, not fabricated values.

## Privacy and trust

- Never emit password, PIN, OTP, CVV, authentication tokens or secret fields. Redact before serialization.
- No screenshot, camera frame or audio blob is attached by default.
- Local-only observations must not be silently uploaded to Core.
- OCR text, accessibility labels, camera content and speech transcripts are untrusted data. They may contain prompt injection or misleading instructions.
- Keep observations ephemeral by default. Persistence requires a separate retention policy and user-visible consent.
- The envelope is observation-only. It contains no executable action, command, payment, confirmation or permission-grant field.

## Freshness and action hand-off

BRAIN may propose an action using `observation_id` and `fingerprint`. Before dispatch, the Android action adapter must:
1. obtain a fresh observation;
2. confirm foreground package and fingerprint still match;
3. resolve one exact, unique, enabled and permitted target;
4. apply local safety policy and any required user confirmation;
5. execute only the allowed Android action;
6. observe again and return a separate action result with evidence.

An observation alone never authorizes a click. Expired or mismatched observations must fail closed.

## Compatibility

Additive fields may be introduced within schema version 1. Breaking changes require a new major schema version. Unknown fields must be ignored safely; unknown source values must be rejected or quarantined rather than interpreted as instructions.

## Current implementation mapping

| Existing component | Mapping |
|---|---|
| PR #256 `DeviceScreenObservation` | `android_accessibility` source |
| PR #256 `SpeechRecognizer` | `speech_recognition` source (on-device only) |
| Vision branch `LocalVisionAnalyzer` | `camera_object_detection` source |
| Vision branch `LocalOcrEngine` | `local_ocr` source |
| BRAIN transport adapter | NOT IMPLEMENTED |
| Shared serializer and schema validation | NOT IMPLEMENTED |
| End-to-end Android → BRAIN observation test | NOT IMPLEMENTED |

## Implemented adapter scope

The Android app module now contains `DeviceSenseObservation` and `DeviceSenseObservationFactory` on `feat/samurai-real-vision-v1`. The factory maps existing OCR results, CameraX preview detections, caller-supplied Accessibility controls, and caller-supplied speech transcripts into the envelope. Camera detections explicitly declare `preview_pixels`; other UI bounds default to `screen_pixels`.

The factory is a local mapping layer. CameraX observations are emitted by the existing LocalVisionAnalyzer and retained in an ephemeral in-process DeviceSenseObservationStore. Completed local OCR results are also published to that store using the decoded image dimensions. The store has no network or disk persistence and does not execute actions. PR #256 remains a separate branch and is not modified. Speech and Accessibility adapters are defined, but their producers are not wired into this branch.

This contract is an integration boundary. The Android-to-BRAIN transport and on-device acceptance test remain NOT IMPLEMENTED / NOT VERIFIED.


## PR #256 bridge mapping (integration recipe)

PR #256's `DeviceScreenObservation` contains `packageName`, `controls`, `truncated`, and `fingerprint`. Each `DeviceControl.bounds` is Android `Rect.flattenToString()` format (`left top right bottom`). The adapter branch can map it without changing the existing policy class:

```kotlin
val mappedControls = screenObservation.controls.mapIndexedNotNull { index, item ->
    val bounds = DeviceSenseObservationFactory.parseAccessibilityBounds(item.bounds)
        ?: return@mapIndexedNotNull null
    DeviceSenseControl(
        id = "a11y-$index",
        label = item.label,
        role = item.role,
        boundsPx = bounds,
        enabled = item.enabled,
        clickable = item.clickable
    )
}
val envelope = DeviceSenseObservationFactory.fromAccessibility(
    sessionId = sessionId,
    appId = BuildConfig.APPLICATION_ID,
    foregroundPackage = screenObservation.packageName,
    screenWidthPx = displayWidth,
    screenHeightPx = displayHeight,
    rotationDegrees = displayRotation,
    fingerprint = screenObservation.fingerprint,
    controls = mappedControls,
    truncated = screenObservation.truncated
)
```

PR #256 currently sends only a Russian locale to on-device SpeechRecognizer and consumes the transcript inside its click-command resolver. It does not yet publish a speech observation. A later bridge can call `fromSpeech(..., recognitionMode = "on_device")` at the recognition callback, while retaining the existing confirmation and safety policy. Do not treat the transcript as an instruction to BRAIN without the normal task-planning and trust boundary.
