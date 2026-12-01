# Canvas-Engine

`CanvasView` zeigt eine `.canvas`-Datei (JSON Canvas 1.0). Die Datei ist die Wahrheit: `store.ts` parst sie,
schreibt jede Änderung entprellt zurück (unbekannte Felder bleiben erhalten) und übernimmt Änderungen von außen
sofort (kollidiert ein eigenes Speichern mit einer neueren Version auf der Platte, übernimmt der Store die Platte und trägt
nur reine Verschiebungen und Größenänderungen weiter; jede andere lokale Änderung wird verworfen, mit Hinweis: `resolveConflict`,
`reapplyRects`). Kaputte Knoten/Kanten (kein Objekt, keine ID, keine Position, Pfeil ins Leere, doppelte Knoten- oder Pfeil-IDs)
werden beim Einlesen übersprungen und beim Speichern unverändert wieder angehängt; fremde Knotentypen erscheinen als Platzhalter.
Eine leere Datei gilt als leere Canvas; ist die Wurzel kein Objekt (oder kein JSON), wirft `readCanvas` einen Fehler, damit eine
kaputte Datei gemeldet und nicht mit einer leeren Canvas überschrieben wird.
Unveränderte Knoten und Kanten behalten nach jeder Änderung ihre Identität (`shareStructure`), so rendern nur
die geänderten Elemente neu. Während eines Zugs liegen die gezogenen Rechtecke in `overrides` und werden am Ende auf den dann
aktuellen Stand gesetzt. Rückgängig/Wiederholen: höchstens 40 Schritte, aufeinanderfolgende Änderungen mit gleichem `coalesce`-Schlüssel
innerhalb von 1,5 s sind ein Schritt (Tippen); gespeichert wird 250 ms entprellt. Position und Zoom jeder Canvas merkt sich die
Ansicht im `localStorage` des Browsers, ebenso den Schalter der Übersichtskarte. Rahmen wachsen automatisch mit, wenn Elemente
herausragen (`ops.ts`).

| Datei | Inhalt |
|---|---|
| `CanvasView.tsx` | Board: Ansicht, Gesten (Pointer-Capture + rAF), Tastatur, Zwischenablage, Ablegen, Menüs |
| `context.ts` | `BoardApi`/`BoardContext`: was die Teile des Boards voneinander wissen |
| `canvas.css` | Gestaltung der Canvas und ihrer Werkzeuge |
| `NodeView.tsx` | Element, Rahmen, Canvas-in-Canvas-Karte, Umbenennen an Ort und Stelle |
| `EdgeLayer.tsx` | Pfeile (SVG), Beschriftungen, Hilfslinien |
| `Hud.tsx` | Werkzeugleiste der Auswahl, Übersichtskarte + Zoom, Suche |
| `ops.ts` | Anlegen, Kopieren/Einfügen, Fokus, Raster, Rahmen, Ablegen |
| `doc.ts` | reine Dokument-Logik: tolerant lesen (`readCanvas`), zurückschreiben (`writeCanvas`), strukturelles Teilen |
| `geometry.ts` | Rechtecke, Seiten, Bézier, Einrasten |
| `commands.ts` | Befehle (Gruppe „Canvas“, mit Kürzeln), aktive Canvas, „Nur Canvas“. Den Befehl `reveal` bearbeitet allein `app/effects.ts` |
| `api.ts` | öffentliche Schnittstelle (unten) |
| `flow/` | Flow-Bedienung: `index.ts` (hängt `FlowBar` mit `registerGroupBar` ein), `FlowBar.tsx`, `connect.tsx`, `dialogs.tsx`, `menus.tsx`, `modes.tsx` (Arbeitsweisen), `sketch.tsx` und `shapes.ts` (Skizzen der Vorlagen), `state.ts`, `flow.css`, `modes.css` |

## Öffentliche Schnittstelle (`web/src/canvas/api.ts`)

```ts
revealInCanvas(canvasPath: string, target: string /* Dateipfad oder Knoten-ID */): void
```
Zentriert und wählt. Ist die Canvas noch nicht offen, wartet die Bitte, bis sie montiert ist (öffnet selbst
keinen Tab; `takePendingReveal(canvas)` holt eine wartende Bitte ab). `request('reveal', { path, canvas?, messageId? })` bearbeitet
`app/effects.ts` (die Canvas hat dafür keinen eigenen Handler: `onRequest` kennt nur einen je Name): Mit `canvas` wird dort der
Knoten gezeigt; ohne sucht es eine offene Canvas, die die Datei zeigt, sonst öffnet es sie als Tab, zeigt sie in der
Seitenleiste und scrollt bei `messageId` zur Nachricht.

```ts
registerEdgeMenu(fn: (ctx: { canvas: string; edge: CanvasEdge; group?: CanvasGroupNode;
  update(patch: Partial<CanvasEdge>): void }) => MenuItem[]): () => void
```
Zusätzliche Einträge im Pfeil-Menü (Rechtsklick auf einen Pfeil oder „⋯“ am gewählten Pfeil; ausgelesen mit `getEdgeMenuItems`).
`group` = kleinster Rahmen um beide Enden. `registerGroupMenu(fn)` (mit `getGroupMenuItems`) tut dasselbe für das Menü eines Rahmens.

```ts
registerConnectHandler(fn: (canvas: CanvasStore, edge: CanvasEdge) => boolean): void
```
Übernimmt einen frisch gezogenen Pfeil (true = hinzugefügt; `handleConnect` ruft ihn auf). Es gibt nur einen Platz: ein neuer
Aufruf ersetzt den alten. Die Flow-Bedienung (`flow/connect.tsx`) macht daraus eine
Verbindung: Flow „Verbindung“ um alles Zusammenhängende, Runden für Pfeil-Paare, Hinweis mit „Rückgängig“.

```ts
registerGroupBar(component: ComponentType<GroupBarProps>): void
interface GroupBarProps { canvas: string; group: CanvasGroupNode; nodes: CanvasNode[]; edges: CanvasEdge[];
  update(patch: Partial<CanvasGroupNode>): void }
```
Rendert in der Namensleiste jedes Rahmens mit `flow` (Zeigerereignisse dort gehören der Komponente; `useGroupBar()` liefert sie).

```ts
useFlowVisuals: zustand-Store { activeEdges: Record<canvas, edgeId[]>; waitingEdges: Record<canvas, edgeId[]>;
  setEdge(canvas, edgeId, 'active' | 'waiting' | null); clear(canvas) }
registerEdgeDecoration(fn: ({ canvas, edge }) => 'active' | 'waiting' | null): () => void
```
„active“: Lichter laufen in `--accent-2` über den Pfeil; „waiting“: Pfeil in `--accent`. `edgeVisual(canvas, edge, state)` fasst
Store und Dekorationen zusammen.

```ts
useCanvasSelection(canvasPath): string[]        // gewählte Knoten-IDs, live
useCanvasDoc(canvasPath): CanvasFile | null     // geparstes Dokument, live
getCanvasStore(canvasPath): CanvasStore
```
`CanvasStore`: `path`, `state` (`doc`, `index`, `error`, `overrides`, `selection`, `selectedEdge`, `view`, `size`, `front`, `temp`,
`renaming`, `canUndo`, `canRedo`, `busy`), `store` (zustand-StoreApi), `mutate(fn, { record?, coalesce? })` (Undo-Schritt,
schreibt die Datei), `undo()`, `redo()`, `select(ids, { add?, toggle? })`, `addNode`, `updateNode`, `updateEdge`, `removeNodes`,
`rectOf(id)`, `bringToFront`, `load`, `dispose`, `attach(controller)`/`mounted` (die Ansichten, die den Store zeigen) und
`controller` (der zuletzt montierten, noch lebenden Ansicht; null ohne Ansicht): `reveal`, `fitAll`, `zoomAt`, `viewCenter`,
`toWorld`, `ensureVisible`, `setView`, `openSearch`, `focusRoot`. Dazu `dropCanvasStore(path)` und `newId()`.

## Dateikonventionen
- Neue Dateien landen im Ordner der Canvas. Größen je Art stehen in `NODE_SIZE` (`shared/types.ts`, eine Quelle für Server und
  Oberfläche): Chat 460×560, Notiz 380×320, Karte 480×380, Bild 360×280, Web-Seite 520×400, Canvas und Fokus 400×300,
  alles andere 320×220 (`NODE_SIZE_FALLBACK`).
- `node.zoom` (0.5–2) skaliert den Inhalt, `node.color` tönt nur Kopfzeilen-Linie und Streifen.
- Rahmen-Mitgliedschaft: Mittelpunkt im Rahmen (auch verschachtelt).
