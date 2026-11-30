# Tessera — Arbeitsregeln für Agenten

Lies zuerst `PLAN.md` (Architektur, Phasen), `docs/MODULES.md` (Verzeichnisplan, Erweiterungspunkte), `shared/types.ts` (Vertrag)
und für alles Sichtbare `docs/DESIGN.md` (verbindlicher Design-Leitfaden).

## Vertrag
- `shared/types.ts` ist die einzige Quelle der Wahrheit für Dateiformate, REST-Routen und WS-Events.
  Ändere sie nicht nebenbei. Fehlt dir etwas, baue es in deinem Modul und melde den Wunsch im Abschlussbericht.
- Bleib in den Verzeichnissen deiner Aufgabe. Dateien anderer Module nur anfassen, wenn die Aufgabe es ausdrücklich erlaubt.
- Keine neuen Abhängigkeiten ohne Not. Wenn doch: `npm install <paket>` und im Abschlussbericht nennen.

## Arbeitsweise
- Erst denken, dann bauen: Annahmen nennen, nicht still raten.
- So wenig Code wie nötig. Keine Abstraktion für einen einzigen Aufrufer, keine Konfigurierbarkeit, die niemand verlangt hat.
- Chirurgisch ändern: jede geänderte Zeile muss sich auf die Aufgabe zurückführen lassen.
- Zielgetrieben: Erfolgskriterium festlegen, prüfen, erst dann „fertig“ sagen. Fertig heißt: `npm run typecheck` und `npm test` laufen, und du hast dein Feature wirklich benutzt (Server-Route per curl, Oberfläche per Playwright-Screenshot).
- Ehrlich berichten: was geht, was nicht, was ungeprüft ist.

## Code
- TypeScript strict, ES-Module, Node 22. Server läuft über `tsx`.
- Web: React-Funktionskomponenten, zustand für geteilten Zustand, reines CSS mit den Tokens aus `web/src/styles/tokens.css`.
  Keine UI-Bibliothek, kein Tailwind. Icons: `lucide-react`.
- Oberflächensprache: Deutsch. Bezeichner und Kommentare im Code: Englisch.
- Kommentare nur dort, wo der Code etwas nicht selbst sagt.
- Pfade im Vault: POSIX, relativ, ohne führenden Slash. Jeder Pfad vom Client wird serverseitig gegen Ausbruch aus der Vault geprüft.

## Eigenständigkeit
Tessera ist ein eigener Entwurf. Übernimm weder Namen, Texte, Bilder noch CSS des Vorbilds (Morphy).
Die Docs des Vorbilds dienen nur dazu, Verhalten zu verstehen.

## Befehle
```
npm run dev         Server (4517) + Vite (5173)
npm start           Server liefert gebautes Web aus (vorher npm run build)
npm run typecheck   tsc für Server und Web
npm test            vitest
npm run e2e         Playwright
```
Browser für Playwright ist vorinstalliert (`require('playwright')`, `chromium.launch()` ohne Optionen). Nicht `playwright install` ausführen.
