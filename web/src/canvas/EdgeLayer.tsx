import { memo } from 'react';
import { useStore } from 'zustand';
import type { CanvasEdge } from '@shared/types';
import { useBoard } from './context';
import { edgeEnds, edgePath, rectOf, type Rect } from './geometry';
import { edgeVisual, useFlowVisuals } from './api';
import { EDGE_MODE_LABEL } from './ops';
import { colorVar } from './NodeView';
import { kindOfPath } from '../lib/paths';
import { roundsLabel } from './flow/connect';

/** All arrows as SVG béziers, plus the temporary arrow and snap guides of a running gesture. */
export const EdgeLayer = memo(function EdgeLayer() {
  const { canvas, path } = useBoard();
  const edges = useStore(canvas.store, (s) => s.doc?.edges);
  const index = useStore(canvas.store, (s) => s.index);
  const overrides = useStore(canvas.store, (s) => s.overrides);
  const selectedEdge = useStore(canvas.store, (s) => s.selectedEdge);
  const temp = useStore(canvas.store, (s) => s.temp);
  const visuals = useFlowVisuals();
  const rect = (id: string): Rect | null => overrides[id] ?? (index[id] ? rectOf(index[id]!) : null);

  return (
    <svg className="canvas-edges" width="1" height="1" aria-hidden>
      {(edges ?? []).map((e) => {
        const a = rect(e.fromNode);
        const b = rect(e.toNode);
        if (!a || !b) return null;
        return <Edge key={e.id} edge={e} a={a} b={b} selected={selectedEdge === e.id} visual={edgeVisual(path, e, visuals)} />;
      })}
      {temp.connect && (
        <path className="edge-temp" d={edgePath(temp.connect.a, temp.connect.aSide, temp.connect.b, null).d} vectorEffect="non-scaling-stroke" />
      )}
      {temp.guides?.map((g, i) => (
        <line key={i} className="snap-guide" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
});

type EdgeProps = { edge: CanvasEdge; a: Rect; b: Rect; selected: boolean; visual: 'active' | 'waiting' | null };
const sameRect = (p: Rect, q: Rect) => p === q || (p.x === q.x && p.y === q.y && p.width === q.width && p.height === q.height);

/** Rects are rebuilt on every render of the layer, so they are compared by value: only arrows whose ends moved redraw. */
const Edge = memo(
  EdgeView,
  (p: EdgeProps, n: EdgeProps) => p.edge === n.edge && p.selected === n.selected && p.visual === n.visual && sameRect(p.a, n.a) && sameRect(p.b, n.b),
);

function EdgeView({ edge, a, b, selected, visual }: EdgeProps) {
  const board = useBoard();
  const ends = edgeEnds(edge, a, b);
  const g = edgePath(ends.a, ends.aSide, ends.b, ends.bSide);
  const cls = ['edge', selected && 'is-selected', visual && `is-${visual}`].filter(Boolean).join(' ');
  return (
    <g className={cls} style={{ ['--edge-color' as string]: colorVar(edge.color) }} data-edge={edge.id}>
      <path
        className="edge-hit"
        d={g.d}
        vectorEffect="non-scaling-stroke"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          board.canvas.store.setState({ selectedEdge: edge.id, selection: [] });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          board.canvas.store.setState({ selectedEdge: edge.id, selection: [] });
          board.edgeMenu(e, edge.id);
        }}
      />
      <path className="edge-line" d={g.d} vectorEffect="non-scaling-stroke" />
      {visual === 'active' && <path className="edge-lights" d={g.d} vectorEffect="non-scaling-stroke" />}
      <path className="edge-head" d={g.head} />
      {selected && (
        <>
          <circle className="edge-end" cx={g.from.x} cy={g.from.y} r={6} onPointerDown={(e) => board.startRehang(e, edge.id, 'from')} />
          <circle className="edge-end" cx={g.to.x} cy={g.to.y} r={6} onPointerDown={(e) => board.startRehang(e, edge.id, 'to')} />
        </>
      )}
    </g>
  );
}

/** Labels (and flow mode tags) sit as HTML chips at each arrow's middle. */
export const EdgeLabels = memo(function EdgeLabels() {
  const board = useBoard();
  const { canvas } = board;
  const edges = useStore(canvas.store, (s) => s.doc?.edges);
  const index = useStore(canvas.store, (s) => s.index);
  const overrides = useStore(canvas.store, (s) => s.overrides);
  const selectedEdge = useStore(canvas.store, (s) => s.selectedEdge);
  const rect = (id: string): Rect | null => overrides[id] ?? (index[id] ? rectOf(index[id]!) : null);
  const isChatNode = (id: string) => {
    const n = index[id];
    return n?.type === 'file' && kindOfPath(n.file) === 'chat';
  };
  return (
    <>
      {(edges ?? []).map((e, _i, all) => {
        const rounds = roundsLabel(all, e, isChatNode);
        const tag = [e.mode && e.mode !== 'always' ? EDGE_MODE_LABEL[e.mode] : null, e.when ? `bei ${e.when}` : null, rounds].filter(Boolean).join(' · ');
        if (!e.label && !tag) return null;
        const a = rect(e.fromNode);
        const b = rect(e.toNode);
        if (!a || !b) return null;
        const ends = edgeEnds(e, a, b);
        const { mid } = edgePath(ends.a, ends.aSide, ends.b, ends.bSide);
        return (
          <div
            key={e.id}
            className={`edge-label${selectedEdge === e.id ? ' is-selected' : ''}`}
            style={{ transform: `translate(${mid.x}px, ${mid.y}px) translate(-50%, -50%)` }}
            onPointerDown={(ev) => {
              ev.stopPropagation();
              canvas.store.setState({ selectedEdge: e.id, selection: [] });
            }}
            onContextMenu={(ev) => {
              ev.preventDefault();
              board.edgeMenu(ev, e.id);
            }}
          >
            {e.label ? <span>{e.label}</span> : null}
            {tag ? <span className="edge-tag">{tag}</span> : null}
          </div>
        );
      })}
    </>
  );
});
