# Aether — Plan

**Status:** gebaut, Nov. 2026. Dieses Dokument ist der ursprüngliche Bauplan; die aktuelle Gestaltung steht in den
verlinkten Dokumenten (Leseliste unten). Was der Plan früher an Einzelheiten trug (Verzeichnisbaum, Phasen,
Modell-Routing, Werkzeuge), steht jetzt in [`docs/MODULES.md`](docs/MODULES.md) und [`docs/BERICHT.md`](docs/BERICHT.md).

**Clean-Room-Regel.** Aether ist ein eigenständiger Nachbau des Konzepts hinter Morphy (appmorphy.com), gebaut nur
nach öffentlicher Website und öffentlichen Docs. Code, Name, Texte, Bilder und Design des Originals werden nicht
übernommen, die App-Binaries nicht dekompiliert. Es gibt keine Bezahlschranke.

## Ziele

1. **Produkt:** ein ruhiger Arbeitsplatz, in dem mehrere KI-Agenten nebeneinander auf Canvases arbeiten und alles, was
   entsteht, als normale Datei in einem eigenen Ordner liegt.
2. **Experiment:** Lässt sich so etwas mit Claude Code, Modell-Routing und den beworbenen Agenten-Werkzeugen weitgehend
   ohne Eingriff bauen? Die Antwort steht in [`docs/BERICHT.md`](docs/BERICHT.md).

## Die acht Grundideen

| # | Idee | Kern |
|---|------|------|
| 1 | Vault | Ein Ordner auf dem Rechner. Chat = `.chat`, Notiz = `.md`, Canvas = `.canvas` (JSON Canvas), Karte = `.html`, Fokus = `.focus`, Web-Seite = `.url`. Die Seitenleiste **ist** dieser Ordner. |
| 2 | Canvas | Endlose Fläche: schwenken, zoomen (15–250 %), Übersichtskarte, anordnen, auswählen, einfärben. Eine Canvas zeigt Dateien nur an; vom Canvas nehmen ≠ löschen. |
| 3 | Agenten | Jeder Chat ist ein Agent mit eigener KI, eigenem Modell, eigenen Rechten und eigenem Ordner; mehrere laufen gleichzeitig. Genutzt werden die Konten, die man schon hat. |
| 4 | Projekte | Vault-Ordner, verknüpft mit einem Arbeitsordner (Repo). Chats darin arbeiten dort, mit Terminal. |
| 5 | Karten | Der Agent schreibt eine `.html`-Datei; sie erscheint als lebende Karte neben dem Chat, abgeschottet in einer Sandbox, mit eigenem Datenspeicher. |
| 6 | Fokus | Auswahl → „Fokus“: die Chats füllen den Bildschirm nebeneinander; als Ansicht gespeichert. |
| 7 | Flows | Rahmen mit Chats/Karten, durch Pfeile verbunden: Ist ein Chat fertig, geht seine Antwort an den nächsten. |
| 8 | Drumherum | Tabs, geteilte Ansicht, Befehlspalette (Strg+K), Hell/Dunkel, Suche, Papierkorb (3 Tage), Notizen. |

Danach gewachsen: Review mit Zeilenkommentaren, Zug rückgängig, eigene Kopie (Worktree), Verbrauch, Zeitpläne,
Volltextsuche, Fernzugriff, Gemini und Grok, Farbwelten, Desktop-App. Bewusst nicht gebaut: Plugin-Marktplatz,
Spracheingabe, Rangliste, Maskottchen, Skins/Wallpaper im Sinne des Vorbilds (Abgleich: [`docs/ANALYSE.md`](docs/ANALYSE.md)).

## Architektur

Ein lokaler Node-Server (Dateien, Agenten-Prozesse, Terminal) und eine React-Oberfläche im Browser oder in der
Electron-Hülle. Der Vertrag `shared/types.ts` ist die einzige Quelle der Wahrheit für Dateiformate, REST-Routen und
WS-Events. Die Vault enthält nur Inhalt; alles, was Rechte trägt (Einstellungen, Projekt-Verknüpfungen, Rechte der
Chats, Flow-Bestätigungen, Fernzugriff), liegt im App-Daten-Ordner `appDir` außerhalb. Der Server ist alleiniger
Schreiber der `.chat`-Dateien; Rechte kommen aus dem Register, nicht aus der Datei, und ein Agent handelt mit einem
Token, das nur für seinen Zug gilt. Flows geben nur in der Fassung etwas weiter, die der Nutzer am Rechner bestätigt hat.

## Leseliste

- [`CLAUDE.md`](CLAUDE.md) — Arbeitsregeln für Agenten
- [`README.md`](README.md) — Schnellstart und Funktionsumfang
- [`docs/MODULES.md`](docs/MODULES.md) — Verzeichnisplan, Erweiterungspunkte, App-Daten, bekannte Grenzen
- [`shared/types.ts`](shared/types.ts) — der Vertrag
- [`docs/PROVIDERS.md`](docs/PROVIDERS.md) · [`docs/FLOWS.md`](docs/FLOWS.md) · [`docs/REMOTE.md`](docs/REMOTE.md) · [`docs/DESKTOP.md`](docs/DESKTOP.md)
- [`docs/DESIGN.md`](docs/DESIGN.md) — verbindlicher Design-Leitfaden
- [`docs/BERICHT.md`](docs/BERICHT.md) — wie gebaut wurde, Modell-Routing, Werkzeuge, Prüfstand

## Abnahmekriterien

Die Tests sind die ausführbare Fassung dieser Kriterien: `tests/` (vitest) und `tests/e2e/` (Playwright, Demo-Agent;
`tests/e2e/journey.e2e.mjs` führt einen ganzen Nutzerweg durch).

1. `npm install && npm run build && npm start`, dann die im Terminal ausgegebene Anmeldeadresse öffnen
   (`http://aether-<Zufall>.localhost:4517/auth?token=…`): die App läuft mit dem Beispiel-Vault.
2. Canvas: schwenken, zoomen, Chat per Doppelklick, verschieben, Größe ändern, Mehrfachauswahl; der Zustand bleibt nach Neustart.
3. Zwei Agenten arbeiten gleichzeitig und sichtbar; Schritte und Laufzeit werden angezeigt; Stopp funktioniert.
4. Ein echter Claude-Agent (angemeldetes `claude`) ändert eine Datei im verknüpften Arbeitsordner.
5. „Bau mir eine Karte …“ → `.html` entsteht, erscheint neben dem Chat, speichert eigene Daten.
6. Fokus: zwei Chats nebeneinander, als Ansicht gespeichert.
7. Flow: Die Antwort von Chat A landet als Nachricht in Chat B.
8. Alles liegt als lesbare Dateien im Vault-Ordner. Umbenennen in der App zieht Verweise nach; Änderungen außerhalb
   aktualisieren Seitenleiste und Ansichten; ein außerhalb umbenannter Chat startet mit Standardrechten.
9. `npm run typecheck`, `npm test` und `npm run e2e` laufen grün (Playwright und Chromium sind vorinstalliert).
