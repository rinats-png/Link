#!/usr/bin/env bash
# Checks the Windows build in dist/windows/ (from scripts/build-windows.sh) without running it:
# checksums, PE format and architecture, embedded resources (icon, version info, product name), the installer's
# content (unpacked and compared with a whitelist), node-pty for win32-x64, secrets and developer paths.
#   scripts/verify-windows-build.sh [dist/windows]
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(cd "${1:-$ROOT/dist/windows}" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
VERSION="$(node -p "require('$OUT/BUILD-REPORT.json').version" 2>/dev/null || node -p "require('$ROOT/package.json').version")"

PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); printf '  ok    %s\n' "$*"; }
bad() { FAIL=$((FAIL + 1)); printf '  FEHLT %s\n' "$*"; }
check() { local msg="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$msg"; else bad "$msg"; fi; }
section() { printf '\n== %s\n' "$*"; }

for tool in 7z file sha256sum strings node; do command -v "$tool" >/dev/null || { echo "FEHLER: $tool fehlt"; exit 2; }; done
SETUP="$OUT/Aether-Setup-x64.exe"
PORTABLE="$OUT/Aether-Portable-x64.exe"

section "Dateien und Prüfsummen ($OUT, Version $VERSION)"
for f in "$SETUP" SHA256SUMS.txt SBOM.json BUILD-REPORT.json INSTALLATION.md; do
  f="${f##*/}"
  check "$f vorhanden" test -s "$OUT/$f"
done
check "SHA256SUMS.txt stimmt" bash -c "cd '$OUT' && sha256sum --quiet -c SHA256SUMS.txt"
check "SBOM ist CycloneDX" node -e "const b=require('$OUT/SBOM.json'); if(b.bomFormat!=='CycloneDX'||!b.components.length) process.exit(1)"

section "Installer und portable exe"
check "Installer ist eine Windows-exe (NSIS-Stub, PE32)" bash -c "file -b '$SETUP' | grep -q '^PE32 executable (GUI)'"
check "Installer enthält das x64-Paket (app-64.7z)" bash -c "7z l '$SETUP' | grep -q 'app-64.7z'"
check "Installer enthält den Deinstaller" bash -c "7z l '$SETUP' | grep -qi 'uninstall'"
if [ -f "$PORTABLE" ]; then
  check "Portable ist eine Windows-exe" bash -c "file -b '$PORTABLE' | grep -q '^PE32 executable (GUI)'"
  check "Portable enthält das x64-Paket" bash -c "7z l '$PORTABLE' | grep -q 'app-64.7z'"
else
  bad "Aether-Portable-x64.exe fehlt"
fi

section "Inhalt des Installers"
7z x -y -o"$WORK/setup" "$SETUP" >/dev/null || bad "Installer ließ sich nicht entpacken"
APP7Z="$(find "$WORK/setup" -name 'app-64.7z' | head -1)"
7z x -y -o"$WORK/app" "$APP7Z" >/dev/null || bad "app-64.7z ließ sich nicht entpacken"
APP="$WORK/app"
RES="$APP/resources"
UNPACKED="$RES/app.asar.unpacked"
check "Aether.exe ist PE32+ x86-64 (GUI)" bash -c "file -b '$APP/Aether.exe' | grep -q 'PE32+ executable (GUI) x86-64'"
check "app.asar vorhanden" test -f "$RES/app.asar"
for p in dist/server/index.mjs dist/electron/server-host.mjs dist/web/index.html seed/Willkommen.md bin/tessera-ctl.mjs package.json; do
  check "$p entpackt vorhanden" test -f "$UNPACKED/$p"
done
check "kein Update-Server konfiguriert (app-update.yml fehlt)" test ! -e "$RES/app-update.yml"

# Content of app.asar: only the main process and package.json (stubs of unpacked files are fine).
node -e "
  const asar = require('$ROOT/node_modules/@electron/asar');
  const files = asar.listPackage('$RES/app.asar', { isPack: false }).map((f) => f.replace(/\\\\/g, '/'));
  require('fs').writeFileSync('$WORK/asar.txt', files.join('\n'));
" || bad "app.asar ließ sich nicht lesen"
check "app.asar enthält dist/electron/main.cjs" grep -qx '/dist/electron/main.cjs' "$WORK/asar.txt"

( cd "$UNPACKED" && find . -type f | sed 's#^\./##' ) > "$WORK/unpacked.txt"
cat "$WORK/asar.txt" | sed 's#^/##' >> "$WORK/unpacked.txt"
FORBIDDEN='(^|/)(\.claude|\.tools|\.git|\.github|tests?|docs|test-results|site|scripts|server|shared|web/src|desktop)/|(^|/)\.env|\.(ts|tsx|map|pem|key|p12|pfx)$|(^|/)(tsconfig[^/]*\.json|vite\.config\.[jt]s|vitest\.config\.[jt]s|CLAUDE\.md|PLAN\.md|\.mcp\.json)$|id_rsa'
# node_modules may keep .d.ts type files of the SDK (harmless); everything else must not be there.
grep -E "$FORBIDDEN" "$WORK/unpacked.txt" | grep -vE '^node_modules/.*\.d\.ts$' | grep -v '^dist/server/' > "$WORK/forbidden.txt"
if [ -s "$WORK/forbidden.txt" ]; then bad "unerwünschte Dateien im Paket: $(head -5 "$WORK/forbidden.txt" | tr '\n' ' ')"; else ok "keine Tests, Docs, Quelltexte, Source-Maps, .env, Werkzeug-Ordner im Paket"; fi
TOP="$(cut -d/ -f1 "$WORK/unpacked.txt" | sort -u | tr '\n' ' ')"
check "nur erlaubte Ordner oben im Paket ($TOP)" bash -c "[ -z \"\$(cut -d/ -f1 '$WORK/unpacked.txt' | sort -u | grep -vxE 'bin|dist|seed|node_modules|package.json')\" ]"
MODULES="$(ls "$UNPACKED/node_modules" | tr '\n' ' ')"
check "node_modules nur @anthropic-ai und node-pty ($MODULES)" bash -c "[ -z \"\$(ls '$UNPACKED/node_modules' | grep -vxE '@anthropic-ai|node-pty')\" ]"
check "keine eingebetteten Claude-Binärdateien des SDK" bash -c "! ls '$UNPACKED/node_modules/@anthropic-ai' | grep -q 'claude-agent-sdk-'"
APP_BYTES=$(du -sb "$APP" | cut -f1)
echo "  info  entpackte App: $((APP_BYTES / 1024 / 1024)) MB"

section "node-pty für Windows x64"
PTY="$UNPACKED/node_modules/node-pty"
for n in pty conpty conpty_console_list; do
  check "prebuilds/win32-x64/$n.node ist PE32+ x86-64 DLL" bash -c "file -b '$PTY/prebuilds/win32-x64/$n.node' | grep -q 'PE32+ executable (DLL).*x86-64'"
done
check "conpty.dll / OpenConsole.exe vorhanden" bash -c "test -f '$PTY/prebuilds/win32-x64/conpty/conpty.dll' && test -f '$PTY/prebuilds/win32-x64/conpty/OpenConsole.exe'"
check "kein Linux-build/ und keine fremden Prebuilds" bash -c "test ! -e '$PTY/build' && [ \"\$(ls '$PTY/prebuilds')\" = win32-x64 ]"

section "Ressourcen von Aether.exe (Icon, Versionsinfo)"
7z x -y -o"$WORK/rsrc" "$APP/Aether.exe" '.rsrc/*' >/dev/null 2>&1
VERINFO="$(find "$WORK/rsrc" -path '*VERSION*' -type f | head -1)"
if [ -n "$VERINFO" ]; then
  strings -el "$VERINFO" > "$WORK/version.txt"
  check "ProductName = Aether" bash -c "grep -A1 -x 'ProductName' '$WORK/version.txt' | tail -1 | grep -qx 'Aether'"
  check "FileDescription = Aether" bash -c "grep -A1 -x 'FileDescription' '$WORK/version.txt' | tail -1 | grep -qx 'Aether'"
  check "ProductVersion = $VERSION" bash -c "grep -A1 -x 'ProductVersion' '$WORK/version.txt' | tail -1 | grep -q '^$VERSION'"
  check "keine Electron-Kennung mehr (OriginalFilename)" bash -c "grep -A1 -x 'OriginalFilename' '$WORK/version.txt' | tail -1 | grep -qx 'Aether.exe'"
else
  bad "keine Versionsinfo in Aether.exe"
fi
# rcedit copies the PNG images of icon.ico: the 256 px one must be byte-identical to ours.
ICON_SUM="$(sha256sum "$ROOT/dist/icons/256x256.png" | cut -d' ' -f1)"
check "Aether-Icon (256 px) in Aether.exe eingebettet" bash -c "find '$WORK/rsrc' -path '*ICON*' -type f -exec sha256sum {} + | grep -q '$ICON_SUM'"

section "Geheimnisse und Entwicklerpfade"
SECRET_RE='-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-ant-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}'
grep -rIlE -e "$SECRET_RE" "$RES" > "$WORK/secrets.txt" 2>/dev/null
if [ -s "$WORK/secrets.txt" ]; then bad "Schlüsselmuster gefunden in: $(tr '\n' ' ' < "$WORK/secrets.txt")"; else ok "keine Schlüsselmuster (private keys, sk-ant, AKIA, ghp_, xox, AIza)"; fi
find "$APP" \( -name '.env*' -o -name '*.pem' -o -name '*.key' -o -name 'id_rsa*' -o -name '.npmrc' \) > "$WORK/secretfiles.txt"
if [ -s "$WORK/secretfiles.txt" ]; then bad "Geheimnis-Dateien: $(tr '\n' ' ' < "$WORK/secretfiles.txt")"; else ok "keine .env/.pem/.key/id_rsa/.npmrc"; fi
grep -rIlF -e "$ROOT" -e '/tmp/claude' -e '/home/user/' "$RES" > "$WORK/paths.txt" 2>/dev/null
if [ -s "$WORK/paths.txt" ]; then bad "absolute Entwicklerpfade in: $(tr '\n' ' ' < "$WORK/paths.txt")"; else ok "keine absoluten Entwicklerpfade ($ROOT, /home/user/, /tmp/claude)"; fi

printf '\n%d bestanden, %d fehlgeschlagen\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
