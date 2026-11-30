# Tessera

Tessera ist ein ruhiger Arbeitsplatz, an dem mehrere KI-Agenten nebeneinander arbeiten. Jeder Chat ist ein eigener Agent mit eigener KI, eigenem Modell und eigenen Rechten. Alles, was dabei entsteht, liegt als normale Datei in einem Ordner, der **Vault** heißt. Tessera besteht aus einem lokalen Server und einer Oberfläche im Browser.

Tessera ist ein eigenständiger Nachbau der Idee hinter Morphy (appmorphy.com). Code, Name, Texte und Design sind eigen. Grundlage waren nur die öffentlichen Beschreibungen des Vorbilds; die App selbst wurde nicht dekompiliert. Es gibt keine Bezahlschranke.

## Schnellstart

Du brauchst:

- Node.js 22 oder neuer
- Für echte Agenten das Claude-Code-CLI `claude`, angemeldet mit deinem Konto. Optional das CLI `codex`.
- Ohne KI-Konto geht es trotzdem: Wähle beim Chat den Provider „Demo“.

```sh
npm install
npm run build
npm start
```

Öffne danach http://localhost:4517.

Zum Entwickeln startet `npm run dev` Server und Oberfläche mit automatischem Neuladen. Die Oberfläche läuft dann auf http://localhost:5173.

Der Vault liegt standardmäßig in `~/Tessera Vault`. Mit der Umgebungsvariable `TESSERA_VAULT` wählst du einen anderen Ordner:

```sh
TESSERA_VAULT=/pfad/zu/meinem/ordner npm start
```

Ist der Ordner leer oder fehlt er, wird er beim ersten Start aus `seed/` befüllt. Im Entwicklungsmodus ist der Vault `./.vault-dev` im Projekt.

## Die Ideen

| Idee | Was es ist |
|---|---|
| **Vault** | Ein Ordner auf dem Rechner. Die Seitenleiste zeigt genau diesen Ordner. |
| **Canvas** | Eine endlose Fläche, auf der Chats, Notizen, Karten und Rahmen liegen. Eine Canvas zeigt Dateien nur an. |
| **Chats als Agenten** | Jeder Chat ist ein Agent mit eigener KI, eigenem Modell, eigenen Rechten und eigenem Arbeitsordner. Mehrere arbeiten gleichzeitig. |
| **Projekte** | Ein Vault-Ordner, verknüpft mit einem Arbeitsordner, etwa einem Git-Repo. Chats darin arbeiten dort. |
| **Karten** | Kleine HTML-Apps, die ein Agent baut. Sie laufen abgeschottet neben dem Chat und haben ihren eigenen Datenspeicher. |
| **Fokus** | Ausgewählte Chats füllen den Bildschirm nebeneinander. Die Ansicht wird als Datei gespeichert. |
| **Flows** | Ein Rahmen mit Pfeilen. Ist ein Chat fertig, geht seine Antwort an den nächsten. |

## Die ersten zehn Minuten

1. Öffne `Beispiel/Board.canvas` in der Seitenleiste. Schwenke und zoome mit der Maus, bis du dich zurechtfindest.
2. Doppelklick auf eine freie Stelle legt einen neuen Chat an.
3. Lege einen zweiten Chat an.
4. Wähle beide Chats aus und klicke „An alle senden“. Die Nachricht geht an beide.
5. Wähle beide Chats aus und klicke „Fokus“. Sie stehen nebeneinander, und die Ansicht ist gespeichert.
6. Bitte in einem Chat um eine Karte, etwa: „Bau mir eine Karte, auf der ich meine Gewohnheiten der Woche abhaken kann.“ Die Datei erscheint als `.html` neben dem Chat.
7. Verknüpfe einen Vault-Ordner mit einem Arbeitsordner (Befehl „Arbeitsordner verknüpfen“). Dann arbeiten Chats in diesem Ordner im Repo.

## Dateiformate

| Endung | Inhalt | Öffnet sich als |
|---|---|---|
| `.chat` | Ein Agent mit Verlauf: Nachrichten und Schritte als JSON | Chat-Ansicht |
| `.md` | Notiz in Markdown | Notizansicht |
| `.canvas` | Canvas im Format JSON Canvas 1.0, mit Erweiterungen für Rahmen und Flows | Canvas |
| `.html` | Karte: eine eigenständige Mini-App | Karte, abgeschottet in einer Sandbox |
| `.focus` | Fokus: Liste der gezeigten Dateien und Layout | Fokus-Ansicht |
| `.url` | Web-Seite: JSON mit der Adresse | Web-Ansicht |
| `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg` | Bild | Bildansicht |

Andere Dateien erscheinen im Baum und bekommen einen Link zur Rohdatei. Die `.chat`-Dateien schreibt nur der Server; lesen und sichern lassen sie sich mit jedem Texteditor.

## Was Tessera anders macht

Die Punkte stammen aus `docs/ANALYSE.md`, Abschnitt 3. Sie beschreiben das Ziel. Welche Funktionen schon gebaut sind, steht in der Spalte „Tessera“ von Abschnitt 1.

- **Läuft im Browser, überall.** Ein lokaler Server mit einer Web-Oberfläche. Ein Heimserver oder ein Handy im selben Netz sind vorgesehen, nicht nachträglich angeflanscht.
- **Der Verlauf steht in der Datei.** Ein Chat ist eine `.chat`-Datei mit allen Nachrichten und Schritten, unabhängig davon, was das CLI aufbewahrt.
- **Änderungen im Blick.** Jeder Zug soll seine geänderten Dateien mit +/− zeigen, dazu Zug rückgängig machen und eine eigene Kopie per Worktree.
- **An alle senden und vergleichen.** Mehrere Chats auswählen, eine Eingabe für alle, danach die Antworten nebeneinander.
- **Verbrauch sichtbar.** Tokens und Kosten je Zug, Chat, Projekt und Tag, mit einer Obergrenze je Flow.
- **Modell-Routing.** Vorlagen mit einem starken Planer und günstigen Ausführern.
- **Läuft weiter, wenn der Browser zu ist.** Der Server ist der Dienst. Agenten, Zeitpläne und Flows hängen nicht am Fenster.
- **Tastatur zuerst.** Jede Aktion über die Befehlspalette (Strg+K) erreichbar.

## Befehle

```text
npm run dev         Server (4517) und Oberfläche (5173) mit Neuladen
npm run build       Oberfläche nach dist/web bauen
npm start           Server starten; er liefert die gebaute Oberfläche aus
npm run typecheck   Typen prüfen, für Server und Oberfläche
npm test            Tests der Server-Logik (vitest)
npm run e2e         Oberflächentests mit Playwright; startet eine eigene Instanz
```

## Aufbau des Projekts

```text
shared/types.ts      Vertrag: Dateiformate, REST-Routen, Events (einzige Quelle der Wahrheit)
server/              Node 22 mit TypeScript: Vault, Agenten, Flows, Terminal
bin/                 Kommandozeile tessera-ctl für Agenten
web/                 Oberfläche: Vite, React, zustand, reines CSS mit Tokens
  src/canvas/        Canvas-Engine
  src/views/         Chat, Notiz, Karte, Bild, Web
  src/focus/         Fokus-Ansicht
seed/                Beispiel-Vault für den ersten Start
tests/               vitest (Server) und Playwright (Oberfläche)
docs/                Analyse, Modulplan, Gestaltungsleitfaden
```

## Agenten-Werkzeuge

`scripts/setup-tools.sh` richtet die externen Werkzeuge für die Entwicklung ein. Es klont elf Repositories nach `.tools/` und kopiert deren Skills und ausgewählte Agenten nach `.claude/`; beides steht in der Versionsverwaltung nicht drin. Ohne `SKIP_CLI=1` installiert es zusätzlich agent-browser, graphify und harness2 als Kommandozeilen-Werkzeuge.

## Stand und Grenzen

Tessera ist eine frühe Version.

- Das Fundament aus Phase 1 steht: Vault-Schnittstelle, Server-Kern, Seitenleiste, Tabs und die Registrierung der Ansichten.
- Mehrere Ansichten sind noch Platzhalter (laut `docs/MODULES.md`): Chat, Notiz, Karte (die Brücke zum Dokument fehlt noch), Bild, Web, Canvas und Fokus.
- Agenten-Laufzeit, Flow-Engine und Terminal antworten noch mit Platzhaltern. Damit funktionieren Chats mit einem echten Agenten und der Demo-Provider noch nicht von Ende zu Ende.
- Bewusst nicht in dieser Version (laut `PLAN.md`, Abschnitt 1): Plugin-Marktplatz, Fernsteuerung per Handy, Spracheingabe, Rangliste, Skins und Wallpaper, eigene Kopie per Worktree, Zug rückgängig machen.
- Ob Demo-Provider und Claude-CLI im Zusammenspiel laufen, ist noch nicht abgenommen. Das ist für die Abnahmephase vorgesehen.
