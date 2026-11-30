# Builds the Aether Windows installer natively on Windows — same steps as scripts/build-windows.sh.
# UNGETESTET: geschrieben, aber bisher auf keinem Windows-Rechner ausgeführt (gebaut und geprüft wird unter Linux).
#
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 [-Version 1.2.3]
#
# Needs Node.js 22+ and npm. No Wine (Windows edits its own exe resources). Output: dist\windows\
param([string]$Version)
$ErrorActionPreference = 'Stop'

$Root = Resolve-Path (Join-Path $PSScriptRoot '..')
$Out = Join-Path $Root 'dist\windows'
$Stage = Join-Path $Root 'dist\windows-build'
$Cache = Join-Path $Root '.build-cache'
Set-Location $Root
if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
New-Item -ItemType Directory -Force $Out | Out-Null
Start-Transcript -Path (Join-Path $Out 'build.log') | Out-Null
$started = Get-Date

function Step($msg) { Write-Host "`n==> $msg" }
function Fail($msg) { Write-Host "`nFEHLER: $msg" -ForegroundColor Red; Stop-Transcript | Out-Null; exit 1 }
function Run($cmd, [string[]]$cmdArgs) {
  & $cmd @cmdArgs
  if ($LASTEXITCODE -ne 0) { Fail "$cmd $($cmdArgs -join ' ') ist fehlgeschlagen (Code $LASTEXITCODE)." }
}

if (-not $Version) { $Version = node -p "require('./package.json').version" }
if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { Fail "Ungültige Version '$Version'." }

Step 'Voraussetzungen prüfen'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js 22+ fehlt (https://nodejs.org).' }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 22) { Fail "Node.js $(node -v) ist zu alt (22+)." }
if (-not (Test-Path 'node_modules\electron-builder')) { Step 'npm ci'; Run npm @('ci') }
if (-not (Test-Path 'node_modules\node-pty\prebuilds\win32-x64\pty.node')) { Fail 'node-pty ohne Windows-x64-Prebuild.' }

$env:ELECTRON_CACHE = Join-Path $Cache 'electron'
$env:ELECTRON_BUILDER_CACHE = Join-Path $Cache 'electron-builder'

Step 'Oberfläche bauen'; Run npm @('run', 'build')
Step 'Server bündeln'; Run npm @('run', 'build:server')
Step 'Desktop-Hülle bauen'; Run npm @('run', 'build:desktop')
Step 'Windows-Paket bauen (electron-builder)'
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
Run npx @('electron-builder', '--config', 'desktop/electron-builder.yml', '--win', '--x64', '--publish', 'never',
  "-c.directories.output=$Stage", "-c.extraMetadata.version=$Version", "-c.electronDownload.cache=$env:ELECTRON_CACHE")

Step 'Ergebnisse nach dist\windows'
Copy-Item (Join-Path $Stage 'Aether-Setup-x64.exe') $Out
if (Test-Path (Join-Path $Stage 'Aether-Portable-x64.exe')) { Copy-Item (Join-Path $Stage 'Aether-Portable-x64.exe') $Out }
(Get-Content 'desktop\INSTALLATION.md' -Raw).Replace('{{VERSION}}', $Version) | Set-Content (Join-Path $Out 'INSTALLATION.md') -Encoding utf8

Step 'SBOM'
npm sbom --sbom-format cyclonedx --omit dev | Set-Content (Join-Path $Stage 'sbom-full.json') -Encoding utf8
Run node @('scripts/build-windows-report.mjs', 'sbom', (Join-Path $Stage 'sbom-full.json'),
  (Join-Path $Stage 'win-unpacked\resources\app.asar.unpacked\node_modules'), (Join-Path $Out 'SBOM.json'))

Step 'Prüfsummen'
Get-ChildItem $Out -Filter 'Aether-*.exe' | ForEach-Object {
  "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.Name
} | Set-Content (Join-Path $Out 'SHA256SUMS.txt') -Encoding ascii

$seconds = [int]((Get-Date) - $started).TotalSeconds
Run node @('scripts/build-windows-report.mjs', 'report', $Out, $Version, $started.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'), "$seconds")
Step "Fertig in $seconds s"
Get-ChildItem $Out
Stop-Transcript | Out-Null
