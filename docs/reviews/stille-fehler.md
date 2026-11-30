# Review: stille Fehler (ECC-Agent „silent-failure-hunter“, 30.11.2026)

Nur-Lese-Review von `server/**` und den Client-Stores. „belegt“ = im Wegwerf-Skript nachgestellt oder direkt am Code eindeutig.
Status-Spalte wird von der Behebungsrunde gepflegt.

## A. Datenverlust
| # | Befund | Stelle | Sicherheit | Fix |
|---|---|---|---|---|
| 1 | Gleichzeitige `canvas/place`-Aufrufe verlieren Knoten: Lesen-Ändern-Schreiben der Canvas-Datei ohne Sperre je Pfad (8 parallele Aufrufe → 1 Knoten, alle melden Erfolg). Gleiches Muster in `placeCard` und `rewriteRefs`. | `server/cards/index.ts:99-107`, `server/agents/runtime.ts:959-975`, `server/vault/vault.ts:184-204` | belegt | `withLock(path, fn)` im `Vault`, alle RMW-Stellen darüber führen |
| 2 | Kaputte JSON-Datei wird still zu „leer“ und beim nächsten Speichern zurückgeschrieben: `readJson` liefert bei `SyntaxError` den Fallback. Betroffen: `projects.json` (Agenten laufen dann im falschen Ordner!), `schedules.json` (zusätzlich verwirft `.filter(isSchedule)` Einträge endgültig), `settings.json`, `order.json`, Flow-Zustand (`engine.ts:334`), Kartendaten in `toCard` (`engine.ts:801`). | `server/vault/fsutil.ts:23` und Aufrufer | belegt | Fallback nur bei `ENOENT`; kaputte Datei als `*.corrupt-<ts>` sichern, laut loggen, Oberfläche warnen |
| 3 | `appendNote` ersetzt die Notiz durch den einen Flow-Eintrag, wenn das Lesen aus irgendeinem Grund scheitert (`() => ''`). | `server/flows/engine.ts:794` | belegt | leer nur bei `ENOENT`, sonst Fehler → `failed`-Eintrag im Flow |
| 4 | Client und Server überschreiben sich bei Canvas/Notizen/Kartendaten: Client schickt nie `ifMtime`; ein Server-Schreibvorgang im Debounce-Fenster (250/400 ms) wird überschrieben; `vault.changed` lädt nicht nach, solange `dirty`. `vault.writeFile` prüft `ifMtime` nicht atomar. `PUT /cards/data` überschreibt frisch angehängte Flow-Inbox. | `web/src/store/vault.ts:117-137,280`, `server/vault/vault.ts:126-137`, `server/flows/engine.ts:793-807`, `server/cards/index.ts:84-89` | wahrscheinlich | `saveFile` mit `ifMtime`, bei 409 neu laden/zusammenführen; Server-Sperre aus #1 |
| 5 | Geplante Nachricht/Flow-Start geht bei Sendefehler verloren: Termin wird vor dem Senden entfernt/weitergeschoben; Fehler nur `console.error`. `fetch` in `defaultFlowStart` ohne Timeout kann `ticking` für immer halten. | `server/schedules/index.ts:145-163` | belegt / Verdacht | `lastError` am Eintrag, bis zu N Wiederholungen, `schedules.changed`; Timeout |
| 6 | Eingereihte Nachrichten (`chat.queue`) laufen nach einem Neustart nicht an, bis eine neue Nachricht kommt. | `server/agents/runtime.ts` (Start) | belegt | nach dem Start je Chat mit offener Queue das erste Element starten |
| 7 | Queue-Element geht verloren, wenn `startTurn` beim Weitersenden wirft (Element ist schon entfernt). | `server/agents/runtime.ts:750-761` | belegt | erst starten, dann entfernen; bei Fehler wieder einreihen + Fehler im Chat |

## B. Hängende Zustände
| # | Befund | Stelle | Sicherheit | Fix |
|---|---|---|---|---|
| 8 | Scheitert das Schreiben am Zugende, wird trotzdem `done` gemeldet; auf der Platte bleibt `working`, Rest der Antwort weg, Queue läuft nicht weiter, Flow-Turn bleibt hängen. | `server/agents/runtime.ts:699-715` | belegt | Schreiben mit Wiederholung; bei endgültigem Fehler Status `error`, `live` behalten |
| 9 | Fehler beim Weiterreichen im Flow verlieren die Antwort: `TurnRec` wird vor `finishTurn` entfernt; wirft `deliver`, landet es nur im Bus-Log, kein `failed`-Eintrag, restliche Kanten unbedient, Lauf „done“. Gleiches in `decide`. | `server/flows/engine.ts:436-443,592,958` | belegt | `try/catch` je Kante → `addWaiting({kind:'failed'})`; in `decide` erst nach Erfolg entfernen |
| 10 | Kein Watchdog: Ein stiller Provider-Prozess bleibt für immer `working`. | `server/agents/runtime.ts:439-477`, Provider | belegt | Inaktivitäts-Timer je Zug (pausiert bei `waiting`), dann stoppen + Fehler „keine Aktivität seit X min“ |
| 11 | Eine Ausnahme in `finalize` (z. B. `remember`, gecachte fehlgeschlagene `recentLoaded`-Promise) lässt den Chat dauerhaft belegt; `void this.execute(run)` → unbehandelte Rejection → Node beendet den Prozess. | `server/agents/runtime.ts:717-727,834-854,322` | wahrscheinlich | `remember` in `try/catch`, Promise bei Fehler zurücksetzen, `.catch` an `execute`, globaler `unhandledRejection`-Handler |
| 12 | `boot` der Flow-Engine bricht beim ersten fehlerhaften Flow ab; die übrigen laufen nicht an. | `server/flows/engine.ts:340-344` | wahrscheinlich | `try/catch` je Zustandsdatei |
| 13 | `flush` der Flow-Engine verliert den Dirty-Marker bei Schreibfehler und bricht die Schleife ab. | `server/flows/engine.ts:220-226` | belegt | bei Fehler wieder eintragen + erneuter Versuch |

## C. Unbemerkte Fehler
| # | Befund | Stelle | Sicherheit | Fix |
|---|---|---|---|---|
| 14 | `vault.move` kann nach dem `rename` abbrechen; `vault.moved` wird dann nie gesendet, laufende Chats schreiben am alten Pfad weiter. | `server/vault/vault.ts:175-179` | Verdacht | Ereignis in `finally`, Nacharbeit separat melden |
| 15 | Speicherfehler von Notizen/Canvas erreichen den Nutzer nicht (nur `console.error`, bleibt `dirty`); `pagehide` ohne `keepalive`. | `web/src/store/vault.ts:134,285,306` | belegt | `saveError` je Pfad + Hinweis „Speichern fehlgeschlagen · erneut versuchen“; `keepalive` |
| 16 | Stopp-Knopf ohne Fehlerpfad. | `web/src/views/chat/Composer.tsx:278,540` | belegt | `.catch(e => toast(e.message))` |
| 17 | Fehlt die Schattenkopie (Zeitlimit, zu groß, kein Git), erfährt der Nutzer den Grund nicht; „Rückgängig“ fehlt einfach. | `server/changes/index.ts:163-176` | belegt | Grund in `changes.skipped` speichern und im Chat zeigen |
| 18 | Fehler in `onTurn.context`/`before` werden verschluckt: Agent läuft ohne Flow-Auftrag bzw. ohne Schattenkopie, ohne Hinweis. | `server/agents/runtime.ts:396-413` | belegt | als Schritt im Chat vermerken |
| 19 | Codex: ein vorübergehendes `error`-Ereignis macht einen erfolgreichen Zug zum Fehler. | `server/agents/providers/codex.ts:136-175` | Verdacht (ungetestet) | `failure` bei `turn.completed` zurücksetzen |
| 20 | Claude-Kosten: Lesefehler der Kosten-Datei macht einen erfolgreichen Zug zum Fehler; kaputte Datei zählt Kosten doppelt. | `server/agents/providers/claude.ts:239,279-284` | wahrscheinlich | Kosten-Teil in `try/catch` |
| 21 | Nach WS-Wiederverbinden fehlt Text: `hello` lädt den Stand von der Platte (bis 1 s alt), Deltas dazwischen fehlen bis zum Zugende. | `web/src/store/chats.ts:276-278` | wahrscheinlich | Route mit Live-Stand (`ChatRuntime.read`) |
| 22 | Stirbt der Datei-Watcher (z. B. inotify-Limit), merkt es niemand. | `server/vault/watcher.ts:40` | Verdacht | Ereignis an den Client oder periodisches Neu-Lesen |

## D. Klein
23 `forceEnd` beendet den Lauf, aber nicht sicher den Provider-Prozess (`runtime.ts:627`) · 24 `finalize` kann doppelt laufen (`return await` im `try`, `runtime.ts:370,414`) · 25 `checkpoints.ts:365` schreibt Metadaten nicht atomar; Papierkorb-Metadaten nach dem `rename` (`vault.ts:233`); `settings.ts:31` setzt `current` vor dem Schreiben; konkurrierende Schreibvorgänge auf `projects.json`.

## Für solide befunden
Atomares Schreiben mit Aufräumen der Temp-Datei · ein einziger Schreiber je Chat-Datei mit Sperre, 1-s-Flush, Reparatur beim Lesen, sauberes Herunterfahren · Platzverwaltung gleichzeitiger Agenten · Provider-Abbruch · Kettenmechanismus und Wiederanlauf der Flow-Engine · Bus fängt Listener-Fehler · Client rollt Einstellungen zurück und lädt bei `hello` neu · Terminal-Sitzungen enden korrekt.
