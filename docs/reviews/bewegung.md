# Bewegung und Zustände — Bestandsaufnahme und Umsetzung

Durchgang nach den Skills `emil-improve-animations` (AUDIT.md), `emil-remove-animations`, `emil-design-eng`,
`emil-find-animation-opportunities`, `emil-animate`, `emil-choreograph`, `emil-gestures`, `emil-animation-performance`
und `emil-break-ui`. Format nach `emil-design-eng`: eine Tabelle Before | After | Why je Bereich, dazu Priorität
(HOCH = fühlt sich falsch an, MITTEL = merklich daneben, NIEDRIG = Feinschliff) und Status.

Ausgangslage: wenig Bewegung, überwiegend `transition` auf Farbe mit einer eigenen Kurve (`--ease`) und zwei Dauern.
Die Befehlspalette war bereits ohne Animation (richtig). Probleme lagen bei Tastatur-Aktionen, bei Keyframes, wo
Übergänge hingehören, bei fehlendem Herausgehen und bei `prefers-reduced-motion`, das alles auf 0 ms setzte.

## Gemeinsame Bausteine (`styles/*`, `ui/*`)

| Prio | Before | After | Why | Status |
| --- | --- | --- | --- | --- |
| HOCH | `--t-fast`/`--t-med` = 0 ms bei `prefers-reduced-motion` | Dauern bleiben; jede bewegte Fläche hat eine eigene Variante nur mit Deckkraft (Panels, Hinweise, Menüs, Dialoge, Rückfrage, Schritte, Druck) | Weniger Bewegung heißt keine Ortsbewegung, nicht null Rückmeldung | umgesetzt |
| HOCH | eine Kurve `--ease` für alles | `--ease-out` (hinein/heraus), `--ease-in-out` (auf dem Bildschirm bewegen), `--ease-drawer` (Panels), `--ease` nur noch für Farbe; Dauern `--t-press` 120, `--t-exit` 150, `--t-med` 220, `--t-panel` 260 | Kurve nach Zweck; Heraus kürzer als Hinein | umgesetzt |
| MITTEL | `.toast`: `animation: toast-in` (Keyframe, 6 px), Entfernen sofort | `transition` + `@starting-style` von `translateY(100%)`, Heraus 150 ms nach unten, übrige Hinweise gleiten per FLIP (WAAPI) an ihren Platz | Hinweise kommen in Schüben: Übergänge lassen sich umlenken, Keyframes starten neu; der Stapel springt nicht mehr | umgesetzt |
| MITTEL | Menü erscheint ohne Bezug zum Auslöser | Mit Zeiger geöffnet: `scale(0.96)`+Deckkraft → 1 in 150 ms, `transform-origin` = Klickpunkt; per Tastatur (Shift+F10, Kontextmenütaste, Enter) ohne Bewegung | Aufklappendes wächst aus dem Auslöser; Tastatur wird nie animiert | umgesetzt |
| MITTEL | Dialog (`confirmDialog`/`promptDialog`) erscheint hart | Mit Zeiger: `scale(0.96)`+Deckkraft, mittig, 220 ms; Schließen sofort | Dialoge bleiben mittig; nach der Entscheidung zählt das Ergebnis, nicht das Wegfaden | umgesetzt |
| HOCH | Lange Menüs laufen aus dem Fenster | `.menu { max-height: calc(100vh - 16px); overflow-y: auto }`, Position aus der Layoutgröße (`offsetHeight`) statt aus dem transformierten Rechteck | break-ui: 60 Einträge am unteren Rand lagen 27 px außerhalb | umgesetzt |
| MITTEL | Kein Druckzustand | `scale(0.97)` auf `:active` für `.btn`, Chips, Segmente, Farbfelder, `scale(0.92)` für `.icon-btn`, `0.94` für Senden; nicht für Listenzeilen | Drückbares gibt nach; Listen werden überstrichen | umgesetzt |
| MITTEL | 74 `:hover`-Regeln ohne Gerätebedingung | alle in `@media (hover: hover)`; was nur beim Überfahren erscheint (Tab schließen, „⋯“, Schritt löschen …), steht bei `(hover: none)` immer da | Auf Touch bleibt Hover nach dem Tippen kleben; ohne Hover wären die Aktionen sonst unerreichbar | umgesetzt (mit Skript, Selektorlisten getrennt) |
| NIEDRIG | `.badge`, Laufzeiten, Token-Zahlen proportional | `font-variant-numeric: tabular-nums` (Badge, Schrittzeit, Fußzeile, Diffstat, Fokus-Zusammenfassung) | Zählende Zahlen zittern sonst | umgesetzt |
| NIEDRIG | Menüeinträge `--r-sm` in `--r-md`-Menü | `calc(var(--r-md) - var(--s1))` | konzentrische Rundung | umgesetzt |
| NIEDRIG | Überschriften leerer Zustände, Dialogtitel | `text-wrap: balance`; lange Wörter in Dialogen `overflow-wrap: anywhere` | ruhiger Umbruch, kein Überlauf | umgesetzt |
| NIEDRIG | `.overlay { backdrop-filter: blur(2px) }` | bleibt (mit der Glas-Vorgabe wieder erlaubt) | — | bewusst nicht geändert |

## Shell (`app/*`)

| Prio | Before | After | Why | Status |
| --- | --- | --- | --- | --- |
| HOCH | `.tree-row { transition: background 120ms }` | ohne Übergang | Pfeiltasten bewegen die Auswahl; jede Taste wurde nachgezogen | umgesetzt |
| HOCH | `.tab { transition: background, color }` | ohne Übergang | Tabwechsel per Strg+Tab, hundertfach am Tag | umgesetzt |
| HOCH | `.tree-chevron`, `.foot-chevron`, `.m-chev` drehen 120 ms | drehen sofort | Aufklappen per Pfeil rechts/links; Zustand statt Bewegung | umgesetzt |
| — | Befehlspalette ohne Animation | unverändert | richtig so (Raycast-Regel) | geprüft |
| HOCH | Bei vielen Tabs blieb der aktive außer Sicht | aktiver Tab wird sofort in Sicht gescrollt | break-ui: 40 Tabs | umgesetzt |
| MITTEL | Breite der Seitenleiste über `--sidebar-w` (vererbt) auf `.app` | `@property --sidebar-w { inherits: false }` | Eine geerbte Variable am Wurzelelement restylt beim Ziehen die ganze App | umgesetzt |
| MITTEL | Ziehen der Seitenleiste / Trenner ohne Abbruch | Esc stellt den Ausgangswert wieder her (auch Dock, Fokus-Lücken) | Geste muss abbrechbar sein | umgesetzt |
| NIEDRIG | Trefferflächen 6–7 px | Seitenleiste, Trenner, Dock 10 px (sichtbare Linie 2 px nur beim Überfahren) | ≥ 8 px Griff | umgesetzt |

## Seitliche Panels, Diff, Fokus

| Prio | Before | After | Why | Status |
| --- | --- | --- | --- | --- |
| MITTEL | Panel: Keyframe `panel-in` (100 %), Schließen sofort, `key={open}` startet beim Wechsel neu | `usePresence`: Übergang mit `--ease-drawer` 260 ms herein, 150 ms `--ease-out` hinaus, erst danach aus dem DOM; per Tastatur ohne Bewegung (`data-instant`) | Herein und heraus über dieselbe Kante; unterbrechbar | umgesetzt |
| MITTEL | Diff-Panel: Keyframes `dv-fade`/`dv-slide` auch bei Tastatur | Übergang + `@starting-style`, nur wenn der Zeiger öffnete | Tastatur nie animieren | umgesetzt |
| MITTEL | `.focus-bc`, `.wall-open`, `.focus-compare` blenden immer ein | „An alle senden“-Feld ohne Einblenden; Wand-Kachel und Vergleich nur nach Zeiger | Strg+→ springt durch wartende Chats — das darf nicht nachziehen | umgesetzt |
| NIEDRIG | Bühnenwechsel springt | View Transition: neue große Kachel wächst aus der kleinen, die alte schrumpft in die Reihe, 260 ms `--ease-in-out`, Schnappschüsse beschnitten statt gestaucht; Rückfall sofort (Tastatur, wenig Bewegung, kein API) | Erklärt, wohin die Kachel ging (räumlicher Zusammenhang) | umgesetzt |
| NIEDRIG | Panels mit Rückgängig-Stapel? | — | nicht nötig | bewusst nicht |

## Chat

| Prio | Before | After | Why | Status |
| --- | --- | --- | --- | --- |
| MITTEL | Gefaltete Schritte springen auf/zu | `.fold-body` mit `grid-template-rows: 0fr → 1fr` + Deckkraft, 220 ms auf, 150 ms zu, erst danach entfernt; per Tastatur sofort | Keine festen Höhen; das Aufklappen kommt sichtbar aus der Zeile | umgesetzt |
| NIEDRIG | Rückfrage-Karte erscheint hart | einmaliges Aufsteigen 8 px + Deckkraft 220 ms, Akzentrand mit weichem Schein, nichts blinkt | ruhig, aber unübersehbar | umgesetzt |
| NIEDRIG | Senden/Einreihen/Stopp wechseln die Breite | Knopf steht rechts außen (`flex: none`), nichts daneben springt | — | geprüft |
| NIEDRIG | Composer in schmaler Kachel: Senden abgeschnitten (Zoom 200 %) | Chips geben nach (`min-width: 0`), Senden bleibt | break-ui | umgesetzt |
| — | Neue Nachricht / gestreamter Text | keine Animation | Text, den man liest, bewegt sich nicht; kein Layout-Übergang während des Streamens | bewusst nicht |
| — | „Braucht dich“ zählt | Tabellenziffern, keine Animation | Zahlen sind Daten | bewusst nicht |

## Canvas (`canvas.css`, nur Zustände)

| Prio | Before | After | Why | Status |
| --- | --- | --- | --- | --- |
| MITTEL | Auswahl-Werkzeugleiste blendet bei jeder Auswahl ein (`tb-in`) | ohne Einblenden | Auswahl ist hochfrequent, auch per Tastatur | umgesetzt |
| — | Übergänge auf `border-color`/`box-shadow` vieler Elemente? | keine an `.canvas-node` (nur Deckkraft der Hover-Icons) | Auswahlrahmen über 60 Elemente: 0–1 lange Frames | geprüft |
| NIEDRIG | `.cn-hover` blendet 120 ms ein, auch bei Tastaturauswahl | unverändert | gering; Deckkraft ist günstig | bewusst nicht |
| — | Seitenleisten-Zeilen beim Umsortieren (FLIP) | — | Die Einfügelinie zeigt den Zielort schon vorher; 200 Zeilen messen kostet mehr als es erklärt | bewusst nicht |

## Gesten (`emil-gestures`)

Geprüft: Seitenleiste, Trenner der geteilten Ansicht, Dock-Breite, Fokus-Lücken, Tabs/Baum ziehen.
Alle folgen dem Zeiger 1:1 ohne Übergang (Zeigerfang vorhanden). Ergänzt: Esc-Abbruch, Textauswahl beim Dock-Ziehen
unterdrückt, Griffe 10 px. Ordner klappt beim Verweilen (bestehend) — nicht verändert. Federn/Schwung: nicht nötig,
hier gibt es kein Wegwischen.

## Kaputtmachen (`emil-break-ui`)

Geprüft gegen die laufende App mit Testdaten (Namen mit 120 Zeichen, 100-Zeichen-Wörter, lange URLs, 30 Schritte,
200 Notizen, 40 Tabs, 60-Einträge-Menü, Dialog mit langem Wort, langer Hinweis) bei 1440, 900, 760, 390 px und Zoom 200 %.

| # | Schwere | Wert | Was passierte | Behebung | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Kaputt | Menü mit 60 Einträgen am unteren Rand | lief 27 px aus dem Fenster | `max-height` + Scrollen, Messung ohne Transform | behoben |
| 2 | Kaputt | 40 Tabs | aktiver Tab nicht sichtbar | `scrollIntoView` beim Aktivieren | behoben |
| 3 | Kaputt | Dialogtitel mit 100-Zeichen-Wort | ragte aus dem Dialog | `overflow-wrap: anywhere` | behoben |
| 4 | Hässlich | Zoom 200 %, schmale Fokus-Kachel | Senden-Knopf abgeschnitten, „An alle senden“ zweizeilig | Chips schrumpfen, `.btn` nowrap | behoben |
| 5 | Hässlich | Hinweis am Fuß über dem Eingabefeld | verdeckt kurz den Composer | — | offen (Platzierung ist eine Designentscheidung) |
| — | gehalten | lange Datei-/Chatnamen in Baum, Tabs, Kacheln, Pfadzeile; lange Wörter in Nachrichten; 390 px | kein horizontaler Überlauf | — | geprüft |

## Messwerte

Headless-Chromium ohne GPU, 1440×900, `requestAnimationFrame`-Abstände; „lang“ = Frame > 25 ms. Je drei Läufe nach
einem Aufwärmlauf, Summe. Ohne GPU sind die Absolutwerte pessimistisch; aussagekräftig ist der Vergleich.

| Vorgang | vorher (ohne Glas) | Glas, erste Fassung | Glas, final | final ohne jede Unschärfe |
| --- | --- | --- | --- | --- |
| Canvas schwenken, 60 Elemente | 0 lang | 1–2 lang | 0 lang | 0 lang |
| Canvas zoomen, 60 Elemente | 1 lang (Einzellauf) | 0–1 lang | 0 lang | 0 lang |
| Seitenleiste ziehen | 0 lang (Einzellauf) | 60–67 lang / ~1,1 s Ruckeln | 2–6 lang / 34–116 ms | 4 lang / 67 ms |
| Auswahlrahmen über 60 Elemente | 1 lang (Einzellauf) | 1–3 | 1 | — |
| 30 Schritte aufklappen | 0 lang | — | 0 lang | — |
| Panel öffnen | 0 lang | 2–3 lang | 0–1 lang | — |

Folgen daraus: Glas-Stufe 1 (Rahmen) ohne echte Unschärfe — sie liegt nur über dem ohnehin weichen Grund, die
Unschärfe war unsichtbar, kostete aber das Zwanzigfache beim Ziehen. Canvas-Elemente ohne Unschärfe, nur das
ausgewählte mit, und Minimap/Zoomleiste/Suche verlieren sie während `[data-moving]`.
