# Design-Leitfaden

Verbindlich für alles, was in `web/` sichtbar ist. Ziel: modern, ruhig, sofort bedienbar. Nichts soll
nach einem alten Desktop-Programm aussehen: keine grauen Symbolleisten voller Knöpfe, keine Rahmen um jeden
Bereich, keine Menüleisten, keine Dialogfluten.

## Farbe

Verteilung als Orientierung: **~65 % Hauptfarbe** (tiefer, dunkler Grundton: `--bg` als Grund der Canvas und der
Arbeitsfläche, `--surface` für eingelassene Flächen wie Suchfeld, Codeblöcke, Segmentwahl), **~25 % Sekundär**
(`--surface-2` als Rahmen der App — Seitenleiste, Tab-Leiste, Dock, Panels — sowie für Canvas-Elemente, Felder,
Menüs und Dialoge; `--surface-3` für Hover und Gedrücktes; Linien), **~10 % Akzent** (`--accent`, warm; `--accent-2`
als stiller zweiter Akzent).

**Farbwelten.** Die Farben kommen aus einer Farbwelt (`web/src/lib/palette.ts`), die der Nutzer unter Einstellungen →
Aussehen wählt. Standard ist „Schiefer & Pfirsich“; dazu Moos & Honig, Kaminabend, Tinte & Sand, Graphit & Koralle,
Petrol & Kupfer und „Eigene“ (aus einem Farbton abgeleitet, mit festen OKLCH-Helligkeitsstufen, damit jeder Farbton
lesbar bleibt). Eine Farbwelt trägt Farben, Grund (Lichtfelder) und Glaswerte als Daten; sie wird als aufgelöste
Werte inline auf `<html>` gesetzt, `tokens.css` trägt Schiefer als Vorgabe. Ein selbst gewählter Akzent hat Vorrang
vor dem der Farbwelt. **Kein Lila/Violett** in Vorgaben und kuratierten Farbwelten (die Canvas-Farbe „6“ ist Inhalt
des Nutzers und bleibt).

- Nur Tokens aus `web/src/styles/tokens.css`. Nie feste Farbwerte, nie eigene Grautöne.
- `--accent` ist knapp: primäre Aktion, aktive Auswahl, „braucht dich“. Höchstens ein Akzent-Knopf je Ansicht.
- `--accent-2` heißt „arbeitet / fließt“: laufende Agenten, Flow-Pfeile in Bewegung, Fortschritt.
- Provider erkennt man an `--tone-claude | --tone-codex | --tone-demo | --tone-other` — nur als kleiner Punkt oder
  feine Linie, nie als Flächenfarbe.
- Zustände: `--ok`, `--warn`, `--danger`. Rot nur für Zerstörendes und Fehler.
- Hell und Dunkel müssen beide stimmen. Prüfe beides.

## Flächen und Glas

Tessera ist aus Milchglas über einem ruhigen Lichtgrund gebaut. Werte in `tokens.css`, Zuordnung in `styles/glass.css`.

- **Grund** (`--ground`): der dunkle Grundton der Farbwelt mit einem bis drei großen, weich auslaufenden Lichtfeldern
  (Grundton, Akzent), fest stehend, ohne Muster, ohne Bewegung. Die Canvas legt ihr Punktraster (`--canvas-dot`)
  darüber. Hell: zarte Pastellfelder auf hellem Grund.
- **Drei Glas-Stufen**, jede = halbtransparente Füllung, 1 px `--glass-border`, feine Lichtkante `--glass-highlight`:
  1. Rahmen der App (Seitenleiste, Tab-Leiste, Dock, Handy-Leisten): `--glass-1-bg`, **ohne** echte Unschärfe
     (sie läge nur über dem weichen Grund und kostet beim Ziehen viel).
  2. Inhalte (Canvas-Elemente, Fokus-Kacheln, Eingabefeld, Nachrichtenblasen, Listen am Handy): `--glass-2-bg`, `--glass-blur-2`.
  3. Schwebendes (Menüs, Dialoge, Palette, Werkzeugleisten, Hinweise, Panels, Diff, Rückfrage): `--glass-3-bg`,
     `--glass-blur-3`, Schatten `--glass-shadow`.
- Innerhalb der App sind Hover (`--surface-3` → `--glass-hover`) und Eingelassenes (`--surface` → `--glass-inset`)
  durchscheinend; `<html>` behält die deckenden Werte für Karten und Terminal. Wo Text darunter liegt und nichts
  durchscheinen darf: `--surface-3-solid`.
- Glasflächen schweben mit `--s2` Abstand und großzügiger Rundung (`--r-lg`, Schwebendes `--r-xl`); zwischen ihnen
  keine Trennlinien — Abstand und Lichtkante trennen.
- **Lesbarkeit vor Effekt.** `--text` und `--text-2` halten 4,5:1 auch über der hellsten Stelle des Grunds; `--text-3`
  hält es auf jeder Glasfläche. Ohne `backdrop-filter` oder bei `prefers-reduced-transparency` werden alle Stufen deckend.
- **Leistung.** Canvas-Elemente bekommen die Glas-Optik ohne echte Unschärfe; nur das ausgewählte Element wird
  unscharf hinterlegt, und nichts auf der Canvas während `[data-moving]`. `backdrop-filter` nie direkt auf ein
  Element, das `position: fixed`-Kinder hat (es wird sonst ihr Bezugsrahmen) — dann über ein `::before` (siehe `.menu`).
- Akzent auf Glas: feiner leuchtender Rand (`--ring`, `--accent-line`) für Auswahl, Fokus, „braucht dich“.
  Farbige Glasflächen gibt es nicht, außer dem einen primären Knopf.

## Form und Raum

- Rundungen: `--r-sm` (Knöpfe, Felder), `--r-md` (Karten, Menüs), `--r-lg` (Dialoge, große Flächen).
- Abstände nur aus dem Raster `--s1 … --s6`. Lieber mehr Luft als eine weitere Linie.
- Linien sparsam: ein Bereich bekommt entweder eine eigene Fläche oder eine Linie, nicht beides.
- Schatten nur für Schwebendes (Glas-Stufe 3): `--glass-shadow`.
- Dichte: Zeilen 28 px, Knöpfe 30 px (klein 24 px), Icon-Knöpfe 26 px. Icons 14–16 px, `strokeWidth` 1.75.

## Schrift

- Eine Familie (`--font`), Mono (`--font-mono`) nur für Code, Pfade, Befehle, Schritte.
- Größen: `--fs-xs` 11 (Beschriftung, Kürzel), `--fs-sm` 12 (Nebentext), `--fs-md` 13 (Standard), `--fs-lg` 15, `--fs-xl` 18.
- Gewichte: 400 normal, 500 für Namen und aktive Dinge, 600 nur für Überschriften. Keine Großbuchstaben-Wörter
  außer `.section-title` und `.menu-label`.
- Textfarben: `--text` Inhalt, `--text-2` Nebentext, `--text-3` Hinweise und inaktive Icons.

## Bausteine (immer zuerst diese nehmen)

Aus `base.css` und `ui.css`: `.btn` (`.primary`, `.ghost`, `.danger`, `.sm`), `.icon-btn`, `.input`, `.field`,
`.switch`, `.segmented`, `.chip`, `.badge`, `.kbd`, `.dot[data-status]`, `.menu`/`.menu-item`, `.toolbar`,
`.dialog`, `.section-title`, `.view-empty`.

Aus `web/src/ui/overlays.tsx` (nicht nachbauen):
- `openMenu(event, items)` — jedes Kontext- und Aufklappmenü.
- `confirmDialog({ title, text, danger })`, `promptDialog({ title, value })`.
- `toast(text, { action: { label: 'Rückgängig', onSelect } })` — Bestätigung am Fuß, mit Rückgängig statt Nachfrage.

## Bedienung

- **Direkt statt Dialog.** Umbenennen passiert an Ort und Stelle. Löschen fragt nicht, sondern bietet
  „Rückgängig“ im Hinweis am Fuß. Dialoge nur, wenn etwas wirklich nicht rückholbar ist.
- **Ein Ort je Aktion.** Aktionen eines Elements stehen in seinem Kontextmenü (Rechtsklick und „⋯“);
  die wichtigsten zwei, drei zusätzlich als Icon beim Überfahren. Keine dauerhaft sichtbaren Knopfreihen.
- **Leere Zustände erklären.** Eine leere Canvas, ein neuer Chat, eine leere Vault zeigen in zwei Zeilen,
  was man hier tun kann, und bieten die erste Aktion an (`.view-empty`).
- **Tastatur.** Alles Wichtige hat ein Kürzel und steht in der Befehlspalette (Strg/⌘+K). Esc schließt das
  Oberste. Fokus ist immer sichtbar (`:focus-visible`).
- **Zustand statt Text.** „arbeitet“, „wartet auf dich“, „fertig“ zeigen sich als `.dot` und als eine ruhige
  Zeile, nie als Banner.
- **Bewegung** — nur, wo sie erklärt, was passiert ist (Regeln und Bestand: `docs/reviews/bewegung.md`):
  - Was die Tastatur auslöst, bewegt sich nicht (Palette, Tab-/Baum-Navigation, Shift+F10-Menü, Strg+→). Dieselbe
    Fläche mit der Maus geöffnet darf sich bewegen: `usePointerEntry()` / `usePresence()` aus `ui/motion.ts`.
  - Kurven nach Zweck: hinein/heraus `--ease-out`, auf dem Bildschirm bewegen `--ease-in-out`, Panels `--ease-drawer`,
    Farbe `--ease`. Dauern: Druck `--t-press`, Hover `--t-fast`, Heraus `--t-exit` (kürzer als Hinein), Hinein
    `--t-med`, Panels `--t-panel`. Nichts über 300 ms. Nie `transition: all`, nur `transform`/`opacity`
    (Ausnahme: Höhe über `grid-template-rows` beim Aufklappen).
  - Aufklappendes wächst aus seinem Auslöser (`transform-origin`), startet bei `scale(0.96)`, nie bei 0. Dialoge bleiben mittig.
  - Übergänge statt Keyframes, wo der Zustand mitten in der Bewegung wechseln kann; Eintritt mit `@starting-style`,
    Austritt über `data-state="closed"`, entfernt wird erst danach.
  - Drückbares gibt nach (`scale(0.97)` auf `:active`), Listenzeilen nicht. Hover nur in `@media (hover: hover)`;
    was nur beim Überfahren erscheint, steht bei `(hover: none)` immer da.
  - `prefers-reduced-motion`: keine Ortsbewegung, nur Überblenden. Nichts blinkt dauerhaft außer dem Punkt eines
    arbeitenden Agenten.
- **Sprache.** Deutsch, du-Form, kurze Verben: „Neu“, „Umbenennen“, „Vom Canvas nehmen“, „Löschen“.
  Keine Ausrufezeichen, kein „Bitte“, keine Fachwörter, wo ein normales Wort reicht.
  Feste Begriffe: Vault, Canvas, Chat, Notiz, Karte, Rahmen, Flow, Fokus, Projekt, Arbeitsordner, Zug.

## Canvas-Elemente

- Ein Element = Glas-Stufe 2 ohne echte Unschärfe (`--glass-2-bg`, 1 px `--glass-border`, Lichtkante), Rundung `--r-md`. Kopfzeile `--titlebar-h` ohne eigene
  Hintergrundfarbe, nur durch eine Linie abgesetzt.
- Ausgewählt: 1 px `--accent-line` plus `--ring`. Arbeitend: Punkt in `--working` in der Kopfzeile.
  Wartet auf dich: Punkt und Kopfzeilen-Linie in `--accent`.
- Farbe eines Elements (JSON-Canvas-Farbe) tönt nur die Kopfzeilen-Linie und einen 2-px-Streifen links,
  nie die ganze Fläche.
- Rahmen sind nur eine gestrichelte Linie mit Namen darüber; Flows eine durchgezogene in `--accent-2` (gedämpft).

## Nicht tun

Emojis als Icons · bunte Flächen · Verläufe als Dekor (außer dem ruhigen Lichtgrund) · farbige Glasflächen ·
Unschärfe auf vielen bewegten Elementen · Bewegung des Grunds · Maskottchen · Konfetti · Schatten an allem ·
Tooltips als Ersatz für klare Beschriftung · Text in Versalien · mehr als ein Akzent-Knopf · modale Dialoge
für Alltägliches · „Sind Sie sicher?“.
