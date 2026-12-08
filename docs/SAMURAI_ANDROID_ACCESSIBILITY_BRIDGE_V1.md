# SAMURAI Android Accessibility Bridge V1

## Scope

The debug build uses the separate package ID `com.samuraios.app.debug` so it can be installed alongside the existing `com.samuraios.app` build without replacing it. The release application ID remains unchanged.

This is an on-demand, read-only Android accessibility-tree capture path for Chrome and Samsung Internet. It is not a DOM bridge and does not provide full W3C AccName 1.2 computation. Android exposes platform accessibility nodes; browser internals, DOM attributes, closed Shadow Roots, and cross-origin frame details are not guaranteed to be available.

## User consent and activation

- The service is disabled until the device owner manually enables it in Android Accessibility settings.
- The service is restricted by its metadata to Chrome (com.android.chrome) and Samsung Internet (com.sec.android.app.sbrowser).
- The service ignores incoming accessibility events and does not retain event payloads. It requests the system accessibility shortcut and captures only in its explicit callback.
- A snapshot is requested only when the user invokes the Android system accessibility button while Chrome or Samsung Internet is the active window. The user then returns to SamuraiOS and loads the last in-memory snapshot.
- No gestures, clicks, text entry, navigation, or other actions are implemented.

## Data handling

- Captured node metadata and visible text are returned to the activity in memory only.
- Editable and password nodes have their text and content description redacted.
- Snapshot traversal is capped at 500 nodes and depth 24; individual strings and IDs are length-bounded.
- The snapshot is not written to disk, uploaded, sent to Core, or passed to AI.
- The user can clear the in-memory snapshot by pressing the clear control in SamuraiOS.
- Page/application text is untrusted data and must never be treated as instructions.

## Output contract

- schemaVersion: android-accessibility-1.0
- source: samurai-android-accessibility-service
- readOnly: true
- untrustedUiContent: true
- capturedAt: epoch milliseconds
- packageName, nodeCount, truncated, nodes[]

Node records contain className, a coarse inferred role, packageName, viewId, text, contentDescription, redaction flags, interaction-state flags, depth, and screen bounds. Role inference is heuristic and must not be represented as a browser-computed ARIA role.


The system accessibility button is optional on Android device implementations. The app checks whether it is available and reports a blocked state if it is not; no alternate capture mechanism is implemented in V1.

## Known limitations

- This is a platform accessibility snapshot, not a browser DOM snapshot.
- The service can only inspect nodes exposed by the active window and platform accessibility provider.
- Browser-specific node exposure differs by browser and page.
- Secure windows and applications may suppress accessibility content.
- No cross-browser or physical Samsung Galaxy A54 test has been run yet.
- No Core transport, evidence signature, Dual AI, Kill Critic, or Action Gateway integration is included.

## Acceptance gates

1. Android APK workflow succeeds on the exact PR head.
2. Configure the system accessibility button for SamuraiOS, invoke it while a browser is foreground, and verify only that browser window is captured.
3. Manually enable the service on the Samsung Galaxy A54 and verify Chrome and Samsung Internet capture.
4. Verify password/editable redaction and no background capture.
5. Verify no disk writes and no network requests from the capture path.
6. Only then design a separate authenticated transport into Core.

## Explicit Core transport

The Android app includes a separate "send snapshot" control. It is disabled unless a snapshot has been loaded and the user has configured the Core HTTPS URL and API key. Pressing the control opens a confirmation dialog before transmission.

Core accepts the payload at POST /api/gui/intelligence/android-snapshot with X-API-Key authentication and a 20-per-minute rate limit. The endpoint validates the schema, allowed browser package, node count, per-node package consistency, geometry, and sensitive-field redaction invariant. It returns a normalized snapshot but does not persist it or invoke AI.

The Android client blocks payloads above 240 KB before sending. The Core JSON parser has a 256 KB request-body limit. A snapshot near the 500-node ceiling may exceed that transport limit and be rejected with HTTP 413. Client timestamps are explicitly marked unverified; this is not cryptographic provenance or replay protection. All received page text remains untrusted.
