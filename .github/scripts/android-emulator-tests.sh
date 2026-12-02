#!/usr/bin/env bash
set -uo pipefail

# CI-only settings on the disposable emulator.
adb shell settings put global package_verifier_enable 0 || true
adb shell settings put global verifier_verify_adb_installs 0 || true
adb shell settings put global verifier_timeout 300000 || true
adb shell settings put global verifier_default_response 1 || true

echo "Package verifier settings:"
adb shell settings get global package_verifier_enable || true
adb shell settings get global verifier_verify_adb_installs || true
adb shell settings get global verifier_timeout || true
adb shell settings get global verifier_default_response || true

if "$GITHUB_WORKSPACE/android/gradlew" -p "$GITHUB_WORKSPACE/android" :samurai-whatsapp:connectedDebugAndroidTest --stacktrace; then
  WHATSAPP_TEST_EXIT=0
  echo "WhatsApp instrumentation tests: passed"
else
  WHATSAPP_TEST_EXIT=$?
  echo "WhatsApp instrumentation tests: failed (exit $WHATSAPP_TEST_EXIT)"
fi

# Run Launcher independently of the WhatsApp instrumentation result.
LAUNCHER_TEST_EXIT=0
if adb install -r "$GITHUB_WORKSPACE/android/samurai-launcher/build/outputs/apk/debug/samurai-launcher-debug.apk"; then
  adb logcat -c
  if adb shell am start -n com.samurai.launcher/.LauncherActivity; then
    sleep 5
    if adb logcat -d -s AndroidRuntime:E | grep -q "FATAL EXCEPTION"; then
      echo "Launcher smoke test: fatal AndroidRuntime exception detected"
      LAUNCHER_TEST_EXIT=1
    else
      echo "Launcher smoke test: no fatal AndroidRuntime exception detected"
    fi
  else
    echo "Launcher smoke test: activity start failed"
    LAUNCHER_TEST_EXIT=1
  fi
else
  echo "Launcher smoke test: APK install failed"
  LAUNCHER_TEST_EXIT=1
fi

mkdir -p "$GITHUB_WORKSPACE/artifacts/diagnostics"
adb devices -l > "$GITHUB_WORKSPACE/artifacts/diagnostics/adb-devices.txt" 2>&1 || true
adb logcat -d -v threadtime > "$GITHUB_WORKSPACE/artifacts/diagnostics/emulator-logcat.txt" 2>&1 || true
adb shell dumpsys activity processes > "$GITHUB_WORKSPACE/artifacts/diagnostics/activity-processes.txt" 2>&1 || true
adb shell dumpsys package com.samurai.whatsapp > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-whatsapp.txt" 2>&1 || true
adb shell dumpsys package com.samurai.launcher > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-launcher.txt" 2>&1 || true

if [ "$WHATSAPP_TEST_EXIT" -ne 0 ] || [ "$LAUNCHER_TEST_EXIT" -ne 0 ]; then
  exit 1
fi
exit 0
