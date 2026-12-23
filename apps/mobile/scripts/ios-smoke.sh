#!/usr/bin/env bash
# Builds the iPhone app for the simulator (no Apple account or signing), opens it, and fails unless the first screen is there.
# Needs macOS with Xcode and CocoaPods, and `npm ci` done. Use: scripts/ios-smoke.sh <folder for screenshots>
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"
APP=com.kunalpoultryfarms.customer

# A release build shows nothing but a notice without a server address. This one need not exist: the first screen calls no server.
CONFIG=src/release-config.json
cp "$CONFIG" "$OUT/release-config.json.before"
trap 'cp "$OUT/release-config.json.before" "$CONFIG"; rm "$OUT/release-config.json.before"' EXIT
printf '{\n  "apiBaseUrl": "https://ci.kpf.test/api/v1",\n  "appVersion": "0.0.1"\n}\n' >"$CONFIG"

(cd ios && pod install)
xcodebuild -workspace ios/KpfMobile.xcworkspace -scheme KpfMobile -configuration Release -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/build CODE_SIGNING_ALLOWED=NO -quiet build
BUILT=ios/build/Build/Products/Release-iphonesimulator/KpfMobile.app
ls "$BUILT"/NotoSans.ttf "$BUILT"/NotoSansDevanagari.ttf

DEVICE="$(xcrun simctl list devices available -j | python3 -c '
import json, sys
found = [d for r, ds in json.load(sys.stdin)["devices"].items() if "iOS" in r for d in ds if d["name"].startswith("iPhone")]
print(found[-1]["udid"])')"
xcrun simctl boot "$DEVICE"
xcrun simctl bootstatus "$DEVICE" -b
xcrun simctl install "$DEVICE" "$BUILT"
# ended with its process id in front, e.g. "com.kunalpoultryfarms.customer: 1234"
PID="$(xcrun simctl launch "$DEVICE" "$APP" | awk '{print $NF}')"

words=''
for _ in $(seq 1 30); do
  sleep 3
  xcrun simctl io "$DEVICE" screenshot "$OUT/1-welcome.png" >/dev/null 2>&1
  words="$(swift scripts/read-screen.swift "$OUT/1-welcome.png")"
  case "$words" in *'Create account'*) break ;; esac
done
echo "screen: $words"
if ! kill -0 "$PID" 2>/dev/null; then echo 'the app is no longer running'; exit 1; fi
case "$words" in
  *'Kunal Poultry'*'Create account'*) echo 'the iPhone app was built, installed and showed its first screen' ;;
  *) echo 'the first screen did not appear'; exit 1 ;;
esac
