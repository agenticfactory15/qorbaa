#!/usr/bin/env bash
set -euo pipefail
package=com.qorbaa.members.preview
app=apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
tests=apps/mobile/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
output="$RUNNER_TEMP/android-evidence"
mkdir -p "$output"
collect() {
  adb logcat -d -v threadtime > "$output/logcat.txt" || true
  adb exec-out screencap -p > "$output/final.png" || true
}
trap collect EXIT
adb install "$app"
adb install -t "$tests"
for response in allow deny dismiss; do
  adb shell pm clear "$package" | grep -Fx Success
  adb shell am instrument -w -e class com.qorbaa.members.preview.NotificationDeviceTest \
    -e permissionResponse "$response" "$package.test/androidx.test.runner.AndroidJUnitRunner" |
    tee "$output/$response.txt"
  grep -F 'OK (1 test)' "$output/$response.txt"
  adb exec-out screencap -p > "$output/$response.png"
done
