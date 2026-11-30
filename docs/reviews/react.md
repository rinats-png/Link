# Review: React-Oberfläche (ECC-Agent „react-reviewer“, 30.11.2026)

Nur-Lese-Review der heißen Pfade in `web/src/**` (ohne `remote/`). Nicht gelesen: `DiffPanel`, `SidebarTree`, `SettingsDialog`,
`Composer` ab Zeile 420, `FocusView` im Detail. Status-Spalte pflegt die Behebungsrunde.

## Fehler
| # | Befund | Stelle | Sicherheit | Fix |
|---|---|---|---|---|
| 1 | Enter im Dialog bestätigt auch bei Fokus auf „Abbrechen“ (auch bei „Löschen“). | `ui/overlays.tsx:236-239` | belegt | nur im Eingabefeld bzw. auf dem OK-Knopf bestätigen |
| 2 | Rückfrage-Karte holt sich selbst den Fokus (auch in nicht aktiven Canvas-Knoten), und Enter auf der Karte erlaubt — ein Enter, das anderswo gemeint war, gibt einen Shell-Befehl frei. | `views/chat/Pending.tsx:25-31,47-49,237` | wahrscheinlich | Fokus nur bei `active` und nicht im Modus `canvas`; Enter-Erlauben nur auf dem Knopf |
| 3 | `loadFile(path, true)` liefert bei laufendem Lesevorgang das alte Ergebnis; ältere Lese-Antwort kann den Cache nach einem Speichern überschreiben. | `store/vault.ts:101-114` | wahrscheinlich | bei `force` neu lesen; Antworten per Zähler/mtime verwerfen |
| 4 | `load()` im Chat-Store überschreibt neuere Zustände und verwirft Deltas, solange der Chat nicht geladen ist. | `store/chats.ts:89-97,229-232,269-280` | wahrscheinlich | Revisionszähler je Pfad |
| 5 | Zweiter Dialog überschreibt den ersten: dessen Promise hängt für immer; ohne `key` zeigt der zweite Prompt den alten Wert. | `ui/overlays.tsx:86,99,270` | belegt | `key`, altes `resolve(null)` |
| 6 | Leertaste wird auf der ganzen Canvas abgefangen: fokussierte Knöpfe der Werkzeugleiste lassen sich nicht per Leertaste auslösen. | `canvas/CanvasView.tsx:662-667` | wahrscheinlich | Knöpfe/Menüeinträge/Links ausnehmen |
| 7 | `canvas.controller` zeigt nach dem Schließen auf eine tote Instanz, wenn dieselbe Canvas zweimal montiert war. | `canvas/CanvasView.tsx:217-251` | wahrscheinlich | im Cleanup nur zurücksetzen, wenn es die eigene Instanz ist; letzte lebende nehmen |
| 8 | `check()` der Notiz arbeitet nach `await` mit einer evtl. zerstörten Editor-Instanz. | `views/note/NoteView.tsx:147-166` | Verdacht | nach `await` Instanz prüfen |

## Leistung
| # | Befund | Stelle | Sicherheit | Fix |
|---|---|---|---|---|
| 9 | `structuredClone(prev)` bei jedem `mutate` gibt allen Knoten neue Identität → alle 60+ Elemente samt Inhalt rendern bei jeder Änderung neu. | `canvas/store.ts:163` | belegt | unveränderte Knoten/Kanten aus `prev` übernehmen (strukturelles Teilen) |
| 10 | Jedes Delta parst, färbt und säubert die ganze Nachricht neu (O(Länge) je Delta, je streamendem Chat). | `views/chat/markdown.tsx:50-58,78-80` | belegt | Zwischenspeicher je Block (`token.raw → html`), nur der letzte Block wird neu gerechnet |
| 11 | Minimap abonniert `byPath` und rendert bei jedem Delta jedes Chats neu. | `canvas/Hud.tsx:209` | belegt | nur ein kleines Status-Record selektieren (`useShallow`) |
| 12 | Jedes `vault.changed` holt den ganzen Baum und ersetzt `tree`/`index`, auch wenn sich nichts geändert hat → Seitenleiste, Tabs, ChatView, Fokus, Palette rendern neu. | `store/vault.ts:258-261,297-300` | wahrscheinlich | Baum per Signatur vergleichen; `ChatView` nur auf den eigenen Eintrag hören |
| 13 | `Board` abonniert das ganze `temp`-Objekt → Auswahlrahmen/Hilfslinien rendern das Board samt Minimap und Werkzeugleiste je Frame. | `canvas/CanvasView.tsx:120,1021ff` | wahrscheinlich | feiner selektieren, `memo` |
| 14 | `Edge` nicht memoisiert: beim Ziehen rechnen alle Pfeile neu. | `canvas/EdgeLayer.tsx:39` | wahrscheinlich | `memo` |
| 15 | Jede Notiz hängt zwei Tasten-Listener an `window` und ein eigenes `vault.changed`-Abo. | `views/note/NoteView.tsx:192-203` | wahrscheinlich | ein gemeinsamer Listener |

## Sicherheit (werden in `sicherheit.md` als K1, M6, H1 behoben)
16 Link-Knoten akzeptieren jedes Schema, iframe ohne Sandbox (`canvas/NodeView.tsx:138,172`, `CanvasView.tsx:1012`, `ops.ts:56-59`) ·
17 externe Bilder aus Agententext werden automatisch geladen (`views/chat/markdown.tsx:43-52`) ·
18 Karten senden ohne Nutzeraktion an den Assistenten (`views/card/CardView.tsx:99-103`).

## Zugänglichkeit
| # | Befund | Stelle | Sicherheit | Fix |
|---|---|---|---|---|
| 19 | Dialog ohne Fokusfalle und ohne Fokus-Rückgabe (Palette/Einstellungen haben `useModal`, diese Dialoge nicht). | `ui/overlays.tsx:216-263` | belegt | `useModal` wiederverwenden |
| 20 | Menü: Untermenüs per Tastatur nicht erreichbar, Fokus nach dem Schließen weg, Tab verlässt das Menü ohne es zu schließen, `aria-checked` auf `menuitem`. | `ui/overlays.tsx:114-208` | belegt | Pfeil rechts/links, Fokus zurückgeben, `menuitemcheckbox` |
| 21 | Optionen der Rückfrage: `role="radio"`/`"checkbox"` ohne das zugehörige Tastaturverhalten. | `views/chat/Pending.tsx:125-145` | belegt | native Eingaben oder wandernder Tabindex |
| 22 | Terminal-Reiter: `tablist`/`tab` ohne `tabpanel` und Pfeiltasten, Knopf im Reiter. | `dock/TerminalPanel.tsx:169-173` | belegt | Rollen entfernen oder Muster vollständig |
| 23 | Statuspunkt mit `aria-label` auf `<span>` ohne Rolle → für Screenreader stumm. | `canvas/NodeView.tsx:135`, `focus/FocusView.tsx` | belegt | `role="img"` oder versteckter Text |

## Robustheit
| # | Befund | Stelle | Sicherheit | Fix |
|---|---|---|---|---|
| 24 | Keine einzige Fehlergrenze: ein Renderfehler in irgendeiner Ansicht (kaputte `.chat`, Knoten ohne `file`) leert die ganze App. | `web/src` gesamt | belegt | Grenze in `EntryView`, je Canvas-Element, um Overlays/Panels |
| 25 | Dateiinhalte werden nur per Cast typisiert (`JSON.parse(...) as ChatFile/CanvasFile`); ein `null`-Eintrag wirft im Store. | `store/chats.ts:96`, `canvas/store.ts:131-136` | wahrscheinlich | beim Einlesen filtern/prüfen |
| 26 | Timer/rAF der Canvas ohne Aufräumen beim Unmount. | `canvas/CanvasView.tsx:128-146` | wahrscheinlich | im Cleanup abbrechen |

## Für solide befunden
Markdown über eigene DOMPurify-Instanz mit `rel="noopener noreferrer"`; kein weiteres `innerHTML` · Karten prüfen `event.source`, Sandbox ohne `allow-same-origin`, Schlaf bei Unsichtbarkeit ·
Chat-Store ändert nur die Zielnachricht, andere Chats rendern bei einem Delta nicht mit · Terminal räumt vollständig auf, StrictMode-fest ·
Abbruch-Flags gegen Wettläufe in Betrachter/Palette/Verlauf · WebSocket mit Backoff · `useModal` als Fokusfalle · Palette als korrekte Combobox.
