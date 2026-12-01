# Triage der Drift-Berichte (EGM 2026-12-01)

Eingaben: `drift-part1.md` … `drift-part4.md`, beachtet: `critic_report.md` und `intermediate_zoom_out_report.md`
(PLAN.md wird gekürzt statt ergänzt; Alternativen/Risiken/Glossar, Catalyst-Vorschläge ohne belegten Fehlerfall und
Stil-Kleinigkeiten in wegfallendem Text werden nicht umgesetzt).

Klassen: **CODE** Code falsch/unsicher/inkonsistent, hier behoben · **DOC** Dokument veraltet, macht der Doku-Agent ·
**DECLINE** bewusst so gelassen · **ESCALATE** Entscheidung des Eigentümers nötig.

Nummern: `P<Teil>-<lfd.>` in der Reihenfolge der Punkte im jeweiligen Bericht. P4-03 ist in a/b geteilt.
Regressionstests stehen in `tests/egm-2026-12-01.test.ts` (Kürzel **E**) und `tests/palette.test.ts` (Kürzel **P**);
jeder scheitert ohne den Fix (geprüft durch Zurücknehmen der Änderung).

Zählung: **134 Zeilen — CODE 24 · DOC 96 · ESCALATE 13 · DECLINE 1.**

## Teil 1 – README.md, PLAN.md, docs/MODULES.md

| Nr. | Bericht/Dokument | Kurzbeschreibung | Klasse | Begründung | Fix Datei:Zeile + Test |
|---|---|---|---|---|---|
| P1-01 | README | Agentenliste ohne Gemini, Grok | DOC | Code hat fünf Provider, Text veraltet | |
| P1-02 | README | Schnellstart ohne Anmeldeadresse | DOC | Anmeldung über `/auth?token=` ist gewollt | |
| P1-03 | README | Geschützte Pfade falsch/zu kurz | DOC | Code-Regeln (permissions.ts) sind die gewollten | |
| P1-04 | README | Modell „Automatisch“ statt „Auto (je Nachricht)“ | DOC | Bezeichnung im Code gilt | |
| P1-05 | README | Desktop-App und Skripte fehlen | DOC | Funktion existiert | |
| P1-06 | README | Server-/Web-Module unvollständig | DOC | | |
| P1-07 | README | „Nur Linux“ überholt | DOC | Windows-Build und -Tests vorhanden | |
| P1-08 | README | Codex-Aussage überholt | DOC | „nie angemeldet gelaufen“, Gemini/Grok ergänzen | |
| P1-09 | README | Anzahl Agenten-Werkzeuge (16 statt 11) | DOC | | |
| P1-10 | README | „Keine Skins/Wallpaper“ vs. Farbwelten | ESCALATE | Umfangsfrage, siehe E1 | |
| P1-11 | PLAN | Electron „später“ | DOC | Zoom-out: Absatz kürzen | |
| P1-12 | PLAN | Claude über Agent SDK statt CLI-Schalter | DOC | Zoom-out: §2-Details löschen | |
| P1-13 | PLAN | Providerliste | DOC | | |
| P1-14 | PLAN | Server-Baum unvollständig | DOC | Zoom-out: Baum löschen, auf MODULES.md verweisen | |
| P1-15 | PLAN | Web-Baum unvollständig | DOC | wie P1-14 | |
| P1-16 | PLAN | App-Daten liegen nicht mehr in der Vault | DOC | Blocker laut Zoom-out, ein Satz + Link | |
| P1-17 | PLAN | Dev-Proxy ohne `/auth` | DOC | | |
| P1-18 | PLAN | Karten-Sandbox mit `allow-popups(-to-escape-sandbox)` | DOC | Gewollt und begründet (docs/reviews/sicherheit.md M1, CARD-API.md Z. 4); Ticket/CSP stehen in CARD-API/MODULES | |
| P1-19 | PLAN | System-Prompt nur für Assistent/ohne Arbeitsordner | DOC | | |
| P1-20 | PLAN | Eigene Kopie (Worktree) hat Vorrang | DOC | | |
| P1-21 | PLAN | Flow-Start-Regel | DOC | Zoom-out: Detail löschen | |
| P1-22 | PLAN | 24 Weitergaben nur Vorgabe | DOC | | |
| P1-23 | PLAN | Bestätigte Flows fehlen | DOC | ein Satz in der Architektur (Zoom-out) | |
| P1-24 | PLAN | Werkzeugtabelle | DOC | Zoom-out: §3/§5 → BERICHT.md | |
| P1-25 | PLAN | Abnahmekriterium 1 ohne Build/Anmeldung | DOC | | |
| P1-26 | PLAN | Farbwelten fehlen, berühren „Skins“ | ESCALATE | wie P1-10, E1 | |
| P1-27 | MODULES | Übernahme alter App-Daten falsch beschrieben | DOC | Code-Kommentar appdata.ts stimmt | |
| P1-28 | MODULES | Upload entpackt komprimierte Körper (`inflate` fehlt) | CODE | Größengrenze umgehbar, Widerspruch zu server/index.ts:68 | `server/vault/routes.ts:52` `inflate: false` · E „upload: a compressed body is refused, not unpacked past the size limit“ |
| P1-29 | MODULES | Providerliste, routing/assistant-prompt/labels | DOC | | |
| P1-30 | MODULES | Server-Dateien ohne Eintrag | DOC | | |
| P1-31 | MODULES | Desktop-/Bündel-Skripte fehlen | DOC | | |
| P1-32 | MODULES | Dev-Proxy ohne `/auth` | DOC | | |
| P1-33 | MODULES | Bus-Ereignis `vault.restored` fehlt | DOC | | |
| P1-34 | MODULES | `providerInfos()` fehlt | DOC | | |
| P1-35 | MODULES | App-Daten-Tabelle unvollständig | DOC | | |
| P1-36 | MODULES | `diff/` ist Panel, `canvas`/`focus` sind registriert | DOC | Code ist richtig | |
| P1-37 | MODULES | Web-Dateien ohne Eintrag | DOC | | |
| P1-38 | MODULES | Umgebungsvariablen | DOC | | |
| P1-39 | MODULES | Agenten-Token und Flow-Chats missverständlich | DOC | Regel „nicht mehr Rechte als der Agent“ ist gewollt | |

## Teil 2 – PROVIDERS.md, FLOWS.md

| Nr. | Bericht/Dokument | Kurzbeschreibung | Klasse | Begründung | Fix Datei:Zeile + Test |
|---|---|---|---|---|---|
| P2-01 | PROVIDERS | Schnittstelle ohne `readDirs`, `chatId`, `readOnlyDirs` | DOC | | |
| P2-02 | PROVIDERS | Claude-Anmeldung wird nicht geprüft | DOC | Das SDK bietet keine Prüfung ohne Zug; der erste Zug meldet „nicht angemeldet“. Dokument nennt die Ausnahme | |
| P2-03 | PROVIDERS | Leerlauf-Wächter (15 min) | DOC | | |
| P2-04 | PROVIDERS | Prüfungen vor dem Zug | DOC | | |
| P2-05 | PROVIDERS | Weitere stets erlaubte Lesewerkzeuge | DOC | rein lesend, gewollt | |
| P2-06 | PROVIDERS | Sperre des App-Datenordners | DOC | | |
| P2-07 | PROVIDERS | Umlaute in aether-ctl-Argumenten | DOC | Code-Kommentar begründet es | |
| P2-08 | PROVIDERS | `spawn/send/stop/flow` in readonly abgelehnt, Wrapper | DOC | | |
| P2-09 | PROVIDERS | „Immer erlauben“: 200 Regeln, `{ tool }` | DOC | | |
| P2-10 | PROVIDERS | Regeln folgen Verschieben/Löschen längst | DOC | | |
| P2-11 | PROVIDERS | Ort der Claude-Kostendatei | DOC | | |
| P2-12 | PROVIDERS | Absatz zum Hook in ask/edits veraltet | DOC | | |
| P2-13 | PROVIDERS | Demo bei „Ordner des Absenders“ | DOC | | |
| P2-14 | PROVIDERS | Codex meldet angefordertes Modell | DOC | CLI meldet kein Modell; Ausnahme nennen | |
| P2-15 | PROVIDERS | Nutzungsgrenze (429) | DOC | | |
| P2-16 | PROVIDERS | SIGKILL nach 3 s bei Codex/Gemini | DOC | | |
| P2-17 | PROVIDERS | Grok verwirft `max_turns_reached` ohne Log | DECLINE | Ein vorzeitiges Ende meldet schon `end` mit `stopReason ≠ end_turn` („Zug endete vorzeitig“, grok.ts:274). Ob das CLI je `max_turns_reached` ohne ein solches `end` sendet, ist ohne angemeldetes CLI nicht belegbar; Liste kommt ins Dokument | |
| P2-18 | PROVIDERS | Gemini-Freigabe: Grenzen, Pfad statt id | DOC | Freigabe hängt am Inhalts-Hash, Pfad-Bindung ist unkritisch | |
| P2-19 | FLOWS | Ort des Laufzustands | DOC | Klassenkommentar `server/flows/engine.ts:180` nebenbei auf `<appDir>/flows` korrigiert | |
| P2-20 | FLOWS | Bestätigte Flows fehlen | DOC | | |
| P2-21 | FLOWS | Feste Obergrenze 500 | DOC | | |
| P2-22 | FLOWS | „Weiter“ an der Grenze ignoriert die Deckelung (0 → 48 statt +500, >500 überspringt den Deckel) | CODE | Funktionsfehler: bei `maxHops: 0` wirkt „Weiter“ nie | `server/flows/model.ts:10` `hopStep()`, genutzt in `server/flows/engine.ts:1011` und `:1396` · E „"Weiter" at the hop limit allows the capped step again …“ |
| P2-23 | FLOWS | Runden mit Wort an beiden Pfeilen | DOC | | |
| P2-24 | FLOWS | Gemini/Grok als rohe Kennung im Kontext | CODE | Lücke im Code | `server/flows/model.ts:214` · E „names Gemini and Grok in the hidden context like the other KIs“ |
| P2-25 | FLOWS | Neustart sendet wartende Nachrichten neu | DOC | | |
| P2-26 | FLOWS | „Im Wechsel“ = 2, „Alle an einen“ ≥ 3 | DOC | | |
| P2-27 | FLOWS | Zeitplan-Einzelheiten | DOC | | |
| P2-28 | FLOWS | Grenzen der Speicherung und Eingaben | DOC | | |

## Teil 3 – REMOTE.md, DESKTOP.md, WINDOWS-BUILD.md, INSTALLATION.md

| Nr. | Bericht/Dokument | Kurzbeschreibung | Klasse | Begründung | Fix Datei:Zeile + Test |
|---|---|---|---|---|---|
| P3-01 | REMOTE | Gesamtgrenze: neuer Code hilft eine Stunde nicht, Meldung führt in die Irre | CODE | Die Gesamtgrenze bleibt (Schutz gegen Durchprobieren: ein Zurücksetzen je neuem Code gäbe 20 Versuche je Anzeige). Behoben ist die Meldung: eigener Zustand `locked` mit „Fernzugriff aus- und wieder einschalten“, je Adresse „Warte eine Minute“ | `server/remote/access.ts:81,122`, `server/remote/index.ts:234-235` · `tests/remote.test.ts` „the total limit … kills the code“ (jetzt `locked`); Meldung je Adresse in E „pairing behind the Vite proxy …“ |
| P3-02 | REMOTE | WebSocket-Pfad exakt `/ws` | DOC | Code strenger, richtig | |
| P3-03 | REMOTE | Sperrliste für Geräte breiter | DOC | Code richtig | |
| P3-04 | REMOTE | „sonst 401“ nur teilweise | DOC | | |
| P3-05 | REMOTE | Kommentar an `DeviceStore` nennt `<vault>/.aether` | CODE | nur der Kommentar war falsch | `server/remote/access.ts:145` · kein Test (Kommentar) |
| P3-06 | REMOTE | `RemoteInfo`/`DELETE /api/remote/device` fehlen im Vertrag | ESCALATE | Änderung an `shared/types.ts`, siehe E2 | |
| P3-07 | REMOTE | Gerät darf Chat löschen und in Nicht-Chat umbenennen | CODE | Umbenennen in `.md` machte die Chat-Datei für das Gerät schreibbar (Regel „Chat-Dateien schreibt nur die App“). Löschen bleibt (Papierkorb, rückholbar) → DOC | `server/vault/routes.ts:85` · E „a paired device may rename a chat, but not into a file it could then write“ |
| P3-08 | REMOTE | Drosselung je Adresse zählt hinter dem Vite-Proxy 127.0.0.1 | CODE | ein Handy sperrte alle anderen aus | `server/remote/access.ts:67` `clientAddress()`, `server/remote/index.ts:233` · E „pairing behind the Vite proxy: the per-address limit counts the forwarded phone, not the proxy“ |
| P3-09 | REMOTE | Logik ohne Doku (LAN-Adressen, 500, `/pair`, HEAD) | DOC | | |
| P3-10 | DESKTOP | Stiller Rückfall auf `127.0.0.1` für Fenster-Cookie | CODE | Sicherheitsaussage verletzt; jetzt Abbruch mit Meldung | `desktop/frames.ts:31` `windowHostName()`, `desktop/main.ts:162` · E „takes only a window host below .localhost; no silent fallback …“ |
| P3-11 | DESKTOP | Gemini/Grok fehlen | DOC | | |
| P3-12 | DESKTOP | Preload gegen `ELECTRON_RUN_AS_NODE` | DOC | | |
| P3-13 | DESKTOP | „nicht gefunden“ vs. „nicht installiert“ | DOC | | |
| P3-14 | DESKTOP | Zwischenablage nur schreiben | DOC | | |
| P3-15 | DESKTOP | Statusfeld `startedAt` | DOC | | |
| P3-16 | DESKTOP | Logik ohne Doku (60 s, Dialog, 5 MB, Fensterzustand) | DOC | | |
| P3-17 | WINDOWS-BUILD | `verify-windows-build.sh` nimmt `dist/server/` aus der Verbotsprüfung | CODE | Lücke: Source-Map wäre unentdeckt geblieben | `scripts/verify-windows-build.sh:71` · E „finds a source map under dist/server/ like anywhere else in the package“ |
| P3-18 | WINDOWS-BUILD | Setup füllt NSIS/winCodeSign-Cache nicht | DOC | | |
| P3-19 | WINDOWS-BUILD | Folgeläufe brauchen `npm audit` | DOC | | |
| P3-20 | WINDOWS-BUILD | `chown` fehlt in der Abhilfe | DOC | | |
| P3-21 | WINDOWS-BUILD | `build-windows.ps1` führt selbst `npm ci` aus | CODE | beide Skripte brechen jetzt gleich ab („lädt nichts, löscht nichts“) | `scripts/build-windows.ps1:35` · E „build-windows.ps1 stops on missing dependencies like build-windows.sh …“ (unter Windows ungeprüft) |
| P3-22 | WINDOWS-BUILD | `"signed": true` nur aus `CSC_LINK` | DOC | Feld als „Signatur angefordert“ beschreiben; echte Prüfung bräuchte Windows/osslsigncode | |
| P3-23 | INSTALLATION | Firewall und Fernzugriff | DOC | | |
| P3-24 | INSTALLATION | Gemini/Grok fehlen | DOC | | |
| P3-25 | INSTALLATION | „nicht gefunden“ | DOC | | |

## Teil 4 – docs/DESIGN.md, CARD-API.md, canvas/README.md

| Nr. | Bericht/Dokument | Kurzbeschreibung | Klasse | Begründung | Fix Datei:Zeile + Test |
|---|---|---|---|---|---|
| P4-01 | DESIGN | `--warn`, `--danger`, `--tone-codex` (u. a.) im hellen Thema 1,8–2,8:1 | CODE | Lesbarkeit. Je Farbwelt wird die Helligkeit aus Grundton (`TONE_BASE`) gelöst, bis 4,5:1 (Ziel 4,75) auf Flächen und jeder Glasstufe über dem Grund halten; gilt für `--warn --danger --tone-codex --tone-other --c1 --c3 --c5 --c6`, auch in dunklen Welten (dort lag `--danger` auf Glas bei 3,1:1). `tokens.css` trägt die Werte von Nordlicht/Morgen | `web/src/lib/palette.ts:455-510,554`, `web/src/styles/tokens.css:53-71,192-199,246-253` · P „every tone keeps 4.5:1 on the surfaces and on each glass level over the ground“ (223 Fälle), P „tokens.css carries the tones of Nordlicht (dark) and Morgen (both light blocks)“ |
| P4-02 | DESIGN | Anbieter-Töne als Syntax-, Terminal-, Git-Farbe | ESCALATE | E3 | |
| P4-03a | DESIGN | `--shadow-1` (tot) und `--shadow-2` neben den drei Schatten-Tokens | CODE | `--shadow-2` → `--glass-shadow` (alles Schwebende), beide Tokens entfernt | `focus.css:366`, `chat.css:157,1169`, `base.css:187`, `ui.css:193,268,322`, `mobile.css:347,351`, `tokens.css` · E „only the three shadow tokens; no unused --shadow-1/--shadow-2/--bg-dot“ |
| P4-03b | DESIGN | Schein-/Ringschatten (wartender Punkt, `.is-target`, Rückfrage, Farbkachel) | ESCALATE | Zustandssignale aus der `--ring`-Familie; E4 | |
| P4-04 | DESIGN | Glas-Tönung mit Ziel 4,75 und Untergrenzen | DOC | Sicherheitsabstand gewollt | |
| P4-05 | DESIGN | Kommentar in tokens.css zählt Diff zu den Bögen | CODE | nur Kommentar | `web/src/styles/tokens.css:119-120` · kein Test (Kommentar) |
| P4-06 | DESIGN | Tokens fehlen im Dokument; `--bg-dot` tot | CODE | `--bg-dot` samt `dot`-Werten der Welten entfernt; Rest (gemini/grok, Logo-Farben) DOC | `web/src/lib/palette.ts` (Colors, WORLDS, STEPS), `tokens.css` · E „only the three shadow tokens; no unused …/--bg-dot“ |
| P4-07 | DESIGN | Eigener Akzent ändert `--tone-claude`/`--c2` nicht | ESCALATE | E5 | |
| P4-08 | DESIGN | Nach „Eigene“ zeigt Dunkel Nordlicht statt der eigenen Welt | ESCALATE | bräuchte ein weiteres Einstellungsfeld (Vertrag); E6 | |
| P4-09 | DESIGN | Gewicht 600 außerhalb von Überschriften | CODE | → 500 | `ui.css:73`, `diff.css:203`, `app.css:1374`, `remote.css:87` · E „weight 600 only for headings; the badge uses the type scale“ |
| P4-10 | DESIGN | Schriftgrößen außerhalb der Skala | CODE | `.badge` 10 px → `--fs-xs`. Bleiben als Ausnahmen (DOC): 16 px für Felder am Handy (verhindert iOS-Zoom), 32 px Kopplungscode, 16 px „×“ der Code-Suche | `web/src/styles/ui.css:72` · E wie P4-09 |
| P4-11 | DESIGN | ~110 Icons mit anderer Größe/Strichstärke | ESCALATE | Massenänderung oder Regel lockern; E7 | |
| P4-12 | DESIGN | `.icon-btn.sm` 22 px | DOC | | |
| P4-13 | DESIGN | 98 feste px-Abstände | ESCALATE | E7 | |
| P4-14 | DESIGN | ~55 Rundungen ohne Token | ESCALATE | E7 | |
| P4-15 | DESIGN | Keyframe-Eintritte ohne reduzierte Bewegung, falsche Kurve | CODE | Unter `prefers-reduced-motion` nur Überblenden; Kurven `--ease-out`/`--ease-drawer`. Umbau auf `@starting-style` nicht nötig: reine Eintritte, die nicht mitten in der Bewegung umkehren | `canvas/flow/flow.css:87,254,262-273`, `remote/mobile.css:348,384,467-473` · E „keyframe entrances move only without reduced motion; the spinner stops there“ |
| P4-16 | DESIGN | Spinner dreht endlos, auch bei reduzierter Bewegung | CODE | | `web/src/views/chat/chat.css:44-48` · E wie P4-15 |
| P4-17 | DESIGN | Druck 0.92/0.94, Start 0.85 | CODE | → 0.97 / 0.96 | `ui.css:414`, `chat.css:1122`, `diff.css:404` · E „pressed things give to 0.97, things that appear start at 0.96“ |
| P4-18 | DESIGN | Dokument widerspricht sich bei Farbübergängen | DOC | | |
| P4-19 | DESIGN | Hover ohne `@media (hover: hover)` | CODE | auch `.flow-state.needs-you:hover` | `canvas/flow/flow.css:32-41,169,317` · E „hover styles only in @media (hover: hover)“ |
| P4-20 | DESIGN | Emoji als Platzhalter des Rollen-Icons | CODE | Platzhalter „A“. Was der Nutzer selbst einträgt, ist Inhalt | `web/src/views/chat/RoleDialog.tsx:47` · E „no emoji suggested as an icon“ |
| P4-21 | DESIGN | `promptDialog` für Pfeil-Beschriftung und Link-Adresse | ESCALATE | Umbau auf Bearbeiten an Ort und Stelle ist eine neue Funktion; E8 | |
| P4-22 | DESIGN | Canvas-Farbe „Kupfer“ gleicht „Gelb“; dazu Lila in „6“ | CODE | „2“ folgt dem Akzent der Welt und heißt jetzt „Akzent“; „3“ ist ein grünstichiges Gelb (Abstand in OKLab > 0,08 in jeder Welt); „6“ zeigt Rosé statt Lila, der Dateiwert „6“ bleibt (JSON-Canvas-kompatibel). Sonst kein Lila im Code (Suche nach OKLCH 275–335°) | `web/src/canvas/Hud.tsx:48`, `palette.ts:462-463`, `tokens.css:70,73` · P „no violet: canvas colour "6" is rosé …“, P „canvas colours "2" (accent) and "3" (yellow) stay apart in every built-in world“ |
| P4-23 | DESIGN | Deckende `--surface-2` im Diff-Glas | ESCALATE | Lesbarkeit von Code vs. Regel; E9 | |
| P4-24 | CARD-API | `fill` ≠ `send` | DOC | Vertrag beschreibt es richtig | |
| P4-25 | CARD-API | `send` im Flow | DOC | | |
| P4-26 | CARD-API | Assistent-Suche | DOC | | |
| P4-27 | CARD-API | Drossel, Kürzung, 1 MB | DOC | | |
| P4-28 | CARD-API | Karte erreicht Dateien ihres Ordners (Ticket) | DOC | gewollt (Bilder/Skripte der Karte); Dokument muss es sicherheitsrelevant richtig sagen | |
| P4-29 | CARD-API | Schlafen bei verborgenem Fenster, Zeigerereignisse | DOC | | |
| P4-30 | CARD-API | `aether.theme` öfter; `aether.ready` fehlt in `CardRequest` | ESCALATE | Vertrag `shared/types.ts`; E2 | |
| P4-31 | CARD-API | `<title>` nicht im Tab | DOC | | |
| P4-32 | CARD-API | Eintragsaktionen | DOC | | |
| P4-33 | canvas/README | Chat-Größe: Server 440×560, Web/README 460×560 | CODE | eine Quelle: `NODE_SIZE`/`NODE_SIZE_FALLBACK` in `shared/types.ts`, 460×560 | `shared/types.ts:38-48`, `server/cards/index.ts:6,33`, `server/flows/templates.ts:20,702`, `web/src/canvas/ops.ts:1,12` · `tests/api.test.ts` „placeNode … uses kind sizes“ (460) |
| P4-34 | canvas/README | `reveal`-Handler der Canvas wird überschrieben | CODE | Toter Handler entfernt; `app/effects.ts` deckt beide Fälle ab (Canvas genannt → Knoten zeigen; sonst passende offene Canvas, Tab, Seitenleiste, `messageId`). README-Zuordnung → DOC | `web/src/canvas/commands.ts` (Handler und Importe entfernt) · E „each request has exactly one handler …“ |
| P4-35 | canvas/README | Öffentliche Schnittstelle unvollständig | DOC | | |
| P4-36 | canvas/README | `CanvasStore`/`controller` unvollständig | DOC | | |
| P4-37 | canvas/README | Konfliktfall, Undo, Entprellung | DOC | | |
| P4-38 | canvas/README | Gründe fürs Überspringen | DOC | | |
| P4-39 | canvas/README | Dateitabelle unvollständig | DOC | | |
| P4-40 | canvas/README | Größen der übrigen Arten | DOC | jetzt `NODE_SIZE` in shared/types.ts | |
| P4-41 | canvas/README | Weitere Logik (localStorage, Kürzel, Rahmen wachsen) | DOC | | |

## Fragen an den Eigentümer (ESCALATE)

- **E1 (P1-10, P1-26)** Farbwelten mit eigenem Lichtgrund: gilt das als „Skin/Wallpaper“? Dokumente anpassen (Farbwelten als Teil des Designs) oder Funktion zurückbauen?
- **E2 (P3-06, P4-30)** Vertrag nachziehen: `RemoteInfo` um `codeExpiresAt`, `devices`, `problems`, Route `DELETE /api/remote/device`, `CardRequest` um `aether.ready`? (Nur Typen, kein Verhalten.)
- **E3 (P4-02)** Anbieter-Töne in Syntaxfarben, Terminal und Git: Ausnahme in DESIGN.md oder eigene Syntax-Tokens?
- **E4 (P4-03b)** Zustands-Scheine (Hof am wartenden Punkt, Ziel-Rand beim Ziehen, Schein der Rückfrage, Ring der Farbkachel): als Teil der `--ring`-Familie erlauben oder entfernen?
- **E5 (P4-07)** Soll ein selbst gewählter Akzent auch `--tone-claude` und Canvas-Farbe „2“ mitnehmen?
- **E6 (P4-08)** Soll Aether nach „Eigene“ → Morgen die eigene Welt für Dunkel behalten (neues Einstellungsfeld) oder auf Nordlicht gehen (dann nur Doku)?
- **E7 (P4-11, P4-13, P4-14)** ~110 Icons, 98 Abstände, ~55 Rundungen: Regeln lockern (Mikro-Abstände 2–6 px, Pillen 999 px, Icons 12/20+ px in Listen bzw. leeren Zuständen) oder alles auf Tokens umbauen?
- **E8 (P4-21)** Pfeil-Beschriftung und Link-Adresse an Ort und Stelle bearbeiten (neue Funktion) oder Dialog als Ausnahme dokumentieren?
- **E9 (P4-23)** Deckende Flächen im Diff für Lesbarkeit als Ausnahme erlauben?

## Hinweis zu `shared/types.ts`

Für P4-33 wurde `shared/types.ts` um `NODE_SIZE` und `NODE_SIZE_FALLBACK` ergänzt (nur Konstanten, keine Typänderung).
Server und Oberfläche brauchen denselben Wert; der Vertrag ist der einzige gemeinsame Ort (wie `KIND_BY_EXT`,
`DEFAULT_SETTINGS`).
