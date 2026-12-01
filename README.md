# Aether

Ein ruhiger Arbeitsplatz für mehrere KI-Coding-Agenten. Claude Code, Codex, Gemini CLI, Grok und ein eingebauter
Demo-Agent arbeiten nebeneinander auf einer endlosen Canvas, und alles, was entsteht — Chats, Notizen, Canvases, Karten —
liegt als normale Datei in einem Ordner auf deinem Rechner.

Aether ist ein eigenständiger Nachbau der Idee hinter [Morphy](https://www.appmorphy.com): eigener Code, eigener
Name, eigenes Design, gebaut nur anhand der öffentlichen Website und Docs. Was das Vorbild kann, wo es Schwächen hat
und was Aether anders macht, steht in [`docs/ANALYSE.md`](docs/ANALYSE.md). Wie das Projekt entstanden ist und was
wie geprüft wurde, steht in [`docs/BERICHT.md`](docs/BERICHT.md).

![Board mit Notiz, Karten und zwei Chats](docs/screenshots/01-board.jpg)

## Schnellstart

Voraussetzungen: Node.js 22 oder neuer, Git. Für echte Agenten das Claude-Code-CLI (`claude`, angemeldet); `codex`,
`gemini` und `grok` sind optional. Ohne KI-Konto lässt sich alles mit dem Provider „Demo“ ausprobieren.

```bash
npm install
npm run build
npm start
```

`npm start` liefert die Oberfläche erst nach `npm run build` aus. Öffne dann die Adresse, die der Server beim Start
im Terminal ausgibt (`[aether] Im Browser öffnen: http://aether-<Zufall>.localhost:4517/auth?token=…`). Sie meldet den
Browser an und gilt einmal; ohne sie antwortet der Server mit „Anmeldung nötig“.

Entwicklung: `npm run dev` (Server auf 4517, Oberfläche über Vite auf Port 5173); auch hier öffnest du die im Terminal
ausgegebene Adresse.
Die Vault liegt unter `~/Aether Vault` oder dort, wohin `AETHER_VAULT` zeigt. Beim ersten Start wird sie mit
einem kleinen Beispiel gefüllt.

## Die ersten zehn Minuten

1. Öffne in der Seitenleiste `Beispiel/Board`. Scrollen schwenkt, Strg+Scroll zoomt.
2. Doppelklick auf eine freie Stelle legt einen Chat an. Unter dem Eingabefeld wählst du KI, Modell und Rechte.
3. Lege einen zweiten Chat an, zieh einen Rahmen um beide und klick in der Werkzeugleiste auf „An alle senden“.
4. Mit „Fokus“ füllen die gewählten Chats den Bildschirm; oben rechts wechselst du zwischen Kacheln, Bühne und Wand.
5. Rechtsklick auf einen Ordner → „Arbeitsordner verknüpfen …“: Chats in diesem Ordner arbeiten ab jetzt in deinem Repo.
6. Nach einem Zug steht unter der Antwort, was sich geändert hat. Ein Klick öffnet den Diff; dort kommentierst du
   Zeilen und schickst die Anmerkungen an den Agenten zurück, oder machst den Zug rückgängig.
7. Rechtsklick auf die Canvas → „Neuer Flow“ → „Arbeitsweise wählen …“ → „Plan → Bau → Prüfung“ → „Anlegen“: drei Chats, verbunden durch Pfeile.
8. Bitte den Chat „Assistent“ um eine Karte („Bau mir einen Countdown bis …“). Sie erscheint auf der Canvas.
9. Strg+K öffnet die Befehlspalette: Dateien, Befehle, Volltextsuche, Papierkorb.

## Was drin ist

| Bereich | Kurz |
|---|---|
| Vault | Ein Ordner. `.chat`, `.md`, `.canvas` (JSON Canvas, in Obsidian lesbar), `.html`-Karten, `.focus`, `.url`. Umbenennen im Dateisystem zieht die App nach; Gelöschtes bleibt 3 Tage im Papierkorb. |
| Canvas | Schwenken, Zoomen, Minimap, Auswahl, Einrasten, Rahmen, Pfeile, Rückgängig, Bilder, Web-Seiten, Canvas in Canvas. |
| Chats | Jeder Chat ist ein Agent mit eigener KI, eigenem Modell und eigenen Rechten. Schritte gefaltet mit Ein- und Ausgabe, Rückfragen als Karte, Warteschlange, `/`-Befehle, `@`-Verweise, Anhänge, Rollen. Der ganze Verlauf steht in der Datei. |
| Rechte | Nur lesen · Erst fragen · Änderungen erlaubt · Alles erlaubt. „Immer erlauben“ gilt je Chat. In „Änderungen erlaubt“ fragen geschützte Pfade immer (`.git`, `.claude`, `.aether`, `.vscode`, `.husky`, `.gemini`, `.codex`, `.grok`, `.agents`, `.github/workflows/`) und ebenso Chat- und Canvas-Dateien; „Alles erlaubt“ fragt nichts mehr. Die App-Daten und die `.aether` der Vault sind unterhalb von „Alles erlaubt“ gesperrt. |
| Änderungen | Schattenkopie vor und nach jedem Zug (auch ohne Git-Repo), Diff mit Zeilenkommentaren, Zug oder einzelne Datei rückgängig, eigene Kopie per Git-Worktree. |
| Flows | Rahmen mit Pfeilen: jede Antwort · ein freier Chat · auf alle warten · erst fragen; Bedingungen (PASS/FAIL), Versuchs- und Kostengrenzen, Zeitplan, Protokoll. Elf Vorlagen, sieben davon als Arbeitsweisen mit besetzten Rollen („Agenten zusammenarbeiten lassen“). |
| Modell-Routing | Vorlagen besetzen Planer, Bauer und Prüfer mit verschiedenen Modellen; Modell „Auto (je Nachricht)“ wählt je Nachricht eine Stufe (Einstellungen → Modell-Routing). |
| Fokus | Kacheln, Bühne, Wand; „An alle senden“; letzte Antworten nebeneinander vergleichen. |
| Karten | Mini-Apps als eine HTML-Datei, in einer Sandbox ohne Netz, mit eigenem Datenspeicher. |
| Dock | Terminal (Sitzungen überleben das Neuladen), Projektdateien mit Git-Status, Dateibetrachter. |
| Überblick | „Braucht dich“ sammelt alle Rückfragen; Verbrauch nach Tag, Modell, Ordner, Chat; Zeitpläne; Volltextsuche; Skills. |
| Fernzugriff | Im eigenen Netz per Kopplungs-Code und QR, mit Handy-Ansicht im Browser (unverschlüsselt über http) und der Android-App (verschlüsselt, siehe unten). Details: [`docs/REMOTE.md`](docs/REMOTE.md). |

## Bilder

| | |
|---|---|
| ![Rückfrage](docs/screenshots/02-rueckfrage.jpg) Ein echter Claude-Agent fragt, bevor er einen Befehl ausführt | ![Diff](docs/screenshots/03-aenderungen.jpg) Was der Zug geändert hat |
| ![Flow](docs/screenshots/04-flow.jpg) „Plan → Bau → Prüfung“ nach einem echten Lauf | ![Fokus](docs/screenshots/05-fokus-buehne.jpg) Fokus als Bühne |
| ![Review](docs/screenshots/07-review-kommentare.jpg) Zeilenkommentare gehen an den Agenten zurück | ![Verbrauch](docs/screenshots/08-verbrauch.jpg) Verbrauch |

## Befehle

```
npm run dev         Server + Oberfläche mit Neuladen
npm run build       Oberfläche bauen
npm start           Server liefert die gebaute Oberfläche aus
npm run desktop:dev Desktop-App (Electron) bauen und starten; desktop:dist / desktop:dist:win verpacken
npm run typecheck   TypeScript prüfen (Server, Oberfläche, Desktop-Hülle)
npm test            Unit- und Integrationstests (vitest)
npm run e2e         Ende-zu-Ende-Tests im Browser (Playwright, Demo-Agent)
```

Für Agenten und Skripte: `node bin/aether-ctl.mjs help` (Chats anlegen, Nachrichten senden, Karten platzieren, Flows starten).

## Aufbau

```
shared/types.ts   Vertrag: Dateiformate, Routen, Ereignisse
server/           Node + TypeScript: vault, agents (Laufzeit, Provider), flows, changes, cards, project, term,
                  schedules, usage, search, skills, remote; security, health, hub, bus
web/src/          React: app (Shell), canvas (+ flow), views (chat, note, card, image, web, diff),
                  focus, dock, panels, remote, lib, store, styles, ui
desktop/          Electron-Hülle (Fenster, Server-Wirt, Installer)
android/          Android-App (Kotlin, Compose; Gradle-Projekt, siehe docs/ANDROID.md)
bin/              aether-ctl (Kommandozeile für Agenten)
scripts/          Werkzeuge einrichten, Server und Desktop bündeln, Windows-Build, eigene Dev-Instanzen
site/             Startseite (statisch)
seed/             Beispiel-Vault
tests/            vitest und tests/e2e (Playwright)
docs/             Analyse, Design-Leitfaden, Module, Provider, Flows, Fernzugriff, Desktop, Windows-Build, Reviews, Bericht
```

Mehr: [`docs/MODULES.md`](docs/MODULES.md) · [`docs/DESIGN.md`](docs/DESIGN.md) · [`docs/PROVIDERS.md`](docs/PROVIDERS.md) ·
[`docs/FLOWS.md`](docs/FLOWS.md) · [`docs/REMOTE.md`](docs/REMOTE.md) · [`docs/ANDROID.md`](docs/ANDROID.md) · [`docs/DESKTOP.md`](docs/DESKTOP.md) ·
[`docs/WINDOWS-BUILD.md`](docs/WINDOWS-BUILD.md) · [`docs/reviews/`](docs/reviews/)

## Android-App

Eine native App (Kotlin, Jetpack Compose) bedient den Server auf dem Laptop vom Handy aus: Rückfragen beantworten, Chats und Notizen
lesen und schreiben, im WLAN und von unterwegs über Tailscale. Sie koppelt per QR-Code, vertraut nur dem Zertifikat des Laptops
(Fingerabdruck) und bleibt eine Ergänzung der Handy-Ansicht, nicht ihr Ersatz. Gebaut und ohne Gerät getestet, noch nicht auf einem
echten Handy geprüft. Beschreibung: [`docs/ANDROID.md`](docs/ANDROID.md), Prüfplan fürs Handy:
[`docs/ANDROID-PRUEFPLAN.md`](docs/ANDROID-PRUEFPLAN.md), Schnittstelle: [`docs/ANDROID-API.md`](docs/ANDROID-API.md).

## Stand und Grenzen

Eine frühe Version, in einer langen Sitzung von mehreren KI-Agenten gebaut. Ehrlich dazu:

- **Geprüft mit echtem Claude-Code-CLI** (Modell Haiku): ein Chat ändert Dateien in einem verknüpften Repo, der
  Assistent baut und platziert eine Karte, der Flow „Plan → Bau → Prüfung“ läuft inklusive einer FAIL-Runde durch.
  Alles Weitere ist mit dem Demo-Agenten und automatischen Tests geprüft.
- **Codex, Gemini und Grok** sind nach Dokumentation angebunden und gegen aufgezeichnete Ausgaben der echten CLIs getestet
  (Mitschnitte ohne Anmeldung, `tests/fixtures/`); nie angemeldet gelaufen.
- **Linux** ist die Hauptplattform. Für Windows gibt es einen Build (`docs/WINDOWS-BUILD.md`, unter Wine geprüft) und eigene Tests;
  auf echtem Windows und auf macOS ist Aether ungeprüft (Terminal, Pfade, Dateiüberwachung).
- **Fernzugriff** ist nur im Testbrowser mit Handy-Profil geprüft, nicht mit einem echten Telefon; im Browser läuft er über http
  unverschlüsselt. Die Android-App ist mit automatischen Tests und einem Integrationstest gegen einen echten Server geprüft, aber nicht
  auf einem echten Handy (Prüfplan: `docs/ANDROID-PRUEFPLAN.md`).
- **Sicherheit:** Drei Reviews mit Behebung liegen in `docs/reviews/`. Ein Agent mit „Alles erlaubt“ darf wirklich
  alles; Aether ist für den eigenen Rechner gedacht, nicht für fremde Nutzer.
- **Bewusst nicht gebaut:** Plugin-Marktplatz, Spracheingabe, Skins und Wallpaper des Vorbilds, Rangliste, Maskottchen.
  Die Farbwelten (Einstellungen → Farbwelt) sind eigenes Design: Sie färben die Oberfläche und ihren Lichtgrund, bringen aber
  keine Bilder und keine Hintergründe zum Austauschen mit (Begründung: `docs/DESIGN.md`).

## Werkzeuge für Agenten

`bash scripts/setup-tools.sh` klont 16 Agenten-Werkzeuge nach `.tools/` und legt passende Skills unter
`.claude/skills/` und Agenten unter `.claude/agents/` ab (alles nicht eingecheckt). Welche davon beim Bau wirklich geholfen haben, steht in
[`docs/BERICHT.md`](docs/BERICHT.md).
