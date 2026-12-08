#!/usr/bin/env bash
# Launch the app against the running Metro server.
#
# Extracted because the deep-link is long, percent-encoded and easy to get
# wrong: 10.0.2.2 is the host loopback as seen from the Android emulator, and
# `localhost` would resolve to the emulator itself.
#
# Usage: scripts\connect-emulator.sh [port]

set -euo pipefail

PORT="${1:-8081}"
ADB="${ANDROID_HOME:-$HOME/AppData/Local/Android/Sdk}/platform-tools/adb.exe"
SERIAL="${ADB_SERIAL:-emulator-5554}"

if ! "$ADB" devices | grep -q "$SERIAL"; then
  echo "No device $SERIAL. Start one with: emulator -avd <name>" >&2
  exit 1
fi

# Percent-encode the dev-server URL; adb treats the shell as a separate argv.
URL="museapp://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A${PORT}"

"$ADB" -s "$SERIAL" shell am force-stop com.anonymous.museapp
"$ADB" -s "$SERIAL" shell am start -a android.intent.action.VIEW -d "$URL"

echo "Launched muse-app against Metro on 10.0.2.2:${PORT}"
