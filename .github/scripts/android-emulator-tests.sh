#!/usr/bin/env bash
set -euo pipefail

adb shell settings put global package_verifier_enable 0 || true
adb shell settings put global verifier_verify_adb_installs 0 || true
adb shell settings put global verifier_timeout 300000 || true
adb shell settings put global verifier_default_response 1 || true

mkdir -p "$GITHUB_WORKSPACE/artifacts/diagnostics"
LAUNCHER_TEST_EXIT=0
WHATSAPP_TEST_EXIT=0

# Internal launcher screens are intentionally not exported. Navigate to them
# through the actual HOME UI rather than weakening Android component security.
tap_card() {
  local label="$1" xml="/tmp/samurai-window.xml" bounds coords
  adb shell uiautomator dump /sdcard/samurai-window.xml >/dev/null
  adb pull /sdcard/samurai-window.xml "$xml" >/dev/null
  if grep -Eiq "isn.t responding|not responding" "$xml"; then
    echo "Android system/app ANR dialog detected before tapping $label"
    cat "$xml"
    return 1
  fi
  bounds="$(python3 - "$xml" "$label" <<'PY'
import sys, xml.etree.ElementTree as ET
root=ET.parse(sys.argv[1]).getroot()
parents={child:parent for parent in root.iter() for child in parent}
import re
wanted=re.sub(r"\s+"," ",sys.argv[2]).strip()
for node in root.iter():
    actual=re.sub(r"\s+"," ",node.attrib.get("text","")).strip()
    if actual==wanted:
        current=node
        while current is not None:
            if current.attrib.get("clickable")=="true":
                print(current.attrib.get("bounds","")); raise SystemExit(0)
            current=parents.get(current)
raise SystemExit(2)
PY
)" || { echo "Launcher card not found: $label"; return 1; }
  coords="$(python3 - "$bounds" <<'PY'
import re,sys
m=re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]",sys.argv[1])
if not m: raise SystemExit(2)
a,b,c,d=map(int,m.groups()); print((a+c)//2,(b+d)//2)
PY
)" || return 1
  adb shell input tap ${coords% *} ${coords#* }
  sleep 2
}

assert_activity() {
  local expected="$1" state
  state="$(adb shell dumpsys activity activities)"
  if ! echo "$state" | grep -E "(mResumedActivity:|topResumedActivity=ActivityRecord).*${expected}" >/dev/null; then
    echo "Expected activity is not the resumed activity: $expected"
    echo "$state" | grep -E "mResumedActivity|topResumedActivity" || true
    echo "$state" | tail -60 || true
    return 1
  fi
}

smoke_test_launcher() {
  local apk="$1" package="$2" label="$3" index=0 card expected
  adb install -r "$apk"
  adb shell am force-stop "$package" || true
  adb shell am start -W -n "$package/com.samurai.launcher.X10HomeActivity"
  sleep 5
  assert_activity "X10HomeActivity" || return 1
  adb shell uiautomator dump /sdcard/samurai-home.xml >/dev/null
  adb pull /sdcard/samurai-home.xml "$GITHUB_WORKSPACE/artifacts/diagnostics/${label}-home.xml" >/dev/null
  adb exec-out screencap -p > "$GITHUB_WORKSPACE/artifacts/diagnostics/${label}-${index}.png"
  index=$((index+1))
  for card in "SAMURAI ENGINE" "X10 COMMAND" "COMMAND CENTER"; do
    tap_card "$card" || return 1
    case "$card" in
      "SAMURAI ENGINE") expected="X10EngineActivity" ;;
      "X10 COMMAND") expected="X10CommandActivity" ;;
      "COMMAND CENTER") expected="X10ControlCenterActivity" ;;
    esac
    assert_activity "$expected" || return 1
    adb shell uiautomator dump "/sdcard/${expected}.xml" >/dev/null
    adb pull "/sdcard/${expected}.xml" "$GITHUB_WORKSPACE/artifacts/diagnostics/${label}-${expected}.xml" >/dev/null
    echo "$label: opened $expected through launcher UI"
    adb exec-out screencap -p > "$GITHUB_WORKSPACE/artifacts/diagnostics/${label}-${index}.png"
    index=$((index+1))
    adb shell input keyevent 4
    sleep 1
  done
}

if ! smoke_test_launcher "$GITHUB_WORKSPACE/android/samurai-launcher/build/outputs/apk/debug/samurai-launcher-debug.apk" "com.samurai.launcher" "launcher-debug"; then
  LAUNCHER_TEST_EXIT=1
fi
if ! smoke_test_launcher "$GITHUB_WORKSPACE/android/samurai-launcher/build/outputs/apk/preview/samurai-launcher-preview.apk" "com.samurai.launcher.preview" "launcher-preview"; then
  LAUNCHER_TEST_EXIT=1
fi

# Run launcher UI acceptance before the heavier WhatsApp instrumentation suite.
# This avoids carrying system-server/CPU pressure from instrumentation tests
# into the UI smoke test and producing false ANR dialogs on the emulator.
if "$GITHUB_WORKSPACE/android/gradlew" -p "$GITHUB_WORKSPACE/android" :samurai-whatsapp:connectedDebugAndroidTest --stacktrace; then
  echo "WhatsApp instrumentation tests: passed"
else
  WHATSAPP_TEST_EXIT=$?
  echo "WhatsApp instrumentation tests: failed (exit $WHATSAPP_TEST_EXIT)"
fi

adb devices -l > "$GITHUB_WORKSPACE/artifacts/diagnostics/adb-devices.txt" 2>&1 || true
adb logcat -d -v threadtime > "$GITHUB_WORKSPACE/artifacts/diagnostics/emulator-logcat.txt" 2>&1 || true
adb shell dumpsys activity processes > "$GITHUB_WORKSPACE/artifacts/diagnostics/activity-processes.txt" 2>&1 || true
adb shell dumpsys package com.samurai.whatsapp > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-whatsapp.txt" 2>&1 || true
adb shell dumpsys package com.samurai.launcher > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-launcher.txt" 2>&1 || true
adb shell dumpsys package com.samurai.launcher.preview > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-launcher-preview.txt" 2>&1 || true

if [ "$WHATSAPP_TEST_EXIT" -ne 0 ] || [ "$LAUNCHER_TEST_EXIT" -ne 0 ]; then exit 1; fi
