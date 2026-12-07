#!/usr/bin/env bash
set -euo pipefail
p=com.qorbaa.members.preview
perm=android.permission.POST_NOTIFICATIONS
root="$RUNNER_TEMP/q212-upgrade"
evidence="$RUNNER_TEMP/q212-evidence"
mkdir -p "$evidence"
trap 'adb logcat -d -v threadtime > "$evidence/logcat.txt" || true' EXIT
test "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 33
adb shell cmd connectivity airplane-mode enable

read_ui() {
  adb shell uiautomator dump /sdcard/q212.xml >/dev/null
  adb exec-out cat /sdcard/q212.xml > "$1"
}
capture() {
  read_ui "$evidence/$1.xml"
  adb exec-out screencap -p > "$evidence/$1.png"
}
permission_state() {
  adb shell dumpsys package "$p" | grep -E 'versionCode=|android.permission.POST_NOTIFICATIONS: granted='
}
launch() {
  adb shell am start -W -n "$p/com.qorbaa.members.preview.MainActivity" | tee "$evidence/$1-launch.txt"
  grep -F 'Status: ok' "$evidence/$1-launch.txt"
}
wait_for() {
  for i in {1..6}; do
    if read_ui "$evidence/$2.xml" && grep -Fq "$1" "$evidence/$2.xml"; then
      adb exec-out screencap -p > "$evidence/$2.png"
      return 0
    fi
  done
  adb exec-out screencap -p > "$evidence/$2-missing.png"
  return 1
}
for state in eligible granted denied dismissed; do
  adb uninstall "$p" >/dev/null 2>&1 || true
  adb install "$root/baseline.apk" | grep -Fx Success
  if [ "$state" != eligible ]; then
    # Model 1.3.1 having recorded its prior attempt. Permission flags are set
    # through Android and verified before and after the Package Manager update.
    legacy='<map><boolean name="post_notifications_requested" value="true" /></map>'
    adb shell run-as "$p" mkdir -p shared_prefs
    printf '%s\n' "$legacy" | adb shell "run-as $p sh -c 'cat > shared_prefs/qorbaa_first_launch_permissions.xml'"
    case "$state" in
      granted) adb shell pm grant "$p" "$perm" ;;
      denied) adb shell pm set-permission-flags "$p" "$perm" user-set ;;
    esac
  fi
  printf '%s\n' "$state" | adb shell "run-as $p sh -c 'cat > files-q212-marker'"
  permission_state | tee "$evidence/$state-before.txt"
  grep -Fq 'versionCode=5' "$evidence/$state-before.txt"
  expected=false
  if [ "$state" = granted ]; then expected=true; fi
  grep -Fq "$perm: granted=$expected" "$evidence/$state-before.txt"
  if [ "$state" = denied ]; then grep -Fq 'USER_SET' "$evidence/$state-before.txt"; fi

  adb install -r "$root/candidate.apk" | grep -Fx Success
  test "$(adb shell run-as "$p" cat files-q212-marker | tr -d '\r')" = "$state"
  permission_state | tee "$evidence/$state-after.txt"
  grep -Fq 'versionCode=6' "$evidence/$state-after.txt"
  grep -Fq "$perm: granted=$expected" "$evidence/$state-after.txt"
  if [ "$state" = denied ]; then grep -Fq 'USER_SET' "$evidence/$state-after.txt"; fi
  if [ "$state" != eligible ]; then
    adb shell run-as "$p" cat shared_prefs/qorbaa_first_launch_permissions.xml | grep -Fq post_notifications_requested
  fi

  launch "$state"
  case "$state" in
    eligible)
      wait_for ':id/permission_allow_button' "$state-ui"
      ;;
    granted)
      wait_for 'class="android.webkit.WebView"' "$state-ui"
      if grep -Fq ':id/permission_allow_button' "$evidence/$state-ui.xml"; then
        echo "Unexpected system permission prompt: $state" >&2
        exit 1
      fi
      ;;
    denied|dismissed)
      wait_for 'إعدادات الإشعارات' "$state-ui"
      if grep -Fq ':id/permission_allow_button' "$evidence/$state-ui.xml"; then
        echo "Unexpected system permission prompt: $state" >&2
        exit 1
      fi
      ;;
  esac
  printf '%s\t%s\n' "$state" passed | tee -a "$evidence/results.tsv"
done
