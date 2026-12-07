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
adb shell mkdir -p /sdcard/Download
adb shell cmd connectivity airplane-mode enable
adb install "$app"
adb install -t "$tests"
api=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
responses=(allow)
if [ "$api" -ge 33 ]; then responses+=(deny dismiss); fi
for response in "${responses[@]}"; do
  adb shell rm -f /sdcard/Download/qorbaa-permission.png
  adb shell pm clear "$package" | grep -Fx Success
  if [ "$api" -ge 33 ]; then
    permission=android.permission.POST_NOTIFICATIONS
    adb shell pm revoke "$package" "$permission"
    adb shell pm clear-permission-flags "$package" "$permission" user-set user-fixed
  fi
  adb shell am instrument -w -e class com.qorbaa.members.preview.NotificationDeviceTest \
    -e permissionResponse "$response" "$package.test/androidx.test.runner.AndroidJUnitRunner" |
    tee "$output/$response.txt"
  grep -F 'OK (1 test)' "$output/$response.txt"
  if adb shell test -f /sdcard/Download/qorbaa-permission.png; then
    adb pull /sdcard/Download/qorbaa-permission.png "$output/$response-permission.png"
  fi
  adb exec-out screencap -p > "$output/$response.png"
done

adb shell pm clear "$package" | grep -Fx Success
adb shell pm grant "$package" android.permission.POST_NOTIFICATIONS
adb shell am instrument -w -e class com.qorbaa.members.preview.PushAccountDeviceTest \
  "$package.test/androidx.test.runner.AndroidJUnitRunner" | tee "$output/push-account-isolation.txt"
grep -F 'OK (1 test)' "$output/push-account-isolation.txt"
