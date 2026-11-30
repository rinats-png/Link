import type { CanvasEdge, CanvasNode, CanvasSide } from '@shared/types';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 2.5;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export const center = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
export const contains = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
export const inside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

export function bounds(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export const rectOf = (n: CanvasNode): Rect => ({ x: n.x, y: n.y, width: n.width, height: n.height });

/** Everything whose center lies inside the group (nested groups and their content included). */
export function groupMembers(group: Rect & { id: string }, nodes: (Rect & { id: string })[]): string[] {
  return nodes.filter((n) => n.id !== group.id && contains(group, center(n))).map((n) => n.id);
}

export function sidePoint(r: Rect, side: CanvasSide): Point {
  switch (side) {
    case 'top':
      return { x: r.x + r.width / 2, y: r.y };
    case 'bottom':
      return { x: r.x + r.width / 2, y: r.y + r.height };
    case 'left':
      return { x: r.x, y: r.y + r.height / 2 };
    case 'right':
      return { x: r.x + r.width, y: r.y + r.height / 2 };
  }
}

const NORMAL: Record<CanvasSide, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Side of `r` facing point `p`. */
export function sideToward(r: Rect, p: Point): CanvasSide {
  const c = center(r);
  const dx = (p.x - c.x) / Math.max(1, r.width);
  const dy = (p.y - c.y) / Math.max(1, r.height);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}

/** Side of `r` whose midpoint is closest to `p`. */
export function nearestSide(r: Rect, p: Point): CanvasSide {
  let best: CanvasSide = 'top';
  let dist = Infinity;
  for (const s of ['top', 'right', 'bottom', 'left'] as CanvasSide[]) {
    const q = sidePoint(r, s);
    const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d < dist) (dist = d), (best = s);
  }
  return best;
}

export interface EdgeGeometry {
  d: string;
  head: string;
  mid: Point;
  from: Point;
  to: Point;
}

/** Cubic bézier from side to side, plus an arrow head polygon at the end. */
export function edgePath(a: Point, aSide: CanvasSide, b: Point, bSide: CanvasSide | null): EdgeGeometry {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const k = Math.min(160, Math.max(36, dist * 0.4));
  const na = NORMAL[aSide];
  const c1 = { x: a.x + na.x * k, y: a.y + na.y * k };
  let c2: Point;
  if (bSide) {
    const nb = NORMAL[bSide];
    c2 = { x: b.x + nb.x * k, y: b.y + nb.y * k };
  } else c2 = { x: b.x - (b.x - c1.x) * 0.3, y: b.y - (b.y - c1.y) * 0.3 };
  const d = `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`;
  // Arrow head along the end tangent.
  let tx = b.x - c2.x,
    ty = b.y - c2.y;
  const len = Math.hypot(tx, ty) || 1;
  tx /= len;
  ty /= len;
  const s = 9;
  const w = 5;
  const p1 = { x: b.x - tx * s + -ty * w, y: b.y - ty * s + tx * w };
  const p2 = { x: b.x - tx * s - -ty * w, y: b.y - ty * s - tx * w };
  const head = `M${b.x},${b.y} L${p1.x},${p1.y} L${p2.x},${p2.y} Z`;
  const t = 0.5,
    mt = 1 - t;
  const mid = {
    x: mt ** 3 * a.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t ** 3 * b.x,
    y: mt ** 3 * a.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t ** 3 * b.y,
  };
  return { d, head, mid, from: a, to: b };
}

/** Endpoints of an edge between two rects: stored sides, else the facing sides. */
export function edgeEnds(edge: CanvasEdge, from: Rect, to: Rect): { a: Point; aSide: CanvasSide; b: Point; bSide: CanvasSide } {
  const aSide = edge.fromSide ?? sideToward(from, center(to));
  const bSide = edge.toSide ?? sideToward(to, center(from));
  return { a: sidePoint(from, aSide), aSide, b: sidePoint(to, bSide), bSide };
}

// ───────────── snapping ─────────────

export interface Guide {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Snaps a moving box to edges, centers and equal gaps of its neighbours.
 * Returns the offset to add and the guide lines to draw (world coordinates).
 */
export function snapMove(box: Rect, others: Rect[], threshold: number): { dx: number; dy: number; guides: Guide[] } {
  const near = others.filter(
    (o) => Math.abs(center(o).x - center(box).x) < 1600 && Math.abs(center(o).y - center(box).y) < 1600,
  );
  const xs = [box.x, box.x + box.width / 2, box.x + box.width];
  const ys = [box.y, box.y + box.height / 2, box.y + box.height];
  let best = { dx: Infinity, dy: Infinity };
  let gx: { at: number; o: Rect } | null = null;
  let gy: { at: number; o: Rect } | null = null;
  for (const o of near) {
    const oxs = [o.x, o.x + o.width / 2, o.x + o.width];
    const oys = [o.y, o.y + o.height / 2, o.y + o.height];
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        if ((i === 1) !== (j === 1)) continue; // center only to center
        const dx = oxs[j]! - xs[i]!;
        if (Math.abs(dx) < threshold && Math.abs(dx) < Math.abs(best.dx)) (best.dx = dx), (gx = { at: oxs[j]!, o });
        const dy = oys[j]! - ys[i]!;
        if (Math.abs(dy) < threshold && Math.abs(dy) < Math.abs(best.dy)) (best.dy = dy), (gy = { at: oys[j]!, o });
      }
  }
  // Equal gaps: neighbours in the same row (column) keep a gap; offer it beside the box.
  const guides: Guide[] = [];
  let gapGuideX: Guide | null = null;
  let gapGuideY: Guide | null = null;
  const row = near.filter((o) => o.y < box.y + box.height && o.y + o.height > box.y);
  const col = near.filter((o) => o.x < box.x + box.width && o.x + o.width > box.x);
  const gapsOf = (list: Rect[], axis: 'x' | 'y') => {
    const size = axis === 'x' ? 'width' : 'height';
    const sorted = [...list].sort((a, b) => a[axis] - b[axis]);
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const g = sorted[i]![axis] - (sorted[i - 1]![axis] + sorted[i - 1]![size]);
      if (g > 0) gaps.push(g);
    }
    return gaps;
  };
  for (const g of gapsOf(row, 'x')) {
    for (const o of row) {
      const right = o.x + o.width + g - box.x; // box to the right of o
      const left = o.x - g - (box.x + box.width); // box to the left of o
      for (const dx of [right, left])
        if (Math.abs(dx) < threshold && Math.abs(dx) < Math.abs(best.dx)) {
          best.dx = dx;
          gx = null;
          const yMid = center(o).y;
          gapGuideX = dx === right ? { x1: o.x + o.width, y1: yMid, x2: o.x + o.width + g, y2: yMid } : { x1: o.x - g, y1: yMid, x2: o.x, y2: yMid };
        }
    }
  }
  for (const g of gapsOf(col, 'y')) {
    for (const o of col) {
      const below = o.y + o.height + g - box.y;
      const above = o.y - g - (box.y + box.height);
      for (const dy of [below, above])
        if (Math.abs(dy) < threshold && Math.abs(dy) < Math.abs(best.dy)) {
          best.dy = dy;
          gy = null;
          const xMid = center(o).x;
          gapGuideY = dy === below ? { x1: xMid, y1: o.y + o.height, x2: xMid, y2: o.y + o.height + g } : { x1: xMid, y1: o.y - g, x2: xMid, y2: o.y };
        }
    }
  }
  const dx = Number.isFinite(best.dx) ? best.dx : 0;
  const dy = Number.isFinite(best.dy) ? best.dy : 0;
  const moved = { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height };
  if (gx) {
    const y1 = Math.min(gx.o.y, moved.y);
    const y2 = Math.max(gx.o.y + gx.o.height, moved.y + moved.height);
    guides.push({ x1: gx.at, y1, x2: gx.at, y2 });
  }
  if (gy) {
    const x1 = Math.min(gy.o.x, moved.x);
    const x2 = Math.max(gy.o.x + gy.o.width, moved.x + moved.width);
    guides.push({ x1, y1: gy.at, x2, y2: gy.at });
  }
  if (gapGuideX) {
    const g = gapGuideX as Guide;
    guides.push(g);
    const w = g.x2 - g.x1;
    const yMid = center(moved).y;
    const startX = dx === 0 ? moved.x : moved.x;
    // the matching gap beside the moved box
    const leftOfBox = row.find((o) => Math.abs(o.x + o.width + w - moved.x) < 1);
    const rightOfBox = row.find((o) => Math.abs(moved.x + moved.width + w - o.x) < 1);
    if (leftOfBox) guides.push({ x1: startX - w, y1: yMid, x2: startX, y2: yMid });
    else if (rightOfBox) guides.push({ x1: moved.x + moved.width, y1: yMid, x2: moved.x + moved.width + w, y2: yMid });
  }
  if (gapGuideY) {
    const g = gapGuideY as Guide;
    guides.push(g);
    const h = g.y2 - g.y1;
    const xMid = center(moved).x;
    const above = col.find((o) => Math.abs(o.y + o.height + h - moved.y) < 1);
    const below = col.find((o) => Math.abs(moved.y + moved.height + h - o.y) < 1);
    if (above) guides.push({ x1: xMid, y1: moved.y - h, x2: xMid, y2: moved.y });
    else if (below) guides.push({ x1: xMid, y1: moved.y + moved.height, x2: xMid, y2: moved.y + moved.height + h });
  }
  return { dx, dy, guides };
}

/** Snaps single coordinates (a resized edge) to neighbour edges. */
export function snapValue(v: number, candidates: number[], threshold: number): number | null {
  let best: number | null = null;
  for (const c of candidates) if (Math.abs(c - v) < threshold && (best === null || Math.abs(c - v) < Math.abs(best - v))) best = c;
  return best;
}
