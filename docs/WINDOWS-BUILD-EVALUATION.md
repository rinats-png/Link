# Aether als Windows-Installer bauen: Evaluierung der Techniken

Stand: 2026-11-30. Gebaut und geprüft wurde in der Linux-Umgebung des Projekts; Aussagen zu echtem Windows sind als solche gekennzeichnet.
Alle Aussagen aus Repositories beruhen auf flachen Klonen (`git clone --depth 1`) vom 2026-11-30 und auf den unter "Quellen" genannten Stellen.
Was nicht nachgeprüft werden konnte, steht als **nicht geprüft** da.

## 1. Ausgangslage

**Anwendung.** Aether (früher Tessera) besteht aus einem Node.js-Server in TypeScript (Express, WebSockets, chokidar; Kindprozesse `claude`, `codex`, `git`;
Terminal über das native Modul `node-pty` 1.1.0; `@anthropic-ai/claude-agent-sdk`) und einer React-Oberfläche als statische Vite-Ausgabe, die gegen `http://127.0.0.1:<port>` läuft.
Es gibt keine Datenbank. Die Agenten rufen `bin/tessera-ctl.mjs` mit `node` auf (`package.json`, `desktop/server-host.ts`, `scripts/build-server.mjs`).

**Was ins Paket muss:** gebündelter Server (`dist/server/index.mjs`, esbuild), `dist/web`, `seed/`, `bin/tessera-ctl.mjs`, `node-pty` mit den Windows-Prebuilds
(`node_modules/node-pty/prebuilds/win32-x64/`: `conpty.node`, `pty.node`, `winpty.dll`, `winpty-agent.exe`), eine Node-Laufzeit.
**Was extern bleibt:** die CLIs `claude`, `codex`, `git` des Nutzers; die SDK-eigenen Claude-Binaries (je rund 380 MB) werden bewusst nicht mitgeliefert (`desktop/electron-builder.yml`).
Wichtig für jede Variante: Weil die Agenten `node bin/tessera-ctl.mjs` aufrufen und der Endnutzer kein Node hat, muss **jede** Lösung eine Node-kompatible Laufzeit mitbringen
(Electron tut das über `ELECTRON_RUN_AS_NODE`, siehe `desktop/server-host.ts`).

**Build-Umgebung:** Ubuntu 24.04 x86_64, 4 Kerne, 16 GB, root, kein KVM, Docker-Client ohne Daemon. Geprüft vorhanden: Wine 9.0, NSIS 3.09 (`makensis`), `osslsigncode`, `xvfb-run`, 7z,
clang, lld, ninja, llvm-lib, rustup/cargo (nur Target `x86_64-unknown-linux-gnu` installiert), Go (`/usr/local/go`), Node 22.23.5, Bun 1.4.4.
Erreichbarkeit (HTTP-Stichprobe): nodejs.org, registry.npmjs.org, index.crates.io, static.rust-lang.org, GitHub-Release-Downloads (`/releases/download/...` liefert 206), ziglang.org, codeberg.org, dl.winehq.org.
Die GitHub-REST-API und GitHub-Seiten wie `/releases` liefern 403. Der Microsoft-Downloadhost (`download.visualstudio.microsoft.com`) antwortet (404/400 auf Wurzel), ein echter xwin-Download wurde **nicht** versucht.

**Beobachtung im Projekt:** Unter `dist/desktop/` liegen bereits `win-unpacked/Aether.exe` (PE32+ x86-64), `Aether-Setup-0.1.0.exe` und `tessera-0.1.0-x64.nsis.7z`.
Die Setup-EXE ist nur 201 KB groß, das NSIS-Archiv daneben 391 MB; die entpackte Anwendung wiegt 871 MB. Das sieht nach einem unfertigen Zwischenstand des parallel laufenden Builds aus und ist hier kein Beleg für einen gelungenen Installer.
Die Größe von 871 MB ist ebenfalls nicht erklärt (Electron-EXE 239 MB, `resources` 513 MB, davon `resources/app` nur wenige MB; Ursache nicht untersucht).

## 2. Kandidaten einzeln

Einordnung vorab:
- **Alternativen für die App-Hülle (untereinander austauschbar):** Electron, Tauri, Wails, Neutralinojs, "Server-Exe + Browser" (mit mitgeliefertem Node, Node-SEA oder Bun-Compile).
- **Bausteine:** electron-builder, electron-forge, @electron/packager, cargo-xwin, NSIS, Inno Setup, WiX, Wine, MinGW-w64, Zig, `resedit`, `msitools`/`wixl`.
- **Nicht einschlägig:** PyInstaller, Nuitka (Python), .NET SDK, Dockur Windows (braucht KVM).

### 2.1 Alternativen für die App-Hülle

**Electron** (github.com/electron/electron). App-Hülle (Chromium + Node). Stand: v45.5.0, letzter Commit 2026-11-25. Lizenz MIT (plus Chromium-Hinweise, `LICENSES.chromium.html`).
Passt: ja, der Server läuft unverändert in Electrons Node (`desktop/server-host.ts`), `node-pty` lädt per N-API. Cross-Build: Electron liefert vorkompilierte Windows-Binaries, es wird nichts kompiliert; Verpacken geht auf Linux (siehe electron-builder).
Größe/RAM/Start: größter Fußabdruck aller Kandidaten (Electron-EXE 239 MB laut `dist/desktop/win-unpacked`, Chromium-Mehrprozessmodell; RAM nicht gemessen, typischerweise mehrere hundert MB). Risiko: Chromium-Sicherheitsupdates erzwingen häufige Versionssprünge.

**Tauri** (github.com/tauri-apps/tauri). App-Hülle in Rust mit System-WebView2. Stand: CLI/Crate 2.13.0, letzter Commit 2026-11-30. Lizenz Apache-2.0 oder MIT.
Passt nur mit Umbau: Node-Server als Sidecar (`externalBin`, mit mitgeliefertem `node.exe`), neues Rust-Projekt für den Start/Stopp des Servers.
Cross-Build Linux→Windows: **ja, mit Einschränkung**. `tauri-bundler` erlaubt NSIS auch unter Linux ("NSIS installers can be built in linux using cargo-xwin", `crates/tauri-bundler/src/bundle.rs`, Zeilen 51 und 196);
die Tauri-Doku nennt es "possible with caveats", weniger getestet als native Builds, MSI nur unter Windows, Signatur extern (Seite "Windows Installer"). Voraussetzungen laut Doku: `nsis`, `lld`, `llvm`, `rustup target add x86_64-pc-windows-msvc`, `cargo-xwin`; Aufruf `tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc`.
Hier fehlen noch das Rust-Target und cargo-xwin. Größe klein (Hülle wenige MB, dazu `node.exe` 87 MB), RAM moderat (WebView2 ist ein Edge-Prozessverbund). Risiken: WebView2 muss auf dem Zielrechner da sein (Doku: Bootstrapper lädt nach, offline +127 MB); Wine-Tests der Oberfläche praktisch nicht möglich (nicht geprüft); Rust-Kompilierzeit auf 4 Kernen.

**Wails** (github.com/wailsapp/wails). App-Hülle in Go mit WebView2. Stand: v3.1.0 (Tag), daneben v3.2.0-Nightlies, letzter Commit 2026-11-30; `v3/README.md` nennt v3.0.0 stabil für den Desktop. Lizenz MIT.
Passt nur mit Umbau (Go-Shell startet Node-Sidecar, wie bei Tauri). Cross-Build: Das Taskfile (`v3/internal/commands/build_assets/windows/Taskfile.yml`) verwendet "native Go cross-compilation", Docker mit Zig nur bei CGO; NSIS- und MSIX-Vorlagen liegen bei. **Nicht ausprobiert**: `wails3` ist nicht installiert, `go install` über den Go-Proxy wurde nicht getestet.
Größe klein, Go-Build schnell. Risiko: jüngster Major-Stand, kleinere Gemeinschaft als Electron/Tauri.

**Neutralinojs** (github.com/neutralinojs/neutralinojs). Leichte App-Hülle (C++ mit System-WebView), `neu build` kompiliert nichts, sondern packt Ressourcen zu den fertigen Binaries (README: "No compilation"). Stand: v6.11.0, letzter Commit 2026-11-30. Lizenz MIT (Teile WTFPL).
Passt wie Tauri/Wails nur über Node-Sidecar. Cross-Build trivial, aber **kein Installer-Erzeuger**: NSIS muss selbst geschrieben werden. Kleines Projekt; für diesen Zweck nur ein Nebenkandidat.

**Server-Exe + Standardbrowser** (kein eigenes Fenster). Drei Spielarten:
- *Mitgeliefertes `node.exe` plus Klartext-Dateien* (kein SEA nötig): `node.exe` v22.23.5 (87 MB, SHA-256 gegen `SHASUMS256.txt` geprüft) startet `dist/server/index.mjs`; ein winziges Start-Programm (C mit MinGW, `-mwindows`) oder eine NSIS-Verknüpfung öffnet den Browser. `node-pty` bleibt als normale Datei. **Hier getestet:** `node.exe` läuft unter Wine 9.0 (`process.platform = win32`), ein HTTP-Server auf 127.0.0.1 antwortet; `node-pty` aus dem Projekt lädt unter Wine, `spawn('cmd.exe')` endet mit Exit 0, liefert dort aber keine Daten (Wine-ConPTY, unter echtem Windows nicht aussagekräftig).
- *Node-SEA* (nodejs.org/api/single-executable-applications): stabil nur "1.1 Active development", Native Addons müssen zur Laufzeit in eine Temp-Datei geschrieben und mit `process.dlopen` geladen werden; die Doku beschreibt keine Windows-Cross-Build-Anleitung ("Cross-building from Linux isn't among the tested workflows"). Für einen Server mit esbuild-Bündel, Kindprozessen und `node-pty` bringt SEA gegenüber Klartext-Dateien nur Nachteile.
- *Bun-Compile* (`bun build --compile --target=bun-windows-x64`, `docs/compiler/executables.mdx`): Cross-Build dokumentiert; `.node`-Dateien lassen sich einbetten; Icon/Version-Metadaten gehen beim Cross-Build **nicht** (nur `hideConsole`). Bun ist nicht Node: `node-pty` und das Agent-SDK unter Bun sind **nicht geprüft**, `Bun.Terminal` (ConPTY) würde einen Umbau von `server/term/` bedeuten. Bun 1.4.4, Lizenz MIT mit eingebundenem JavaScriptCore (siehe `LICENSE.md` im Repo).
Alle drei: Der Server läuft im Standardbrowser des Nutzers, ohne eigenes Fenster, ohne Tray, ohne Auto-Update, und fremde Webseiten im selben Browser teilen sich den Loopback mit dem Server (DNS-Rebinding/CSRF-Fläche, vgl. Sicherheitskriterium).

### 2.2 Bausteine

**electron-builder** (github.com/electron-userland/electron-builder). Installer-Erzeuger/Packager für Electron. Stand: stabil 26.18.0 (npm `latest`), 26.18.1 (`v26`), 27.0.0-alpha.15 (`next`); letzter Commit 2026-11-29. MIT. Das Projekt hängt an `^26.18.0`.
Cross-Build Linux→Windows: **ja, mit Wine**. Doku `website/docs/features/multi-platform-build.md`: Abschnitt "Build for Windows on Linux", Wine 2.0+ oder Docker-Image `electronuserland/builder:wine`; `website/docs/architecture.md` Zeile 191: "Wine is used to run NSIS ... The Electron binary itself is compiled natively". Neuere Stände laden NSIS als geprüftes Toolset (3.13) und entpacken den Uninstaller ohne Wine (`packages/app-builder-lib/CHANGELOG.md`); Wine bleibt für Ressourcen-Editierung (rcedit) und teils Signatur. Ab v27 läuft die Ressourcen-Editierung immer (`signAndEditExecutable: false` entfällt, `website/docs/migration/v26-to-v27.md` Zeile 80); in v26 lässt sie sich abschalten, dann fehlen Symbol und Versionsinfo in der EXE (Ersatz ohne Wine: npm `resedit` 3.1.1, MIT, nicht ausprobiert). Docker-Daemon ist hier nicht vorhanden, das Wine-Image entfällt also.
Offene Issues zum Thema Cross-Build: **nicht geprüft** (GitHub-API gesperrt; eine Seitensuche ergab 0 Treffer, was wegen der groben Suche wenig aussagt).

**electron-forge** (github.com/electron/forge, v8.0.1) und **@electron/packager** (v20.3.1, BSD-2): Alternativen zu electron-builder. Packager erzeugt nur den Ordner, keinen Installer; Forge hat NSIS nicht selbst, `packages/electron-forge-maker-nsis` im electron-builder-Repo bindet NSIS an. Kein Vorteil gegenüber electron-builder, der den NSIS-Assistenten bereits fertig mitbringt.

**cargo-xwin** (github.com/rust-cross/cargo-xwin). Compiler-Hilfe: Cross-Kompilieren von Rust nach `*-pc-windows-msvc` mit clang-cl und dem von xwin geladenen MS-CRT/Windows-SDK. Stand: v0.24.2, letzter Commit 2026-11-26. MIT; **die geladenen Microsoft-Bibliotheken unterliegen der MS-Lizenz** (README fordert Zustimmung, `go.microsoft.com/fwlink/?LinkId=2086102`). Voraussetzungen laut README: clang, llvm-tools; hier clang/lld/ninja vorhanden. Gebraucht nur bei Tauri.

**NSIS** (github.com/kichik/nsis). Installer-Erzeuger, läuft nativ unter Linux (`makensis` 3.09 hier installiert; Tags bis 3.13). zlib-artige Lizenz (`COPYING`). Nutzen: electron-builder, Tauri und WinBridge erzeugen darüber ihre Setup-EXE.

**Inno Setup** (github.com/jrsoftware/issrc). Installer-Erzeuger, Version 7.2.0.0 (Tag `is-7_2_0_0`), letzter Commit 2026-11-26, eigene freie Lizenz (`license.txt`). Der Compiler ist ein Windows-Programm; unter Linux nur mit Wine (gängige Praxis, hier **nicht ausprobiert**).

**WiX Toolset** (github.com/wixtoolset/wix). MSI-Erzeuger, v7.0.1, letzter Commit 2026-11-28. MS-RL **plus "Open Source Maintenance Fee"** (README): Nutzung zur Umsatzerzielung erfordert die Gebühr, also nicht kostenfrei im Sinne der Vorgabe. Die Tauri-Doku nennt MSI nur unter Windows. Für dieses Projekt ungeeignet.

**Wine** (github.com/wine-mirror/wine). Testumgebung und Brücke für Windows-Werkzeuge; Stand: Entwicklerversion 11.23, Ubuntu 24.04 liefert 9.0 (hier installiert). LGPL. Wine ersetzt keine Windows-Abnahme (siehe Abschnitt 6).

**MinGW-w64** (github.com/mingw-w64/mingw-w64, v14.0.0) und **Zig** (jetzt auf Codeberg; das GitHub-Repo trägt nur den Umzugshinweis, letzter GitHub-Tag 0.15.2; MIT): C-Cross-Compiler. Gebraucht höchstens für ein winziges Start-Programm; `node-pty` kommt mit fertigen Windows-Prebuilds. Zig-Stand auf Codeberg: **nicht geprüft**.

**WinBridge** (github.com/Dhiva-Labs/WinBridge): existiert, öffentlich, siehe Abschnitt 2.3.

### 2.3 WinBridge

Existiert und ist öffentlich (MIT, Copyright 2026 Dhiva Labs). Es ist ein **Kommandozeilenprogramm in Dart** (`pubspec.yaml`, `bin/winbridge.dart`), das Projekte erkennt und je nach Sprache (Go, Rust, .NET, C/C++, Flutter) einen Windows-Cross-Build startet,
die EXE auf ein gültiges PE32+-Format prüft, Programme unter einem selbst verwalteten Wine ausführt (`winbridge run`) und mit `winbridge package` einen NSIS-Installer (unter Wine) erzeugt. Letzter Commit 2026-11-10; Release v0.5.0 laut `CHANGELOG.md` (2026-10-16), im Repo sind aber nur die Tags v0.1.0 bis v0.4.0 vorhanden; ein flacher Klon zeigt 1 Commit.
`COMPATIBILITY.md` listet genau zwei Zeilen (ein eigenes C-Beispiel), "maintainer-verified". **Node.js, Electron, Tauri oder Wails kennt es nicht** (Suche in README/Docs: kein Treffer). Der Nutzen für Aether wäre allenfalls ein Umweg zum selben NSIS-unter-Wine-Ablauf; ein eigener Gewinn gegenüber electron-builder ist nicht erkennbar. Es lädt Go, Zig und Wine selbst nach.

### 2.4 Nicht einschlägig

- **PyInstaller** (v6.22.3) und **Nuitka** (4.4, AGPL-3.0 für den Compiler): packen Python-Programme; Aether hat keinen Python-Anteil.
- **.NET SDK** (github.com/dotnet/sdk, MIT, 10.0.404): könnte ein Start-Programm bauen (`dotnet publish -r win-x64`, so macht es WinBridge), bringt aber eine Zusatztechnik für denselben Zweck wie ein C-Launcher.
- **Dockur Windows** (MIT): Windows in einem Container, **verlangt KVM** (`readme.md`: `--device=/dev/kvm`, "Docker or Podman on a Linux host with KVM support"). Hier nicht lauffähig.
- **@yao-pkg/pkg** (v6.26.1, MIT): packt Node-Projekte zu einer EXE, kann Cross-Build; Native Addons werden beim Start in einen Cache (`%LOCALAPPDATA%`) entpackt (Doku "Native addons"). Gegenüber mitgeliefertem `node.exe` bringt es nichts, was Aether braucht, und der Server startet andere Prozesse und liest `seed/`/`dist/web` von der Platte. Nur Nebenkandidat der Server-Exe-Variante.

## 3. Gewichtete Entscheidungsmatrix

**Begründung der Gewichte.** Zuerst zählt, ob das Ergebnis hier überhaupt gebaut werden kann und zum vorhandenen Stack passt (Cross-Build 14, Stack 12), danach, ob ein vollwertiger Installer mit Assistent entsteht (10) und ob Umbau und Abhängigkeiten klein bleiben (8).
Größe, Speicher, Sicherheit und Testbarkeit tragen mittlere Gewichte, weil sie die Nutzbarkeit prägen, aber den Bau nicht verhindern; Lizenz und Kosten sind niedrig gewichtet, weil alle Kandidaten kostenfrei sind und sich nur in Nuancen unterscheiden.

Skala 1 (schlecht) bis 5 (sehr gut). Spalten: **A** Electron + electron-builder (NSIS), **B** Tauri + Node-Sidecar + cargo-xwin, **C** Wails 3 + Node-Sidecar, **D1** mitgeliefertes Node + Browser + NSIS, **D2** Bun-Compile + Browser + NSIS, **E** Neutralinojs + Node-Sidecar + eigenes NSIS.

| # | Kriterium | Gew. | A | B | C | D1 | D2 | E |
|---|---|---|---|---|---|---|---|---|
| 1 | Kompatibilität mit dem Stack | 12 | 5 | 3 | 3 | 5 | 2 | 3 |
| 2 | Baubarkeit hier (Cross-Build) | 14 | 4 | 3 | 4 | 5 | 4 | 4 |
| 3 | Installierbare EXE mit Assistent | 10 | 5 | 4 | 4 | 4 | 4 | 3 |
| 4 | Zuverlässigkeit, Projektstabilität | 8 | 5 | 4 | 3 | 4 | 3 | 3 |
| 5 | Sicherheitsrisiken | 7 | 3 | 4 | 4 | 2 | 2 | 3 |
| 6 | Lizenz | 4 | 5 | 4 | 5 | 5 | 4 | 5 |
| 7 | Größe der Anwendung | 6 | 2 | 4 | 4 | 4 | 4 | 4 |
| 8 | Speicher, Laufzeit | 6 | 2 | 4 | 4 | 4 | 4 | 4 |
| 9 | Build-Geschwindigkeit, Ressourcen | 4 | 3 | 2 | 4 | 5 | 4 | 5 |
| 10 | Zusatzabhängigkeiten, Umbauaufwand | 8 | 5 | 2 | 2 | 3 | 1 | 3 |
| 11 | Langfristige Wartbarkeit | 5 | 4 | 4 | 3 | 4 | 2 | 3 |
| 12 | Reproduzierbarkeit | 4 | 4 | 3 | 4 | 5 | 4 | 4 |
| 13 | Automatisierte Tests (Wine) | 7 | 3 | 2 | 2 | 4 | 3 | 2 |
| 14 | Kostenfreiheit | 5 | 5 | 5 | 5 | 5 | 5 | 5 |
| | **Summe (max. 500)** | 100 | **405** | **337** | **354** | **421** | **318** | **349** |

Rangfolge: 1. D1 (421), 2. A (405), 3. C (354), 4. E (349), 5. B (337), 6. D2 (318).

Begründungen je Zeile (ein Halbsatz):
1. A: derselbe Server in Electrons Node, bereits umgesetzt; D1: Node 22 unverändert; B/C/E: Node-Sidecar plus neue Hülle; D2: Bun ist nicht Node, `node-pty` und SDK ungeprüft.
2. D1: nur Dateien kopieren und `makensis` (kein Kompilieren, kein Wine); A: Electron vorkompiliert, Wine für rcedit; C: Go-Cross-Build ohne CGO laut Taskfile, nicht ausprobiert; E: nichts zu kompilieren; D2: dokumentiert, aber ohne Icon/Metadaten; B: nur "possible with caveats", MS-SDK-Download, Rust-Target fehlt.
3. A: NSIS-Assistent, Pro-Benutzer/Pro-Rechner, Deinstaller, Updater fertig; B/C: NSIS-Vorlagen vorhanden; D1/D2: eigenes NSIS-Skript, voll möglich aber selbst zu schreiben; E: kein Installer-Erzeuger.
4. A: größte Gemeinschaft, aktuelle Stände; B: aktiv, aber Cross-Build als weniger getestet bezeichnet; C: jüngster Major; D1: Node-LTS; D2: schnelllebig; E: kleines Projekt.
5. A: Chromium-Angriffsfläche, ständige Updates; B/C: kleine Hülle, WebView2 wird von Microsoft gepflegt; D1/D2: Aether im Alltagsbrowser, Loopback mit anderen Tabs geteilt; E: eigene IPC mit Token, wenig geprüft.
6. Alle frei; B: MS-SDK-Lizenz bei xwin; D2: JavaScriptCore im Bun-Binary.
7. A: 239 MB EXE, beobachtet 871 MB entpackt; die anderen: Hülle klein plus `node.exe` 87 MB.
8. A: Chromium-Mehrprozess; übrige: Edge-WebView oder bereits laufender Browser (nicht gemessen).
9. A: 871 MB komprimieren dauert; B: Rust-Neuübersetzung; D1/E: Sekunden.
10. A: nichts zu ändern; D1: Start-Programm, Browser-Start, Beenden, ctl-Aufruf; B/C: neue Hülle in Rust/Go; D2: Server und Terminal auf Bun portieren; E: Hülle konfigurieren plus Installer.
11. A: Electron-Hauptversion alle paar Wochen; D2: zwei Laufzeiten pflegen.
12. D1: feste Dateien mit Prüfsumme; A: Toolsets mit Prüfsummen, aber Host-Wine; B: SDK-Version muss festgenagelt werden.
13. D1: `node.exe` und HTTP-Server hier unter Wine geprüft; A: Docker-Image `wine-chrome` für Electron-Tests existiert, Fenster unter Wine ungeprüft; B/C/E: WebView2 unter Wine nicht geprüft.
14. Alle kostenfrei.

**Sensitivität.** Verschiebt man die Gewichte (Sicherheit 14, Cross-Build 10, Testbarkeit 3), liegen A 403 und D1 404 gleichauf. Gewichtet man Stack, Installer und Projektstabilität höher und Größe/Speicher niedriger, führt A (423 : 423 bzw. 429 : 418).
**D1 und A sind damit praktisch gleichauf; der Abstand von 16 Punkten (3 %) ist kleiner als die Unsicherheit der Einzelwerte.** Tauri, Wails, Neutralino und Bun liegen in allen Varianten klar dahinter. Die Matrix bestätigt Electron also nicht eindeutig; sie zeigt, dass es nicht die einzig gute Wahl ist.
Was die Matrix nicht abbildet: ein eigenes App-Fenster, Tray und Auto-Update. Sie sind in der Vorgabe nicht genannt; wenn der Auftraggeber sie erwartet, entscheidet das für A.

## 4. Empfehlung und Rückfallreihenfolge

**Empfehlung.** Electron + electron-builder (NSIS) als Hauptweg beibehalten, **aber** die Variante D1 (mitgeliefertes `node.exe` + gebündelter Server + NSIS, Start im Browser) als zweiten, billigen Weg mitführen.
Gründe: A liefert ein Fenster, einen vollwertigen Assistenten und einen Update-Weg ohne Umbau; D1 ist bei Größe, Baubarkeit und Reproduzierbarkeit besser und braucht kein Wine zum Bauen. Tauri, Wails, Neutralino und Bun-Compile bringen hier keinen Vorteil, der ihren Umbau rechtfertigt.
Vorbehalt: Ob ein Electron-Installer in dieser Umgebung vollständig und mit passender Größe entsteht, ist am vorhandenen Zwischenstand nicht belegt (Setup-EXE 201 KB, 871 MB entpackt); das ist zuerst zu klären.

Einordnung in die Prioritätenfolge des Auftraggebers:

1. **Native Kompilierung:** nicht möglich (kein Windows).
2. **Direkter Cross-Build (kein Wine, kein Container):** hier D1 (Dateien + `makensis`), außerdem Electron mit electron-builder 26 und `signAndEditExecutable: false` (Verlust von Symbol und Versionsinfo; Ersatz `resedit`, ungetestet). Tauri/cargo-xwin gehört ebenfalls hierher, braucht aber Rust-Target, cargo-xwin und den MS-SDK-Download.
3. **Containerbasierter Cross-Build:** `electronuserland/builder:wine` oder `messense/cargo-xwin`; hier nicht möglich, solange kein Docker-Daemon läuft (Podman wurde nicht geprüft).
4. **Build mit Wine:** der jetzige electron-builder-Weg (Wine 9.0 vorhanden). Funktioniert nach Doku; Risiko sind Wine-Eigenheiten bei rcedit und Signatur.
5. **Windows-VM / eigene Windows-Maschine:** ohne KVM nur eine eigene Maschine; eine Wine- oder Emulationsumgebung ersetzt sie nicht.

**Rückfallreihenfolge, wenn der erste Weg scheitert:**
1. Electron-Build scheitert an Wine/rcedit: `signAndEditExecutable: false` (v26) und die EXE-Metadaten mit `resedit` in einem `afterPack`-Hook setzen. Nötig: kleines Skript, kein neuer Dienst.
2. Electron-Installer zu groß oder unvollständig: Inhalt von `resources` prüfen und `files` enger fassen; erst dann über D1 nachdenken.
3. D1 als eigenständiges Paket: `node.exe` v22.23.5 (Prüfsumme prüfen), `dist/server`, `dist/web`, `seed`, `bin`, `node-pty` (win32-x64-Prebuilds), ein C-Startprogramm mit MinGW (`gcc-mingw-w64`, apt) und ein NSIS-Skript. Nötig: Start/Stopp-Logik, Port-Wahl und ein `node`-Aufruf für `tessera-ctl` (z. B. `node.exe` im PATH der Kindprozesse). Aufwand: Tage, nicht Wochen.
4. Tauri oder Wails: nur, wenn ein schlankes Fenster ohne Chromium gefordert wird; Aufwand Wochen, mit Rust bzw. Go als neue Sprache im Projekt.
5. Windows-Maschine des Auftraggebers: letzte Stufe, siehe Abschnitt 6.

## 5. Installer-Erzeuger im Vergleich

| | NSIS | Inno Setup | WiX / MSI | MSIX |
|---|---|---|---|---|
| Unter Linux baubar? | ja, nativ (`makensis` 3.09 hier; von electron-builder und Tauri genutzt) | nur über Wine (nicht geprüft) | Tauri-Doku: MSI nur unter Windows; `msitools`/`wixl` (apt 0.103) baut MSI nativ, aber nur einen Teil der WiX-Sprache (nicht geprüft) | nein: "MSIX packaging tools are Windows-only" (`electron-builder/website/docs/msix.md`, Zeile 276) |
| Assistent | ja (MUI2-Seiten, Verzeichniswahl) | ja | ja (WixUI, aufwendiger) | System-Dialog des App-Installers |
| Installation ohne Adminrechte | ja (Pro-Benutzer-Modus; electron-builder `perMachine: false`, Tauri-Standard `%LOCALAPPDATA%`) | ja (`PrivilegesRequired=lowest`) | per-User-MSI möglich (electron-builder `msi.md`: `perMachine: false`) | ja, nach Vertrauen des Zertifikats |
| Update an Ort und Stelle | ja (neuer Installer über alter Installation; electron-updater) | ja (gleiche AppId) | ja über `upgradeCode` | ja über Paketfamilie |
| Deinstallation | ja (eigener Uninstaller) | ja | ja | ja |
| Eintrag unter "Installierte Apps" | ja (Registry-Schlüssel, von electron-builder erzeugt) | ja | ja | ja |
| Lizenz/Kosten | zlib-artig, frei | frei, eigene Lizenz | MS-RL + Maintenance Fee | Werkzeuge Windows-SDK |

Aussagen zu Inno Setup, WiX und MSIX in den Zeilen "Assistent" bis "Eintrag" stützen sich auf allgemeine Kenntnis und die genannten Doku-Stellen, nicht auf eigenes Ausprobieren. Für NSIS ist nur die Linux-Baubarkeit hier gelaufen (Tool vorhanden), eine Installation unter Windows nicht.

## 6. Was sich hier nicht prüfen lässt

- **Echte Windows-Abnahme:** Installieren, Starten, Deinstallieren, Update, Terminal (ConPTY), Start von `claude`/`codex`/`git` unter echtem Windows 10/11. Wine bildet das nur ungefähr ab (hier: ConPTY lieferte unter Wine keine Daten).
- **SmartScreen:** ohne Signatur und ohne Ruf zeigt Windows die Warnung "Unbekannter Herausgeber". Unter Linux lässt sich nur das Signieren selbst testen (`osslsigncode`), nicht die Wirkung beim Nutzer.
- **Signatur:** ein Zertifikat (Code-Signing/EV oder Cloud-Signatur) liegt nicht vor; Kosten und Beschaffung sind Sache des Auftraggebers. Die Vorgabe "kostenfrei" gilt dafür nicht.
- WebView2-Verhalten (Tauri, Wails, Neutralino), echte RAM-Werte, Installergrößen der Alternativen und Download des MS-SDK für cargo-xwin: nicht gemessen.
- Offene Issues zum Cross-Build der einzelnen Projekte: nicht ausgewertet (API gesperrt).

**Kleinste Maßnahme des Auftraggebers:** eine Windows-10/11-Maschine oder -VM (auch ein Testrechner) und die erzeugte Setup-EXE dort einmal manuell durchspielen: Installieren ohne Adminrechte, Aether starten, Terminal öffnen, `claude --version` im Terminal, Deinstallieren; dazu den SmartScreen-Hinweis ansehen. Das schließt den größten Teil der Lücke ohne Zertifikat.

## 7. Quellen

Projekt:
- `/home/user/Link/package.json` (Skripte, Abhängigkeiten, electron-builder `^26.18.0`, Electron `^45.5.0`), `desktop/electron-builder.yml`, `desktop/server-host.ts`, `scripts/build-server.mjs`, `server/term/sessions.ts` (lädt `node-pty` per `require`).
- `/home/user/Link/dist/desktop/` (vorhandene Artefakte, Größen per `ls`/`du`/`file`).

Repositories (flache Klone unter dem Scratchpad `eval/`, Stand 2026-11-30):
- WinBridge: `README.md`, `CHANGELOG.md`, `COMPATIBILITY.md`, `docs/packaging.md`, `LICENSE`; Tags per `git ls-remote`.
- electron-builder: `website/docs/features/multi-platform-build.md` ("Build for Windows on Linux", Docker-Images), `website/docs/architecture.md` Z. 180-191, `website/docs/features/code-signing/code-signing-win.md` Z. 107 und 298, `website/docs/migration/v26-to-v27.md` Z. 79-80, `website/docs/msix.md` Z. 276, `website/docs/msi.md`, `packages/app-builder-lib/CHANGELOG.md` (NSIS-Toolset 2.0.4, Wine-Toolset), `packages/app-builder-lib/src/toolsets/wine.ts`; npm `dist-tags`.
- Electron: Tags v45.4.1/v45.5.0 (`git ls-remote`), `LICENSE`.
- Tauri: `crates/tauri-bundler/src/bundle.rs` Z. 51, 73, 196 (NSIS unter Linux/macOS mit cargo-xwin), `crates/tauri-bundler/src/bundle/windows/nsis/mod.rs` (system-`makensis`, Ressourcen unter `/usr/share/nsis`, Plugin-Download von GitHub), `crates/tauri-cli/Cargo.toml` (2.13.0); Doku-Seite https://v2.tauri.app/distribute/windows-installer/ (Cross-Build nur NSIS, MSI nur Windows, WebView2-Modi, Installationsmodi).
- cargo-xwin: `README.md` (Voraussetzungen, MS-Lizenz-Hinweis, Docker-Image), `Cargo.toml` 0.24.2.
- Wails: `v3/README.md`, `v3/internal/commands/build_assets/windows/Taskfile.yml`, Tags (v3.1.0, Nightlies).
- Bun: `docs/compiler/executables.mdx` (Cross-Compile, `.node` einbetten, Windows-Flags nicht beim Cross-Build, Z. 1175), `docs/runtime/child-process.mdx` Z. 343-451 (`Bun.Terminal`, ConPTY), `LICENSE.md`.
- Node-SEA: https://nodejs.org/api/single-executable-applications.html (Native Addons, Cross-Build-Hinweis, Stabilität).
- @yao-pkg/pkg: `README.md`, https://yao-pkg.github.io/pkg/guide/native-addons.
- Dockur Windows: `readme.md` (KVM-Voraussetzung), `license.md` (MIT).
- Wine (`LICENSE`, `COPYING.LIB`, Tags bis wine-11.23), NSIS (`COPYING`, Tags), Inno Setup (`license.txt`, `README.md`, Tag `is-7_2_0_0`), WiX (`README.md` Abschnitt "Open Source Maintenance Fee", `LICENSE.TXT`, Tag v7.0.1), MinGW-w64 (`COPYING`, Tag v14.0.0), Zig (`README.md`: "Moved to Codeberg", `LICENSE` MIT), Nuitka (`LICENSE.txt` AGPL-3.0, `README.rst`), PyInstaller (`COPYING.txt`, Tag v6.22.3), .NET SDK (`LICENSE.TXT` MIT, Tag v10.0.404), Neutralinojs (`README.md`, `LICENSE`, Tag v6.11.0).
- npm-Metadaten (`npm view`): `resedit` 3.1.1 MIT, `rcedit` 5.0.2 MIT, `@yao-pkg/pkg` 6.26.1 MIT, `@neutralinojs/neu` 11.8.0 MIT, `@tauri-apps/cli` 2.13.0, `@electron-forge/cli` 8.0.1, `@electron/packager` 20.3.1 BSD-2, `node-pty` 1.1.0 MIT, `postject` 1.0.0-alpha.6 (zuletzt 2023).
- `apt-cache policy`: `wixl`/`msitools` 0.103, `innoextract` 1.9.

Eigene Versuche (Scratchpad `winetest/`): `node.exe` v22.23.5 von nodejs.org, SHA-256 gegen `SHASUMS256.txt` identisch; unter Wine 9.0 (`xvfb-run`, eigener Prefix) lief ein Skript mit HTTP-Server auf 127.0.0.1 (Ausgabe `win32 x64`, `http ok`); Ausgabe über Pipe schlug mit `EBADF` fehl (Datei-Ausgabe funktioniert); `node-pty` lud, `spawn('cmd.exe')` beendete mit Code 0, ohne Daten zu liefern.
