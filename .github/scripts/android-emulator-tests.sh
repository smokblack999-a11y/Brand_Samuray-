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

# Exercise both the normal launcher and the isolated side-by-side preview package.
mkdir -p "$GITHUB_WORKSPACE/artifacts/diagnostics"
LAUNCHER_TEST_EXIT=0
smoke_test_launcher() {
  local apk="$1"
  local label="$2"
  shift 2
  local components=("$@")
  local index=0

  if ! adb install -r "$apk"; then
    echo "$label smoke test: APK install failed"
    return 1
  fi

  for component in "${components[@]}"; do
    adb logcat -c
    if ! adb shell am start -n "$component"; then
      echo "$label smoke test: activity start failed: $component"
      return 1
    fi

    sleep 3
    if adb logcat -d -s AndroidRuntime:E | grep -q "FATAL EXCEPTION"; then
      echo "$label smoke test: fatal AndroidRuntime exception detected: $component"
      return 1
    fi
    echo "$label smoke test: launched $component without fatal AndroidRuntime exception"
    local safe_label="${label// /-}"
    adb exec-out screencap -p > "$GITHUB_WORKSPACE/artifacts/diagnostics/${safe_label}-${index}.png"
    index=$((index + 1))
  done
  return 0
}

smoke_test_launcher \
  "$GITHUB_WORKSPACE/android/samurai-launcher/build/outputs/apk/debug/samurai-launcher-debug.apk" \
  "Launcher debug" \
  "com.samurai.launcher/.X10HomeActivity" \
  "com.samurai.launcher/.X10EngineActivity" \
  "com.samurai.launcher/.X10CommandActivity" \
  "com.samurai.launcher/.X10ControlCenterActivity" || LAUNCHER_TEST_EXIT=1

smoke_test_launcher \
  "$GITHUB_WORKSPACE/android/samurai-launcher/build/outputs/apk/preview/samurai-launcher-preview.apk" \
  "Launcher preview" \
  "com.samurai.launcher.preview/com.samurai.launcher.X10HomeActivity" \
  "com.samurai.launcher.preview/com.samurai.launcher.X10EngineActivity" \
  "com.samurai.launcher.preview/com.samurai.launcher.X10CommandActivity" \
  "com.samurai.launcher.preview/com.samurai.launcher.X10ControlCenterActivity" || LAUNCHER_TEST_EXIT=1

mkdir -p "$GITHUB_WORKSPACE/artifacts/diagnostics"
adb devices -l > "$GITHUB_WORKSPACE/artifacts/diagnostics/adb-devices.txt" 2>&1 || true
adb logcat -d -v threadtime > "$GITHUB_WORKSPACE/artifacts/diagnostics/emulator-logcat.txt" 2>&1 || true
adb shell dumpsys activity processes > "$GITHUB_WORKSPACE/artifacts/diagnostics/activity-processes.txt" 2>&1 || true
adb shell dumpsys package com.samurai.whatsapp > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-whatsapp.txt" 2>&1 || true
adb shell dumpsys package com.samurai.launcher > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-launcher.txt" 2>&1 || true
adb shell dumpsys package com.samurai.launcher.preview > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-launcher-preview.txt" 2>&1 || true

if [ "$WHATSAPP_TEST_EXIT" -ne 0 ] || [ "$LAUNCHER_TEST_EXIT" -ne 0 ]; then
  exit 1
fi
exit 0
