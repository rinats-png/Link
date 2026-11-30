# Tessera — Plan

Ein eigenständiger Nachbau des Konzepts hinter Morphy (appmorphy.com): ein ruhiger Arbeitsplatz, in dem
mehrere KI-Agenten nebeneinander auf Canvases arbeiten und alles, was entsteht, als normale Dateien in
einem eigenen Ordner liegt.

**Was das ist und was nicht.** Grundlage sind ausschließlich die öffentliche Website und die öffentlichen
Docs (Funktionsbeschreibungen). Code, Name, Texte, Bilder und Design des Originals werden nicht übernommen,
und die App-Binaries werden nicht dekompiliert. Tessera hat einen eigenen Namen, eigenes Design, eigenen Code.
Es gibt keine Bezahlschranke: alles, was im Original „Pro“ ist und hier gebaut wird, ist einfach da.

## 1. Was erkannt wurde (Recon)

Das Original ist eine Desktop-App (Windows/Mac/Linux). Die tragenden Ideen:

| # | Idee | Kern |
|---|------|------|
| 1 | Vault | Ein Ordner auf dem Rechner. Chat = `.chat`, Notiz = `.md`, Canvas = `.canvas` (JSON Canvas, Obsidian-kompatibel), Karte = `.html`, Fokus = `.focus`, Web-Seite = `.url`. Die Seitenleiste **ist** dieser Ordner. |
| 2 | Canvas | Endlose Fläche: schwenken, zoomen (15–250 %), Übersichtskarte, Dinge anordnen, auswählen, einfärben. Eine Canvas zeigt Dateien nur an; vom Canvas nehmen ≠ löschen. |
| 3 | Agenten | Jeder Chat ist ein vollwertiger Agent mit eigener KI, eigenem Modell, eigenen Rechten und eigenem Ordner. Mehrere laufen gleichzeitig und sichtbar. Es werden die CLIs genutzt, für die man schon ein Konto hat (Claude Code, Codex …). |
| 4 | Projekte | Vault-Ordner, verknüpft mit einem Arbeitsordner (Repo). Chats darin arbeiten dort, mit Terminal. |
| 5 | Karten | Man bittet um ein Dashboard/Tool, der Agent schreibt eine `.html`-Datei, sie erscheint als lebende Karte neben dem Chat, abgeschottet in einer Sandbox, mit eigenem Datenspeicher. |
| 6 | Fokus | Auswahl → „Fokus“: die Chats füllen den Bildschirm nebeneinander; als Ansicht gespeichert. |
| 7 | Flows | Rahmen mit Chats/Karten, durch Pfeile verbunden: Ist ein Chat fertig, geht seine Antwort an den nächsten. |
| 8 | Drumherum | Tabs, geteilte Ansicht, Befehlspalette (Strg+K), Hell/Dunkel, Suche, Papierkorb (3 Tage), Notizen. |

Bewusst **nicht** in dieser Version: Plugin-Marktplatz, Spracheingabe, Rangliste, Skins/Wallpaper, Maskottchen.
Das vollständige Inventar, die Schwächen des Vorbilds und was Tessera besser macht: `docs/ANALYSE.md`.

## 2. Architektur

Lokale Web-App statt Electron-Hülle: ein Node-Server auf dem eigenen Rechner (Dateien, Agenten-Prozesse,
Terminal) und eine React-Oberfläche im Browser. Das lässt sich überall starten und automatisiert testen;
eine Desktop-Hülle kann später ohne Umbau darumgelegt werden.

```
shared/types.ts      Vertrag: Dateiformate, REST-Routen, WS-Events          ← einzige Quelle der Wahrheit
server/              Node 22 + TypeScript (tsx), express + ws + chokidar
  vault/             Dateibaum, Lesen/Schreiben, Verschieben mit Verweis-Nachzug, Papierkorb, Watcher
  agents/            Runner, Provider-Adapter (claude, codex, demo), Chat-Persistenz, Warteschlange
  flows/             Flow-Engine: Antworten entlang der Pfeile weiterreichen
  term/              Terminal je Projekt (node-pty, Fallback ohne PTY)
bin/tessera-ctl.mjs  Kommandozeile für Agenten: Karte platzieren, Chat anlegen, Nachricht senden
web/                 Vite + React + TypeScript, zustand, reines CSS mit Tokens
  src/lib/           api.ts (REST), ws.ts (Events)
  src/store/         vault, tabs, chats, settings
  src/app/           Shell: Seitenleiste, Tabs, geteilte Ansicht, Befehlspalette, Einstellungen
  src/canvas/        Canvas-Engine: Viewport, Knoten, Auswahl, Größe, Pfeile, Rahmen, Übersichtskarte
  src/views/         Inhalte, überall wiederverwendet: ChatView, NoteView, CardView, ImageView, WebView
  src/focus/         Fokus-Ansicht
seed/                Beispiel-Vault für den ersten Start
tests/               vitest (Server-Logik) + Playwright (Oberfläche, Ende-zu-Ende)
```

Laufzeit: Server auf Port **4517** (liefert im Produktivmodus auch das gebaute Web aus), Vite-Dev auf 5173
mit Proxy für `/api`, `/ws`, `/vault-raw`. Vault: `TESSERA_VAULT` oder `~/Tessera Vault`; im Dev-Modus
`./.vault-dev`, beim ersten Start aus `seed/` befüllt. App-eigene Daten liegen versteckt in `<vault>/.tessera/`
(Projekt-Verknüpfungen, Reihenfolge, Kartendaten, Papierkorb, Einstellungen).

**View-Registry.** `web/src/views/registry.ts` bildet `EntryKind → React-Komponente` ab
(`ViewProps = { path: string; mode: 'tab' | 'canvas' | 'focus'; active: boolean }`). Canvas, Tabs und Fokus
rendern Inhalte ausschließlich darüber. So können Canvas-Engine und Views unabhängig gebaut werden.

**Agenten.** Der Server ist alleiniger Schreiber einer `.chat`-Datei. `send` hängt die Nutzer-Nachricht an,
startet das Provider-CLI im Arbeitsordner des Chats (nächster verknüpfter Projektordner aufwärts, sonst der
Vault-Ordner des Chats) und übersetzt dessen Ereignisstrom in `chat.delta` / `chat.step` / `chat.status`.
Der Claude-Adapter nutzt `claude -p --output-format stream-json --verbose --include-partial-messages`
und setzt Folgezüge mit `--resume <sessionId>` fort; der Demo-Adapter simuliert einen Agenten ohne Konto
(für Tests und zum Ausprobieren). Agenten bekommen per angehängtem System-Prompt erklärt, wie sie mit
`tessera-ctl` Karten platzieren.

**Karten.** `<iframe sandbox="allow-scripts allow-forms" src="/vault-raw/…">` → eigener, undurchsichtiger
Origin, kein Zugriff auf App, Dateien oder Schlüssel. Kommunikation nur über die `tessera.*`-Nachrichten
aus `shared/types.ts`. Dateiänderung → Karte lädt neu.

**Flows.** Ein Rahmen (`group`) mit `flow` in der `.canvas`-Datei. Knoten, deren Mittelpunkt im Rahmen
liegt, gehören dazu. Beendet ein Chat einen Zug, reicht die Engine die Antwort entlang seiner ausgehenden
Pfeile weiter: an einen Chat als nächste Nachricht, an eine Notiz als Anhang, an eine Karte als Daten.
Start: an alle Knoten ohne eingehenden Pfeil. Schutz vor Endlosschleifen: höchstens 24 Weitergaben je Lauf.

## 3. Modell-Routing

| Rolle | Modell | Aufgaben |
|-------|--------|----------|
| Erkennen, Planen, Vertrag, Abnahme | **Fable 5.2** | Recon der Website/Docs, dieser Plan, `shared/types.ts`, Integration, Endprüfung im Browser |
| Schwer | **Opus 5.5** | Fundament, Agenten-Laufzeit, Canvas-Engine, Flow-Engine, Flow-Oberfläche + Fokus, Änderungen/Review, Code-Review |
| Mittel | **Sonnet 5.5** | Chat-Oberfläche, Inhalts-Views, Shell, Dock/Terminal, Zeitpläne/Verbrauch/Suche, Fernzugriff, E2E-Tests, Startseite, Changelog-Auswertung |
| Leicht | **Haiku 5.5** | README, Beispiel-Vault, kleine Aufräumarbeiten |

## 4. Phasen

Der Umfang ist seit der ersten Fassung gewachsen: Nach der vollständigen Durchsicht der Docs und des Changelogs
(siehe `docs/ANALYSE.md`) kommen Review mit Zeilenkommentaren, Zug rückgängig, eigene Kopie, Verbrauch,
Modell-Routing, Zeitpläne, Volltextsuche, Inbox und Fernzugriff dazu.

**Phase 0 — Erkennen und Planen (Fable).** Website, 33 Docs-Seiten, Changelog, Roadmap und Vergleichsartikel
ausgewertet; 11 Repos eingerichtet; Vertrag (`shared/types.ts`), Design-Tokens, Design-Leitfaden, gemeinsame
Oberflächen-Bausteine und dieser Plan. ✔

**Phase 1 — Fundament (Opus).** Projektgerüst, Server-Kern (Vault-API mit Pfadsicherheit, Verweis-Nachzug,
Papierkorb, Reihenfolge, Watcher, WS, Projekte, Einstellungen), Web-Shell mit Stores, API-Client und
View-Registry. 42 Tests. ✔

**Phase 2 — Kern (parallel).**
- Opus: Agenten-Laufzeit (`server/agents`): Chat-Dienst, Provider-Adapter Claude/Codex/Demo, Rückfragen, Warteschlange, Modell-Routing, Assistent, `tessera-ctl`.
- Opus: Canvas-Engine (`web/src/canvas`): Viewport, Elemente, Auswahl, Einrasten, Rahmen, Pfeile, Minimap, Rückgängig, „An alle senden“, Fokus anlegen.
- Sonnet: Chat-Oberfläche (`web/src/views/chat`): Verlauf, gefaltete Schritte, Rückfrage-Karten, Modell-/Rechte-Menü, Slash- und @-Menü, Anhänge.
- Sonnet: Inhalts-Views: Notiz (Live-Markdown), Karte (Sandbox + Brücke), Bild, Web-Seite.
- Sonnet: Shell: Seitenleiste mit Kontextmenüs und Drag-and-drop, Tabs, geteilte Ansicht, Befehlspalette, Einstellungen, „Braucht dich“, „Weiter“.
- Haiku: README und Beispiel-Vault.

**Phase 3 — Zusammenarbeit und Prüfen (parallel).**
- Opus: Flow-Engine (`server/flows`): Pfeilarten, PASS/FAIL-Wörter, Auftrag und Rollen, Zeitplan, Protokoll, Vorlagen inkl. Modell-Routing („Plan → Bau → Prüfung“, „Rat der Modelle“, „Team“).
- Opus: Flow-Oberfläche (`web/src/canvas/flow`) und Fokus-Modus (`web/src/focus`: Kacheln, Bühne, Wand).
- Opus: Änderungen (`server/changes`, `web/src/views/diff`): Schattenkopien je Zug, Diff, Zug rückgängig, Review mit Zeilenkommentaren, eigene Kopie per Worktree.
- Sonnet: Dock: Terminal, Projektdateien mit Git-Status, Dateibetrachter.
- Sonnet: Zeitpläne, Verbrauch, Volltextsuche (Server + Oberfläche).
- Sonnet: Fernzugriff (Kopplungs-Code, QR) und Handy-Layout.

**Phase 4 — Härten (parallel).**
- Sonnet: Ende-zu-Ende-Tests über alle Kernabläufe.
- Opus: Code-Review (Sicherheit, stille Fehler, React) mit den ECC-Prüf-Agenten; Befunde beheben.
- Sonnet: Startseite (Test der Design-Skills taste-skill/hallmark).

**Phase 5 — Abnahme (Fable).** Alles im Browser durchspielen (echter Claude-Agent + Demo), Befunde zurück
an Agenten, Wissensgraph mit graphify, `docs/ANALYSE.md` auf Stand bringen, Ergebnisbericht mit ehrlicher
Bewertung der Werkzeuge.

## 5. Die eingerichteten Werkzeuge

| Repo | Wofür hier | Status |
|------|-----------|--------|
| agent-browser | Browser-Steuerung für Agenten (Abnahme im Browser) | CLI installiert, Skill synchronisiert |
| playwright-mcp | Browser als MCP-Server | in `.mcp.json` |
| modern-web-guidance | aktuelle Web-Plattform-Praxis für die Oberfläche | Skill synchronisiert |
| taste-skill, hallmark | Design-Qualität (Startseite, Oberfläche) | Skills synchronisiert |
| andrej-karpathy-skills | Arbeitsregeln für Agenten | Skill synchronisiert, Kern in `CLAUDE.md` |
| ECC | Prozess (planen → testen → bauen → prüfen); nur passende 10 Skills + 9 Agenten, keine Hooks | synchronisiert |
| graphify | Wissensgraph des fertigen Codes | CLI installiert |
| claudex-loop | Claude↔Codex-Gegenprüfung; braucht das Codex-CLI | Skills synchronisiert, hier ohne Codex nicht lauffähig |
| harness2 | Forschungs-Framework zur Harness-Optimierung (OpenCode/Codex, Benchmarks) | installiert, für diesen Bau nicht einschlägig |
| rea | Reverse Engineering; laut eigenem Disclaimer nicht zum Kopieren proprietärer Software | in `.mcp.json`, hier nicht auf die Original-App angewendet |

## 6. Abnahmekriterien

1. `npm install && npm start` → App läuft auf http://localhost:4517 mit Beispiel-Vault.
2. Canvas: schwenken, zoomen, Chat per Doppelklick, verschieben, Größe ändern, Mehrfachauswahl, bleibt nach Neustart.
3. Zwei Agenten arbeiten gleichzeitig und sichtbar; Schritte und Laufzeit werden angezeigt; Stopp funktioniert.
4. Ein echter Claude-Agent ändert eine Datei im verknüpften Arbeitsordner.
5. „Bau mir eine Karte …“ → `.html` entsteht, erscheint neben dem Chat, speichert eigene Daten.
6. Fokus: zwei Chats nebeneinander, als Ansicht gespeichert.
7. Flow: Antwort von Chat A landet als Nachricht in Chat B.
8. Alles liegt als lesbare Dateien im Vault-Ordner; Umbenennen im Dateisystem zieht die App nach.
9. `npm run typecheck`, `npm test` und die Playwright-Tests laufen grün.
