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
| `SBOM.json` | CycloneDX: jedes ausgelieferte Paket mit Name, Version, Lizenz und Prüfsumme — auch die in Server und Oberfläche gebündelten (siehe [Stückliste und Audit](#stückliste-und-audit)) |
| `BUILD-REPORT.json` | Werkzeuge mit Versionen, Git-Commit, Start/Ende/Dauer, Prüfsumme des Lockfiles, Ergebnis des Abhängigkeits-Audits, Dateien mit Größe und SHA-256 |
| `INSTALLATION.md` | für Endnutzer: installieren, SmartScreen, Voraussetzungen, Daten, Update, Deinstallation |
| `build.log` | vollständiges Protokoll des Laufs |

`dist/windows-build/` enthält zusätzlich die entpackte App (`win-unpacked/`) zum Nachsehen.
Ein Lauf dauert hier rund 4 Minuten (davon gut 2 für die 7z-Kompression).

## Ablauf von `build-windows.sh`

1. Voraussetzungen: Node 22+, npm, Wine, 7z, installierte npm-Abhängigkeiten, node-pty-Prebuild für `win32-x64`.
   Danach die Lockfile-Prüfung: `node_modules` muss `package-lock.json` entsprechen, sonst bricht der Lauf ab
   (siehe [Stückliste und Audit](#stückliste-und-audit)).
2. Caches außerhalb von `dist/`: `.build-cache/electron` (`ELECTRON_CACHE`), `.build-cache/electron-builder`
   (`ELECTRON_BUILDER_CACHE`: NSIS, winCodeSign/rcedit, 7-Zip), `.build-cache/wine-build` (eigener `WINEPREFIX`).
   `setup-build-environment.sh` füllt davon nur den Electron-Cache (das Windows-Zip von Electron) und legt den
   electron-builder-Cache leer an; NSIS und winCodeSign lädt erst der erste Lauf von `build-windows.sh`. Danach laden
   Folgeläufe keine Werkzeuge mehr nach, aber `npm audit` (Schritt 5) fragt in jedem Lauf die npm-Registry; ohne Antwort
   bricht der Lauf ab. Ein Offline-Build geht nur mit `AETHER_BUILD_ALLOW_VULNERABILITIES=1` (siehe unten).
3. Oberfläche (`build-windows-report.mjs web`: derselbe Vite-Build wie `npm run build`, dazu die Paketliste
   `dist/meta/web.json`) → `npm run build:server` (esbuild-Bündel, Paketliste `dist/meta/server.json`) →
   `npm run build:desktop` (Icons, Hülle).
4. `electron-builder --win --x64` mit `desktop/electron-builder.yml`, Version über `extraMetadata.version`.
   `desktop/after-pack.cjs` entfernt node-pty-Binärdateien anderer Plattformen; `desktop/installer.nsh` ergänzt die
   Seite „Verknüpfung auf dem Desktop“.
5. Stückliste über alles Ausgelieferte, dann das Abhängigkeits-Audit darüber. Fällt es durch, endet der Lauf hier:
   in `dist/windows/` liegen dann nur `SBOM.json`, `BUILD-REPORT.json` und `build.log`, kein Installer.
6. Kopie nach `dist/windows/`, Prüfsummen, Bericht.

## Stückliste und Audit

**Der Build liefert, was das Lockfile sagt.** Vor dem Bauen vergleicht `build-windows-report.mjs lock` jedes
installierte Paket mit `package-lock.json`: Version, Quelle (`resolved`) und Prüfsumme (`integrity`) aus npms eigenem
Protokoll der Installation (`node_modules/.package-lock.json`), die Version in der `package.json` jedes Pakets auf der
Platte, nichts fehlt, nichts ist zusätzlich da, und `package.json` nennt dieselben Abhängigkeiten wie das Lockfile.
Dazu läuft `npm ls --all`. Jede Abweichung bricht den Lauf mit der Liste der betroffenen Pakete ab; Abhilfe ist `npm ci`.
Die Prüfung lädt nichts und löscht nichts — `node_modules` und die Download-Caches bleiben, wie sie sind.
Grenze: verglichen wird, was npm installiert hat, nicht jede einzelne Datei in `node_modules`. Wer einem Rechner nicht
traut, baut dort nach einem frischen `npm ci` (das entpackt jedes Paket neu aus dem gegen die Prüfsumme geprüften Archiv).

**Die Stückliste nennt alles Ausgelieferte.** Der Server ist ein esbuild-Bündel, die Oberfläche ein Vite-Bündel: express,
ws, chokidar, react, marked, dompurify … stehen als devDependencies in `package.json`, stecken aber im Programm.
`SBOM.json` entsteht deshalb aus dem, was tatsächlich gebaut und gepackt wurde:

| Weg ins Programm (`aether:shipped-as`) | Quelle |
|---|---|
| `server-bundle` | esbuild-Metafile des Server-Bündels (`dist/meta/server.json`) |
| `web-bundle` | Module, die der Vite-Build in die Oberfläche geschrieben hat (`dist/meta/web.json`) |
| `desktop-bundle` | esbuild-Auswertung der Desktop-Hülle (`desktop/main.ts`, `desktop/server-host.ts`); derzeit ohne npm-Pakete |
| `node_modules` | die Pakete im gepackten `resources/app.asar.unpacked/node_modules` (Agent-SDK, node-pty) |
| `runtime` | Electron |

Name, Version, Lizenz, Prüfsumme und Herkunft jeder Komponente kommen aus `npm sbom` über alle installierten Pakete.
Ein ausgeliefertes Paket, das dort fehlt, oder eine andere Version im Paket als installiert, bricht den Lauf ab.
Build-Werkzeuge, die selbst nicht ausgeliefert werden (electron-builder, vite, esbuild, typescript …), stehen nicht in
der Stückliste, sondern mit Version in `BUILD-REPORT.json`.

**Das Audit läuft über alles Ausgelieferte.** `npm audit` prüft alle installierten Pakete (ohne `--omit=dev`); gewertet
werden die Meldungen zu Paketen der Stückliste. Die Konsole zeigt die Zahlen je Stufe, getrennt nach ausgeliefert und
nicht ausgeliefert; dasselbe steht mit den einzelnen Meldungen unter `audit` in `BUILD-REPORT.json`.
Eine Meldung der Stufe **hoch** oder **kritisch** in einem ausgelieferten Paket lässt den Build scheitern, ebenso ein
Audit, das nicht laufen konnte (keine Verbindung zur npm-Registry). Abhilfe: das Paket aktualisieren und das Lockfile
einchecken. Wer bewusst trotzdem bauen will (etwa weil die Meldung den benutzten Teil nicht betrifft):

```bash
AETHER_BUILD_ALLOW_VULNERABILITIES=1 scripts/build-windows.sh
```

Der Lauf zeigt dann eine Warnung, und `BUILD-REPORT.json` hält unter `audit.overriddenBy` fest, dass übergangen wurde.

`verify-windows-build.sh` prüft die Stückliste gegen den entpackten Installer: jedes Paket aus dem mitgelieferten
`node_modules` steht mit seiner Version darin, die Electron-Version der Stückliste ist die in `Aether.exe`, die
Hauptpakete der Bündel (express, ws, chokidar, react, react-dom, marked, dompurify) stehen mit der Version des Lockfiles
darin, und react-dom und dompurify stecken in genau dieser Version im Web-Bündel.

## Was im Installer steckt

- Electron 45.5.0 (Chromium + Node 24) als `Aether.exe`; davon kommen gut 95 % der Größe. Die App selbst (Server-Bündel,
  Oberfläche, Seed, `aether-ctl`, Agent-SDK, node-pty) ist etwa 11 MB groß. Installer ≈ 116 MB, installiert ≈ 320 MB.
  Chromium-Sprachdateien nur Deutsch und Englisch.
- **node-pty**: die installierte Version 1.1.0 bringt N-API-Prebuilds für `win32-x64` mit (`pty.node`, `conpty.node`,
  `conpty_console_list.node`, `conpty.dll`, `OpenConsole.exe`, `winpty-agent.exe`): PE32+ x86-64, unabhängig von der
  Electron-ABI, also ohne Kompilieren unter Linux. `@lydell/node-pty` ist deshalb nicht nötig. Fällt node-pty trotzdem aus,
  nutzt das Terminal den eingebauten Ersatz ohne PTY.
- Nicht drin: Tests, Docs, Quelltexte, Source-Maps, `.tools`, `.claude`, `.env*`, Build-Werkzeuge, die Claude-Binärdateien
  des Agent-SDK (je ≈ 380 MB; Aether startet das `claude` des Nutzers). `verify-windows-build.sh` prüft das in der ganzen
  Auslieferung, auch unter `dist/server/` (dort entsteht beim Bündeln eine Source-Map, die nur die Whitelist in
  `electron-builder.yml` aus dem Paket hält).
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

`BUILD-REPORT.json` vermerkt `"signed": true`, sobald `CSC_LINK` oder `WIN_CSC_LINK` gesetzt ist. Das Feld heißt also „Signatur
angefordert“; ob wirklich signiert wurde, prüft der Lauf nicht (das ginge nur unter Windows oder mit `osslsigncode`). Signieren lässt sich nur mit einem echten Code-Signing-Zertifikat
(OV/EV); ein selbst erzeugtes beseitigt die SmartScreen-Warnung nicht.

## Fallbacks

- **Ohne Wine** baut electron-builder unter Linux nur das entpackte Verzeichnis zuverlässig:
  `npx electron-builder --config desktop/electron-builder.yml --win --x64 --dir -c.win.signAndEditExecutable=false`.
  Dann trägt `Aether.exe` Electrons Icon und Versionsinfo, und für NSIS fehlt der Deinstaller-Schritt (der läuft unter Wine).
- **Unter Windows nativ:** `powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1 [-Version x.y.z]`
  (gleicher Ablauf einschließlich Lockfile-Prüfung, Stückliste und Audit; Node 22+ nötig, kein Wine; fehlen die npm-Abhängigkeiten,
  bricht es wie `build-windows.sh` ab, statt `npm ci` selbst auszuführen). **Ungetestet** —
  gebaut und geprüft wurde bisher nur unter Linux.
- **arm64** (nicht Teil des Standardlaufs): node-pty hat Prebuilds für `win32-arm64`;
  `npx electron-builder --config desktop/electron-builder.yml --win nsis --arm64 -c.nsis.artifactName='Aether-Setup-arm64.${ext}'`.
  Ungetestet.

## Fehlersuche

| Meldung | Ursache und Abhilfe |
|---|---|
| `free(): invalid pointer` beim Start von Wine/`wineboot` | Wine 9.0 stürzt ab, wenn `/run/user/<uid>` fehlt (häufig in Containern). Das Skript legt ihn an; sonst als root: `mkdir -p /run/user/$(id -u) && chown $(id -u) /run/user/$(id -u) && chmod 700 /run/user/$(id -u)` (ohne `chown` gehört der Ordner root, und Wine kann ihn als normaler Nutzer nicht nutzen) |
| `Aether is running` beim Installieren unter Wine, stilles Setup endet ohne Dateien | Wines eingebautes `powershell.exe` ist ein Stub, der für jede Abfrage 0 liefert; electron-builders Prüfung „läuft die App noch?“ glaubt deshalb, Aether laufe. Nur unter Wine: `WINEDLLOVERRIDES="powershell.exe=d"` setzen. Unter Windows ist die Prüfung korrekt. |
| `makensis process failed` mit `Error in macro _isUpdated` | Makros von electron-builder dürfen in `desktop/installer.nsh` nur innerhalb der `custom…`-Makros benutzt werden (sie sind beim Einlesen der Datei noch nicht definiert). |
| Paket plötzlich hunderte MB groß, `.claude`, `tests` u. Ä. darin | `files` in einem Plattform-Abschnitt (`win:`, `mac:`, `linux:`) ersetzt die Whitelist durch `**/*`. Nur die oberste `files`-Liste verwenden; Plattformspezifisches in `desktop/after-pack.cjs`. |
| `node_modules entspricht nicht package-lock.json` | Installiert ist etwas anderes, als das Lockfile festlegt (die Liste darüber nennt die Pakete). `npm ci` stellt den Stand des Lockfiles her. |
| `Audit nicht bestanden` | Ein ausgeliefertes Paket hat eine Meldung der Stufe hoch/kritisch, oder `npm audit` kam nicht zur Registry. Siehe [Stückliste und Audit](#stückliste-und-audit). |
| `ERR_ELECTRON_BUILDER_CANNOT_EXECUTE` beim Download | Proxy/Netz: die Caches in `.build-cache/` lassen sich auf einem Rechner mit Netz füllen und mitnehmen: `setup-build-environment.sh` für den Electron-Cache, ein erster Lauf von `build-windows.sh` für NSIS und winCodeSign. |
| Server startet nicht (Dialog „Aether konnte nicht starten“) | Grund steht im Dialog, Details in `%APPDATA%\Aether\logs\server.log`. |

## Was unter Wine geprüft ist und was nicht

Wine ersetzt keine Abnahme unter echtem Windows. Gebaut wird mit dem Wine 9.0 aus Ubuntu; für den Start der App
reicht Wine 9.0 nicht (Electron 45 bleibt dort in `new BrowserWindow` hängen, auch ein nacktes Electron-45-Testprogramm
ohne Aether-Code). Mit **WineHQ 11.0** (`dl.winehq.org`, Pakete `wine-stable wine-stable-amd64 wine-stable-i386:i386`,
installiert nach `/opt/wine-stable`, neben dem Ubuntu-Wine) läuft sie — dort mit `--disable-gpu` (nur für den Test;
ohne den Schalter malt Chromium unter Wine unzuverlässig, auch das nackte Testprogramm).

| Stufe | Ergebnis |
|---|---|
| kompiliert / paketiert | ja: `Aether.exe` PE32+ x86-64 mit Aether-Icon und -Versionsinfo, Installer und portable exe, `verify-windows-build.sh` 51/51 (Stand 0.1.0 nach Sicherheitslauf 2) |
| installiert | ja (Wine 9 und 11; Endstand 0.1.0 still mit `/S` unter Wine 11 erneut geprüft): still (`/S`, `/S /D=C:\Aether`) und über den Assistenten (Installationsart „nur für mich“ vorgewählt, Ordner, Verknüpfungsseite — abgewählt → keine Desktop-Verknüpfung); Registry-Eintrag unter HKCU mit Name, Version, Herausgeber, Deinstaller; Startmenü-Eintrag |
| aktualisiert | ja (Wine 9; Endstand unter Wine 11: 0.1.0 → 0.1.1): 0.1.0 → 0.1.1 → 0.1.2 still über die alte Installation, gleicher Ordner, neue Version in Registry und Paket; Vault-Datei und App-Daten unverändert; gelöschte Desktop-Verknüpfung bleibt gelöscht |
| deinstalliert | ja (Wine 9 und 11): Programmordner, Registry-Eintrag, Verknüpfungen weg; `Dokumente\Aether Vault` und `%APPDATA%\Aether` bleiben; ebenso die Installer-Kopie in `%LOCALAPPDATA%\aether-updater` (Standard von electron-builder) |
| gestartet | ja (Wine 11): Server-Kindprozess antwortet (`/api/vault`, `/api/vault/tree`, `/vault-raw`, Provider-Liste mit „nicht installiert“-Hinweisen, Git-Hinweis), Seed in `Dokumente\Aether Vault`, das Fenster zeigt die Oberfläche, WebSocket-Aktualisierung live |
| funktional | ja (Wine 11): Demo-Agent per `aether-ctl.cmd` (Wrapper über `ELECTRON_RUN_AS_NODE`, Ausgabe über Pipes), Schließen mit wartendem Agenten → nativer Dialog „1 Agent arbeitet noch.“, „Im Hintergrund weiterlaufen lassen“ (Fenster zu, Server läuft), zweiter Start holt das Fenster zurück, „Beenden“ beendet Server und alle Prozesse und löscht die Statusdatei |
| nicht prüfbar unter Wine | Terminal (ConPTY liefert unter Wine keine Daten), Tray-Symbol (kein Infobereich unter Xvfb), GPU-Darstellung, SmartScreen, Installation „für alle Benutzer“ mit UAC, echte Agenten (Claude Code/Codex), Windows-Pfade mit Leerzeichen im Benutzernamen |

Unter Wine 9.0 zusätzlich nicht prüfbar: das Fenster (s. o.) und Nodes `fetch` (Socket-Fehler `connect UNKNOWN`; unter Wine 11 behoben).

Prüfumgebung zum Nachstellen: eigener `WINEPREFIX`, `WINEDEBUG=-all`, `WINEDLLOVERRIDES="mscoree,mshtml=;powershell.exe=d"`,
Xvfb mit 1600×1000; Statusdatei der App: `%APPDATA%\Aether\desktop-status.json` (Port des Servers).
