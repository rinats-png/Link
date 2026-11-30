# Aether für Windows bauen (unter Linux)

Der Windows-Installer entsteht **hier, unter Linux**, ohne Windows-Rechner und ohne externen Build-Dienst:
electron-builder baut den NSIS-Installer und die portable `.exe`, Wine erledigt die Teile, die Windows-Programme
brauchen (Icon und Versionsinfo in `Aether.exe` schreiben, den Deinstaller erzeugen). Wie die Technik gewählt wurde
und welche Alternativen geprüft wurden, steht in [`WINDOWS-BUILD-EVALUATION.md`](WINDOWS-BUILD-EVALUATION.md);
wie die Desktop-App aufgebaut ist, in [`DESKTOP.md`](DESKTOP.md).

## Der eine Befehl

```bash
scripts/setup-build-environment.sh   # einmal: Wine, 7-Zip, Xvfb …, npm ci, Download-Cache (idempotent)
scripts/build-windows.sh [version]   # baut alles nach dist/windows/ (Version sonst aus package.json)
scripts/verify-windows-build.sh      # prüft das Ergebnis, ohne es auszuführen
```

Ergebnis in `dist/windows/` (per `.gitignore` ausgeschlossen, wird nirgends veröffentlicht):

| Datei | Inhalt |
|---|---|
| `Aether-Setup-x64.exe` | eigenständiger NSIS-Installer (kein Web-Installer: das ganze Programm steckt darin) |
| `Aether-Portable-x64.exe` | portable Variante, entpackt sich bei jedem Start in einen Temp-Ordner |
| `SHA256SUMS.txt` | Prüfsummen der beiden exe |
| `SBOM.json` | CycloneDX, nur die tatsächlich mitgelieferten Pakete (Electron, Agent-SDK, node-pty) |
| `BUILD-REPORT.json` | Werkzeuge mit Versionen, Git-Commit, Start/Ende/Dauer, Dateien mit Größe und SHA-256 |
| `INSTALLATION.md` | für Endnutzer: installieren, SmartScreen, Voraussetzungen, Daten, Update, Deinstallation |
| `build.log` | vollständiges Protokoll des Laufs |

`dist/windows-build/` enthält zusätzlich die entpackte App (`win-unpacked/`) zum Nachsehen.
Ein Lauf dauert hier rund 4 Minuten (davon gut 2 für die 7z-Kompression).

## Ablauf von `build-windows.sh`

1. Voraussetzungen: Node 22+, npm, Wine, 7z, installierte npm-Abhängigkeiten, node-pty-Prebuild für `win32-x64`.
2. Caches außerhalb von `dist/`: `.build-cache/electron` (`ELECTRON_CACHE`), `.build-cache/electron-builder`
   (`ELECTRON_BUILDER_CACHE`: NSIS, winCodeSign/rcedit, 7-Zip), `.build-cache/wine-build` (eigener `WINEPREFIX`).
   Folgeläufe laden nichts mehr nach.
3. `npm run build` (Oberfläche) → `npm run build:server` (esbuild-Bündel) → `npm run build:desktop` (Icons, Hülle).
4. `electron-builder --win --x64` mit `desktop/electron-builder.yml`, Version über `extraMetadata.version`.
   `desktop/after-pack.cjs` entfernt node-pty-Binärdateien anderer Plattformen; `desktop/installer.nsh` ergänzt die
   Seite „Verknüpfung auf dem Desktop“.
5. Kopie nach `dist/windows/`, SBOM (`npm sbom --omit dev`, gefiltert auf das Paket), Prüfsummen, Bericht.

## Was im Installer steckt

- Electron 45.5.0 (Chromium + Node 24) als `Aether.exe`; davon kommen gut 95 % der Größe. Die App selbst (Server-Bündel,
  Oberfläche, Seed, `tessera-ctl`, Agent-SDK, node-pty) ist etwa 11 MB groß. Installer ≈ 116 MB, installiert ≈ 320 MB.
  Chromium-Sprachdateien nur Deutsch und Englisch.
- **node-pty**: die installierte Version 1.1.0 bringt N-API-Prebuilds für `win32-x64` mit (`pty.node`, `conpty.node`,
  `conpty_console_list.node`, `conpty.dll`, `OpenConsole.exe`, `winpty-agent.exe`): PE32+ x86-64, unabhängig von der
  Electron-ABI, also ohne Kompilieren unter Linux. `@lydell/node-pty` ist deshalb nicht nötig. Fällt node-pty trotzdem aus,
  nutzt das Terminal den eingebauten Ersatz ohne PTY.
- Nicht drin: Tests, Docs, Quelltexte, Source-Maps, `.tools`, `.claude`, `.env*`, devDependencies, die Claude-Binärdateien
  des Agent-SDK (je ≈ 380 MB; Aether startet das `claude` des Nutzers). `verify-windows-build.sh` prüft das.
- Installer: Assistent (kein One-Click), pro Benutzer ohne Administratorrechte als Standard, „für alle Benutzer“ als
  Option, Ordner wählbar, Desktop-Verknüpfung abwählbar, Startmenü-Eintrag, Eintrag unter „Installierte Apps“ mit Version
  und Herausgeber, Deinstaller. Updates: gleiche App-Kennung (`app.aether.desktop`) → Aktualisierung an Ort und Stelle.
  Vault (`Dokumente\Aether Vault`) und App-Daten (`%APPDATA%\Aether`) werden weder beim Update noch beim Deinstallieren angefasst.

## Code-Signatur (vorbereitet, nicht aktiv)

Es gibt kein Zertifikat; die Dateien sind unsigniert (SmartScreen warnt beim ersten Start). Liegt später eines vor,
reicht es, vor `build-windows.sh` Umgebungsvariablen zu setzen — electron-builder signiert dann `Aether.exe`,
Installer, Deinstaller und die mitgelieferten exe mit `osslsigncode`:

```bash
export WIN_CSC_LINK=/pfad/zum/zertifikat.pfx    # oder base64 des .pfx
export WIN_CSC_KEY_PASSWORD='…'                  # nie ins Repo
scripts/build-windows.sh
```

`BUILD-REPORT.json` vermerkt `"signed": true`. Signieren lässt sich nur mit einem echten Code-Signing-Zertifikat
(OV/EV); ein selbst erzeugtes beseitigt die SmartScreen-Warnung nicht.

## Fallbacks

- **Ohne Wine** baut electron-builder unter Linux nur das entpackte Verzeichnis zuverlässig:
  `npx electron-builder --config desktop/electron-builder.yml --win --x64 --dir -c.win.signAndEditExecutable=false`.
  Dann trägt `Aether.exe` Electrons Icon und Versionsinfo, und für NSIS fehlt der Deinstaller-Schritt (der läuft unter Wine).
- **Unter Windows nativ:** `powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 [-Version x.y.z]`
  (gleicher Ablauf, Node 22+ nötig, kein Wine). **Ungetestet** — gebaut und geprüft wurde bisher nur unter Linux.
- **arm64** (nicht Teil des Standardlaufs): node-pty hat Prebuilds für `win32-arm64`;
  `npx electron-builder --config desktop/electron-builder.yml --win nsis --arm64 -c.nsis.artifactName='Aether-Setup-arm64.${ext}'`.
  Ungetestet.

## Fehlersuche

| Meldung | Ursache und Abhilfe |
|---|---|
| `free(): invalid pointer` beim Start von Wine/`wineboot` | Wine 9.0 stürzt ab, wenn `/run/user/<uid>` fehlt (häufig in Containern). Das Skript legt ihn an; sonst als root: `mkdir -p /run/user/$(id -u) && chmod 700 …` |
| `Aether is running` beim Installieren unter Wine, stilles Setup endet ohne Dateien | Wines eingebautes `powershell.exe` ist ein Stub, der für jede Abfrage 0 liefert; electron-builders Prüfung „läuft die App noch?“ glaubt deshalb, Aether laufe. Nur unter Wine: `WINEDLLOVERRIDES="powershell.exe=d"` setzen. Unter Windows ist die Prüfung korrekt. |
| `makensis process failed` mit `Error in macro _isUpdated` | Makros von electron-builder dürfen in `desktop/installer.nsh` nur innerhalb der `custom…`-Makros benutzt werden (sie sind beim Einlesen der Datei noch nicht definiert). |
| Paket plötzlich hunderte MB groß, `.claude`, `tests` u. Ä. darin | `files` in einem Plattform-Abschnitt (`win:`, `mac:`, `linux:`) ersetzt die Whitelist durch `**/*`. Nur die oberste `files`-Liste verwenden; Plattformspezifisches in `desktop/after-pack.cjs`. |
| `ERR_ELECTRON_BUILDER_CANNOT_EXECUTE` beim Download | Proxy/Netz: die Caches in `.build-cache/` lassen sich auf einem Rechner mit Netz füllen (`setup-build-environment.sh`) und mitnehmen. |
| Server startet nicht (Dialog „Aether konnte nicht starten“) | Grund steht im Dialog, Details in `%APPDATA%\Aether\logs\server.log`. |

## Was unter Wine geprüft ist und was nicht

Wine ersetzt keine Abnahme unter echtem Windows. Gebaut wird mit dem Wine 9.0 aus Ubuntu; für den Start der App
reicht Wine 9.0 nicht (Electron 45 bleibt dort in `new BrowserWindow` hängen, auch ein nacktes Electron-45-Testprogramm
ohne Aether-Code). Mit **WineHQ 11.0** (`dl.winehq.org`, Pakete `wine-stable wine-stable-amd64 wine-stable-i386:i386`,
installiert nach `/opt/wine-stable`, neben dem Ubuntu-Wine) läuft sie — dort mit `--disable-gpu` (nur für den Test;
ohne den Schalter malt Chromium unter Wine unzuverlässig, auch das nackte Testprogramm).

| Stufe | Ergebnis |
|---|---|
| kompiliert / paketiert | ja: `Aether.exe` PE32+ x86-64 mit Aether-Icon und -Versionsinfo, Installer und portable exe, `verify-windows-build.sh` 40/40 |
| installiert | ja (Wine 9 und 11): still (`/S`, `/S /D=C:\Aether`) und über den Assistenten (Installationsart „nur für mich“ vorgewählt, Ordner, Verknüpfungsseite — abgewählt → keine Desktop-Verknüpfung); Registry-Eintrag unter HKCU mit Name, Version, Herausgeber, Deinstaller; Startmenü-Eintrag |
| aktualisiert | ja (Wine 9): 0.1.0 → 0.1.1 → 0.1.2 still über die alte Installation, gleicher Ordner, neue Version in Registry und Paket; Vault-Datei und App-Daten unverändert; gelöschte Desktop-Verknüpfung bleibt gelöscht |
| deinstalliert | ja (Wine 9): Programmordner, Registry-Eintrag, Verknüpfungen weg; `Dokumente\Aether Vault` und `%APPDATA%\Aether` bleiben |
| gestartet | ja (Wine 11): Server-Kindprozess antwortet (`/api/vault`, `/api/vault/tree`, `/vault-raw`, Provider-Liste mit „nicht installiert“-Hinweisen, Git-Hinweis), Seed in `Dokumente\Aether Vault`, das Fenster zeigt die Oberfläche, WebSocket-Aktualisierung live |
| funktional | ja (Wine 11): Demo-Agent per `tessera-ctl.cmd` (Wrapper über `ELECTRON_RUN_AS_NODE`, Ausgabe über Pipes), Schließen mit wartendem Agenten → nativer Dialog „1 Agent arbeitet noch.“, „Im Hintergrund weiterlaufen lassen“ (Fenster zu, Server läuft), zweiter Start holt das Fenster zurück, „Beenden“ beendet Server und alle Prozesse und löscht die Statusdatei |
| nicht prüfbar unter Wine | Terminal (ConPTY liefert unter Wine keine Daten), Tray-Symbol (kein Infobereich unter Xvfb), GPU-Darstellung, SmartScreen, Installation „für alle Benutzer“ mit UAC, echte Agenten (Claude Code/Codex), Windows-Pfade mit Leerzeichen im Benutzernamen |

Unter Wine 9.0 zusätzlich nicht prüfbar: das Fenster (s. o.) und Nodes `fetch` (Socket-Fehler `connect UNKNOWN`; unter Wine 11 behoben).

Prüfumgebung zum Nachstellen: eigener `WINEPREFIX`, `WINEDEBUG=-all`, `WINEDLLOVERRIDES="mscoree,mshtml=;powershell.exe=d"`,
Xvfb mit 1600×1000; Statusdatei der App: `%APPDATA%\Aether\desktop-status.json` (Port des Servers).
