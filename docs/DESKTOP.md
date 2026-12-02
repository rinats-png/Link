# Aether als Desktop-App

Aether gibt es neben `npm start` (Server + Browser) als installierbare Desktop-App auf Electron-Basis: ein Fenster,
kein Browser-Tab, kein Node.js beim Nutzer. Windows ist das Hauptziel (Installer und portable `.exe`, gebaut unter
Linux, siehe [`WINDOWS-BUILD.md`](WINDOWS-BUILD.md)); macOS (`dmg`) und Linux (`AppImage`) nutzen denselben Aufbau.

## Aufbau

| Teil | Datei | Aufgabe |
|---|---|---|
| Hauptprozess | `desktop/main.ts` → `dist/electron/main.cjs` | Einzelinstanz, PATH ergänzen, Server starten, Fenster, Menü, Tray, Schließen-Dialog, Statusdatei |
| Server-Wirt | `desktop/server-host.ts` → `dist/electron/server-host.mjs` | läuft als Kindprozess mit Electrons Node (`ELECTRON_RUN_AS_NODE`), lädt `dist/server/index.mjs`, meldet den Port per IPC |
| PATH | `desktop/path-env.ts` | Login-Shell-PATH (macOS/Linux) und übliche Orte von npm, Claude-Installer, nvm/volta/fnm, Homebrew, Git für Windows |
| Server-Bündel | `scripts/build-server.mjs` → `dist/server/index.mjs` | esbuild, ESM, ohne `tsx`; extern bleiben `node-pty`, Agent-SDK, `fsevents` |
| Icons | `scripts/build-icons.mjs` → `dist/icons/` | packt die PNGs aus `desktop/icons/` zu ICO (16–256 px) und ICNS, ohne Bildbibliothek. Quellen: `web/public/icon.svg` (Kachel ab 64 px) und `desktop/icons/src/*.svg` (Kleinschnitte 16–48 px, Homescreen); nach einer Änderung am Zeichen `node scripts/build-icons.mjs --render` (rendert PNGs, `web/public/favicon.ico` und die Homescreen-Symbole neu, braucht das global installierte `playwright`) |
| Paket | `desktop/electron-builder.yml`, `desktop/installer.nsh`, `desktop/after-pack.cjs` | Whitelist der Dateien, Fuses, NSIS-Assistent, fremde node-pty-Binärdateien entfernen |

Ablauf beim Start: Einzelinstanz-Sperre (ein zweiter Start holt das Fenster nach vorn) → PATH ergänzen → Server-Kindprozess
mit `PORT=0` (freier Port auf `127.0.0.1`, stört keine Entwickler-Instanz auf 4517) und `AETHER_DATA_DIR` = `userData` →
der Server-Wirt meldet Port, **Fenster-Cookie** und den Host-Namen des Fensters (`aether-<Zufall>.localhost`) über den
IPC-Kanal → Statusdatei → Cookie in die Sitzung des Fensters (`session.cookies.set`, HttpOnly, SameSite=Strict, nur für
diesen Namen) → Fenster auf `http://aether-<Zufall>.localhost:<port>/` (Chromium löst den Namen selbst zu Loopback auf). Startet der Server nicht (Rechte, kaputte Vault …), erscheint ein Dialog mit Grund und Protokollpfad. Der Server hat 60 Sekunden Zeit, sich zu melden. Meldet er keinen gültigen
Fensternamen (nicht von der Form `<name>.localhost`), bricht die Hülle mit einer Meldung ab: ein Rückfall auf `127.0.0.1` für das
Cookie gibt es bewusst nicht, weil es dort an jeden lokalen Server ginge. Das Serverprotokoll (`logs/server.log`) wird ab 5 MB beim
nächsten Start gelöscht. Beendet sich der Server später unerwartet, erscheint der Dialog „Der Aether-Server wurde unerwartet beendet“
mit „Neu starten“ und „Beenden“. Position und Größe des Fensters (und ob es maximiert war) liegen in `window-state.json`; beim Start
wird geprüft, dass der Bildschirm noch da ist. Zeigt das Fenster `ready-to-show` nicht, erscheint es nach 5 s trotzdem.

**Schließen:** Ist mehr als ein Fenster offen, schließt das Fenster ohne Rückfrage. Beim letzten Fenster: Arbeiten oder warten Agenten (`GET /api/activity`), fragt ein Dialog „N Agenten arbeiten noch“:
*Im Hintergrund weiterlaufen lassen* (Fenster zu, Server läuft, Tray-Symbol mit „Öffnen“/„Beenden“), *Beenden*
(Server wird per IPC-Nachricht sauber geschlossen — Windows kennt kein SIGTERM), *Abbrechen*. Ohne laufende Agenten beendet sich die App.

**Agenten und `aether-ctl`:** Die Hülle legt in den App-Daten (`bin/aether-ctl.cmd` bzw. `bin/aether-ctl`) einen
Wrapper an, der `bin/aether-ctl.mjs` mit Electrons Node startet, und gibt seinen Pfad als `AETHER_CTL_COMMAND` an den
Server. Der Assistenten-Prompt nennt dann diesen Aufruf statt `node …`, und die Rechteprüfung behandelt ihn wie `node <ctl>`.
`aether-ctl` meldet sich mit `AETHER_TOKEN` an, das jeder Agent für seinen Zug bekommt: nur die ctl-Routen, an seinen Chat
gebunden, nie mehr Rechte als dieser Chat (`docs/MODULES.md`, „Sicherheit“). Das Fenster-Cookie bekommt kein Agent: es
steht in keiner Umgebungsvariable und in keiner Datei.

## Sicherheit

- Fenster: `contextIsolation`, kein `nodeIntegration`, `sandbox`, kein Preload, kein IPC zur Seite, keine `<webview>`.
  Entwicklerwerkzeuge nur unpaketiert (`npm run desktop:dev`); die installierte App beendet sich bei `--remote-debugging-*`/`--inspect*`.
- Navigation nur innerhalb von `http://aether-<Zufall>.localhost:<port>`; fremde `http(s)`- und `mailto:`-Adressen öffnen den Standard-Browser
  bzw. das Mailprogramm. Neue App-Seiten (z. B. „in neuem Tab öffnen“) bekommen ein Fenster mit denselben Einstellungen; Dateien aus
  `/vault-raw` (Karten) öffnen im Browser, dort mit ihrer Sandbox-CSP. Berechtigungen nur für Benachrichtigungen, **Schreiben** in die Zwischenablage (`clipboard-sanitized-write`; Lesen ist nicht erlaubt) und Vollbild.
- Die Host-/Origin-Prüfung des Servers nimmt Namen unter `.localhost` wie `127.0.0.1` an; Seiten-Origin und Host sind
  beide `aether-<Zufall>.localhost:<port>`. Warum ein eigener Name: Cookies trennen nicht nach Port. Unter `127.0.0.1` ginge
  das Fenster-Cookie an jeden Server auf `127.0.0.1`, den die Web-Ansicht einbettet (ein Entwicklungsserver auf Port 3000
  bekäme das Geheimnis). Unter dem eigenen Namen bekommt es nur, wer genau diesen Namen auf seinem Port ausliefert und das
  Fenster dorthin bringt — dafür muss er den Namen kennen (Zufall in den App-Daten). Eine Web-Datei, die genau
  `http://aether-<Zufall>.localhost:<anderer Port>` einbettet, würde das Cookie dorthin schicken (gleicher Name, gleiche
  Site); die Web-Ansicht lehnt diesen Namen deshalb auf jedem Port ab, ebenso jeden Loopback-Namen auf dem Port der App
  (`web/src/lib/urls.ts`, `embeddable`; getestet in `tests/security-web.test.ts`). Im Entwicklungsbetrieb (Vite auf 5173)
  kennt die Seite den Port des Servers (4517) nicht; dort gilt nur der Namensschutz. Weil eine eingebettete Seite den Namen
  lesen und ihren Rahmen dorthin umleiten kann, gilt zusätzlich: die Hülle entfernt das Cookie aus jeder Anfrage an den
  Fenster-Namen auf einem anderen Port und lässt Rahmen weder dorthin navigieren noch umleiten (`desktop/frames.ts`); im
  Browser betten Web-Ansicht und Link-Knoten Seiten dieses Rechners (Loopback, `*.localhost`) `credentialless` ein, ohne
  Cookies des Browsers (`fromThisComputer`, getestet in `tests/window-host.test.ts`). Rahmen mit Vault-Dateien (Karten)
  zeigen nur Vault-Dateien; Links daraus öffnen im Standard-Browser.
- Eigene Anfragen der Hülle (`/api/activity`, Ticket für Vault-Dateien) und die Statusdatei nutzen `http://127.0.0.1:<port>`:
  Node löst `*.localhost` nicht auf jedem System auf.
- Der Server antwortet lokal nur, wer das Geheimnis seines Starts zeigt. Die Hülle bekommt es als einzige über den
  IPC-Kanal des Kindprozesses und gibt es nur dem Fenster (Cookie) und ihren eigenen Anfragen (`/api/activity`) mit. Nach
  einem Neustart des Servers setzt sie das neue Cookie, bevor das Fenster neu lädt.
- Vault-Dateien, die im Browser des Nutzers öffnen (`/vault-raw`), bekommen dort kein Cookie: die Hülle fragt den Server
  nach der Adresse mit Ticket (`?ticket=1` → Umleitung auf `/vault-raw/~<Ticket>/…`, gültig nur für diese Datei, bei einer Karte für ihren Ordner) und
  übergibt diese.
- Fuses: `runAsNode` bleibt **bewusst an** (Server-Kindprozess und `aether-ctl` brauchen es; wer die exe mit
  `ELECTRON_RUN_AS_NODE=1` startet, bekommt also ein Node — das kann er als angemeldeter Nutzer ohnehin);
  aus: `NODE_OPTIONS`, `--inspect`-Argumente (beides wirkt für die App selbst; im Node-Modus von `runAsNode` öffnet
  `--inspect` trotzdem einen Debugger — nur für den, der die exe selbst so startet, also nichts, was er nicht ohnehin
  könnte; den Server-Kindprozess startet die Hülle mit festen Argumenten); an: `onlyLoadAppFromAsar`, Cookie-Verschlüsselung.
  Aus bleibt die eingebettete asar-Integritätsprüfung: sie deckt nur `app.asar` ab, und fast alles liegt absichtlich daneben.
- Die App selbst verbindet sich nur mit `127.0.0.1` — kein Update-Server (`publish: null`), keine Telemetrie.

## Windows: Prozesse, Starter, Dateien

- **Prozessbaum beenden:** `server/proc.ts` (`killTree`) ruft unter Windows `taskkill /PID <pid> /T /F` (fester Argument-Array, ohne Shell,
  `System32\taskkill.exe`) auf; die PID stammt nur aus dem eigenen `ChildProcess`/PTY. Schlägt es fehl, folgt `child.kill()`.
  Sonst bleibt es beim bisherigen `kill(signal)`. Genutzt von Codex, Gemini und Grok (`stop()`, nach 3 s mit SIGKILL hinterher) und dem Terminal (`server/term/sessions.ts`).
  Claude Code läuft über das Agent-SDK und wird dort abgebrochen; `server/flows/` startet keine Prozesse.
- **Starter ohne Shell:** `launch()` in `server/agents/providers/exec.ts` löst npm-`.cmd`-Shims auf (`shimTarget`) und startet ein
  `.js`-Ziel mit dem Node der App (in der Hülle Electron mit `ELECTRON_RUN_AS_NODE=1`; der Server-Wirt entfernt die Variable aus
  seiner eigenen Umgebung. `jsRunner()` in `exec.ts` setzt sie für das Ziel wieder und lädt einen `--import data:text/javascript,…`-Preload,
  der sie im gestarteten Programm sofort löscht; so erbt kein Unterprozess des Agenten sie). Der Editor des Projekt-Panels darf zusätzlich über
  `cmd.exe /d /s /c` laufen, wenn ein `.cmd`/`.bat` sich nicht auflösen lässt; Argumente werden dafür nach cross-spawn/qntm
  maskiert (`cmdEscapeArg`). Codex, Gemini und Grok (`launch()` ohne `cmd`) bekommen diesen Weg nicht (Prompts können Zeilenumbrüche enthalten, cmd kann sie nicht tragen).
  Ein Editor-Eintrag, der selbst eine ausführbare Datei ist (Pfad mit Leerzeichen), zählt als ein Wort.
- **Speichern/Verschieben:** alle Umbenennungen im Server laufen über `renameRetrying` (kurze Wiederholung bei EPERM/EBUSY/EACCES).
- **Statusdatei:** Beim Start prüft `desktop/status.ts`, ob die vorhandene `desktop-status.json` noch lebt (PID läuft und Port antwortet);
  sonst wird sie entfernt (Protokollzeile). Die Einzelinstanz sichert weiter allein `requestSingleInstanceLock` (unter Windows ein
  Mutex des Systems, den ein hart beendeter Prozess freigibt); die Statusdatei verhindert keinen Start.

## Bauen

```
npm run desktop:dev       Electron gegen den gebauten Stand (mit Entwicklerwerkzeugen)
npm run desktop:dist      Installer für die aktuelle Plattform nach dist/desktop/ (Linux: AppImage)
scripts/build-windows.sh  Windows-Installer und portable exe nach dist/windows/ (unter Linux, mit Wine) — siehe WINDOWS-BUILD.md
```

## Daten

| Was | Windows | macOS | Linux |
|---|---|---|---|
| Vault | `Dokumente\Aether Vault` | `~/Documents/Aether Vault` | `~/Documents/Aether Vault` (bzw. XDG-Dokumente) |
| App-Daten (Fenster, Wrapper, Statusdatei; je Vault `vaults/<Hash>/` mit Einstellungen, Rechte-Register, Geräten, Zeitplänen, Schattenkopien) | `%APPDATA%\Aether` | `~/Library/Application Support/Aether` | `~/.config/Aether` |
| Server-Protokoll | `%APPDATA%\Aether\logs\server.log` | `~/Library/Logs/Aether/server.log` | `~/.config/Aether/logs/server.log` |

`AETHER_VAULT` überschreibt den Vault-Ort, `AETHER_DATA_DIR` den App-Daten-Ordner (er darf nicht in der Vault liegen);
`AETHER_DESKTOP_STATUS` den Pfad der Statusdatei (`desktop-status.json`
mit `pid`, `serverPid`, `port`, `url`, `vault`, `version`, `startedAt`), die Skripte und Tests zum Finden des Ports lesen.

## Voraussetzungen beim Nutzer

Keine für die App selbst. Für echte Agenten: Claude Code (`claude`, angemeldet), Codex (`codex login`), Gemini CLI (`gemini`) bzw.
Grok (`grok login`); Git empfohlen. Fehlt ein KI-Programm, steht es in den Einstellungen als „nicht installiert“, fehlt nur die Anmeldung
als „nicht angemeldet“, jeweils mit Hinweis und dem Knopf „Einrichten“ bzw. „Anmelden“: er öffnet das Terminal des Docks, tippt
Installation und Anmeldung ein (`web/src/lib/setup.ts`) und fragt den Server alle 5 s, bis die KI bereit ist (höchstens 10 Minuten).
Unter Windows geht vorher `Set-ExecutionPolicy -Scope Process Bypass` voraus, nur für dieses Terminal, weil PowerShell die `.ps1`-Starter von npm
sonst blockiert. Auf dem Handy-Zugang fehlt der Knopf (das Terminal gehört dem Fenster am Rechner). Fehlt Git, erscheint ein Hinweis
in der Seitenleiste. Der Demo-Agent funktioniert immer.

## Bekannte Grenzen

- Nicht signiert: Windows SmartScreen warnt beim ersten Start („Weitere Informationen“ → „Trotzdem ausführen“),
  macOS verlangt Rechtsklick → Öffnen. Eine Signatur lässt sich später über Umgebungsvariablen einschalten (WINDOWS-BUILD.md).
- Kein Auto-Update; eine neue Version wird über die alte installiert (Daten bleiben).
- Windows bisher nur unter Wine geprüft, nicht auf echtem Windows. macOS ungeprüft.
- Die Windows-Zweige oben (taskkill, cmd.exe-Maskierung, Shim-Auflösung) sind durch Unit-Tests mit gestelltem `process.platform` belegt, nicht auf echtem Windows.
- Unter Windows ist das Terminal (node-pty/ConPTY) unter Wine nicht prüfbar.
- Fenster-Cookie, eigener Host-Name und Ticket-Adressen in der Hülle (`setWindowCookie`, `openVaultFile`) sind typgeprüft,
  aber nicht in einem laufenden Electron-Fenster ausprobiert (die Cookie-Grenze selbst ist mit Chromium aus Playwright
  belegt, `tests/window-host.test.ts`). Die Windows-Regeln für Pfade (`:` und Punkte/Leerzeichen am Segmentende) greifen
  nur unter `win32` und sind dort ungeprüft.
