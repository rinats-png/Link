#!/usr/bin/env bash
# Installs the Android SDK outside the repo (idempotent). Usage: android/scripts/setup-sdk.sh [sdk-dir]
# Needs JDK 17 or 21 and network access to dl.google.com. Accepts the Android SDK License.
# Only sdkmanager is used (no Android CLI commands), so no telemetry is involved.
set -euo pipefail

SDK="${1:-${ANDROID_HOME:-/opt/android-sdk}}"
CLT_ZIP="commandlinetools-linux-16111833_latest.zip"
PLATFORM="platforms;android-37.2"
BUILD_TOOLS="build-tools;37.0.0"

java_major=$(java -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -1)
case "$java_major" in 17|21|22|23|24|25) ;; *) echo "JDK 17/21 required (found: ${java_major:-none})" >&2; exit 1;; esac

if mkdir -p "$SDK" 2>/dev/null && [ -w "$SDK" ]; then :; else
  SDK="$HOME/android-sdk"; mkdir -p "$SDK"
fi

SDKMANAGER="$SDK/cmdline-tools/latest/bin/sdkmanager"
if [ ! -x "$SDKMANAGER" ]; then
  tmp=$(mktemp -d)
  curl -sSfL -o "$tmp/clt.zip" "https://dl.google.com/android/repository/$CLT_ZIP"
  unzip -q "$tmp/clt.zip" -d "$tmp"
  mkdir -p "$SDK/cmdline-tools"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$tmp/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -rf "$tmp"
fi

yes | "$SDKMANAGER" --sdk_root="$SDK" --licenses >/dev/null 2>&1 || true
"$SDKMANAGER" --sdk_root="$SDK" --install "platform-tools" "$PLATFORM" "$BUILD_TOOLS" >/dev/null

echo "sdk.dir=$SDK"
if [ -d "$(dirname "$0")/.." ]; then
  echo "sdk.dir=$SDK" > "$(dirname "$0")/../local.properties"
  echo "written android/local.properties (git-ignored)"
fi
