#!/usr/bin/env bash
set -euo pipefail

# Production APK. Gradle does not treat EXPO_PUBLIC_API_URL as a task input, so
# a stale generated bundle would silently keep the old URL. Delete it first and
# always bake the cloud base unless the caller overrides it explicitly.
cd "$(dirname "$0")/.."

API_URL="${EXPO_PUBLIC_API_URL:-https://api.puwei-itech.com}"
echo "Building release APK with EXPO_PUBLIC_API_URL=${API_URL}"

rm -f \
  android/app/build/generated/assets/react/release/index.android.bundle \
  android/app/build/generated/sourcemaps/react/release/index.android.bundle.map \
  android/app/build/generated/sourcemaps/react/release/index.android.bundle.packager.map

EXPO_NO_DOTENV=1 EXPO_PUBLIC_API_URL="$API_URL" \
  ./android/gradlew -p android :app:assembleRelease \
  -PreactNativeArchitectures=arm64-v8a --console=plain

APK="android/app/build/outputs/apk/release/app-release.apk"
echo "APK: ${APK}"

if command -v unzip >/dev/null 2>&1; then
  # No `grep -q`: it exits on the first match and closes the pipe, so unzip dies
  # with SIGPIPE and `pipefail` turns a successful check into a failure.
  if ! unzip -p "$APK" assets/index.android.bundle | grep -aF "${API_URL#https://}" >/dev/null; then
    echo "ERROR: ${API_URL} was not baked into the APK bundle" >&2
    exit 1
  fi
  echo "Verified: APK bundle contains ${API_URL}"
fi
