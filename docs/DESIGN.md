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
Vorrang, aber nur für `--accent` und `--accent-ink` (Entscheidung, siehe „Entscheidungen und Ausnahmen“). Anbieter-Töne
(`--tone-claude`, `--tone-demo`) und die Canvas-Farben „2“ (Akzent der Welt) und „4“ (zweiter Akzent) folgen der Welt.
**Kein Lila/Violett** in Vorgaben und abgeleiteten Tönen. Die Canvas-Farbe „6“ heißt „Rosé“ und zeigt Rosé; der Dateiwert
„6“ bleibt (JSON Canvas nennt ihn Lila), die Datei bleibt so mit Obsidian austauschbar. Ein violetter eigener Farbton ist die
Wahl des Nutzers. Die Canvas-Farben „2“ („Akzent“) und „3“ („Gelb“, grünstichig) bleiben in jeder eingebauten Welt unterscheidbar.

- Nur Tokens aus `web/src/styles/tokens.css`. Nie feste Farbwerte, nie eigene Grautöne.
- `--accent` ist knapp: primäre Aktion, aktive Auswahl, „braucht dich“. Höchstens ein Akzent-Knopf je Ansicht.
- `--accent-2` heißt „arbeitet / fließt“: laufende Agenten, Flow-Pfeile in Bewegung, Fortschritt.
- Provider erkennt man an `--tone-claude | --tone-codex | --tone-gemini | --tone-grok | --tone-demo | --tone-other` — als
  kleiner Punkt oder feine Linie, nie als Flächenfarbe (Ausnahme: Syntax-, Terminal- und Git-Farben, siehe „Entscheidungen und
  Ausnahmen“).
- Zustände: `--ok`, `--warn`, `--danger`. Rot nur für Zerstörendes und Fehler.
- **Zustands- und Anbieter-Töne lesbar halten.** Was als Textfarbe dient (`--warn`, `--danger`, `--tone-codex`, `--tone-other`,
  Canvas-Farben `--c1 --c3 --c5 --c6`), hat je Welt dieselbe Farbe, aber so viel Helligkeit, dass sie 4,5:1 hält (gelöst auf 4,75) —
  auf den Flächen der Welt und auf jeder Glasstufe über dem Grund (`palette.ts`, `TONE_BASE`, `readableTone`; in dunklen Welten heller,
  in hellen dunkler). `tokens.css` trägt die Werte von Nordlicht und Morgen.
- Feste Markenfarben: `--logo-back`, `--logo-front`, `--logo-overlap` (das Zeichen); sie hängen bewusst weder an Farbwelt noch
  an Akzent.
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
  der Tiefe der Welt. Die Tönung wird nicht geschätzt, sondern berechnet (`palette.ts`, `solveTint`): die kleinste, bei der
  alle drei Textstufen auf den 12 hellsten Stellen des Grunds mit einem Sicherheitsabstand halten: Ziel 4,75:1 statt der
  geforderten 4,5:1, damit Rundung und Glanz nicht darunter fallen. Feste Untergrenzen: 0,42 für den Bogen, 0,66 für Stufe 3
  (Schwebendes soll am deckendsten sein). Morgen: weißes Glas.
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
  Dialoge), `--r-xl` (große schwebende Panels). Daneben gelten **Pillen und Punkte** (`999px`, `50%`) und **Mikro-Rundungen**
  von 2 bis 5 px für kleine Teile unter etwa 24 px Höhe (Kürzel, Marken, Markierungen, Scrollbalken), die kein Token brauchen.
  Ein Element in einem Element rundet um die Randbreite kleiner (`calc(var(--r-md) - var(--s1))`).
- Abstände aus dem Raster `--s1 … --s6` (4, 8, 12, 16, 24, 32 px), die Shell mit `--shell-gap`. **Mikro-Abstände** von 1 bis
  6 px (2, 3, 5 und 6 px) sind in dichten Stellen erlaubt: zwischen Icon und Beschriftung, in Kürzeln, Marken und Listenzeilen;
  für Abstände zwischen Bausteinen gilt das Raster. Lieber mehr Luft als eine weitere Linie.
- Linien sparsam: ein Bereich bekommt entweder eine eigene Fläche oder eine Linie, nicht beides.
- Schatten: `--float-shadow` (Shell, Bögen), `--node-shadow` (Canvas-Elemente, Kacheln), `--glass-shadow` (Schwebendes).
  Sonst keine. Es gibt kein `--shadow-1`/`--shadow-2` mehr: alles Schwebende nimmt `--glass-shadow`. Schein und Ring für
  Zustände (Hof, Ziel-Rand, Ring) sind keine Schatten und folgen den Regeln der `--ring`-Familie (siehe „Entscheidungen und Ausnahmen“).
- Dichte: Zeilen 28 px, Knöpfe 30 px (klein 24 px), Icon-Knöpfe 26 px (klein 22 px, für enge Reihen wie Kopfzeilen und Tabs).
- **Icons** (lucide, `strokeWidth` 1.75; ein gutes Drittel läuft ohne Angabe auf dem Standard 2, einzelne kleine Icons und Häkchen
  setzen 2): 14 px ist die Regel (Menüs, Knöpfe, Zeilen), 13 px und 15–16 px sind in dichten Kopfzeilen bzw. bei größeren
  Knöpfen üblich; 11–12 px nur in Kürzeln, Tabs und Marken; 18–28 px in leeren Zuständen, Startkacheln und im Handy-Layout.

## Schrift

- Eine Familie (`--font`), Mono (`--font-mono`) nur für Code, Pfade, Befehle, Schritte.
- Größen: `--fs-xs` 11 (Beschriftung, Kürzel, `.badge`), `--fs-sm` 12 (Nebentext), `--fs-md` 13 (Standard), `--fs-lg` 15, `--fs-xl` 18.
  Ausnahmen, die nicht auf der Skala liegen: 16 px für Eingabefelder am Handy (kleinere Schrift lässt iOS beim Fokus zoomen),
  16 px für das „×“ der Code-Suche und 32 px für die Ziffern des Kopplungs-Codes (`remote.css`).
- Gewichte: 400 normal, 500 für Namen und aktive Dinge (auch `.badge`, Buchstaben im Diff, Namen der Farbwelt-Kacheln, Kopplungs-Code), 600 nur für Überschriften. Keine Großbuchstaben-Wörter
  außer `.section-title` und `.menu-label`.
- Textfarben: `--text` Inhalt, `--text-2` Nebentext, `--text-3` Hinweise und inaktive Icons.

## Bausteine (immer zuerst diese nehmen)

Aus `base.css` und `ui.css`: `.btn` (`.primary`, `.ghost`, `.danger`, `.sm`), `.icon-btn`, `.input`, `.field`,
`.switch`, `.segmented`, `.chip`, `.badge`, `.kbd`, `.dot[data-status]`, `.menu`/`.menu-item`, `.toolbar`,
`.dialog`, `.section-title`, `.view-empty`. `.badge` ist die eine kleine gefüllte Akzentmarke (Zähler wie „braucht dich“); sie
ist eine Kennzeichnung, keine Fläche im Sinn von „bunte Flächen“.

Aus `web/src/ui/overlays.tsx` (nicht nachbauen):
- `openMenu(event, items)` — jedes Kontext- und Aufklappmenü.
- `confirmDialog({ title, text, danger })`, `promptDialog({ title, value })`.
- `toast(text, { action: { label: 'Rückgängig', onSelect } })` — Bestätigung am Fuß, mit Rückgängig statt Nachfrage.

## Bedienung

- **Direkt statt Dialog.** Umbenennen passiert an Ort und Stelle. Löschen fragt nicht, sondern bietet
  „Rückgängig“ im Hinweis am Fuß. Dialoge nur, wenn etwas wirklich nicht rückholbar ist. Ausnahme: die Beschriftung eines Pfeils
  und die Adresse eines Link-Elements fragt ein kleiner Dialog (`promptDialog`), siehe „Entscheidungen und Ausnahmen“.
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
    `--t-med`, Panels `--t-panel`. Nichts über 300 ms. Nie `transition: all`. Bewegt wird nur `transform`/`opacity`
    (Ausnahme: Höhe über `grid-template-rows` beim Aufklappen); **Farbübergänge** (`color`, `background-color`, `border-color`)
    sind erlaubt und laufen mit `--ease` und `--t-fast`.
  - Aufklappendes wächst aus seinem Auslöser (`transform-origin`), startet bei `scale(0.96)`, nie bei 0. Dialoge bleiben mittig.
  - Übergänge statt Keyframes, wo der Zustand mitten in der Bewegung wechseln kann; Eintritt mit `@starting-style`,
    Austritt über `data-state="closed"`, entfernt wird erst danach. **Keyframes** sind für reine Eintritte erlaubt, die nicht
    mitten in der Bewegung umkehren (`flow-pop-in`, `flow-log-in`, das Blatt am Handy); sie nehmen die Kurven der Tokens
    (`--ease-out`, `--ease-drawer`) und bewegen sich unter `prefers-reduced-motion` nicht, sondern blenden nur ein.
  - Drückbares gibt nach (`scale(0.97)` auf `:active`), Listenzeilen nicht. Hover nur in `@media (hover: hover)`;
    was nur beim Überfahren erscheint, steht bei `(hover: none)` immer da.
  - `prefers-reduced-motion`: keine Ortsbewegung, nur Überblenden; auch der Lade-Spinner (`.spin`) steht dann still. Nichts blinkt
    dauerhaft außer dem Punkt eines arbeitenden Agenten.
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

Emojis als Icons (was der Nutzer selbst als Rollen-Icon einträgt, ist Inhalt; das Feld schlägt keines vor) · bunte Flächen · Verläufe als Dekor (außer dem Lichtgrund) · farbige Glasflächen · Text direkt auf
dem leuchtenden Grund (Bogen oder Pille nehmen) · den Grund abdunkeln, bis kein Glas mehr wirkt · Unschärfe während
Schwenken, Zoomen oder Ziehen · flache, deckende Ansichten zwischen Glaskarten (Ausnahme: Code im Diff) · Bewegung des Grunds · Lila/Violett ·
Maskottchen · Konfetti · Schatten an allem außer den drei Schatten-Tokens ·
Tooltips als Ersatz für klare Beschriftung · Text in Versalien · mehr als ein Akzent-Knopf · modale Dialoge
für Alltägliches · „Sind Sie sicher?“.

## Entscheidungen und Ausnahmen

Die EGM-Prüfung vom 1.12.2026 (`docs/reviews/egm-2026-12-01/triage.md`) hat Stellen gefunden, an denen Code und Leitfaden
auseinanderliefen. Wo der Code bewusst so bleibt, steht hier der Grund; wo der Code geändert wurde, steht die Regel oben.

- **Farbwelten mit eigenem Lichtgrund bleiben.** Der Eigentümer wünscht sie. Sie sind Teil des Designs, kein „Skin“ des Vorbilds:
  eine Welt färbt Oberfläche, Glas und den festen Lichtgrund (ohne Bilder, ohne Bewegung) und bringt nichts zum Austauschen mit.
- **Anbieter-Töne als Syntax-, Terminal- und Git-Farbe.** Code, Terminal und Git-Status brauchen mehr unterscheidbare, lesbare
  Farben, als `--ok`/`--warn`/`--danger` hergeben (`dock/codeTheme.ts`, `views/note/theme.ts`, `dock/termTheme.ts`, `dock/dock.css`).
  Dort dürfen die Anbieter-Töne Textfarbe sein. Sie sind auf dieselbe Lesbarkeit gelöst (4,5:1, siehe „Farbe“), nie Flächen.
- **Scheine und Ränder als Zustandssignal.** Der Hof um den wartenden Punkt, der Ziel-Rand beim Ziehen eines Pfeils
  (`.is-target`), der Schein der Rückfrage und der Ring der Farbkachel gehören zur `--ring`-Familie: ein leuchtender Rand
  zeigt einen Zustand an („braucht dich“, „hier landet es“, „gewählt“) und ist kein Schatten. Neue Scheine nur für Zustände.
- **Eigener Akzent färbt nur den Akzent.** Wer einen Akzent wählt, ändert `--accent` und `--accent-ink`; `--tone-claude` und die
  Canvas-Farbe „2“ bleiben beim Akzent der Welt. Bewusst nicht umgesetzt: Der Anbieter-Ton soll den Anbieter zeigen, nicht die
  Vorliebe, und „2“ soll gegen „3“ unterscheidbar bleiben.
- **Nach „Eigene“ → Morgen zeigt Dunkel Nordlicht.** Wer „Eigene“ aktiv hat und die Kachel Morgen wählt, gibt die eigene Welt auf; das
  Thema „Dunkel“ zeigt danach Nordlicht, nicht die eigene Welt. Bewusst nicht umgesetzt: Die eigene Welt für Dunkel zu merken,
  bräuchte ein weiteres Einstellungsfeld im Vertrag. Wer sie wieder will, wählt „Eigene“ erneut.
- **Raster, Rundungen, Icons.** Die Regeln oben beschreiben die Skala, die der Code tatsächlich benutzt (Mikro-Abstände 1–6 px,
  Pillen und Mikro-Rundungen, Icon-Größen 11–28 px), statt rund 110 Icons, 98 Abstände und 55 Rundungen auf Tokens umzubauen. Neue
  Stellen nehmen zuerst Tokens und das Raster; die Ausnahmen sind für Dichte da, nicht für Bequemlichkeit.
- **Dialog für Pfeil-Beschriftung und Link-Adresse.** Beides läuft über `promptDialog` (`canvas/CanvasView.tsx`, `views/web/WebView.tsx`).
  Bearbeiten an Ort und Stelle wäre eine neue Funktion (eigenes Eingabefeld auf dem Pfeil bzw. im Link-Element); der Dialog bleibt als
  Ausnahme zur Regel „Direkt statt Dialog“, weil Pfeil-Beschriftung und Adresse selten geändert werden und die Eingabe geprüft wird.
- **Deckende Flächen im Diff.** Der Diff legt deckendes `--surface-2` in sein Glas-Panel (`.dv-fileview`, `.dv-nums`, die gewählte
  Datei). Code und Zeilennummern brauchen ruhigen, gleichmäßigen Grund, damit Hinzugefügtes und Entferntes lesbar bleiben; der
  Grund scheint dort nicht durch. Das ist die einzige Ausnahme von „flache, deckende Ansichten zwischen Glaskarten“.
