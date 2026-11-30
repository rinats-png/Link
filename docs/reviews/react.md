# Review: React-Oberfläche (ECC-Agent „react-reviewer“, 30.11.2026)

Nur-Lese-Review der heißen Pfade in `web/src/**` (ohne `remote/`). Nicht gelesen: `DiffPanel`, `SidebarTree`, `SettingsDialog`,
`Composer` ab Zeile 420, `FocusView` im Detail. Status-Spalte pflegt die Behebungsrunde.

## Fehler
| # | Befund | Stelle | Sicherheit | Fix | Status |
|---|---|---|---|---|---|
| 1 | Enter im Dialog bestätigt auch bei Fokus auf „Abbrechen“ (auch bei „Löschen“). | `ui/overlays.tsx:236-239` | belegt | nur im Eingabefeld bzw. auf dem OK-Knopf bestätigen | behoben: Enter nur im Feld bzw. nativ auf dem Knopf; bei `danger` Anfangsfokus „Abbrechen“ (E2E ui-fixes) |
| 2 | Rückfrage-Karte holt sich selbst den Fokus (auch in nicht aktiven Canvas-Knoten), und Enter auf der Karte erlaubt — ein Enter, das anderswo gemeint war, gibt einen Shell-Befehl frei. | `views/chat/Pending.tsx:25-31,47-49,237` | wahrscheinlich | Fokus nur bei `active` und nicht im Modus `canvas`; Enter-Erlauben nur auf dem Knopf | behoben: Fokus nur bei aktiver Ansicht, auf der Canvas nur bei Einzelauswahl; Enter erlaubt nur auf „Erlauben“ (E2E ui-fixes) |
| 3 | `loadFile(path, true)` liefert bei laufendem Lesevorgang das alte Ergebnis; ältere Lese-Antwort kann den Cache nach einem Speichern überschreiben. | `store/vault.ts:101-114` | wahrscheinlich | bei `force` neu lesen; Antworten per Zähler/mtime verwerfen | behoben (Abschlussrunde): Zähler je Pfad — jedes Lesen und jedes Speichern zählt hoch, eine ältere Lese-Antwort wird verworfen (zusätzlich `mtime`-Vergleich); `force` liest bei laufendem Lesevorgang wirklich neu · `tests/client-stores.test.ts` (#3) |
| 4 | `load()` im Chat-Store überschreibt neuere Zustände und verwirft Deltas, solange der Chat nicht geladen ist. | `store/chats.ts:89-97,229-232,269-280` | wahrscheinlich | Revisionszähler je Pfad | behoben (Abschlussrunde): Zähler je Pfad für Live-Ereignisse, `chat.updated` und Ladevorgänge; trafen während des Ladens Deltas/Schritte ein, wird neu geholt (höchstens 3 Versuche), ein `chat.updated` gewinnt gegen die Lade-Antwort, ein neuerer Ladevorgang gegen einen älteren; Deltas für einen noch nicht geladenen Chat lösen so ein erneutes Holen über `api.chats.get` aus · `tests/client-stores.test.ts` (#4) |
| 5 | Zweiter Dialog überschreibt den ersten: dessen Promise hängt für immer; ohne `key` zeigt der zweite Prompt den alten Wert. | `ui/overlays.tsx:86,99,270` | belegt | `key`, altes `resolve(null)` | behoben: alter Dialog wird mit `null` beendet, eigener `key` je Dialog (E2E) |
| 6 | Leertaste wird auf der ganzen Canvas abgefangen: fokussierte Knöpfe der Werkzeugleiste lassen sich nicht per Leertaste auslösen. | `canvas/CanvasView.tsx:662-667` | wahrscheinlich | Knöpfe/Menüeinträge/Links ausnehmen | behoben: Knöpfe, Links, Menüeinträge, Radio/Checkbox behalten ihre Leertaste |
| 7 | `canvas.controller` zeigt nach dem Schließen auf eine tote Instanz, wenn dieselbe Canvas zweimal montiert war. | `canvas/CanvasView.tsx:217-251` | wahrscheinlich | im Cleanup nur zurücksetzen, wenn es die eigene Instanz ist; letzte lebende nehmen | behoben: `CanvasStore.attach()` — Cleanup entfernt nur den eigenen Controller, der zuletzt montierte lebende übernimmt |
| 8 | `check()` der Notiz arbeitet nach `await` mit einer evtl. zerstörten Editor-Instanz. | `views/note/NoteView.tsx:147-166` | Verdacht | nach `await` Instanz prüfen | behoben: nach `await` Abbruch, wenn Notiz geschlossen oder Editor neu gebaut |

## Leistung
| # | Befund | Stelle | Sicherheit | Fix | Status |
|---|---|---|---|---|---|
| 9 | `structuredClone(prev)` bei jedem `mutate` gibt allen Knoten neue Identität → alle 60+ Elemente samt Inhalt rendern bei jeder Änderung neu. | `canvas/store.ts:163` | belegt | unveränderte Knoten/Kanten aus `prev` übernehmen (strukturelles Teilen) | behoben: `shareStructure()` in `canvas/doc.ts` (Unit-Test); 1-Element-Zug: 120 → 2 `NodeView`-Renders (StrictMode, also 60 → 1) |
| 10 | Jedes Delta parst, färbt und säubert die ganze Nachricht neu (O(Länge) je Delta, je streamendem Chat). | `views/chat/markdown.tsx:50-58,78-80` | belegt | Zwischenspeicher je Block (`token.raw → html`), nur der letzte Block wird neu gerechnet | behoben: LRU-Zwischenspeicher je Block (`blockCache.ts`, 800 Einträge, Unit-Test) |
| 11 | Minimap abonniert `byPath` und rendert bei jedem Delta jedes Chats neu. | `canvas/Hud.tsx:209` | belegt | nur ein kleines Status-Record selektieren (`useShallow`) | behoben: Minimap selektiert nur den Status der Chats dieser Canvas (`useShallow`), `memo` |
| 12 | Jedes `vault.changed` holt den ganzen Baum und ersetzt `tree`/`index`, auch wenn sich nichts geändert hat → Seitenleiste, Tabs, ChatView, Fokus, Palette rendern neu. | `store/vault.ts:258-261,297-300` | wahrscheinlich | Baum per Signatur vergleichen; `ChatView` nur auf den eigenen Eintrag hören | behoben (Abschlussrunde): `shareTree()` übernimmt unveränderte Einträge samt Teilbäumen; Name, Art, Projekt und Kinder zählen, `mtime`/`size` nur bei Bildern und Karten (deren Ansichten laden danach neu) — reine Inhaltsänderungen einer `.chat`/`.md` lassen `tree` und `index` unverändert. `ChatView` selektiert nur den Arbeitsordner (eine Zeichenkette) · `tests/client-stores.test.ts` (#12) |
| 13 | `Board` abonniert das ganze `temp`-Objekt → Auswahlrahmen/Hilfslinien rendern das Board samt Minimap und Werkzeugleiste je Frame. | `canvas/CanvasView.tsx:120,1021ff` | wahrscheinlich | feiner selektieren, `memo` | behoben: Auswahlrahmen eigene Komponente (`Marquee`), Board abonniert `temp` nicht mehr; Werkzeugleiste/Minimap `memo` |
| 14 | `Edge` nicht memoisiert: beim Ziehen rechnen alle Pfeile neu. | `canvas/EdgeLayer.tsx:39` | wahrscheinlich | `memo` | behoben: `Edge` mit `memo` und Vergleich der Rechtecke nach Wert |
| 15 | Jede Notiz hängt zwei Tasten-Listener an `window` und ein eigenes `vault.changed`-Abo. | `views/note/NoteView.tsx:192-203` | wahrscheinlich | ein gemeinsamer Listener | behoben: ein gemeinsamer `vault.changed`-Verteiler und ein Satz Tasten-Listener für alle Notizen |

## Sicherheit (werden in `sicherheit.md` als K1, M6, H1 behoben)
16 Link-Knoten akzeptieren jedes Schema, iframe ohne Sandbox (`canvas/NodeView.tsx:138,172`, `CanvasView.tsx:1012`, `ops.ts:56-59`) ·
17 externe Bilder aus Agententext werden automatisch geladen (`views/chat/markdown.tsx:43-52`) ·
18 Karten senden ohne Nutzeraktion an den Assistenten (`views/card/CardView.tsx:99-103`).
Status 16–18: Sicherheits-Runde (K1, M6, H1). Abschlussrunde: ein per Klick geladenes externes Bild bleibt auch nach erneutem Rendern sichtbar (`allowImage`, leert den Block-Zwischenspeicher); `tessera.send` einer Karte mit Flow-Pfeilen geht nach Klick entlang der Pfeile (`docs/FLOWS.md`).

## Zugänglichkeit
| # | Befund | Stelle | Sicherheit | Fix | Status |
|---|---|---|---|---|---|
| 19 | Dialog ohne Fokusfalle und ohne Fokus-Rückgabe (Palette/Einstellungen haben `useModal`, diese Dialoge nicht). | `ui/overlays.tsx:216-263` | belegt | `useModal` wiederverwenden | behoben: `useModal` (jetzt `ui/useModal.ts`) mit Tab-Falle, Stapel und Fokus-Rückgabe (E2E) |
| 20 | Menü: Untermenüs per Tastatur nicht erreichbar, Fokus nach dem Schließen weg, Tab verlässt das Menü ohne es zu schließen, `aria-checked` auf `menuitem`. | `ui/overlays.tsx:114-208` | belegt | Pfeil rechts/links, Fokus zurückgeben, `menuitemcheckbox` | behoben: Pfeil rechts/links, Esc je Ebene, Tab schließt, Home/End, Buchstabensprung, Fokus-Rückgabe, `menuitemcheckbox` (E2E) |
| 21 | Optionen der Rückfrage: `role="radio"`/`"checkbox"` ohne das zugehörige Tastaturverhalten. | `views/chat/Pending.tsx:125-145` | belegt | native Eingaben oder wandernder Tabindex | behoben: wandernder Tabindex, Pfeiltasten bewegen, Leertaste/Enter wählt (Wählen kann sofort senden, daher nicht beim Bewegen) |
| 22 | Terminal-Reiter: `tablist`/`tab` ohne `tabpanel` und Pfeiltasten, Knopf im Reiter. | `dock/TerminalPanel.tsx:169-173` | belegt | Rollen entfernen oder Muster vollständig | behoben: Rollen entfernt, `aria-pressed` (ebenso Betrachter-Reiter) |
| 23 | Statuspunkt mit `aria-label` auf `<span>` ohne Rolle → für Screenreader stumm. | `canvas/NodeView.tsx:135`, `focus/FocusView.tsx` | belegt | `role="img"` oder versteckter Text | behoben: `role="img"` an allen Statuspunkten mit Text |

## Robustheit
| # | Befund | Stelle | Sicherheit | Fix | Status |
|---|---|---|---|---|---|
| 24 | Keine einzige Fehlergrenze: ein Renderfehler in irgendeiner Ansicht (kaputte `.chat`, Knoten ohne `file`) leert die ganze App. | `web/src` gesamt | belegt | Grenze in `EntryView`, je Canvas-Element, um Overlays/Panels | behoben: `ui/ErrorBoundary.tsx` in `EntryView` (Schlüssel = Pfad), je Canvas-Element (innen mit Meldung, außen still), je Fokus-Kachel, um App/Overlays/PanelHost/DiffHost (E2E) |
| 25 | Dateiinhalte werden nur per Cast typisiert (`JSON.parse(...) as ChatFile/CanvasFile`); ein `null`-Eintrag wirft im Store. | `store/chats.ts:96`, `canvas/store.ts:131-136` | wahrscheinlich | beim Einlesen filtern/prüfen | behoben: `readCanvas()` filtert, `writeCanvas()` schreibt Übersprungenes unverändert zurück; Chat im Client über `saneChat()` — seit der Abschlussrunde schon im Store (Laden, `chat.updated`, `deriveStatus` verträgt `messages` ohne Liste). Server: `sanitizeChat()` beim Lesen überspringt kaputte Einträge, sichert die Datei vorher als `*.corrupt-<ts>` und meldet es über `/api/health` · `tests/rest.test.ts`, `tests/client-stores.test.ts` |
| 26 | Timer/rAF der Canvas ohne Aufräumen beim Unmount. | `canvas/CanvasView.tsx:128-146` | wahrscheinlich | im Cleanup abbrechen | behoben: rAF, Zeitgeber und laufende Geste beim Unmount aufgeräumt |

## Für solide befunden
Markdown über eigene DOMPurify-Instanz mit `rel="noopener noreferrer"`; kein weiteres `innerHTML` · Karten prüfen `event.source`, Sandbox ohne `allow-same-origin`, Schlaf bei Unsichtbarkeit ·
Chat-Store ändert nur die Zielnachricht, andere Chats rendern bei einem Delta nicht mit · Terminal räumt vollständig auf, StrictMode-fest ·
Abbruch-Flags gegen Wettläufe in Betrachter/Palette/Verlauf · WebSocket mit Backoff · `useModal` als Fokusfalle · Palette als korrekte Combobox.
