# SAMURAI Android Device Agent — v1

## Scope

This branch adds an Android AccessibilityService adapter to SamuraiOS. The device owner must explicitly enable the service in Android Accessibility settings.

- Reads the active window's accessibility tree, up to 100 nodes and depth 12.
- Omits text and content descriptions from editable and password nodes.
- Sends observations only when the owner enables the observation switch.
- Polls for commands only when the owner enables command execution.
- Stores the Engine URL, device token, device ID and toggles as one AES-GCM encrypted blob. The AES-256 key is generated and retained by Android Keystore.
- Requires HTTPS and disables HTTP redirects.
- No screenshot, microphone stream, shell, arbitrary code execution or raw coordinate tapping is implemented.

## Configure

1. Deploy the Engine over HTTPS.
2. Set SAMURAI_DEVICE_AGENT_TOKEN to a random secret with at least 24 characters in the Engine environment.
3. Build and install the SamuraiOS APK from this branch.
4. Open SamuraiOS → НАСТРОИТЬ SAMURAI DEVICE AGENT.
5. Enter the HTTPS Engine base URL and the device-agent token. Copy the displayed Device ID for command targeting.
6. Enable screen observation and/or approved-command execution.
7. Open Android Accessibility settings and enable SAMURAI Device Agent.

The Android app does not embed an Engine token in BuildConfig or the APK. The device-agent token is separate from the main SAMURAI_API_TOKEN.

## Command lifecycle

An operator creates a command through the Engine admin API. The command starts in pending_approval. An operator must explicitly approve it before the device can claim it. The device reports its result to the Engine.

Supported actions:
- tap_text: exact unique visible text; fails closed if missing or ambiguous.
- tap_view_id: exact unique Android resource ID.
- set_text: exact resource ID of a visible, non-password editable field; verifies exact read-back when available.
- scroll_forward / scroll_backward.
- global_back.

Critical labels are locally blocked even if the command has been approved. Tap, scroll and Back are reported as dispatched_unverified; the next observation must be used to establish the resulting state. Commands are not automatically replayed after a crash or network interruption.

## Verification boundary

CI APK compilation proves that the project compiles. It does not prove that the AccessibilityService is enabled on a physical device, that every third-party app exposes its UI tree, or that a command works on a particular launcher. Those require real-device validation.
