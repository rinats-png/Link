# Design-Leitfaden

Verbindlich für alles, was in `web/` sichtbar ist. Ziel: modern, ruhig, sofort bedienbar. Nichts soll
nach einem alten Desktop-Programm aussehen: keine grauen Symbolleisten voller Knöpfe, keine Rahmen um jeden
Bereich, keine Menüleisten, keine Dialogfluten.

## Farbe

Verteilung als Orientierung: **~65 % Hauptfarbe** (tiefes Petrol: `--bg` als Grund der Canvas und der
Arbeitsfläche, `--surface` für eingelassene Flächen wie Suchfeld, Codeblöcke, Segmentwahl), **~25 % Sekundär**
(Schiefer-Petrol: `--surface-2` als Rahmen der App — Seitenleiste, Tab-Leiste, Dock, Panels — sowie für
Canvas-Elemente, Felder, Menüs und Dialoge; `--surface-3` für Hover und Gedrücktes; Linien), **~10 % Akzent**
(Kupfer `--accent`; Seegrün `--accent-2` als stiller zweiter Akzent).

- Nur Tokens aus `web/src/styles/tokens.css`. Nie feste Farbwerte, nie eigene Grautöne.
- `--accent` (Kupfer) ist knapp: primäre Aktion, aktive Auswahl, „braucht dich“. Höchstens ein Akzent-Knopf je Ansicht.
- `--accent-2` (Seegrün) heißt „arbeitet / fließt“: laufende Agenten, Flow-Pfeile in Bewegung, Fortschritt.
- Provider erkennt man an `--tone-claude | --tone-codex | --tone-demo | --tone-other` — nur als kleiner Punkt oder
  feine Linie, nie als Flächenfarbe.
- Zustände: `--ok`, `--warn`, `--danger`. Rot nur für Zerstörendes und Fehler.
- Keine Verläufe, kein Glühen, keine farbigen Schatten. Tiefe entsteht durch die Flächenstufen und durch
  1-px-Linien (`--line`): Der Inhalt liegt tief (`--bg`), der Rahmen der App und alles, was darauf liegt, eine
  Stufe höher (`--surface-2`); Eingelassenes innerhalb einer Fläche nimmt `--surface`, Hover `--surface-3`.
- Hell und Dunkel müssen beide stimmen. Prüfe beides.

## Form und Raum

- Rundungen: `--r-sm` (Knöpfe, Felder), `--r-md` (Karten, Menüs), `--r-lg` (Dialoge, große Flächen).
- Abstände nur aus dem Raster `--s1 … --s6`. Lieber mehr Luft als eine weitere Linie.
- Linien sparsam: ein Bereich bekommt entweder eine eigene Fläche oder eine Linie, nicht beides.
- Schatten nur für Schwebendes (Menüs, Dialoge, Werkzeugleiste, gezogene Elemente): `--shadow-2`.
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
- **Bewegung** kurz (`--t-fast`, `--t-med`) und nur, wo sie erklärt, was passiert ist. Nichts blinkt dauerhaft
  außer dem Punkt eines arbeitenden Agenten.
- **Sprache.** Deutsch, du-Form, kurze Verben: „Neu“, „Umbenennen“, „Vom Canvas nehmen“, „Löschen“.
  Keine Ausrufezeichen, kein „Bitte“, keine Fachwörter, wo ein normales Wort reicht.
  Feste Begriffe: Vault, Canvas, Chat, Notiz, Karte, Rahmen, Flow, Fokus, Projekt, Arbeitsordner, Zug.

## Canvas-Elemente

- Ein Element = Fläche `--surface-2`, 1 px `--line`, Rundung `--r-md`. Kopfzeile `--titlebar-h` ohne eigene
  Hintergrundfarbe, nur durch eine Linie abgesetzt.
- Ausgewählt: 1 px `--accent-line` plus `--ring`. Arbeitend: Punkt in `--working` in der Kopfzeile.
  Wartet auf dich: Punkt und Kopfzeilen-Linie in `--accent`.
- Farbe eines Elements (JSON-Canvas-Farbe) tönt nur die Kopfzeilen-Linie und einen 2-px-Streifen links,
  nie die ganze Fläche.
- Rahmen sind nur eine gestrichelte Linie mit Namen darüber; Flows eine durchgezogene in `--accent-2` (gedämpft).

## Nicht tun

Emojis als Icons · bunte Flächen · Verläufe · Glas-Effekte · Maskottchen · Konfetti · Schatten an allem ·
Tooltips als Ersatz für klare Beschriftung · Text in Versalien · mehr als ein Akzent-Knopf · modale Dialoge
für Alltägliches · „Sind Sie sicher?“.
