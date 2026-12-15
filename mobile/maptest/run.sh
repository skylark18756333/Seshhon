#!/bin/bash
# Runs on the emulator (map-emulator-check.yml): opens the test build on the Map tab, takes pictures, then searches
# and changes the distance. Fails if the Map tab threw or the app closed.
set -u
OUT="$1"; mkdir -p "$OUT"
APP=com.seshhon.app
shot() {   # a picture, and how many map pins Google's map lists for accessibility (their titles)
  sleep "$2"; adb exec-out screencap -p > "$OUT/$1.png"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
  echo "$1: map pins listed: $(grep -o 'content-desc="\(Venue [0-9]*\|[0-9]* venues\|Timezone[^"]*\)"' /tmp/ui.xml | wc -l)"
}
tapid() {   # tap the view whose testID (resource-id) or text is $1
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
  b=$(grep -o "<node [^>]*\(resource-id=\"$1\"\|text=\"$1\"\)[^>]*>" /tmp/ui.xml | head -1 | grep -o 'bounds="[^"]*"' | grep -o '[0-9]\+' | tr '\n' ' ')
  if [ -z "$b" ]; then echo "could not find $1"; return 1; fi
  set -- $b; adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
}
adb shell pm grant $APP android.permission.ACCESS_FINE_LOCATION || true
adb shell pm grant $APP android.permission.ACCESS_COARSE_LOCATION || true
adb emu geo fix 115.766 -31.745 || true
adb logcat -c
adb shell monkey -p $APP -c android.intent.category.LAUNCHER 1
shot 1-open 30
# Pick Wanneroo from the suburb search (the emulator has no location), which puts the circle there.
tapid venue-search && adb shell input text waneroo && shot 2-search-waneroo 4
tapid Go; adb shell input keyevent 4; shot 3-wanneroo-10km 20
tapid map-filters && sleep 2 && tapid "25 km" && sleep 1 && tapid map-filters-done; shot 4-25km 20
tapid map-filters && sleep 2 && tapid "5" && sleep 1 && tapid map-filters-done; shot 5-5km 20
# A long press moves the spot; then a search, then clear it again (pins must come back themed, not red).
adb shell input swipe 120 430 120 430 900; shot 6-long-press 15
tapid venue-search && adb shell input text "venue 12" && shot 7-search-venue 6
adb shell input keyevent 4
tapid map-filters && sleep 2 && tapid "Games" && sleep 1 && tapid map-filters-done; shot 8-games-filter 15
tapid map-filters && sleep 2 && tapid "All" && sleep 1 && tapid map-filters-done; shot 9-all-again 15
# Leave the tab and come back (the map is taken off the screen and put back), twice, moving the spot in between.
tapid maptest-away; sleep 3; tapid maptest-away; shot 10-back 12
adb shell input swipe 200 600 200 600 900; sleep 5
tapid maptest-away; sleep 3; tapid maptest-away; shot 11-back-again 12
echo "===== map ready events ====="
adb logcat -d | grep "map: ready" || echo "no map ready lines"
echo "===== still running? ====="
adb shell pidof $APP || echo "not running"
echo "===== crash buffer ====="
adb logcat -d -b crash | tail -60
echo "===== js log ====="
adb logcat -d | grep -E "MAPTEST|ReactNativeJS|AndroidRuntime|FATAL" | tail -80
adb logcat -d > "$OUT/logcat.txt"
adb shell pidof $APP >/dev/null || { echo "The app closed by itself."; exit 1; }
if grep -q "MAPTEST ERROR" "$OUT/logcat.txt"; then echo "The Map tab threw."; exit 1; fi
grep -q "MAPTEST OK" "$OUT/logcat.txt" || { echo "Never saw MAPTEST OK."; exit 1; }
echo "Map tab OK"
