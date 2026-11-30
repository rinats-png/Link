# Canvas-Engine

`CanvasView` zeigt eine `.canvas`-Datei (JSON Canvas 1.0). Die Datei ist die Wahrheit: `store.ts` parst sie,
schreibt jede Änderung entprellt zurück (unbekannte Felder bleiben erhalten) und übernimmt Änderungen von außen
sofort. Kaputte Knoten/Kanten (kein Objekt, keine ID, keine Position, Pfeil ins Leere) werden beim Einlesen
übersprungen und beim Speichern unverändert wieder angehängt; fremde Knotentypen erscheinen als Platzhalter.
Unveränderte Knoten und Kanten behalten nach jeder Änderung ihre Identität (`shareStructure`), so rendern nur
die geänderten Elemente neu. Während eines Zugs liegen die gezogenen Rechtecke in `overrides` und werden am Ende auf den dann
aktuellen Stand gesetzt.

| Datei | Inhalt |
|---|---|
| `CanvasView.tsx` | Board: Ansicht, Gesten (Pointer-Capture + rAF), Tastatur, Zwischenablage, Ablegen, Menüs |
| `NodeView.tsx` | Element, Rahmen, Canvas-in-Canvas-Karte, Umbenennen an Ort und Stelle |
| `EdgeLayer.tsx` | Pfeile (SVG), Beschriftungen, Hilfslinien |
| `Hud.tsx` | Werkzeugleiste der Auswahl, Übersichtskarte + Zoom, Suche |
| `ops.ts` | Anlegen, Kopieren/Einfügen, Fokus, Raster, Rahmen, Ablegen |
| `doc.ts` | reine Dokument-Logik: tolerant lesen (`readCanvas`), zurückschreiben (`writeCanvas`), strukturelles Teilen |
| `geometry.ts` | Rechtecke, Seiten, Bézier, Einrasten |
| `commands.ts` | Befehle (Gruppe „Canvas“), aktive Canvas, „Nur Canvas“, `request('reveal')` |
| `api.ts` | öffentliche Schnittstelle (unten) |

## Öffentliche Schnittstelle (`web/src/canvas/api.ts`)

```ts
revealInCanvas(canvasPath: string, target: string /* Dateipfad oder Knoten-ID */): void
```
Zentriert und wählt. Ist die Canvas noch nicht offen, wartet die Bitte, bis sie montiert ist (öffnet selbst
keinen Tab; `request('reveal', { path, canvas })` öffnet zusätzlich den Tab).

```ts
registerEdgeMenu(fn: (ctx: { canvas: string; edge: CanvasEdge; group?: CanvasGroupNode;
  update(patch: Partial<CanvasEdge>): void }) => MenuItem[]): () => void
```
Zusätzliche Einträge im Pfeil-Menü (Rechtsklick auf einen Pfeil). `group` = kleinster Rahmen um beide Enden.

```ts
registerConnectHandler(fn: (canvas: CanvasStore, edge: CanvasEdge) => boolean): void
```
Übernimmt einen frisch gezogenen Pfeil (true = hinzugefügt). Die Flow-Bedienung (`flow/connect.tsx`) macht daraus eine
Verbindung: Flow „Verbindung“ um alles Zusammenhängende, Runden für Pfeil-Paare, Hinweis mit „Rückgängig“.

```ts
registerGroupBar(component: ComponentType<GroupBarProps>): void
interface GroupBarProps { canvas: string; group: CanvasGroupNode; nodes: CanvasNode[]; edges: CanvasEdge[];
  update(patch: Partial<CanvasGroupNode>): void }
```
Rendert in der Namensleiste jedes Rahmens mit `flow` (Zeigerereignisse dort gehören der Komponente).

```ts
useFlowVisuals: zustand-Store { activeEdges: Record<canvas, edgeId[]>; waitingEdges: Record<canvas, edgeId[]>;
  setEdge(canvas, edgeId, 'active' | 'waiting' | null); clear(canvas) }
registerEdgeDecoration(fn: ({ canvas, edge }) => 'active' | 'waiting' | null): () => void
```
„active“: Lichter laufen in `--accent-2` über den Pfeil; „waiting“: Pfeil in `--accent`.

```ts
useCanvasSelection(canvasPath): string[]        // gewählte Knoten-IDs, live
useCanvasDoc(canvasPath): CanvasFile | null     // geparstes Dokument, live
getCanvasStore(canvasPath): CanvasStore
```
`CanvasStore`: `state` (doc, index, selection, view …), `store` (zustand-StoreApi), `mutate(fn, { record?, coalesce? })`
(Undo-Schritt, schreibt die Datei), `undo()`, `redo()`, `select(ids, { add?, toggle? })`, `addNode`, `updateNode`,
`updateEdge`, `removeNodes`, `rectOf(id)`, `controller` (der zuletzt montierten, noch lebenden Ansicht; null ohne
Ansicht: `reveal`, `fitAll`, `zoomAt`, `viewCenter`, `ensureVisible`, `setView`).

## Dateikonventionen
- Neue Dateien landen im Ordner der Canvas. Chat-Knoten 460×560, Notiz 380×320, Karte 480×380.
- `node.zoom` (0.5–2) skaliert den Inhalt, `node.color` tönt nur Kopfzeilen-Linie und Streifen.
- Rahmen-Mitgliedschaft: Mittelpunkt im Rahmen (auch verschachtelt).
