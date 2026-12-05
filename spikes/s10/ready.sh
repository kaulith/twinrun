#!/bin/bash
# S10: pin what can change a pixel on a booted simulator, read each back, print the fingerprint.
# Usage: ready.sh <udid> [check]   (check: read back only, no set)
set -eu
udid=$1
sim() { xcrun simctl "$1" "$udid" "${@:2}"; }
spawn() { xcrun simctl spawn "$udid" "$@"; }
if [ "${2:-}" != check ]; then
  offset=$(date +%z)
  # the override is an instant shown in the simulator's time zone, which is the host's
  noon=$(date -u -j -f "%Y-%m-%dT%H:%M:%S%z" "2026-01-01T12:00:00$offset" +%Y-%m-%dT%H:%M:%S.000Z)
  sim status_bar override --time "$noon" --dataNetwork wifi --wifiMode active --wifiBars 3 \
    --cellularMode notSupported --batteryState charged --batteryLevel 100 --operatorName ''
  sim ui appearance light
  sim ui content_size large
  sim ui increase_contrast disabled
  spawn defaults write -g AppleLanguages -array en-US
  spawn defaults write -g AppleLocale en_US
  spawn defaults write com.apple.Accessibility ReduceMotionEnabled -bool false
fi
bar=$(sim status_bar list)
runtime=$(xcrun simctl list devices -j | python3 -c "import json,sys; print(next(r for r,ds in json.load(sys.stdin)['devices'].items() for d in ds if d['udid']=='$udid'))")
cat <<JSON
{
  "runtime": "$runtime",
  "runtimeBuild": "$(xcrun simctl list runtimes -j | python3 -c "import json,sys; print(next(r['buildversion'] for r in json.load(sys.stdin)['runtimes'] if r['identifier']=='$runtime'))")",
  "deviceType": "$(xcrun simctl list devices -j | python3 -c "import json,sys; print(next(d['deviceTypeIdentifier'] for ds in json.load(sys.stdin)['devices'].values() for d in ds if d['udid']=='$udid'))")",
  "xcode": "$(xcodebuild -version | tr '\n' ' ' | sed 's/ $//')",
  "screen": "$(sim io enumerate 2>/dev/null | awk '/width *=/{w=$3} /height *=/{print w"x"$3; exit}')",
  "timeZone": "$(date +%Z)",
  "clock": "$(echo "$bar" | sed -n 's/^Time: *\([^ ]*\).*/\1/p')",
  "battery": "$(echo "$bar" | sed -n 's/^Battery State: *//p')",
  "appearance": "$(sim ui appearance)",
  "contentSize": "$(sim ui content_size)",
  "increaseContrast": "$(sim ui increase_contrast)",
  "languages": "$(spawn defaults read -g AppleLanguages | tr -d ' \n()"')",
  "locale": "$(spawn defaults read -g AppleLocale)",
  "reduceMotion": "$(spawn defaults read com.apple.Accessibility ReduceMotionEnabled)"
}
JSON
