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
