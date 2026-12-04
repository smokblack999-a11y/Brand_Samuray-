# SAMURAI X10 Launcher

Native Android HOME launcher module. Current design direction: **deep graphite / dark grey / toxic orange**.

## Implemented in this branch
- Optional Android HOME / DEFAULT / LAUNCHER entry point; the user chooses it in Android settings.
- Scoped app discovery, app search, local persistent favorites and safe system shortcuts.
- Local clock/date and offline-first operation.
- **Theme Studio:** editable HEX colors for background, surfaces, raised panels, accent, deep accent, text and muted text.
- Saved corner-radius preference and Russian / Kazakh / English labels for the primary launcher shell.
- Gallery image selection via Android Storage Access Framework for wallpaper and a shared command-button skin.
- Theme values and image URI permissions are stored locally; no account or cloud sync is required.
- The existing launcher app-discovery and favorite behavior remains the base; theme changes are applied when returning from Theme Studio.

## Explicit limitations
- Localization currently covers the primary launcher shell; full translation of every diagnostic string and Theme Studio label is not complete.
- One selected image is used as the wallpaper and one shared image skin for command tiles; per-button independent image assignment is not implemented yet.
- Theme export/import, live color preview while editing, widgets, gesture engine and per-icon theming are not implemented.
- The engine API contract is documented in `docs/SAMURAI-ENGINE-INTEGRATION.md`; the Android API client, secure token storage and live task console are not implemented in this branch.
- No control of Android security permissions, cellular network, VPN or system kill switch.
- No production signing or Play Store publishing.
- Physical Samsung Galaxy A54 acceptance remains separate from emulator/CI testing.

## Build
From `android/`:
```bash
./gradlew :samurai-launcher:testDebugUnitTest :samurai-launcher:assembleDebug
```

The launcher does not silently replace the current Home app. Restore the previous launcher from Android Settings if needed.
