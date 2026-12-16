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

# Capture both accessibility hierarchy and framebuffer before classifying failure.
classify_home_frame() {
  local package="$1" label="$2"
  local remote_xml="/sdcard/${label}-home.xml"
  local local_xml="$GITHUB_WORKSPACE/artifacts/diagnostics/${label}-home.xml"
  local png="$GITHUB_WORKSPACE/artifacts/diagnostics/${label}-0.png"
  local dump_rc=0 frame_state

  adb exec-out screencap -p > "$png" || return 1
  adb shell uiautomator dump "$remote_xml" >/dev/null 2>&1 || dump_rc=$?
  if [ "$dump_rc" -eq 0 ]; then
    adb pull "$remote_xml" "$local_xml" >/dev/null 2>&1 || dump_rc=1
  fi

  if [ "$dump_rc" -eq 0 ] && grep -Eiq "isn.t responding|not responding" "$local_xml"; then
    echo "SYSTEM_ANR: Android system/app not-responding dialog overlays $label"
    return 20
  fi

  if [ "$dump_rc" -ne 0 ] || [ ! -s "$local_xml" ]; then
    echo "UI_HIERARCHY_UNAVAILABLE: cannot classify $label accessibility tree"
    return 21
  fi

  if ! grep -Fq "package=\"$package\"" "$local_xml"; then
    echo "LAUNCHER_UI_MISSING: expected package $package is absent from $label hierarchy"
    return 22
  fi

  frame_state="$(python3 - "$png" <<'PY'
import struct, sys, zlib
try:
    data=open(sys.argv[1],'rb').read()
    if data[:8] != b'\x89PNG\r\n\x1a\n': raise ValueError('invalid PNG')
    pos=8; chunks=[]; width=height=depth=color=None
    while pos < len(data):
        n=struct.unpack('>I',data[pos:pos+4])[0]
        kind=data[pos+4:pos+8]
        chunk=data[pos+8:pos+8+n]
        pos += 12+n
        if kind==b'IHDR':
            width,height,depth,color,_,_,_=struct.unpack('>IIBBBBB',chunk)
        elif kind==b'IDAT': chunks.append(chunk)
        elif kind==b'IEND': break
    if depth != 8 or color not in (2,6):
        print('UNSUPPORTED'); raise SystemExit
    bpp=3 if color==2 else 4
    raw=zlib.decompress(b''.join(chunks))
    stride=width*bpp
    previous=bytearray(stride)
    offset=0
    nonblack=False
    for _ in range(height):
        filt=raw[offset]; offset+=1
        row=bytearray(raw[offset:offset+stride]); offset+=stride
        for i in range(stride):
            a=row[i-bpp] if i>=bpp else 0
            b=previous[i]
            c=previous[i-bpp] if i>=bpp else 0
            if filt==1: row[i]=(row[i]+a)&255
            elif filt==2: row[i]=(row[i]+b)&255
            elif filt==3: row[i]=(row[i]+((a+b)//2))&255
            elif filt==4:
                p=a+b-c; pa=abs(p-a); pb=abs(p-b); pc=abs(p-c)
                predictor=a if pa<=pb and pa<=pc else b if pb<=pc else c
                row[i]=(row[i]+predictor)&255
            elif filt!=0: raise ValueError('unknown PNG filter')
        for i in range(0,stride,bpp):
            if row[i] or row[i+1] or row[i+2]:
                nonblack=True; break
        if nonblack: break
        previous=row
    print('NONBLACK' if nonblack else 'BLACK')
except Exception:
    print('UNSUPPORTED')
PY
)"
  case "$frame_state" in
    BLACK)
      if grep -Eq '<node[^>]+text="[^"]+' "$local_xml"; then
        echo "FRAMEBUFFER_BLACK_UI_TREE_PRESENT: $label has populated accessibility nodes but the captured framebuffer is black"
      else
        echo "LAUNCHER_RENDER_FAILURE: $label framebuffer is black and accessibility text is absent"
      fi
      return 23
      ;;
    NONBLACK)
      echo "$label: framebuffer contains non-black pixels; hierarchy contains $package"
      ;;
    *)
      echo "FRAMEBUFFER_UNVERIFIED: PNG decoder could not classify $label"
      return 24
      ;;
  esac
}

smoke_test_launcher() {
  local apk="$1" package="$2" label="$3" index=0 card expected
  adb install -r "$apk"
  adb shell am force-stop "$package" || true
  adb shell am start -W -n "$package/com.samurai.launcher.X10HomeActivity"
  sleep 5
  classify_home_frame "$package" "$label" || return $?
  assert_activity "X10HomeActivity" || return 1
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
adb shell dumpsys dropbox --print system_server_anr > "$GITHUB_WORKSPACE/artifacts/diagnostics/system-server-anr.txt" 2>&1 || true
adb shell dumpsys activity lastanr > "$GITHUB_WORKSPACE/artifacts/diagnostics/activity-lastanr.txt" 2>&1 || true
adb shell dumpsys cpuinfo > "$GITHUB_WORKSPACE/artifacts/diagnostics/cpuinfo.txt" 2>&1 || true
adb shell cat /proc/pressure/cpu > "$GITHUB_WORKSPACE/artifacts/diagnostics/cpu-pressure.txt" 2>&1 || true
adb shell cat /proc/pressure/io > "$GITHUB_WORKSPACE/artifacts/diagnostics/io-pressure.txt" 2>&1 || true
adb shell dumpsys package com.samurai.whatsapp > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-whatsapp.txt" 2>&1 || true
adb shell dumpsys package com.samurai.launcher > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-launcher.txt" 2>&1 || true
adb shell dumpsys package com.samurai.launcher.preview > "$GITHUB_WORKSPACE/artifacts/diagnostics/package-samurai-launcher-preview.txt" 2>&1 || true

if [ "$WHATSAPP_TEST_EXIT" -ne 0 ] || [ "$LAUNCHER_TEST_EXIT" -ne 0 ]; then exit 1; fi
