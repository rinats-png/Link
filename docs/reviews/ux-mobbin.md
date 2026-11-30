# UX-Prüfung mit Mobbin-Vorbildern

Stand: 30.11.2026 · Grundlage: eigene Instanz (`scripts/dev-instance.sh uxaudit 4671 5271`, Demo-Anbieter, Beispiel-Vault,
zusätzlich ein mit einem Git-Repo verknüpfter Ordner `Projekt`), Playwright 1440×900 dunkel, einzelne Ansichten hell
(über den echten Schalter unten links) und 390×844 (Handy-Layout am Rechner). Screenshots liegen unter
`/tmp/claude-0/-home-user-Link/47896974-823d-5146-987a-865279447205/scratchpad/shots/ux-*.png` (Scratch, nicht eingecheckt).

Vorbilder: 18 Mobbin-Suchen (Liste am Ende), jedes genannte Vorbild ist verlinkt. Vorbilder dienen nur dem Verständnis,
was funktioniert. Kein Vorschlag übernimmt Namen, Texte, Bilder, CSS oder ein erkennbares Layout.

**Nicht bewertet:** Grundfarbe, Farbwelten und der Abschnitt „Aussehen“ (laufen parallel). Während der Aufnahme wechselte
der Grund von Petrol zu Nachtblau, weil `tokens.css` parallel geändert wurde. Farbtöne in den Screenshots sind darum
nicht maßgeblich.

---

## Kurzfassung: die 10 wichtigsten Änderungen

| # | Bereich | Änderung | Prio | Aufwand |
|---|---|---|---|---|
| 1 | Chat / Einstellungen | Eine Bezeichnung je Rechte-Stufe: „Nur lesen · Erst fragen · Änderungen erlaubt · Alles erlaubt“ überall, auch in Einstellungen → Neue Chats (dort steht heute „Immer fragen · Änderungen frei · Alles frei“) | P1 | S |
| 2 | Eingabefeld | Rechte-Chip immer zeigen, nicht nur bei Abweichung von der Vorgabe | P1 | S |
| 3 | Flows / Seitenleiste / Handy | Ein Flow, der „wartet auf dich“, steht auch unter „Braucht dich“ (Seitenleiste, Titelzähler, Handy) | P1 | M |
| 4 | Hinweise am Fuß | Hinweis („„Wegwerf“ gelöscht · Rückgängig“) überdeckt Modell-Wahl und Eingabefeld. Nach unten links über den Seitenleisten-Fuß bzw. oberhalb des Eingabefelds setzen | P1 | S |
| 5 | Übergreifend | Ein Produktname in der Oberfläche: Startansicht sagt „Aether“, Palette-Gruppe „TESSERA“, Einstellungen „Tessera startet …“, „Über Tessera“, Beispielnotiz „mit Tessera“ | P1 | S |
| 6 | Rückfrage-Karten | Freigabe: Werkzeugname („Write“) durch Klartext-Verb ersetzen, „Immer“ → „Immer erlauben“. Frage mit einer Wahl: „Antworten senden“ ausblenden, weil der Klick auf eine Option schon sendet | P2 | S |
| 7 | Seitenleiste | „Erste Schritte“ (4 Zeilen + Kopf, ~150 px) zu einer Zeile mit Fortschritt „Erste Schritte · 1 von 4“ einklappen. Aufklappen zeigt die Liste | P2 | S |
| 8 | Canvas | Auswahl-Leiste: „An alle senden“ als Text-Knopf (Kernaktion), Text-Größe, Raster und Farbe in ein „⋯“-Menü. Zoom-Leiste bekommt − und + | P2 | S |
| 9 | Chat / Flows | Modell-Menü: doppelte Zeile „Standard ✓ Schnell“ + „Schnell“ auflösen; im Rollen-Dialog Modell als Auswahl statt Freitext („fable“, „opus“ neben „Demo“) | P2 | M |
| 10 | „Weiter“-Liste / Handy | Gleichnamige Chats unterscheidbar machen (Ordner als zweite Zeile) und unter jedem Eintrag die Statuszeile zeigen („wartet auf dich“, „fertig · 1 Datei geändert“) | P2 | S |

---

## a) Startansicht und „Erste Schritte“

**Unser Stand:** `…/shots/ux-a-start.png`, hell: `…/shots/ux-a-start-light.png`
(voller Pfad: `/tmp/claude-0/-home-user-Link/47896974-823d-5146-987a-865279447205/scratchpad/shots/`, gilt für alle `…/shots/`).

**Vorbilder**
- [Devin – Startseite mit Eingabefeld und „Get started“-Liste][m-devin-home]: Eingabefeld zuerst, darunter eine
  abhakbare Einstiegsliste mit Fortschrittsbalken „2 of 4“ und Schließen-Knopf, alles in einer Spalte.
- [Cursor – Startseite][m-cursor-home]: Eingabefeld mit Modell-Wahl ist das Erste; darunter drei kurze Vorschlags-Chips.
- [Google AI Studio – Startseite][m-aistudio-home]: Eingabe mit `/`-Vorschlägen direkt auf der Startseite.
- [Manus – Startseite][m-manus-home]: eine Frage als Überschrift, ein Eingabefeld, Chips für Aufgabentypen darunter.

**Befunde**
- Gut: Die Erklärung in drei Zeilen („Alles liegt als Datei in deiner Vault – dem Ordner, den du links siehst“) ist klar,
  die vier Kacheln haben Verb + Nutzen, der KI-Status nennt konkret, was zu tun ist („`codex login` ausführen, dann
  ‚Neu prüfen‘“). Das bleibt.
- Die Startansicht hat kein Eingabefeld. Alle Vorbilder machen „einfach losschreiben“ zur ersten Handlung; bei uns muss
  man erst eine Kachel wählen und verstehen, was eine Canvas ist.
- „Erste Schritte“ steht doppelt: als Kacheln in der Mitte (Titel „Mit einem Agenten arbeiten“) und als Liste in der
  Seitenleiste (Titel „Einem Agenten schreiben“) – gleiche Aufgaben, andere Wörter.
- Die Abschnittsüberschrift „KIs auf diesem Rechner“ wird durch Versalien zu „KIS AUF DIESEM RECHNER“ und liest sich
  wie ein Wort.
- „Zwei Agenten nebeneinander“ wurde in einem Lauf schon durch bloßes Öffnen des Beispiel-Boards abgehakt.

**Vorschläge**
1. *P2 · M* – Über den vier Kacheln ein Eingabefeld (gleicher Baustein wie im Chat, ohne Verlauf): Platzhalter
   „Woran sollen die Agenten arbeiten?“, darunter klein „Demo · Schnell · Änderungen erlaubt“. Enter legt einen Chat im
   Wurzelordner an, öffnet ihn als Tab und sendet. Die Kacheln bleiben darunter als „Oder so anfangen“.
   Dateien: `web/src/app/StartView.tsx`, Eingabefeld aus `web/src/views/chat/Composer.tsx` wiederverwenden.
2. *P2 · S* – Kacheltitel und Seitenleisten-Schritte gleich benennen (eine Liste in `FirstSteps.tsx`, die
   `StartView.tsx` mitbenutzt). Vorschlag: „Einem Agenten schreiben“, „Zwei Agenten nebeneinander“,
   „Zwei Agenten im Wechsel“, „Eigenen Ordner verknüpfen“.
3. *P3 · S* – „KIs auf diesem Rechner“ ohne Versalien als normale Zwischenüberschrift (`web/src/app/KiStatus.tsx`,
   `.section-title` dort nicht verwenden), oder „Installierte KIs“.
4. *P3 · S* – Schritt „Zwei Agenten nebeneinander“ erst abhaken, wenn zwei Chats in einer Canvas oder einem Fokus
   tatsächlich eine Nachricht bekommen haben, nicht beim Öffnen (`web/src/app/FirstSteps.tsx`).

## b) Seitenleiste: Dateibaum, „Weiter“, Fußzeile

**Unser Stand:** `…/shots/ux-b-sidebar-board.png`, `…/shots/ux-g-flow-waiting-popover.png` (Seitenleiste mit
„Weiter“-Liste), `…/shots/ux-b-tree-context-menu.png`

**Vorbilder**
- [Devin – Sitzungsliste][m-devin-sidebar]: Jede Sitzung zeigt unter dem Titel eine Statuszeile („PR is ready“), ein
  Punkt markiert Ungelesenes.
- [Devin – Ablauf „Starting a session“][f-devin-start]: Agentenliste mit Statuszeilen „Waiting for user response“,
  „Waiting for CI · 10/24“, „Idle“.
- [Attio – Seitenleiste mit „Help and first steps 1/6“][m-attio-empty] und
  [Chatbase – „Getting started 4/6 completed“][m-chatbase-compare]: Einstiegshilfe als **eine** Zeile mit Zähler bzw.
  schmalem Balken am Fuß.
- [Notion AI – Seitenleiste][m-notion-ai]: Verlauf nach „Today / Yesterday / Past 30 days“ gruppiert.

**Befunde**
- Gut: Baum mit Typ-Hinweis rechts („Canvas“, „Fokus“), Verknüpfungs-Symbol am Ordner, Kontextmenü mit Kürzeln
  (F2, Entf), „Braucht dich“ erscheint nur, wenn etwas wartet, mit Zähler. Das bleibt.
- „Erste Schritte“ nimmt mit vier Zeilen ~150 px weg, solange nicht alles erledigt ist; der Baum wird dadurch bei
  1440×900 schon mit einer geöffneten Ordnerebene knapp (`…/shots/ux-f-canvas-light.png`: der Baum endet bei „Leer“).
- „Weiter“ zeigt nach einem Flow-Lauf „Prüfer, Bauer, Planer, Bauer, Zweiter Chat“ – zweimal „Bauer“ aus verschiedenen
  Ordnern, ohne Unterscheidung. Status steht nur als Punkt; was fertig ist, sagt die Liste nicht (beim arbeitenden Chat
  steht die Statuszeile darunter, sonst nicht).
- Ein Flow, der „wartet auf dich“ (Flow-Leiste orange, Popover offen), erscheint **nicht** unter „Braucht dich“
  (`…/shots/ux-g-flow-waiting-popover.png`). Grund: `useShellActivity` (`web/src/app/inbox.ts`) kennt nur Chats.

**Vorschläge**
1. *P1 · M* – Wartende Flows in „Braucht dich“ aufnehmen: Eintrag „‹Flow-Name›“, Statuszeile „Kein Pfeil passt –
   du entscheidest“, Klick zeigt den Flow auf der Canvas und öffnet das Popover. Gleiches im Titelzähler und auf dem
   Handy. Dateien: `web/src/app/inbox.ts`, `web/src/app/SidebarFoot.tsx`, `web/src/canvas/flow/index.ts` (Zustand),
   `web/src/remote/MobileHome.tsx`, `web/src/app/effects.ts` (Titel). Falls der Server wartende Flows nicht meldet:
   Wunsch an `shared/types.ts` im Abschlussbericht.
2. *P2 · S* – „Erste Schritte“ als eine Zeile: „Erste Schritte“ links, „1 von 4“ und ein 2 px-Balken in `--accent-2`
   rechts; Klick klappt die Liste auf, „×“ bleibt. Standard: zugeklappt, sobald ein Schritt erledigt ist.
   Datei: `web/src/app/FirstSteps.tsx`, Stil in `web/src/styles/ui.css` (`.first-steps`).
3. *P2 · S* – „Weiter“: zweite Zeile immer zeigen – bei Namensgleichheit der Ordner („Projekt“ / „Plan → Bau →
   Prüfung“), sonst die letzte Statuszeile („fertig · 1 Datei geändert“, „Fehler“, „wartet auf dich“).
   Datei: `web/src/app/SidebarFoot.tsx`.

## c) Tab-Leiste und Brotkrumen

**Unser Stand:** `…/shots/ux-c-tab-breadcrumb-chat.png`, `…/shots/ux-h-focus-tiles.png`

**Vorbilder**
- [v0 – Editor][m-v0-editor]: Pfad („app › notes“) steht einmal, direkt über dem Inhalt; der Tab trägt nur den Namen.
- [Google AI Studio – Code-Ansicht][m-aistudio-code]: Tabs schlicht, ungespeicherte Änderungen als eigene Leiste unten.

**Befunde**
- Gut: Tabs ruhig, aktiver Tab mit Kupferlinie, Laufpunkt im Tab, Vor/Zurück vor den Brotkrumen.
- Ein Chat im Tab nennt seinen Namen dreimal übereinander: Tab „Erster Chat“, Brotkrumen „vault-uxaudit › Beispiel ›
  Erster Chat“, Kopfzeile „● Erster Chat [Beispiel]“. Das kostet ~40 px Höhe und wirkt wie ein altes Programm.
- Erster Brotkrumen ist der technische Ordnername der Vault („vault-uxaudit“); die Seitenleiste zeigt denselben Namen.
- Die drei Icon-Knöpfe rechts (Geteilte Ansicht, Dock) sind ohne Beschriftung, aber mit Tooltip – vertretbar, weil
  Kürzel und Palette sie abdecken.

**Vorschläge**
1. *P3 · M* – Chat-Kopfzeile in die Brotkrumen-Zeile ziehen: Brotkrumen links, Statuspunkt vor dem letzten Glied, „⋯“
   rechts in derselben Zeile; die eigene Kopfzeile entfällt im Tab-Modus. Dateien: `web/src/app/PathBar.tsx`,
   `web/src/views/chat/ChatView.tsx`.
2. *P3 · S* – Den Ordner-Chip in der Chat-Kopfzeile („Beispiel“, „repo“, „vault-uxaudit“) nur zeigen, wenn er etwas
   sagt, das die Brotkrumen nicht sagen (verknüpfter Arbeitsordner → Symbol + Ordnername des Repos).

## d) Chat: Verlauf, Schritte, Eingabefeld

**Unser Stand:** `…/shots/ux-d-chat-steps-open.png`, `…/shots/ux-d-chat-working.png`, `…/shots/ux-d-chat-model-menu.png`,
`…/shots/ux-d-chat-perm-menu.png`, `…/shots/ux-d-chat-slash.png`, `…/shots/ux-i-changes-row-project.png`

**Vorbilder**
- [Emergent – Schritte im Verlauf][m-emergent-steps]: jeder Schritt eine kurze Zeile „Verb + Datei“ mit Pfeil zum
  Aufklappen; Ergebnis des Agenten steht als Text darüber.
- [Descript – Agent arbeitet][m-descript-working]: Während der Arbeit eine ruhige Zeile direkt über dem Eingabefeld
  („Analyzing steps…“), der Stopp-Knopf sitzt im Eingabefeld.
- [Gorgias – Abschluss eines Zugs][m-gorgias]: Abschluss als Zeitleisten-Ende mit Haken und Wort („Closed“).
- [FLORA – Modell-Wahl][m-flora-model] und [Cloudflare – Modell-Wahl][m-cloudflare-model]: Jede Modellzeile trägt eine
  kurze Eigenschaft (Kosten, Zeit, Anbieter); keine Zeile kommt doppelt vor.

**Befunde**
- Gut: Schritte gefaltet mit Zählung („1 gelesen · 1 überlegt“), Dauer je Schritt, Abschlusszeile mit Zeit, Tokens,
  Kosten und Modell, Änderungszeile „1 Datei geändert +3 −0 · Rückgängig“, `/`-Menü mit Beschreibung, „Einreihen“
  statt Senden während der Arbeit, Fehlerzeile mit „Nochmal senden“ (`…/shots/ux-m-chat-error.png`). Das bleibt.
- Rechte-Chip fehlt, wenn der Chat die Vorgabe hat (`permOff` in `Composer.tsx:449`). Ein neuer Chat mit
  „Änderungen erlaubt“ zeigt also nicht, dass er Dateien ändert (`…/shots/ux-d-chat-new-project.png`), ein Beispiel-Chat
  zeigt „Nur lesen“. Wer neu ist, weiß nicht, dass es Rechte gibt.
- Modell-Menü: „Standard ✓ Schnell“ und darunter noch einmal „Schnell“. Man kann nicht erkennen, ob „Standard“ und
  „Schnell“ dasselbe sind (`Composer.tsx:96`).
- Laufzeile zeigt rohes Markdown: „sucht nach \`muster1\`“ (Backticks sichtbar); die Volltextsuche ebenso.
- Der Stopp-Knopf ist nur ein Quadrat ohne Text; im Tab ist Platz für „Stopp“.
- Textzeilen im Tab-Modus sind ~730 px breit (bei 13 px etwa 110 Zeichen) – über der gut lesbaren Länge.
- Platzhalter „Nachricht schreiben … Enter sendet“ steht auch am Handy, wo es kein Enter gibt.

**Vorschläge**
1. *P1 · S* – Rechte-Chip immer zeigen (Schild + Wort). Abweichung von der Vorgabe darf weiter betont werden
   (`.warn` bei „Alles erlaubt“). In kleinen Canvas-Chats nur das Schild mit `aria-label`. Datei:
   `web/src/views/chat/Composer.tsx` (Zeile ~531, Bedingung `permOff` entfernen).
2. *P2 · S* – Modell-Menü: Zeile „Standard“ heißt „Vorgabe der KI (Schnell)“ und die gleichnamige Einzelzeile entfällt,
   wenn sie dasselbe Modell meint; jede Stufe bekommt rechts eine Eigenschaft in `--text-3` („schnell, günstig“,
   „gründlich, langsamer“, „wählt je Nachricht“). Datei: `web/src/views/chat/Composer.tsx` (`modelMenu`).
3. *P2 · S* – Inline-Code in Laufzeile und Suchtreffer als `<code>` darstellen statt Backticks (die Markdown-Funktion
   aus `web/src/views/chat/markdown.tsx` für eine Zeile nutzen). Dateien: `web/src/views/chat/Thread.tsx`,
   `web/src/app/Palette.tsx`.
4. *P3 · S* – Stopp im Tab-Modus als Text-Knopf „Stopp“ (Icon + Wort), in Kacheln Icon allein.
5. *P3 · S* – Fließtext im Tab-Modus auf `max-width: 72ch` begrenzen (Eingabefeld behält seine Breite).
   Datei: `web/src/views/chat/chat.css`.
6. *P3 · S* – Platzhalter am Handy „Nachricht schreiben …“ ohne „Enter sendet“ (`Composer.tsx:509`, abhängig von
   `(hover: none)` oder dem Mobil-Layout).

## e) Rückfrage- und Freigabe-Karte

**Unser Stand:** `…/shots/ux-e-permission-card.png`, `…/shots/ux-e-question-card.png`

**Vorbilder**
- [ElevenLabs – Archivieren bestätigen][m-elevenlabs-archive] und [Microsoft Teams – Löschen bestätigen][m-teams-delete]:
  Knöpfe heißen nach der Handlung („Archive agent“, „Yes, delete“), nicht „OK“.
- [Devin – geänderte Berechtigungen][m-devin-perms]: Zeigt, was sich ändert, und daneben den alten Zustand
  („Was read-only“).
- [Notion – Berechtigungen prüfen][m-notion-perms]: Trennt „was darf es sehen“ von „was darf es tun“, in Alltagssprache.

**Befunde**
- Gut: Karte sitzt direkt über dem Eingabefeld mit Akzentrand, eine primäre Aktion, Tastatur-Hinweis („Tab wählen ·
  Esc ablehnen“), „Grund nennen …“, Eintrag in „Braucht dich“. Das bleibt.
- Oben steht der interne Werkzeugname „Write“, daneben „Datei anlegen: demo-notiz.md“ – doppelt, und „Write“ ist
  Fachwort.
- „Immer“ allein ist mehrdeutig („immer ablehnen?“). Die Erklärung steht nur im Tooltip.
- Frage-Karte: „Variante“ (Kopf) und „Welche Variante soll ich nehmen?“ wiederholen sich. Ein Klick auf eine Option
  sendet sofort (`Pending.tsx:235`), trotzdem steht unten ein (gesperrter) Knopf „Antworten senden“ – man wartet auf ihn.

**Vorschläge**
1. *P2 · S* – Kopfzeile in Klartext aus Werkzeug + Ziel: „Darf ich `demo-notiz.md` anlegen?“, „Darf ich diesen Befehl
   ausführen?“; der Werkzeugname wandert unter „Details“. Datei: `web/src/views/chat/Pending.tsx` (Zeile ~78,
   `.ask-tool`), Zuordnung Werkzeug → Verb in `web/src/views/chat/util.ts`.
2. *P2 · S* – Knöpfe: „Erlauben“ · „Immer erlauben“ · „Ablehnen“. Unter der Knopfreihe in `--text-3`, nur beim
   Überfahren/Fokus von „Immer erlauben“: „Gilt für diesen Chat, bis du es in den Rechten änderst.“
3. *P2 · S* – Bei einer einzelnen Frage mit Einfachwahl den Knopf „Antworten senden“ weglassen und unten „Ein Klick
   antwortet“ zeigen; den Kopf („Variante“) weglassen, wenn er im Fragetext vorkommt. Datei: `Pending.tsx` (~251–272).

## f) Canvas: mehrere Chats, Auswahl-Leiste, Minimap, Zoom

**Unser Stand:** `…/shots/ux-b-sidebar-board.png`, `…/shots/ux-f-canvas-selection-toolbar.png`,
`…/shots/ux-f-canvas-send-all.png`, `…/shots/ux-f-canvas-context-menu.png`, hell `…/shots/ux-f-canvas-light.png`

**Vorbilder**
- [Craft – Whiteboard][m-craft-canvas]: Werkzeugleiste mit kleinen Kürzel-Buchstaben je Symbol; darunter eine einzeilige
  Hilfe („Tip: … double-clicking …“); Zoom unten mit „− 100 % +“.
- [Fibery – Whiteboard][m-fibery-canvas]: „Fit to screen“ und „Map“ als Text-Knöpfe statt reiner Symbole.
- [Magnific – Auswahl auf der Canvas][m-magnific-canvas]: Auswahl-Leiste über dem Element, Elementname darüber.
- [ClickUp – leeres Whiteboard][m-clickup-canvas]: Erklärt die Bedienelemente direkt am Ort.

**Befunde**
- Gut: Leere Canvas erklärt sich in zwei Zeilen mit zwei Aktionen und Bedienhinweis (`…/shots/ux-m-empty-canvas.png`);
  Kontextmenü mit Kürzeln; „An alle senden“ wird zu einem Feld „An 2 Chats …“ an Ort und Stelle; Minimap ruhig.
- Auswahl-Leiste: 9 Knöpfe, davon 7 nur Symbole (Rahmen, Raster, Farbe, Text kleiner, Text größer, An alle senden,
  Vom Canvas nehmen). Die Kernaktion „An alle senden“ ist ein Megafon-Symbol, die Nebensache „Text kleiner/größer“
  bekommt zwei eigene Knöpfe. Widerspricht „Tooltips als Ersatz für klare Beschriftung“ im Leitfaden.
- Zoom-Leiste: „⌄ 77 % ⛶“ – es gibt kein + und −; Zoomen geht nur mit Strg+Scroll.
- Notiz-Element: der Zähler „121 Wörter · 875 Zeichen“ liegt über dem Text der letzten Zeile („Ein Tagesplan, den ein
  Chat je…“).
- Canvas-Chats sind bei 77 % klein: Kopfzeilen-Text ~8 px, Modell-Chip „Demo · S…“, Rechte nur als Kreis.
- Nach „Alles zeigen“ (Umschalt+1) blieb eine Auswahl-Leiste (Rahmen, Farbe, ×) frei in der Canvas-Mitte stehen
  (`…/shots/ux-g-flow-ready.png`); Ursache nicht geklärt.

**Vorschläge**
1. *P2 · S* – Auswahl-Leiste neu ordnen: `Fokus` (Text) · `An alle senden` (Text) · `Verbinden` (Text) · `⋯`
   (Rahmen, Ordentliches Raster, Farbe, Text kleiner/größer, Vom Canvas nehmen). Datei: `web/src/canvas/Hud.tsx`
   (~Zeile 150–200).
2. *P2 · S* – Zoom-Leiste: `−` · `77 %` · `+` · `Alles zeigen`; `−`/`+` in 10er-Schritten wie Strg+Scroll.
   Datei: `web/src/canvas/Hud.tsx` (~294).
3. *P3 · S* – Notiz-Zähler nur bei Fokus im Editor oder beim Überfahren zeigen, sonst ausblenden; im Canvas-Element nie
   über dem Text (eigener Fußstreifen). Datei: `web/src/views/note/NoteView.tsx` (~305), `note.css`.
4. *P3 · M* – Fliegende Auswahl-Leiste nach „Alles zeigen“ nachstellen und beheben (vermutlich bleibt die Auswahl des
   Rahmens „Zum Ausprobieren“ aktiv, während die Leiste in Bildschirmkoordinaten stehen bleibt).

## g) Verbindungen und Flows

**Unser Stand:** `…/shots/ux-g-flow-template-menu.png`, `…/shots/ux-g-flow-ready.png`, `…/shots/ux-g-flow-bar-hover.png`,
`…/shots/ux-g-flow-start-box.png`, `…/shots/ux-g-flow-running.png`, `…/shots/ux-g-flow-waiting.png`,
`…/shots/ux-g-flow-waiting-popover.png`, `…/shots/ux-g-flow-menu.png`, `…/shots/ux-g-roles-dialog.png`

**Vorbilder**
- [Twenty – Workflow-Lauf][m-twenty-run]: Zustand je Schritt (Haken, ausgegraut = noch nicht gelaufen), Zähler „(0/3)“
  im Titel des Laufs.
- [AirOps – Workflow][m-airops-flow]: Jeder Knoten trägt „Step 1“, „Step 2“ und eine Typzeile („LLM · Modell“).
- [Contractbook – Automation][m-contractbook]: Verbindungen in Alltagssprache beschriftet („When“ / „Then“).
- [Loops – pausierter Ablauf][m-loops-paused]: Zustand „Paused“ als Wort, daneben ein beschrifteter primärer Knopf
  „Resume“.
- [Runway – Workflow][m-runway-flow]: Primärknopf „Run all“ mit Text, pro Knoten ein kleines „Run“.

**Befunde**
- Gut: Vorlagen-Menü mit sprechenden Namen („Plan → Bau → Prüfung“, „Rat der Modelle“), Flow-Leiste mit Zustand als
  Wort („bereit“, „wartet auf dich (1)“), Popover erklärt den Grund und bietet drei Auswege, Rollen-Dialog zeigt alle
  Rollen auf einer Seite, Flow-Menü mit „Protokoll“ und „Aufräumen“.
- Wartender Flow fehlt in „Braucht dich“ (siehe b).
- Flow-Leiste: Start/Pause/Stopp sind 3 kleine Symbole; Starten ist nur ein Dreieck. Bei 38 % (nach Anlegen ist die
  Ansicht so weit weg) ist der Flow-Name ~9 px groß, Pfeil-Beschriftungen („bei PASS · 3 Runden“) sind nicht lesbar.
- Popover-Text wiederholt die letzte Zeile zweimal: im Satz („letzte Zeile: „Hallo, …““) und im Kasten darunter.
  „Kein Pfeil passt“ ist Innensicht; gemeint ist „Der Prüfer hat weder PASS noch FAIL geschrieben“.
- Rollen-Dialog: Modell als Freitext „fable / sonnet / opus“, obwohl die KI „Demo“ ist – das passt nicht zusammen und
  lässt Tippfehler zu. Die Codezeile `dialogs.tsx:195` hat bereits eine Auswahl; im Lauf erschienen trotzdem Werte,
  die die KI nicht kennt.
- Chat-Kacheln im Flow tragen die Rolle nicht sichtbar; man sieht drei gleich aussehende Chats.

**Vorschläge**
1. *P2 · S* – Flow-Leiste: „Starten“ als Text-Knopf (Icon + Wort), Pause/Stopp bleiben Symbole und erscheinen nur
   während eines Laufs. Neben dem Zustand eine Fortschrittszahl, wo bestimmbar („Bauer · Runde 2 von 3“).
   Datei: `web/src/canvas/flow/FlowBar.tsx` (~133–160).
2. *P2 · S* – Popover-Text: Titel „Wie geht es weiter?“, Satz „Der Prüfer hat weder PASS noch FAIL geschrieben.“,
   dann der Kasten mit der Antwort (einmal), dann „Als bestanden weiter“ · „Als nicht bestanden zurück“ · „Hier
   anhalten“. PASS/FAIL in Klammern klein dahinter. Datei: `FlowBar.tsx` (~257, ~383–400).
3. *P2 · M* – Nach „Neuer Flow → Vorlage“ auf den neuen Rahmen zoomen (nicht auf alles), so dass Namen und
   Pfeil-Beschriftungen lesbar sind (≥ 80 %). Datei: `web/src/canvas/flow/menus.tsx` bzw. Aufruf nach dem Anlegen.
4. *P2 · S* – Rolle unter dem Chat-Namen in der Kopfzeile des Canvas-Elements („Planer · plant“) bzw. die erste
   Zeile der Rolle in `--text-3`. Datei: `web/src/canvas/NodeView.tsx`.
5. *P2 · M* – Rollen-Dialog: Modell nur als Auswahl aus den Modellen der gewählten KI; beim Wechsel der KI wird ein
   unbekanntes Modell auf „Vorgabe der KI“ gesetzt und ein Hinweis gezeigt. Datei: `web/src/canvas/flow/dialogs.tsx`
   (~180–210).
6. *P3 · S* – Pfeil-Menü: „Immer“ als Bedingung heißt „Jede Antwort“ (passt zum README „jede Antwort“).
   Datei: `web/src/canvas/flow/menus.tsx:103`.

## h) Fokus-Ansicht

**Unser Stand:** `…/shots/ux-h-focus-tiles.png`, `…/shots/ux-h-focus-stage.png`, `…/shots/ux-h-focus-wall.png`

**Vorbilder**
- [Chatbase – Vergleich][m-chatbase-compare]: Je Spalte ein sichtbarer Schalter „Sync“ (Eingabe geht an alle); oben
  beschriftete Knöpfe „Add an instance“, „Reset“.
- [Google AI Studio – Vergleich][m-aistudio-compare]: Kopf jeder Spalte zeigt Modell und Tokenzahl; ein gemeinsames
  Eingabefeld unten.
- [Zapier – Agent mit Seitenfaden][m-zapier]: Schritte als beschriftete Kästen mit Haken.

**Befunde**
- Gut: Kacheln ruhig, gleiche Höhe, eigener Eingabebereich je Chat, „An alle senden“ als Text oben, Layout-Wahl als
  Segment. Das bleibt.
- Die drei Layouts (Kacheln, Bühne, Wand) sind nur Symbole; die Namen stehen im Tooltip. Gerade „Bühne“ und „Wand“
  versteht man ohne Wort nicht.
- Der Kopf einer Kachel zeigt KI und Modell nicht; zum Vergleichen muss man unten im Eingabefeld nachsehen.

**Vorschläge**
1. *P2 · S* – Layout-Segment mit Text: „Kacheln · Bühne · Wand“ (Symbole dürfen bleiben). Datei:
   `web/src/focus/FocusView.tsx` (~412).
2. *P3 · S* – Kachel-Kopf: rechts klein „Demo · Schnell“ mit Anbieter-Punkt. Datei: `FocusView.tsx` (~555).

## i) Änderungen und Diff mit Kommentaren

**Unser Stand:** `…/shots/ux-i-changes-row-project.png`, `…/shots/ux-i-diff-hover.png`, `…/shots/ux-i-diff-comment-edit.png`,
ohne Sicherung: `…/shots/ux-i-changes-expanded.png`

**Vorbilder**
- [GitLab – Diff mit Kommentar][m-gitlab-diff]: Zusammenfassung als Satz („1 changed file with 23 additions and 0
  deletions“), Umschalter „Inline / Side-by-side“.
- [Devin – Review][m-devin-review]: Dateibaum mit +/−, „Mark as viewed“ je Datei, Zähler „(1/2)“.
- [Mintlify – Änderungen neben dem Chat][m-mintlify-diff]: „1 file change +213“ kompakt unter dem Chat, unveränderte
  Zeilen eingeklappt („10 unmodified lines“).

**Befunde**
- Gut: Panel über dem Chat statt neuer Seite, „Dieser Zug / Alles in diesem Chat“, „Zug rückgängig“ oben rechts,
  Kommentar direkt unter der Zeile mit „Strg+Enter speichert“, gemeinsames Senden „An den Agenten senden“. Das bleibt.
- Status als Buchstabe „A“ vor dem Dateinamen; „neu“ steht nur im Code (`DiffPanel.tsx:13`).
- Ohne verknüpften Ordner: „Für diesen Zug gibt es keine Schattenkopie (Der Vault-Ordner selbst wird nicht gesichert);
  gezeigt wird, …“ – „Schattenkopie“ ist Fachwort, und es fehlt, was man tun kann. In der Chat-Zeile steht
  „+0 −0 · ohne Rückgängig“ für eine neu angelegte Datei, was nach „nichts passiert“ aussieht.
- Der Plus-Knopf zum Kommentieren erscheint nur beim Überfahren der Zeilennummer; kein Hinweis, dass man Zeilen
  anmerken kann, außer im Platzhalter unten.

**Vorschläge**
1. *P2 · S* – Statusbuchstaben als Wort-Chip: „neu“, „geändert“, „gelöscht“ (Buchstabe für die schmale Liste
   behalten, aber `aria-label`/Tooltip). Datei: `web/src/views/diff/DiffPanel.tsx` (~13, ~118).
2. *P2 · S* – Text ohne Sicherung: „Diese Änderung kann Aether nicht rückgängig machen, weil der Ordner nicht
   verknüpft ist. Verknüpfe ihn mit einem Arbeitsordner, dann wird jeder Zug gesichert.“ + Knopf „Ordner verknüpfen …“.
   In der Chat-Zeile statt „+0 −0“: „1 Datei angelegt“. Dateien: `DiffPanel.tsx:288, 347`, `web/src/views/chat/Thread.tsx`
   (~283–291).
3. *P3 · S* – Kopf der Datei: Satz „3 Zeilen hinzugefügt“ statt nur „+3 −0“.
4. *P3 · M* – Beim ersten Öffnen eines Diffs einmalig eine Zeile unter der Dateiliste: „Klick auf eine Zeilennummer,
   um sie für den Agenten anzumerken.“

## j) Einstellungen (ohne „Aussehen“)

**Unser Stand:** `…/shots/ux-j-settings-NeueChats.png`, `…/shots/ux-j-settings-ModellRouting.png`,
`…/shots/ux-j-settings-KIs.png`, `…/shots/ux-j-settings-Benachrichtigungen.png`, `…/shots/ux-j-settings-Fernzugriff.png`,
`…/shots/ux-j-settings-Über.png`

**Vorbilder**
- [Perplexity – Einstellungen][m-perplexity-settings]: Zeile = Beschriftung + eine Zeile Erklärung links, Auswahl
  rechts; Auswahllisten mit Beschreibung je Eintrag.
- [Descript – KI-Modelle][m-descript-settings]: Gruppen („Core“, „Media generation“), Auswahl statt Freitext,
  „Reset to defaults“.
- [Calendly – KI-Einstellungen][m-calendly-settings]: Optionen als Radio mit Erklärung – wie unsere Rechte-Karten.

**Befunde**
- Gut: Rechte als Karten mit Erklärung, Fernzugriff ehrlich und deutlich, KI-Liste mit konkreter Anleitung je Zustand.
- Rechte heißen hier „Immer fragen / Änderungen frei / Alles frei“, im Chat „Erst fragen / Änderungen erlaubt /
  Alles erlaubt“ (`SettingsDialog.tsx:188–190` gegen `views/chat/util.ts:62–64`).
- Modell-Routing: vier Freitextfelder („fable“, „opus“, „sonnet“, „haiku“), unter denen steht „Zur Wahl stehen die
  Modelle von Demo“ – die eingetragenen Namen gibt es bei Demo nicht.
- „Agenten gleichzeitig: 0 heißt unbegrenzt“ – Zahl 0 als Bedeutung „ohne Grenze“ muss man lesen.
- Texte nennen „Tessera“.

**Vorschläge** (Datei `web/src/app/SettingsDialog.tsx` wird gerade parallel geändert – erst danach umsetzen)
1. *P1 · S* – Rechte-Bezeichnungen aus `PERMISSION_LABEL` (`views/chat/util.ts`) übernehmen, keine eigenen Texte.
2. *P2 · M* – Routing-Felder als Auswahl aus den Modellen der Standard-KI, mit Eintrag „Vorgabe der KI“; unbekannte
   gespeicherte Werte als „‹Name› (bei Demo nicht vorhanden)“ markieren.
3. *P3 · S* – „Agenten gleichzeitig“: Auswahl „Ohne Grenze · 1 · 2 · 3 · 4 · 6 · 8“.
4. *P1 · S* – Produktname (siehe Übergreifend).

## k) Befehlspalette (Strg+K) und Suche

**Unser Stand:** `…/shots/ux-k-palette-empty.png`, `…/shots/ux-k-palette-search.png`, `…/shots/ux-k-fulltext-search.png`,
`…/shots/ux-m-palette-noresult.png`

**Vorbilder**
- [n8n – Palette][m-n8n-palette] und [Magnific – Palette][m-magnific-palette]: „Recent“ zuerst, dann Aktionen; jede
  Gruppe mit eigenem Symbol.
- [Replit – Palette][m-replit-palette]: Jede Aktion mit einer kurzen Erklärung in `--text-3`-artigem Grau daneben.
- [Slite – Tastenkürzel][m-slite-shortcuts]: Übersicht der Kürzel zweispaltig nach Bereichen.

**Befunde**
- Gut: Fußleiste mit Tastatur-Hilfe, Gruppen, Volltextsuche mit Treffer-Hervorhebung und Ordnerangabe, „Zuletzt
  geöffnet“ ist im Code vorhanden (in meinem frischen Browserprofil leer).
- Alle Befehle tragen dasselbe Terminal-Symbol „>_“ – die Liste ist eine graue Wand.
- Gruppe „TESSERA“ (Einstellungen, Papierkorb, Tastenkürzel) – Produktname statt Bedeutung.
- Ein Suchwort ohne Datei-/Befehlstreffer zeigt nur „Überall suchen nach „umgesehen“ · Umschalt ↵“; die Treffer kommen
  erst nach Umschalt+Enter. Wer das Kürzel nicht kennt, hält die Suche für leer.

**Vorschläge**
1. *P2 · S* – Wenn Datei- und Befehlstreffer leer sind, Volltextsuche automatisch ausführen (entprellt) und die
   Treffer direkt zeigen; „Überall suchen“ bleibt als erste Zeile. Datei: `web/src/app/Palette.tsx`.
2. *P2 · S* – Symbol je Gruppe statt `>_`: Neu → Plus, Dock → Terminal, Ansicht → Fenster, Allgemein → Zahnrad.
   Datei: `Palette.tsx` (Darstellung) und `web/src/app/shortcuts.ts` (Gruppe).
3. *P1 · S* – Gruppe „Tessera“ → „Allgemein“ (`shortcuts.ts:115–117`).
4. *P3 · S* – Gruppen-Köpfe ohne Versalien (passt zum Leitfaden „keine Großbuchstaben-Wörter“ außer `.section-title`).

## l) Dock (Dateien, Terminal, Betrachter)

**Unser Stand:** `…/shots/ux-l-dock-default.png`, `…/shots/ux-l-dock-terminal.png`, `…/shots/ux-l-dock-viewer.png`

**Vorbilder**
- [Bolt.new – Editor mit unterem Bereich][m-bolt]: Reiter „Files · Search“ und „Bolt · Terminal“ mit Text.
- [v0 – Dateibaum][m-v0-editor]: Git-Status als Buchstabe, aber im Baum farbig und sparsam.

**Befunde**
- Gut: „Gerade in Arbeit“ zeigt, welcher Chat welche Datei anfasst; Branch-Chip und „1 geändert“; leerer Betrachter
  erklärt sich („Öffne eine Datei aus dem Reiter ‚Dateien‘“).
- Die drei Reiter sind nur Symbole; man muss raten, welches das Terminal ist.
- Git-Status „U“ (untracked) – englisches Kürzel ohne Erklärung.

**Vorschläge**
1. *P2 · S* – Reiter mit Text „Dateien · Terminal · Betrachter“ (Icon + Wort; die Leiste ist breit genug).
   Datei: `web/src/dock/Dock.tsx` (~76).
2. *P3 · S* – „U“ → „neu“, „M“ → „geändert“ als kleines Wort oder mit `title`. Datei: `web/src/dock/FilesPanel.tsx`.

## m) Hinweise, Fehler, leere Zustände

**Unser Stand:** `…/shots/ux-m-toast-undo.png`, `…/shots/ux-m-chat-error.png`, `…/shots/ux-m-empty-canvas.png`,
`…/shots/ux-m-empty-note.png`, `…/shots/ux-d-chat-empty.png`

**Vorbilder**
- [Google Drive – Hinweis mit Rückgängig][m-drive-toast], [Asana – Hinweis nach Löschen][m-asana-toast],
  [Fibery – Hinweis][m-fibery-toast]: Hinweise links oder rechts unten, nie über dem Eingabefeld; Aktion als Wort.
- [Attio – leere Liste][m-attio-empty]: feine Linien-Zeichnung aus Knoten und Verbindungen über Titel, Satz, Knopf.
- [Todoist – leerer Eingang][m-todoist-empty]: warmer Titel, ein erklärender Satz, ein Knopf.

**Befunde**
- Gut: Löschen ohne Nachfrage mit „Rückgängig“; Fehler im Verlauf mit „Nochmal senden“; leere Canvas mit zwei
  Aktionen; leerer Chat mit vier Vorschlägen („Stell mir eine Rückfrage“ …).
- Hinweis sitzt unten mittig und liegt über dem Eingabefeld des Chats; die Modell-Wahl ist verdeckt.
- Leere Zustände sind reiner Text; die Ansicht wirkt in leeren Bereichen kühl.

**Vorschläge**
1. *P1 · S* – Hinweise links unten über der Hauptfläche (`left: calc(Seitenleistenbreite + --s5)`), bzw. am Handy
   über der unteren Leiste. Datei: `web/src/styles/ui.css` (`.toasts`, ~241).
2. *P3 · M* – Eine einzige, kleine Linien-Zeichnung (zwei, drei abgerundete Kästen mit einem Pfeil, Strich
   `--text-3`, 1.5 px, ~64 px hoch) für leere Canvas, leeren Chat und leere Vault. Eigene Zeichnung, kein Maskottchen.
   Dateien: `web/src/canvas/CanvasView.tsx` (Leerzustand), `web/src/views/chat/Thread.tsx`, `.view-empty` in `ui.css`.

## n) Handy-Ansicht (Fernzugriff)

**Unser Stand:** `…/shots/ux-n-mobile-home.png`, `…/shots/ux-n-mobile-chat.png` (390×844 am Rechner, ohne Kopplung)

**Vorbilder**
- [GitHub iOS – Agent-Aufgabe][m-github-ios]: Titel mit Repo als Unterzeile, Status „Queued…“, Eingabe „Follow up“.
- [Perplexity iOS – laufende Aufgabe][m-perplexity-ios]: Schritte als Liste mit Symbol je Art, Eingabe „Add details or
  clarifications…“.

**Befunde**
- Gut: große Zeilen, Status-Punkt, letzte Antwort als Vorschau, „Neuer Chat“ als einziger Primärknopf, Ordner mit
  Anzahl.
- „Fehlertest“ steht doppelt (unter „Zuletzt“ und unter den Ordnern), vier Einträge heißen „Bauer“/„Prüfer“/„Planer“
  ohne Ordner.
- Der Satz „Notizen und Canvases findest du über die Suche.“ liegt hinter dem festen Knopf „Neuer Chat“.
- Wartende Flows fehlen auch hier (siehe b).
- Platzhalter „Enter sendet“ (siehe d).

**Vorschläge**
1. *P2 · S* – Unterzeile mit Ordnername, wenn der Name im Verzeichnis mehrfach vorkommt. Datei:
   `web/src/remote/MobileHome.tsx`.
2. *P2 · S* – Unteren Innenabstand der Liste um die Höhe des festen Knopfs + `--s4` erhöhen. Datei: Mobil-CSS zu
   `MobileHome.tsx`.
3. *P3 · S* – Einträge, die unter „Zuletzt“ stehen, nicht noch einmal auf oberster Ebene der Ordnerliste.

---

## Übergreifende Punkte

**Produktname.** In der Oberfläche stehen „Aether“ (Startansicht, `PalettePicker.tsx`) und „Tessera“
(`shortcuts.ts:115–117`, `SettingsDialog.tsx:324, 371, 421, 425, 439, 449`, `WebView.tsx:179`, `effects.ts:55`,
`Sidebar.tsx:42`, `MobileHome.tsx:42`, `main.tsx:23`, `flow/dialogs.tsx:264`, Seed-Notiz `Ideen.md`). *P1 · S:* eine
Konstante `PRODUCT_NAME` in `web/src/lib/` und alle sichtbaren Texte darauf umstellen; Code-Bezeichner bleiben.

**Begriffe.** Zusätzlich zu den Rechten: „KI“ (Start, Einstellungen) gegen „Anbieter/Provider“ (Doku); „Zug“ steht im
Diff-Panel („Dieser Zug“), im Chat aber „Rückgängig“ ohne Zug. Empfehlung: Liste der festen Begriffe im Leitfaden um
„Rechte-Stufen“ und „Zug“ mit Erklärung ergänzen und in der Oberfläche prüfen (P2 · S, `docs/DESIGN.md` gehört dem
Auftraggeber – nur vorschlagen).

**Typografie.** Die Stufen 11/12/13/15/18 werden eingehalten (nur relative `em`-Größen in Notiz und Code). Zwei
Probleme: (1) Zeilenlänge im Chat-Tab ~110 Zeichen → `72ch` (d, P3). (2) Canvas-Elemente unter 80 % Zoom werden
unlesbar (Kopfzeile ~8 px); nach dem Anlegen von Flows und „Alles zeigen“ landet man dort. Vorschlag: bei < 60 %
Kopfzeilen-Text der Elemente gegen den Zoom stabilisieren (Mindestgröße 11 px Bildschirm), Inhalt bleibt skaliert
(P2 · M, `web/src/canvas/NodeView.tsx`, `canvas.css`).

**Abstandsraster.** 65 Stellen in CSS nutzen feste `px` für `padding/gap/margin` statt `--s1…--s6`. Nicht alle sind
falsch (1–2 px Feinheiten), aber eine Durchsicht lohnt (P3 · M).

**Symbol- gegen Textknöpfe.** Regel vorschlagen: Eine Leiste hat höchstens drei Text-Knöpfe für die Kernaktionen; alles
andere ins „⋯“. Reine Symbole nur, wenn das Symbol eindeutig ist (×, ⋯, +, Senden) oder ein Kürzel in der Palette steht.
Betroffen: Auswahl-Leiste (f), Flow-Leiste (g), Fokus-Layouts (h), Dock-Reiter (l), Stopp (d).

**Tastatur und Fokus.** Fokusring sichtbar (Kupfer-Schein, `…/shots/ux-x-keyboard-focus.png`), Esc schließt, Tab-Reihenfolge
in der Seitenleiste sinnvoll (Baum ist ein Tab-Stopp). Freigabe-Karte nennt ihre Tasten. Nicht geprüft: Fokus nach
Schließen des Diff-Panels und nach „An alle senden“.

**Kontrast.** Nicht gemessen (Farben sind gerade im Umbau). Auffällig klein und blass: Zeitangaben in der Seitenleiste
(„5 h“), „Mehr anzeigen“, Kopfzeilen der Canvas-Elemente. Nach Abschluss der Farbwelten mit einem Kontrastprüfer
gegen die hellste Stelle des Grunds messen.

## Ruhig, aber nicht klinisch

Was Wärme bringt, ohne Farbe und ohne Lila:

1. **Ton der Texte.** Schon gut: „Was möchtest du tun?“, „Braucht dich“, „Eine Frage an dich“. Ausbauen bei Zuständen,
   die heute technisch klingen („Kein Pfeil passt“, „Schattenkopie“, „Write“). Vorbild für warme, kurze Titel:
   [Todoist][m-todoist-empty]. Kein Witz, keine Ausrufezeichen.
2. **Abschluss eines Zugs als kleiner Satz.** Statt nur „2 s · 09:00“ eine Zeile in `--text-3` „Fertig nach 21 s ·
   1 Datei geändert“ (Vorbilder: Devin „Worked for 2m 13s“ im [Ablauf][f-devin-start], [Gorgias][m-gorgias] „Closed“
   mit Haken). Datei: `web/src/views/chat/Thread.tsx` (~314).
3. **Eine eigene Linien-Zeichnung** für leere Zustände (m.2) aus den Formen der App (abgerundete Kästen, ein Pfeil).
   Vorbild für Zurückhaltung: [Attio][m-attio-empty]. Kein Maskottchen, keine bunten Illustrationen.
4. **Mikrobewegung, wo sie erklärt.** Der Punkt eines arbeitenden Chats „atmet“ bereits. Ergänzen: Haken beim Abhaken
   eines ersten Schritts zeichnet sich einmal (150 ms), die Zeile „Fertig“ blendet ein. Keine Bewegung bei
   Tastaturauslösung, `prefers-reduced-motion` beachten (Regeln in `docs/reviews/bewegung.md`).
5. **Rundungen und Luft.** Glasflächen mit `--r-lg` und `--s2` Abstand wirken schon weich. Einzige Ausnahme: der
   Hinweis am Fuß und Menüs haben harte Kanten zum Eingabefeld (m.1).

## Bewusst nicht

- **Eingabefeld riesig in der Mitte mit Begrüßung in Serifenschrift** (Startseiten wie [Manus][m-manus-home]):
  zu laut für die ruhige Linie und für eine Arbeitsfläche, auf der man den ganzen Tag ist. Wir nehmen nur das Prinzip
  „Eingabe zuerst“ (a.1), in unserer normalen Größe.
- **Handgezeichnete Pfeile und Beschriftungen auf der leeren Canvas** ([ClickUp][m-clickup-canvas]): verspielt,
  kollidiert mit Glas und dem Verbot von Dekor. Wir behalten den zweizeiligen Bedienhinweis.
- **Feste Werkzeugleiste unten auf der Canvas** ([Craft][m-craft-canvas], [ClickUp][m-clickup-canvas], [Runway][m-runway-flow]): Wir haben Doppelklick, Rechtsklick und
  Palette; eine Dauerleiste wäre die „graue Symbolleiste“, die der Leitfaden ausschließt.
- **Farbige Typ-Plaketten je Schritt** ([Browserbase][m-browserbase-steps] „Tool“/„Reason“ in Orange/Blau): bunt,
  widerspricht „Zustand statt Text“ und „keine bunten Flächen“.
- **Bestätigungsdialoge vor dem Löschen** ([Teams][m-teams-delete], [Pi][m-pi-delete]): Wir bleiben bei „Rückgängig“.
  Übernommen wird nur das Prinzip „Knopf nennt die Handlung“.
- **Nebeneinander-Diff als Standard** ([GitLab][m-gitlab-diff], [Mintlify][m-mintlify-diff]): braucht Breite, die im Panel neben dem Chat fehlt; einspaltig
  bleibt Standard.
- **Upsell-, Credit- und Banner-Leisten** ([Emergent][m-emergent-home], [Customer.io][m-customerio]): passen nicht
  zu einer lokalen App.
- **Je Spalte ein „Sync“-Schalter im Fokus** ([Chatbase][m-chatbase-compare]): mehr Zustand pro Kachel; „An alle
  senden“ als eine Aktion oben ist klarer.
- **Lila/Violett als Akzent** ([FLORA][m-flora-model], [WRITER][m-writer], [Quicken][m-quicken], [Descript][m-descript-working]):
  ausgeschlossen.

## Mobbin-Suchen (alle)

Gemeinsame Parameter: `output_destination: "code"`, `image_format: "jpg"`, `task_intent`: „Improve the UI and UX of a
desktop AI workspace app with chat, canvas and multi-agent flows“. Kein Ergebnis enthielt einen `ai_usage_notice`.

| # | Werkzeug | Plattform | Anfrage | limit |
|---|---|---|---|---|
| 1 | search_screens | web | home screen of an AI coding assistant desktop app with suggested starting actions | 6 |
| 2 | search_screens | web | sidebar of an AI agent app listing sessions that need attention and recent sessions | 5 |
| 3 | search_screens | web | code editor with open file tabs and breadcrumb path above the editor | 4 |
| 4 | search_screens | web | AI coding agent chat showing collapsed tool call steps while the agent is working | 5 |
| 5 | search_screens | web | AI chat message input with model picker dropdown open | 4 |
| 6 | search_screens | web | AI agent asking the user for permission to run a command with approve and deny buttons | 5 |
| 7 | search_screens | web | inline confirmation card in an AI assistant chat before it performs an action | 4 |
| 8 | search_screens | web | infinite canvas whiteboard with several selected objects and a floating selection toolbar | 5 |
| 9 | search_screens | web | node-based AI agent workflow builder canvas with connected steps and run status | 6 |
| 10 | search_screens | web | side-by-side comparison of several AI model chats answering the same prompt | 4 |
| 11 | search_screens | web | code review diff with inline line comment being written | 4 |
| 12 | search_screens | web | command palette of a developer tool showing recent files and actions | 4 |
| 13 | search_screens | web | settings modal with left navigation for AI model and permission defaults | 4 |
| 14 | search_screens | web | toast message with undo action after deleting a file | 4 |
| 15 | search_screens | web | empty state of a productivity app with a small illustration and one primary action | 5 |
| 16 | search_screens | ios | AI coding agent app list of running tasks with status | 4 |
| 17 | search_flows | web | AI coding agent first session onboarding | 2 |
| 18 | search_screens | web | automation run paused and waiting for human approval | 3 |

Suche 6 lieferte vor allem OAuth-Freigaben, Suche 7 vor allem Lösch-Dialoge; beide nur für die Beschriftung der Knöpfe
genutzt. Suche 17 lieferte die Abläufe [Devin „Starting a session“][f-devin-start] und
[Claude „Starting a code“][f-claude-code]; nur der erste ist zitiert.

[m-aistudio-home]: https://mobbin.com/screens/d3212a1c-a0f1-49fb-835c-737c0117c3bd?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-cursor-home]: https://mobbin.com/screens/d267fd53-7390-4ff9-834f-d66cedd426ae?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-devin-home]: https://mobbin.com/screens/c05b1f2c-f227-41f0-94d1-4c7070049611?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-manus-home]: https://mobbin.com/screens/156621d5-5d04-427e-acd0-a20be1c8d1ca?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-devin-sidebar]: https://mobbin.com/screens/92e0222c-8ba8-4abe-bc18-3ddef5b2e357?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-notion-ai]: https://mobbin.com/screens/176a7fae-1de4-4d50-a28b-cb14eef8b18b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-v0-editor]: https://mobbin.com/screens/cd2fab36-5aa9-4ea9-97cb-e4fc0d7bb08b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-aistudio-code]: https://mobbin.com/screens/7b4e8430-808c-4720-a543-2a5a528b940c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-bolt]: https://mobbin.com/screens/38707e43-1f98-49b6-9d21-7c607db610d3?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-emergent-steps]: https://mobbin.com/screens/e123876d-56ef-4731-aa60-d8e6a4c05ec4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-browserbase-steps]: https://mobbin.com/screens/4c0e5829-5b9f-467e-810b-91bdeb76069a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-gorgias]: https://mobbin.com/screens/e077aad0-3aaa-4244-8c91-452d0f9e7b5f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-descript-working]: https://mobbin.com/screens/ee6bcb01-04ba-40f1-b108-4ad5f83adc62?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-flora-model]: https://mobbin.com/screens/08e9ad36-3602-45f8-b61c-fc7126ef1bac?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-cloudflare-model]: https://mobbin.com/screens/2b0d9a61-bffb-4049-b88a-158b212881ad?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-devin-perms]: https://mobbin.com/screens/7b19cb77-7bc3-4e96-9f3a-9ea0b488211d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-notion-perms]: https://mobbin.com/screens/91532c16-c4c5-44e9-84d3-42a06ce34f47?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-elevenlabs-archive]: https://mobbin.com/screens/28448177-b348-40b4-ab52-13f3aa9893bf?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-teams-delete]: https://mobbin.com/screens/9f46aa51-9435-44b3-afb1-2a35163180ef?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-pi-delete]: https://mobbin.com/screens/789872b1-0fe9-43d0-a60e-7bb2d0522e97?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-craft-canvas]: https://mobbin.com/screens/ba874800-2f7d-4f4b-bba3-534a7b4f9aca?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-fibery-canvas]: https://mobbin.com/screens/23014d15-193a-45ae-808e-e8ab2d584c32?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-clickup-canvas]: https://mobbin.com/screens/628f4245-1b0f-467a-a284-0d646e83b035?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-magnific-canvas]: https://mobbin.com/screens/2344aedf-9a3e-4137-a922-9b2c950e9315?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-twenty-run]: https://mobbin.com/screens/b94dbaba-0437-4bd4-acce-8730e1739249?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-airops-flow]: https://mobbin.com/screens/2709c24d-8b38-4c9f-9dc0-956ef601b5df?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-runway-flow]: https://mobbin.com/screens/16aa61e3-22ee-4ce3-be85-054705981f11?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-contractbook]: https://mobbin.com/screens/19935175-f9a4-4eca-a656-adb7c69a5ae1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-loops-paused]: https://mobbin.com/screens/e147f835-0e60-45c5-95c0-f560bdf16ecc?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-chatbase-compare]: https://mobbin.com/screens/218e17de-51f8-4ba2-94e8-8c790c9e5162?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-aistudio-compare]: https://mobbin.com/screens/c6a5dd57-4d2f-4c6b-83cf-21a32c897eb3?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-zapier]: https://mobbin.com/screens/9ab45cbc-3232-4eeb-80d4-82dd5eafd3dd?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-gitlab-diff]: https://mobbin.com/screens/5dc51455-c50f-403e-a5bf-ca8e432784b4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-devin-review]: https://mobbin.com/screens/943c5aac-94ad-4e06-bbab-70d3a88e3fa1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-mintlify-diff]: https://mobbin.com/screens/75a194a1-ad5f-44e0-b8eb-6f78bd5598ee?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-n8n-palette]: https://mobbin.com/screens/3ceaef46-e3d1-49c9-9c69-534c2d58698f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-magnific-palette]: https://mobbin.com/screens/14ceb943-f04a-460f-b4f5-2ebd78d74aff?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-replit-palette]: https://mobbin.com/screens/9bfad190-392c-4ad0-ba1b-6475cd1bd0d8?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-slite-shortcuts]: https://mobbin.com/screens/2e1cc584-70e7-4698-b1da-bf1e6239b00f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-perplexity-settings]: https://mobbin.com/screens/8b187e59-6850-4e8c-a9c2-cba8b08c8847?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-descript-settings]: https://mobbin.com/screens/149858f8-610d-45c7-bf97-f72bd2bfd6f1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-calendly-settings]: https://mobbin.com/screens/f06eb0f3-2cac-40af-836e-d51ea45de2aa?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-drive-toast]: https://mobbin.com/screens/302465b0-585b-4fab-8a24-a133959c8ecc?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-asana-toast]: https://mobbin.com/screens/36cb9092-004d-4cfa-abc7-930e4a7ff931?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-fibery-toast]: https://mobbin.com/screens/762eacbd-2fb7-452d-a5c5-f631a55cc564?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-attio-empty]: https://mobbin.com/screens/314e2a2a-3588-4858-bdb1-47fa2b2652ca?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-todoist-empty]: https://mobbin.com/screens/fc60338b-3c2f-4081-8a92-18de8e754cc1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-github-ios]: https://mobbin.com/screens/153f6ad3-2b60-4ec8-a4db-95bda54c5b23?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-perplexity-ios]: https://mobbin.com/screens/4ea08f69-9f99-40a6-bc83-f003dcd20d3c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[f-devin-start]: https://mobbin.com/flows/b122b4f4-967e-4569-a4f7-7a126bf1535a?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-emergent-home]: https://mobbin.com/screens/cca0fbd3-30d1-41c7-8cd5-fd1784a6ab5a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-customerio]: https://mobbin.com/screens/17abb842-28d9-4161-8f66-afa8e3603702?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-writer]: https://mobbin.com/screens/fe88b031-64fb-4fbd-96ed-f8f3b79c2ea2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[m-quicken]: https://mobbin.com/screens/c5e6870f-21ee-458f-82a9-fb49ef245651?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
[f-claude-code]: https://mobbin.com/flows/1d2f13eb-905c-45fb-8b10-350571a13397?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp
