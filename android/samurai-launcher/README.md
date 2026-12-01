# SAMURAI X10 Launcher

Native Android HOME launcher module. Visual direction: black/crimson tactical minimalism.

## Implemented
- HOME / DEFAULT / LAUNCHER entry point; user chooses it in Android Home settings.
- Scoped discovery of launchable activities through a MAIN/LAUNCHER package-visibility query.
- Local app drawer with search and launch.
- Persistent favorites: tap to launch, long-press to pin/unpin.
- Command Deck shortcuts for Telegram, camera, SAMURAI OS (when installed), and Android Settings.
- Local clock/date display.
- The launcher module declares no network permission, analytics, telemetry, or Google Play Services dependency.

## Not implemented / not claimed
- No control of Android security permissions, notification shade, cellular network, VPN, or system kill switch.
- No embedded Telegram client; Telegram shortcut opens the installed Telegram app.
- No live SAMURAI Core health panel yet.
- No automatic location tracking; GPS capture belongs to the camera workflow in SAMURAI OS.
- No Play Store publishing or production signing.
- No widgets, gesture engine, per-icon theming, or home-screen grid editor.

Build from android/: ./gradlew :samurai-launcher:assembleDebug

Install the debug APK and select SAMURAI X10 under Android Settings > Apps > Default apps > Home app. It does not silently replace the current launcher.

## Manual device acceptance checklist
- Select SAMURAI X10 as the Home app, then press Home and verify it remains the active launcher.
- Verify status/navigation bars do not cover the header or bottom content; open the search field and verify the keyboard does not hide the focused area.
- Search by both app label and package ID; launch a result.
- Long-press an app to pin it, relaunch the launcher, and confirm the favorite remains in the same order.
- Test Telegram and SAMURAI OS shortcuts when those apps are installed.
- Press Back on the home screen and confirm the launcher stays open.
- Restore the previous Home app from Android settings if needed.

Emulator smoke testing does not replace this OEM-device acceptance check.
