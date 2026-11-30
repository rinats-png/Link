#!/usr/bin/env bash
# Builds the Aether Windows installer (NSIS, x64) and the portable exe on Linux — one command:
#
#   scripts/build-windows.sh [version]
#
# Steps: check prerequisites → node_modules against package-lock.json → web client → server bundle → desktop shell
# → electron-builder --win → SBOM of everything shipped → dependency audit over it → dist/windows/
# Output (dist/windows/): Aether-Setup-x64.exe, Aether-Portable-x64.exe, SHA256SUMS.txt, SBOM.json,
# BUILD-REPORT.json, INSTALLATION.md, build.log. The unpacked app stays in dist/windows-build/ for inspection.
# A shipped package with a high or critical advisory stops the build (no installer in dist/windows/);
# TESSERA_BUILD_ALLOW_VULNERABILITIES=1 builds anyway and records that in BUILD-REPORT.json.
# Wine edits the exe resources (icon, version info) and produces the uninstaller; see docs/WINDOWS-BUILD.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/dist/windows"
STAGE="$ROOT/dist/windows-build"
CACHE="$ROOT/.build-cache"
cd "$ROOT"

rm -rf "$OUT"
mkdir -p "$OUT"
exec > >(tee "$OUT/build.log") 2>&1

START_EPOCH=$(date +%s)
START_ISO=$(date -u +%Y-%m-%dT%H:%M:%SZ)
step() { printf '\n==> %s\n' "$*"; }
die() { printf '\nFEHLER: %s\n' "$*" >&2; exit 1; }
trap 'rc=$?; [ $rc -eq 0 ] || printf "\nBuild abgebrochen (Code %s). Protokoll: %s\n" "$rc" "$OUT/build.log" >&2' EXIT

# ── Version ──
VERSION="${1:-$(node -p "require('./package.json').version" 2>/dev/null || true)}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "Ungültige Version „$VERSION“ (erwartet z. B. 1.2.3)."

# ── Prerequisites ──
step "Voraussetzungen prüfen"
command -v node >/dev/null || die "Node.js fehlt (benötigt: 22 oder neuer). scripts/setup-build-environment.sh hilft."
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 22 ] || die "Node.js $(node -v) ist zu alt (benötigt: 22 oder neuer)."
command -v npm >/dev/null || die "npm fehlt."
command -v wine >/dev/null || die "Wine fehlt (für Icon/Versionsinfo der exe und den Deinstaller). Ohne Wine: siehe docs/WINDOWS-BUILD.md, Abschnitt Fallbacks. Installation: scripts/setup-build-environment.sh"
command -v 7z >/dev/null || die "7z fehlt (p7zip-full)."
[ -d node_modules/electron-builder ] && [ -d node_modules/electron ] || die "npm-Abhängigkeiten fehlen: npm ci (oder scripts/setup-build-environment.sh)."
[ -f node_modules/node-pty/prebuilds/win32-x64/pty.node ] || die "node-pty bringt keinen Windows-x64-Prebuild mit (node_modules/node-pty/prebuilds/win32-x64)."
echo "Version: $VERSION · Node $(node -v) · $(wine --version)"

# ── The build ships what the lockfile says: stop when node_modules differs from package-lock.json ──
step "Abhängigkeiten gegen package-lock.json prüfen"
node scripts/build-windows-report.mjs lock
# npm's own check of the installed tree (missing, invalid, extraneous packages).
NPM_LS="$(npm ls --all 2>&1 >/dev/null)" || { printf '%s\n' "$NPM_LS" | head -20; die "npm ls --all meldet Abweichungen in node_modules (siehe oben). Beheben: npm ci"; }

# ── Caches outside dist/ (Electron zips, NSIS, winCodeSign, a Wine prefix for rcedit and the uninstaller) ──
export ELECTRON_CACHE="$CACHE/electron"
export ELECTRON_BUILDER_CACHE="$CACHE/electron-builder"
export WINEPREFIX="$CACHE/wine-build"
export WINEDEBUG=-all
# No Mono/Gecko install prompts in the build prefix.
export WINEDLLOVERRIDES="mscoree,mshtml="
mkdir -p "$ELECTRON_CACHE" "$ELECTRON_BUILDER_CACHE"
# Wine 9.0's wineserver aborts ("free(): invalid pointer") when /run/user/<uid> is missing, as in many containers.
RUNTIME_DIR="/run/user/$(id -u)"
if [ ! -d "$RUNTIME_DIR" ]; then
  mkdir -p "$RUNTIME_DIR" 2>/dev/null && chmod 700 "$RUNTIME_DIR" ||
    die "$RUNTIME_DIR fehlt und lässt sich nicht anlegen (Wine braucht ihn). Einmal als root: mkdir -p $RUNTIME_DIR && chown $(id -u) $RUNTIME_DIR && chmod 700 $RUNTIME_DIR"
fi
if [ ! -f "$WINEPREFIX/system.reg" ]; then
  step "Wine-Umgebung für den Build anlegen ($WINEPREFIX)"
  wineboot -i >/dev/null 2>&1 || true
  wineserver -w || true
  [ -f "$WINEPREFIX/system.reg" ] || die "Wine-Umgebung ließ sich nicht anlegen ($WINEPREFIX)."
fi

# ── Build ──
step "Oberfläche bauen (vite → dist/web, Paketliste dist/meta/web.json)"
node scripts/build-windows-report.mjs web
step "Server bündeln (esbuild → dist/server/index.mjs, Paketliste dist/meta/server.json)"
npm run build:server
step "Desktop-Hülle bauen (Icons, dist/electron)"
npm run build:desktop

step "Windows-Paket bauen (electron-builder, NSIS + portable, x64)"
rm -rf "$STAGE"
npx electron-builder --config desktop/electron-builder.yml --win --x64 --publish never \
  -c.directories.output="$STAGE" -c.extraMetadata.version="$VERSION" -c.electronDownload.cache="$ELECTRON_CACHE"

SETUP="$STAGE/Aether-Setup-x64.exe"
PORTABLE="$STAGE/Aether-Portable-x64.exe"
[ -f "$SETUP" ] || die "Installer fehlt: $SETUP"

step "SBOM (CycloneDX): alles Ausgelieferte — gebündelte Pakete, node_modules im Paket, Electron"
npm sbom --sbom-format cyclonedx > "$STAGE/npm-sbom.json"
node scripts/build-windows-report.mjs sbom "$STAGE/npm-sbom.json" "$STAGE/win-unpacked/resources/app.asar.unpacked/node_modules" "$OUT/SBOM.json"

step "Abhängigkeits-Audit über alle ausgelieferten Pakete"
# npm audit exits non-zero as soon as it finds anything; what stops the build is decided on the shipped packages.
npm audit --json > "$STAGE/npm-audit.json" 2>/dev/null || true
if ! node scripts/build-windows-report.mjs audit "$STAGE/npm-audit.json" "$OUT/SBOM.json" "$STAGE/audit.json"; then
  node scripts/build-windows-report.mjs report "$OUT" "$VERSION" "$START_ISO" "$(($(date +%s) - START_EPOCH))" "$STAGE/audit.json"
  die "Audit nicht bestanden: keine Installer in $OUT. Das gebaute Paket liegt zur Ansicht in $STAGE."
fi

step "Ergebnisse nach dist/windows/"
cp "$SETUP" "$OUT/"
[ -f "$PORTABLE" ] && cp "$PORTABLE" "$OUT/"
sed "s/{{VERSION}}/$VERSION/g" desktop/INSTALLATION.md > "$OUT/INSTALLATION.md"

step "Prüfsummen"
(cd "$OUT" && sha256sum Aether-*.exe > SHA256SUMS.txt && cat SHA256SUMS.txt)

END_EPOCH=$(date +%s)
node scripts/build-windows-report.mjs report "$OUT" "$VERSION" "$START_ISO" "$((END_EPOCH - START_EPOCH))" "$STAGE/audit.json"
step "Fertig in $((END_EPOCH - START_EPOCH)) s"
ls -l "$OUT"
echo "Prüfen: scripts/verify-windows-build.sh"
