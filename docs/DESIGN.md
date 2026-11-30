# Design-Leitfaden

Verbindlich für alles, was in `web/` sichtbar ist. Ziel: modern, ruhig, sofort bedienbar. Nichts soll
nach einem alten Desktop-Programm aussehen: keine grauen Symbolleisten voller Knöpfe, keine Rahmen um jeden
Bereich, keine Menüleisten, keine Dialogfluten.

## Farbe

Verteilung als Orientierung: **~65 % Hauptfarbe** — tief und dunkel (`--bg`, `--surface`); das Licht kommt aus dem
Grund, nicht aus den Flächen. **~25 % Sekundär** — getöntes Glas (`--glass-*-bg`, `--surface-2`, `--surface-3`,
Linien). **~10 % Akzent** — warm (`--accent`; `--accent-2` als stiller zweiter Akzent).

**Farbwelten.** Farben, Grund und Glas kommen aus einer Farbwelt (`web/src/lib/palette.ts`), die der Nutzer unter
Einstellungen → Aussehen wählt: **Nordlicht** (Standard), **Horizont**, **Glut** (dunkel), **Morgen** (die helle Welt)
und **Eigene** (aus einem Farbton abgeleitet, dunkel und hell, mit festen OKLCH-Helligkeitsstufen). Das Thema „Hell“
zeigt Morgen, „Dunkel“ die zuletzt gewählte dunkle Welt; die Kachel Morgen stellt das Thema auf Hell, eine dunkle
Kachel auf Dunkel. Die Welt wird als aufgelöste Werte inline auf `<html>` gesetzt (Karten-Brücke und Terminal lesen
dort berechnete Farben); `tokens.css` trägt Nordlicht und Morgen als Vorgabe. Ein selbst gewählter Akzent hat
Vorrang. Anbieter-Töne (`--tone-claude`, `--tone-demo`) und die Canvas-Farben „2“/„4“ folgen der Welt.
**Kein Lila/Violett** in Vorgaben und abgeleiteten Tönen (die Canvas-Farbe „6“ ist Inhalt des Nutzers und bleibt;
ein violetter eigener Farbton ist die Wahl des Nutzers).

- Nur Tokens aus `web/src/styles/tokens.css`. Nie feste Farbwerte, nie eigene Grautöne.
- `--accent` ist knapp: primäre Aktion, aktive Auswahl, „braucht dich“. Höchstens ein Akzent-Knopf je Ansicht.
- `--accent-2` heißt „arbeitet / fließt“: laufende Agenten, Flow-Pfeile in Bewegung, Fortschritt.
- Provider erkennt man an `--tone-claude | --tone-codex | --tone-demo | --tone-other` — nur als kleiner Punkt oder
  feine Linie, nie als Flächenfarbe.
- Zustände: `--ok`, `--warn`, `--danger`. Rot nur für Zerstörendes und Fehler.
- Hell und Dunkel müssen beide stimmen. Prüfe beides.

## Flächen und Glas

Aether ist aus schwebenden Glaskarten über einem leuchtenden Grund gebaut. Werte in `tokens.css` und der Farbwelt,
Zuordnung in `styles/glass.css`.

- **Grund** (`--ground`): mehrere große, weich auslaufende Lichtfelder über einem dunklen Grundverlauf (Morgen: helle
  Pastellfelder), fest stehend, ohne Muster, ohne Bewegung. Die Canvas legt ihr Punktraster (`--canvas-dot`) darüber.
- **Glasstufen**, jede = getönte Füllung, echte Unschärfe, 1 px `--glass-border`, helle Oberkante `--glass-highlight`:
  1. Rahmen der App (Seitenleiste, Tab-Leiste, Dock, Handy-Leisten): `--glass-1-bg`, `--glass-blur-1`, `--float-shadow`.
  2. Inhalte (Canvas-Elemente, Eingabefeld, Blasen, Startkacheln, Listen am Handy): `--glass-2-bg`, `--glass-blur-2`;
     Canvas-Elemente und Startkacheln mit `--node-shadow`.
  - Bogen (Chat, Notiz, Karte, Web-Seite, Bild im Tab; Fokus-Kacheln; Ansicht am Handy): `--glass-sheet-bg`,
    Rundung `--r-lg`, `--float-shadow`. Text steht so nie direkt auf dem Grund.
  3. Schwebendes (Menüs, Dialoge, Palette, Werkzeugleisten, Hinweise, Panels, Diff, Rückfrage): `--glass-3-bg`,
     `--glass-blur-3`, `--glass-shadow` — am deckendsten.
- **Dunkle Welten: helles Glas mit dunkler Tönung.** Jede Stufe ist ein leichter heller Schimmer über einer Tönung in
  der Tiefe der Welt. Die Tönung wird nicht geschätzt, sondern berechnet (`palette.ts`, `solveTint`): die kleinste,
  bei der alle drei Textstufen 4,5:1 über der hellsten Stelle des Grunds halten. Morgen: weißes Glas.
- **Schwebende Karten als Aufbau.** Die Shell hat `--shell-gap` (14 px) Abstand zum Rand und zwischen den Karten;
  Rundungen `--r-sm` 10, `--r-md` 18, `--r-lg` 24, `--r-xl` 28. Zwischen Karten keine Trennlinien.
- **Text auf dem Grund bekommt eine Pille.** Brotkrumen, Rahmen-Namen und Pfeil-Etiketten liegen auf einer kleinen
  Glasfläche (Stufe 1). Nie den ganzen Grund abdunkeln.
- Innerhalb der App sind Hover (`--surface-3` → `--glass-hover`) und Eingelassenes (`--surface` → `--glass-inset`)
  durchscheinend; `<html>` behält die deckenden Werte für Karten und Terminal. Wo Text darunter liegt und nichts
  durchscheinen darf: `--surface-3-solid`.
- **Rückfälle.** Ohne `backdrop-filter` oder bei `prefers-reduced-transparency`: deckende Flächen in den Farben der Welt
  (`--surface-2`), ruhiger Grund (`--bg`); die Vorschau in den Einstellungen zeigt dasselbe (`opaqueTokens`).
- **Karten** (HTML im iframe) bleiben durchsichtig und liegen auf dem Glas; der Rahmen hat `color-scheme: light`, damit
  ein Dokument ohne eigenes Farbschema nicht deckend gezeichnet wird.
- Akzent auf Glas: feiner leuchtender Rand (`--ring`, `--accent-line`) für Auswahl, Fokus, „braucht dich“.
  Farbige Glasflächen gibt es nicht, außer dem einen primären Knopf.

### Leistung (gemessen)

- Unschärfe ist im Stand überall an. Während die Canvas schwenkt oder zoomt (`[data-moving]`) und während Seitenleiste,
  Trenner, Dock-Breite oder Fokus-Kacheln gezogen werden, ist sie aus (`--glass-blur-*: none`); die getönte Füllung
  bleibt, damit nichts springt.
- Messung (Chromium ohne GPU, 1440×900, 60 sichtbare Canvas-Elemente, Bilder über 50 ms): Seitenleiste ziehen
  0–2 statt 6–15 lange Bilder; Schwenken 0 statt 1–4. Zoomen kostet auch ganz ohne Unschärfe 8–28 lange Bilder,
  mit Abschaltung 18–46, mit Unschärfe 22–30 (das Wieder-Einschalten am Ende jeder Geste kostet ein Bild; streut stark).
- `backdrop-filter` nie direkt auf ein Element, das `position: fixed`-Kinder hat (es wird sonst ihr Bezugsrahmen) —
  dann über ein `::before` (siehe `.menu`).

## Form und Raum

- Rundungen: `--r-sm` (Knöpfe, Felder), `--r-md` (Karten, Canvas-Elemente, Menüs), `--r-lg` (Bögen, Shell-Karten,
  Dialoge), `--r-xl` (große schwebende Panels).
- Abstände nur aus dem Raster `--s1 … --s6`, die Shell mit `--shell-gap`. Lieber mehr Luft als eine weitere Linie.
- Linien sparsam: ein Bereich bekommt entweder eine eigene Fläche oder eine Linie, nicht beides.
- Schatten: `--float-shadow` (Shell, Bögen), `--node-shadow` (Canvas-Elemente, Kacheln), `--glass-shadow` (Schwebendes).
  Sonst keine.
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

- Ein Element = schwebende Glaskarte, Stufe 2 (`--glass-2-bg`, `--glass-blur-2`, 1 px `--glass-border`, Lichtkante,
  `--node-shadow`), Rundung `--r-md`. Kopfzeile `--titlebar-h` ohne eigene Hintergrundfarbe, nur durch eine Linie abgesetzt.
- Ausgewählt: 1 px `--accent-line` plus `--ring`. Arbeitend: Punkt in `--working` in der Kopfzeile.
  Wartet auf dich: Punkt und Kopfzeilen-Linie in `--accent`.
- Farbe eines Elements (JSON-Canvas-Farbe) tönt nur die Kopfzeilen-Linie und einen 2-px-Streifen links,
  nie die ganze Fläche.
- Rahmen sind nur eine gestrichelte Linie mit Namen darüber (der Name auf einer Glaspille); Flows eine durchgezogene in
  `--accent-2` (gedämpft).

## Nicht tun

Emojis als Icons · bunte Flächen · Verläufe als Dekor (außer dem Lichtgrund) · farbige Glasflächen · Text direkt auf
dem leuchtenden Grund (Bogen oder Pille nehmen) · den Grund abdunkeln, bis kein Glas mehr wirkt · Unschärfe während
Schwenken, Zoomen oder Ziehen · flache, deckende Ansichten zwischen Glaskarten · Bewegung des Grunds · Lila/Violett ·
Maskottchen · Konfetti · Schatten an allem außer den drei Schatten-Tokens ·
Tooltips als Ersatz für klare Beschriftung · Text in Versalien · mehr als ein Akzent-Knopf · modale Dialoge
für Alltägliches · „Sind Sie sicher?“.
