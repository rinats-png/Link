#!/usr/bin/env bash
# Prepares a Debian/Ubuntu machine for scripts/build-windows.sh. Idempotent: checks every step first and only
# installs what is missing. apt steps need root (or sudo).
#   scripts/setup-build-environment.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CACHE="$ROOT/.build-cache"
cd "$ROOT"

step() { printf '\n==> %s\n' "$*"; }
okay() { printf '    ok: %s\n' "$*"; }
die() { printf '\nFEHLER: %s\n' "$*" >&2; exit 1; }

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null && SUDO="sudo" || SUDO="__none__"
fi
apt_install() {
  [ "$SUDO" = "__none__" ] && die "Es fehlen Pakete ($*), und ohne root/sudo kann dieses Skript sie nicht installieren."
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$@"
}

step "Node.js 22 oder neuer"
if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; then
  okay "Node $(node -v), npm $(npm -v)"
else
  die "Node.js 22+ fehlt. Installieren z. B. über https://nodejs.org oder nvm (nvm install 22), dann erneut starten."
fi

step "System-Pakete: Wine (64 und 32 Bit), Xvfb, 7-Zip, NSIS, osslsigncode, cabextract"
command -v apt-get >/dev/null || die "Kein apt-get: auf anderen Systemen Wine, 7-Zip, Xvfb selbst installieren (siehe docs/WINDOWS-BUILD.md)."
MISSING=()
command -v wine >/dev/null || MISSING+=(wine wine64)
dpkg -s wine32:i386 >/dev/null 2>&1 || MISSING+=(wine32:i386)
command -v xvfb-run >/dev/null || MISSING+=(xvfb)
command -v xauth >/dev/null || MISSING+=(xauth)
command -v 7z >/dev/null || MISSING+=(p7zip-full)
command -v makensis >/dev/null || MISSING+=(nsis)
command -v osslsigncode >/dev/null || MISSING+=(osslsigncode)
command -v cabextract >/dev/null || MISSING+=(cabextract)
if [ ${#MISSING[@]} -eq 0 ]; then
  okay "alles da ($(wine --version))"
else
  echo "    fehlt: ${MISSING[*]}"
  if [[ " ${MISSING[*]} " == *" wine32:i386 "* ]] && ! dpkg --print-foreign-architectures | grep -qx i386; then
    [ "$SUDO" = "__none__" ] && die "i386-Architektur fehlt (für wine32), ohne root/sudo nicht einrichtbar."
    $SUDO dpkg --add-architecture i386
  fi
  $SUDO apt-get update
  apt_install "${MISSING[@]}"
  okay "installiert: ${MISSING[*]}"
fi

step "Laufzeitordner für Wine (/run/user/$(id -u))"
# Wine 9.0's wineserver aborts ("free(): invalid pointer") without it, as in many containers.
if [ -d "/run/user/$(id -u)" ]; then
  okay "vorhanden"
else
  $SUDO mkdir -p "/run/user/$(id -u)" && $SUDO chown "$(id -u)" "/run/user/$(id -u)" && chmod 700 "/run/user/$(id -u)"
  okay "angelegt"
fi

step "npm-Abhängigkeiten (package-lock.json)"
if [ -d node_modules/electron-builder ] && [ -d node_modules/electron ] && [ node_modules/.package-lock.json -nt package-lock.json ]; then
  okay "installiert"
else
  npm ci
  okay "npm ci fertig"
fi
[ -f node_modules/node-pty/prebuilds/win32-x64/pty.node ] && okay "node-pty bringt den Windows-x64-Prebuild mit" ||
  die "node-pty ohne Prebuild für win32-x64 (node_modules/node-pty/prebuilds/win32-x64)."

step "Download-Cache (Electron für Windows x64) in $CACHE"
export ELECTRON_CACHE="$CACHE/electron"
export ELECTRON_BUILDER_CACHE="$CACHE/electron-builder"
mkdir -p "$ELECTRON_CACHE" "$ELECTRON_BUILDER_CACHE"
ELECTRON_VERSION="$(node -p "require('./node_modules/electron/package.json').version")"
node -e "
  require('@electron/get').downloadArtifact({ version: '$ELECTRON_VERSION', platform: 'win32', arch: 'x64', artifactName: 'electron', cacheRoot: process.env.ELECTRON_CACHE })
    .then((p) => console.log('    ok: ' + p), (e) => { console.error(e.message); process.exit(1); });
"

step "Wine-Umgebung für den Build ($CACHE/wine-build)"
export WINEPREFIX="$CACHE/wine-build" WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml="
if [ -f "$WINEPREFIX/system.reg" ]; then
  okay "vorhanden"
else
  wineboot -i >/dev/null 2>&1 || true
  wineserver -w || true
  [ -f "$WINEPREFIX/system.reg" ] && okay "angelegt" || die "Wine-Umgebung ließ sich nicht anlegen."
fi

printf '\nBereit. Bauen mit: scripts/build-windows.sh\n'
