import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  AppWindow,
  ArrowLeftRight,
  ClipboardPaste,
  Columns3,
  ExternalLink,
  Frame,
  Globe,
  MessageSquarePlus,
  Pencil,
  Redo2,
  Scan,
  SquareDashed,
  StickyNote,
  Tag,
  Trash2,
  Undo2,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { CanvasEdge, CanvasFile, CanvasGroupNode, CanvasNode, CanvasSide, FlowTemplate } from '@shared/types';
import type { ViewProps } from '../views/registry';
import { getEntryActions } from '../views/actions';
import { api } from '../lib/api';
import { formatShortcut, isMac } from '../lib/commands';
import { useTabs } from '../store/tabs';
import { useChats } from '../store/chats';
import { markStep } from '../store/firstSteps';
import { kindOfPath } from '../lib/paths';
import { openMenu, promptDialog, toast, type MenuItem } from '../ui/overlays';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { BoardContext, useBoard, type BoardApi, type ResizeDir } from './context';
import { getCanvasStore, type CanvasStore, type View } from './store';
import {
  bounds,
  center,
  clampZoom,
  contains,
  inside,
  intersects,
  nearestSide,
  rectOf,
  sidePoint,
  snapMove,
  snapValue,
  type Point,
  type Rect,
} from './geometry';
import {
  CLIP_MARKER,
  addFrame,
  addLink,
  connect,
  copySelection,
  createAt,
  fitFrame,
  groupOfEdge,
  groupSelection,
  growFrames,
  hasClip,
  isUrl,
  kindOfNode,
  openFocus,
  pasteClip,
  placeImages,
  placeVaultPath,
  removeFromCanvas,
  withMembers,
} from './ops';
import { getEdgeMenuItems, getGroupMenuItems, takePendingReveal } from './api';
import { CanvasCard, GroupView, NodeView } from './NodeView';
import { EdgeLabels, EdgeLayer } from './EdgeLayer';
import { MapHud, SearchBox, SelectionToolbar, colorItems } from './Hud';
import { isCanvasOnly, setActiveCanvas, setCanvasOnly } from './commands';
import { openExternal } from '../lib/urls';
import './canvas.css';
import './flow';

const TESSERA_PATH = 'application/x-tessera-path';
const MIN_W = 160;
const MIN_H = 100;

/** A canvas: full board in a tab or focus tile, a small live map inside another canvas. */
export function CanvasView({ path, mode, active }: ViewProps) {
  if (mode === 'canvas') return <CanvasCard path={path} />;
  return <Board key={path} path={path} active={active} />;
}

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; view: View }
  /** `frame`: the press was on an empty spot inside this frame; a plain click (no drag) selects it. */
  | { kind: 'marquee'; p0: Point; s0: Point; base: string[]; additive: boolean; frame?: string }
  /** Several elements scaled together by the corner of the selection box. */
  | { kind: 'scale'; ids: string[]; start: Record<string, Rect>; box: Rect; p0: Point; min: number }
  | { kind: 'move'; id: string; ids: string[]; start: Record<string, Rect>; p0: Point; s0: Point; moved: boolean; collapse: boolean }
  | { kind: 'resize'; id: string; dir: ResizeDir; start: Rect; p0: Point; ratio: number | null }
  | { kind: 'connect'; from: string; side: CanvasSide }
  | { kind: 'rehang'; edgeId: string; end: 'from' | 'to' };

const viewKey = (p: string) => `tessera.canvas.view:${p}`;
const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};
const mod = (e: { ctrlKey: boolean; metaKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey);

function Board({ path, active }: { path: string; active: boolean }) {
  const canvas = useMemo(() => getCanvasStore(path), [path]);
  const rootRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointerId = useRef(0);
  const startClient = useRef({ x: 0, y: 0 });
  const lastPointer = useRef<{ clientX: number; clientY: number; altKey: boolean } | null>(null);
  const space = useRef(false);
  const raf = useRef(0);
  const pendingView = useRef<View | null>(null);
  const [search, setSearch] = useState(false);
  const [templates, setTemplates] = useState<FlowTemplate[] | null>(null);

  const doc = useStore(canvas.store, (s) => s.doc);
  const error = useStore(canvas.store, (s) => s.error);
  const view = useStore(canvas.store, (s) => s.view);
  const size = useStore(canvas.store, (s) => s.size);
  const selection = useStore(canvas.store, (s) => s.selection);
  // Chats that work or wait for you stay mounted when they leave the view (their state and scroll stay alive).
  const chatFiles = useMemo(
    () => (doc?.nodes ?? []).flatMap((n) => (n.type === 'file' && kindOfPath(n.file) === 'chat' ? [n.file] : [])),
    [doc],
  );
  const busyChats = useChats(
    useShallow((s) =>
      chatFiles.filter((f) => {
        const st = s.byPath[f]?.status ?? s.activity.find((a) => a.path === f)?.status;
        return st === 'working' || st === 'waiting';
      }),
    ),
  );

  // ───── view ─────

  const commitView = useCallback(
    (v: View) => {
      pendingView.current = v;
      if (raf.current) return;
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        const next = pendingView.current;
        if (!next) return;
        pendingView.current = null;
        canvas.store.setState({ view: next });
        const root = rootRef.current;
        if (root) {
          root.dataset.moving = '1';
          clearTimeout((root as unknown as { _t?: number })._t);
          (root as unknown as { _t?: number })._t = window.setTimeout(() => delete root.dataset.moving, 160);
        }
        try {
          localStorage.setItem(viewKey(path), JSON.stringify(next));
        } catch {}
      });
    },
    [canvas, path],
  );
  const curView = () => pendingView.current ?? canvas.state.view;

  const toWorld = useCallback(
    (p: { clientX: number; clientY: number }): Point => {
      const r = rootRef.current!.getBoundingClientRect();
      const v = pendingView.current ?? canvas.state.view;
      return { x: (p.clientX - r.left - v.x) / v.zoom, y: (p.clientY - r.top - v.y) / v.zoom };
    },
    [canvas],
  );

  const zoomAt = useCallback(
    (factor: number, at?: { clientX: number; clientY: number }) => {
      const v = curView();
      const r = rootRef.current!.getBoundingClientRect();
      const px = at ? at.clientX - r.left : r.width / 2;
      const py = at ? at.clientY - r.top : r.height / 2;
      const zoom = clampZoom(v.zoom * factor);
      const k = zoom / v.zoom;
      commitView({ zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, commitView],
  );

  const showRect = useCallback(
    (b: Rect, maxZoom = 1) => {
      const { width, height } = canvas.state.size;
      if (!width || !height) return;
      const pad = 64;
      const zoom = clampZoom(Math.min(maxZoom, (width - pad * 2) / Math.max(1, b.width), (height - pad * 2) / Math.max(1, b.height)));
      commitView({ zoom, x: width / 2 - (b.x + b.width / 2) * zoom, y: height / 2 - (b.y + b.height / 2) * zoom });
    },
    [canvas, commitView],
  );

  const fitAll = useCallback(() => {
    const b = bounds((canvas.state.doc?.nodes ?? []).map(rectOf));
    if (b) showRect(b);
    else commitView({ x: canvas.state.size.width / 2, y: canvas.state.size.height / 2, zoom: 1 });
  }, [canvas, showRect, commitView]);

  const centerOn = useCallback(
    (wx: number, wy: number) => {
      const v = curView();
      const { width, height } = canvas.state.size;
      commitView({ ...v, x: width / 2 - wx * v.zoom, y: height / 2 - wy * v.zoom });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, commitView],
  );

  const reveal = useCallback(
    (target: string): boolean => {
      const nodes = canvas.state.doc?.nodes ?? [];
      const n = nodes.find((x) => x.id === target) ?? nodes.find((x) => x.type === 'file' && x.file === target);
      if (!n) return false;
      const { width, height } = canvas.state.size;
      const v = curView();
      if (n.type === 'group') {
        // A frame: large enough to read names and arrow labels (80 % at least). If it does not fit like that,
        // its beginning (top left, where the name bar is) is shown rather than all of it too small.
        const pad = 64;
        const bar = 40;
        const zoom = clampZoom(Math.min(1, Math.max(0.8, Math.min((width - pad * 2) / n.width, (height - pad * 2 - bar) / n.height))));
        const fitsX = n.width * zoom <= width - pad * 2;
        const fitsY = n.height * zoom <= height - pad * 2 - bar;
        commitView({
          zoom,
          x: fitsX ? width / 2 - (n.x + n.width / 2) * zoom : pad - n.x * zoom,
          y: fitsY ? (height + bar) / 2 - (n.y + n.height / 2) * zoom : pad + bar - n.y * zoom,
        });
        canvas.select([n.id]);
        return true;
      }
      // Keep the zoom if the element fits, else zoom out just enough.
      const zoom = clampZoom(Math.min(Math.max(v.zoom, 0.6), (width - 80) / n.width, (height - 80) / n.height, 1));
      commitView({ zoom, x: width / 2 - (n.x + n.width / 2) * zoom, y: height / 2 - (n.y + n.height / 2) * zoom });
      canvas.select([n.id]);
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, commitView],
  );

  // Mount: load, measure, restore the view, controller for commands and the public API.
  useEffect(() => {
    canvas.load();
    const detach = canvas.attach({
      toWorld,
      viewCenter: () => {
        const v = canvas.state.view;
        return { x: (canvas.state.size.width / 2 - v.x) / v.zoom, y: (canvas.state.size.height / 2 - v.y) / v.zoom };
      },
      setView: (v) => commitView(v),
      zoomAt,
      fitAll,
      reveal,
      openSearch: () => setSearch(true),
      ensureVisible: (id) => {
        const r = canvas.rectOf(id);
        if (!r) return;
        const v = curView();
        const { width, height } = canvas.state.size;
        const sx = r.x * v.zoom + v.x;
        const sy = r.y * v.zoom + v.y;
        if (sx >= 0 && sy >= 0 && sx + r.width * v.zoom <= width && sy + r.height * v.zoom <= height) return;
        commitView({ ...v, x: width / 2 - (r.x + r.width / 2) * v.zoom, y: height / 2 - (r.y + r.height / 2) * v.zoom });
      },
      focusRoot: () => rootRef.current?.focus({ preventScroll: true }),
    });
    api.flows
      .templates()
      .then((t) => setTemplates(Array.isArray(t) ? t : null))
      .catch(() => setTemplates(null));
    return detach;
  }, [canvas, toWorld, commitView, zoomAt, fitAll, reveal]);

  useLayoutEffect(() => {
    const root = rootRef.current!;
    const ro = new ResizeObserver(() => canvas.store.setState({ size: { width: root.clientWidth, height: root.clientHeight } }));
    ro.observe(root);
    canvas.store.setState({ size: { width: root.clientWidth, height: root.clientHeight } });
    return () => ro.disconnect();
  }, [canvas]);

  // Initial view: remembered, else everything in view.
  const viewReady = useRef(false);
  useEffect(() => {
    if (viewReady.current || !doc || !size.width) return;
    viewReady.current = true;
    let stored: View | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(viewKey(path)) ?? 'null');
    } catch {}
    if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.zoom)) canvas.store.setState({ view: { ...stored, zoom: clampZoom(stored.zoom) } });
    else {
      const b = bounds(doc.nodes.map(rectOf));
      if (b) showRect(b);
      else canvas.store.setState({ view: { x: size.width / 2, y: size.height / 3, zoom: 1 } });
    }
    const pending = takePendingReveal(path);
    if (pending) requestAnimationFrame(() => reveal(pending));
  }, [doc, size.width, size.height, path, canvas, showRect, reveal]);

  useEffect(() => {
    if (!doc) return;
    const pending = takePendingReveal(path);
    if (pending && viewReady.current) reveal(pending);
  });

  useEffect(() => {
    if (!active) return;
    setActiveCanvas(path);
    return () => setActiveCanvas(null);
  }, [active, path]);

  // ───── gestures ─────

  const nodeAt = useCallback(
    (p: Point, exclude: Set<string>, groups = false): string | undefined => {
      const st = canvas.state;
      let best: { id: string; z: number } | undefined;
      for (const n of st.doc?.nodes ?? []) {
        if (exclude.has(n.id) || (n.type === 'group' && !groups)) continue;
        const r = st.overrides[n.id] ?? n;
        if (!contains(r, p)) continue;
        const z = n.type === 'group' ? -1e9 + (1e6 - n.width * n.height / 1e3) : st.front[n.id] ?? 0;
        if (!best || z >= best.z) best = { id: n.id, z };
      }
      return best?.id;
    },
    [canvas],
  );

  const begin = (e: RPointerEvent<Element>, g: Gesture) => {
    gesture.current = g;
    lastPointer.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
    pointerId.current = e.pointerId;
    startClient.current = { x: e.clientX, y: e.clientY };
    // A press on an element captures only once it turns into a drag: capturing retargets click/dblclick to the root.
    if (g.kind !== 'move') rootRef.current?.setPointerCapture(e.pointerId);
    if (g.kind !== 'pan' && g.kind !== 'marquee') autoScroll();
  };

  const autoScrollRaf = useRef(0);
  const autoScroll = () => {
    cancelAnimationFrame(autoScrollRaf.current);
    const tick = () => {
      const g = gesture.current;
      const p = lastPointer.current;
      const root = rootRef.current;
      if (!g || !p || !root || g.kind === 'pan' || g.kind === 'marquee') return;
      const r = root.getBoundingClientRect();
      const edge = 40;
      const speed = 14;
      let dx = 0,
        dy = 0;
      // Only when the pointer went toward that edge (a drag that starts near an edge does not scroll at once).
      const s0 = startClient.current;
      if (p.clientX < r.left + edge && p.clientX < s0.x - 8) dx = speed;
      else if (p.clientX > r.right - edge && p.clientX > s0.x + 8) dx = -speed;
      if (p.clientY < r.top + edge && p.clientY < s0.y - 8) dy = speed;
      else if (p.clientY > r.bottom - edge && p.clientY > s0.y + 8) dy = -speed;
      if ((dx || dy) && (g.kind !== 'move' || g.moved)) {
        const v = curView();
        commitView({ ...v, x: v.x + dx, y: v.y + dy });
        pendingView.current = { ...v, x: v.x + dx, y: v.y + dy };
        onMove(p);
      }
      autoScrollRaf.current = requestAnimationFrame(tick);
    };
    autoScrollRaf.current = requestAnimationFrame(tick);
  };

  const onMove = (e: { clientX: number; clientY: number; altKey: boolean }) => {
    const g = gesture.current;
    if (!g) return;
    const st = canvas.state;
    const zoom = curView().zoom;
    if (g.kind === 'pan') {
      commitView({ ...g.view, x: g.view.x + e.clientX - g.sx, y: g.view.y + e.clientY - g.sy });
      return;
    }
    const w = toWorld(e);
    if (g.kind === 'marquee') {
      if (!st.temp.marquee && Math.hypot(e.clientX - g.s0.x, e.clientY - g.s0.y) < 4) return;
      const m = { x: Math.min(g.p0.x, w.x), y: Math.min(g.p0.y, w.y), width: Math.abs(w.x - g.p0.x), height: Math.abs(w.y - g.p0.y) };
      const hit = (st.doc?.nodes ?? []).filter((n) => (n.type === 'group' ? inside(n, m) : intersects(n, m))).map((n) => n.id);
      canvas.store.setState({ temp: { marquee: m }, selection: g.additive ? [...new Set([...g.base, ...hit])] : hit, selectedEdge: null });
      return;
    }
    if (g.kind === 'move') {
      let dx = w.x - g.p0.x;
      let dy = w.y - g.p0.y;
      if (!g.moved) {
        if (Math.hypot((e.clientX - g.s0.x), (e.clientY - g.s0.y)) < 4) return;
        g.moved = true;
        try {
          rootRef.current?.setPointerCapture(pointerId.current);
        } catch {}
        canvas.store.setState({ busy: true });
      }
      let guides: import('./geometry').Guide[] = [];
      const moving = new Set(g.ids);
      const box = bounds(Object.values(g.start))!;
      if (!e.altKey) {
        const v = canvas.state;
        const vp = { x: -curView().x / zoom - 400, y: -curView().y / zoom - 400, width: v.size.width / zoom + 800, height: v.size.height / zoom + 800 };
        const others = (v.doc?.nodes ?? []).filter((n) => !moving.has(n.id) && intersects(n, vp)).map(rectOf);
        const snap = snapMove({ ...box, x: box.x + dx, y: box.y + dy }, others, 7 / zoom);
        dx += snap.dx;
        dy += snap.dy;
        guides = snap.guides;
      }
      const overrides: Record<string, Rect> = {};
      for (const [id, r] of Object.entries(g.start)) overrides[id] = { ...r, x: r.x + dx, y: r.y + dy };
      // Frame under the dragged element lights up.
      let dropGroup: string | null = null;
      const primary = st.index[g.id];
      if (primary && primary.type !== 'group') {
        const c = center(overrides[g.id]!);
        dropGroup =
          (st.doc?.nodes ?? [])
            .filter((n): n is CanvasGroupNode => n.type === 'group' && !moving.has(n.id) && contains(n, c))
            .sort((a, b) => a.width * a.height - b.width * b.height)[0]?.id ?? null;
      }
      canvas.store.setState({ overrides, temp: { guides, dropGroup } });
      return;
    }
    if (g.kind === 'scale') {
      // Proportional: the corner follows the pointer along the axis it moved more; no element gets below its minimum.
      const kx = (g.box.width + w.x - g.p0.x) / g.box.width;
      const ky = (g.box.height + w.y - g.p0.y) / g.box.height;
      const k = Math.max(g.min, Math.max(kx, ky));
      const overrides: Record<string, Rect> = {};
      for (const [id, r] of Object.entries(g.start))
        overrides[id] = { x: g.box.x + (r.x - g.box.x) * k, y: g.box.y + (r.y - g.box.y) * k, width: r.width * k, height: r.height * k };
      canvas.store.setState({ overrides, temp: {}, busy: true });
      return;
    }
    if (g.kind === 'resize') {
      const dx = w.x - g.p0.x;
      const dy = w.y - g.p0.y;
      const s = g.start;
      let x0 = s.x,
        y0 = s.y,
        x1 = s.x + s.width,
        y1 = s.y + s.height;
      if (g.dir.includes('w')) x0 = Math.min(x1 - MIN_W, s.x + dx);
      if (g.dir.includes('e')) x1 = Math.max(x0 + MIN_W, x1 + dx);
      if (g.dir.includes('n')) y0 = Math.min(y1 - MIN_H, s.y + dy);
      if (g.dir.includes('s')) y1 = Math.max(y0 + MIN_H, y1 + dy);
      const guides: import('./geometry').Guide[] = [];
      if (!e.altKey && !g.ratio) {
        const others = (st.doc?.nodes ?? []).filter((n) => n.id !== g.id).map(rectOf);
        const xs = others.flatMap((o) => [o.x, o.x + o.width]);
        const ys = others.flatMap((o) => [o.y, o.y + o.height]);
        const t = 7 / zoom;
        const snapX = (v: number) => snapValue(v, xs, t);
        const snapY = (v: number) => snapValue(v, ys, t);
        if (g.dir.includes('w')) {
          const v = snapX(x0);
          if (v !== null && x1 - v >= MIN_W) (x0 = v), guides.push({ x1: v, y1: y0 - 40, x2: v, y2: y1 + 40 });
        }
        if (g.dir.includes('e')) {
          const v = snapX(x1);
          if (v !== null && v - x0 >= MIN_W) (x1 = v), guides.push({ x1: v, y1: y0 - 40, x2: v, y2: y1 + 40 });
        }
        if (g.dir.includes('n')) {
          const v = snapY(y0);
          if (v !== null && y1 - v >= MIN_H) (y0 = v), guides.push({ x1: x0 - 40, y1: v, x2: x1 + 40, y2: v });
        }
        if (g.dir.includes('s')) {
          const v = snapY(y1);
          if (v !== null && v - y0 >= MIN_H) (y1 = v), guides.push({ x1: x0 - 40, y1: v, x2: x1 + 40, y2: v });
        }
      }
      if (g.ratio) {
        // Pictures keep their shape: width leads, except for pure top/bottom handles.
        let width = x1 - x0;
        let height = y1 - y0;
        if (g.dir === 'n' || g.dir === 's') width = height / g.ratio;
        else height = width * g.ratio;
        if (g.dir.includes('w')) x0 = x1 - width;
        else x1 = x0 + width;
        if (g.dir.includes('n')) y0 = y1 - height;
        else y1 = y0 + height;
      }
      canvas.store.setState({ overrides: { [g.id]: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } }, temp: { guides }, busy: true });
      return;
    }
    if (g.kind === 'connect') {
      const from = canvas.rectOf(g.from)!;
      const target = nodeAt(w, new Set([g.from]));
      canvas.store.setState({ temp: { connect: { from: g.from, a: sidePoint(from, g.side), aSide: g.side, b: w, target } } });
      return;
    }
    if (g.kind === 'rehang') {
      const edge = st.doc?.edges.find((x) => x.id === g.edgeId);
      if (!edge) return;
      const fixedId = g.end === 'to' ? edge.fromNode : edge.toNode;
      const fixed = canvas.rectOf(fixedId)!;
      const side = (g.end === 'to' ? edge.fromSide : edge.toSide) ?? nearestSide(fixed, w);
      const target = nodeAt(w, new Set([fixedId]));
      canvas.store.setState({ temp: { connect: { from: fixedId, a: sidePoint(fixed, side), aSide: side, b: w, target } } });
    }
  };

  const end = (e: { clientX: number; clientY: number } | null, cancel = false) => {
    const g = gesture.current;
    gesture.current = null;
    cancelAnimationFrame(autoScrollRaf.current);
    if (!g) return;
    const st = canvas.state;
    if (cancel) {
      if (g.kind === 'pan') commitView(g.view);
      if (g.kind === 'marquee') canvas.store.setState({ selection: g.base });
      canvas.store.setState({ overrides: {}, temp: {}, busy: false });
      return;
    }
    if (g.kind === 'marquee' && g.frame && !st.temp.marquee) {
      canvas.select([g.frame]);
    } else if (g.kind === 'scale') {
      const ov = st.overrides;
      if (Object.keys(ov).length)
        canvas.mutate((d) => {
          for (const n of d.nodes) {
            const r = ov[n.id];
            if (r) (n.x = Math.round(r.x)), (n.y = Math.round(r.y)), (n.width = Math.round(r.width)), (n.height = Math.round(r.height));
          }
        });
    } else if (g.kind === 'move') {
      if (g.moved) {
        const ov = st.overrides;
        canvas.mutate((d) => {
          for (const n of d.nodes) {
            const r = ov[n.id];
            if (r) (n.x = Math.round(r.x)), (n.y = Math.round(r.y));
          }
        });
        growFrames(canvas, g.ids);
      } else if (g.collapse) canvas.select([g.id]);
    } else if (g.kind === 'resize') {
      const r = st.overrides[g.id];
      if (r) canvas.updateNode(g.id, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
    } else if (g.kind === 'connect' && e) {
      const c = st.temp.connect;
      const w = toWorld(e);
      if (c?.target) {
        connect(canvas, g.from, g.side, c.target, nearestSide(canvas.rectOf(c.target)!, w));
      } else if (c && Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y) > 30) {
        const make = (kind: 'chat' | 'note') => async () => {
          const n = await createAt(canvas, kind, { x: w.x + (g.side === 'left' ? -240 : g.side === 'right' ? 240 : 0), y: w.y - (g.side === 'top' ? 560 : 0) });
          if (n) connect(canvas, g.from, g.side, n.id, nearestSide(rectOf(n), c.a));
        };
        openMenu(e, [
          { label: 'Neuer Chat', icon: icon(MessageSquarePlus), onSelect: make('chat') },
          { label: 'Neue Notiz', icon: icon(StickyNote), onSelect: make('note') },
        ]);
      }
    } else if (g.kind === 'rehang' && e) {
      const c = st.temp.connect;
      if (c?.target) {
        const side = nearestSide(canvas.rectOf(c.target)!, toWorld(e));
        canvas.updateEdge(g.edgeId, g.end === 'to' ? { toNode: c.target, toSide: side } : { fromNode: c.target, fromSide: side });
      }
    }
    canvas.store.setState({ overrides: {}, temp: {}, busy: false });
  };

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    lastPointer.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
    if (!gesture.current) return;
    const ev = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
    if (moveRaf.current) {
      moveEvent.current = ev;
      return;
    }
    moveEvent.current = ev;
    moveRaf.current = requestAnimationFrame(() => {
      moveRaf.current = 0;
      if (moveEvent.current) onMove(moveEvent.current);
    });
  };
  const moveRaf = useRef(0);
  const moveEvent = useRef<{ clientX: number; clientY: number; altKey: boolean } | null>(null);

  // Unmount: stop every pending frame and timer, and drop what a running gesture left in the shared store.
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      cancelAnimationFrame(moveRaf.current);
      cancelAnimationFrame(autoScrollRaf.current);
      const root = rootRef.current as (HTMLDivElement & { _t?: number }) | null;
      if (root) clearTimeout(root._t);
      if (gesture.current) {
        gesture.current = null;
        canvas.store.setState({ overrides: {}, temp: {}, busy: false });
      }
    },
    [canvas],
  );

  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (!gesture.current) return;
    if (moveRaf.current) {
      cancelAnimationFrame(moveRaf.current);
      moveRaf.current = 0;
      if (moveEvent.current) onMove(moveEvent.current);
    }
    end(e);
  };

  const isBackground = (t: EventTarget) => {
    const el = t as Element;
    return !el.closest('.canvas-node, .canvas-group-bar, .canvas-toolbar, .canvas-hud, .canvas-search, .edge-hit, .edge-label, .edge-end, .rz, .cn-port, .canvas-empty button');
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || (e.button === 0 && space.current)) {
      e.preventDefault();
      begin(e, { kind: 'pan', sx: e.clientX, sy: e.clientY, view: curView() });
      return;
    }
    if (e.button !== 0 || !isBackground(e.target)) return;
    rootRef.current?.focus({ preventScroll: true });
    const additive = e.shiftKey;
    if (!additive) canvas.store.setState({ selection: [], selectedEdge: null });
    const p0 = toWorld(e);
    // An empty spot inside a frame belongs to the frame: a click selects it, a drag still draws a selection box.
    const frame = additive ? undefined : nodeAt(p0, new Set(), true);
    begin(e, {
      kind: 'marquee',
      p0,
      s0: { x: e.clientX, y: e.clientY },
      base: additive ? canvas.state.selection : [],
      additive,
      frame: frame && canvas.state.index[frame]?.type === 'group' ? frame : undefined,
    });
  };

  const board: BoardApi = useMemo(
    () => ({
      canvas,
      path,
      pressNode(e, id, drag) {
        if (e.button === 1) return; // middle button pans (handled by the root)
        if (e.button !== 0) return;
        e.stopPropagation();
        const st = canvas.state;
        if (e.shiftKey) {
          canvas.select([id], { toggle: true });
          return;
        }
        const was = st.selection.includes(id);
        if (!was) canvas.select([id]);
        else canvas.bringToFront([id]);
        if (!drag) return;
        if (!(e.target as Element).closest('input, textarea, button')) rootRef.current?.focus({ preventScroll: true });
        else return;
        const ids = withMembers(canvas, canvas.state.selection);
        const start: Record<string, Rect> = {};
        for (const nid of ids) {
          const r = canvas.rectOf(nid);
          if (r) start[nid] = r;
        }
        begin(e, { kind: 'move', id, ids, start, p0: toWorld(e), s0: { x: e.clientX, y: e.clientY }, moved: false, collapse: was && st.selection.length > 1 });
      },
      startResize(e, id, dir) {
        if (e.button !== 0) return;
        e.stopPropagation();
        const n = canvas.state.index[id];
        const r = canvas.rectOf(id);
        if (!n || !r) return;
        if (!canvas.state.selection.includes(id)) canvas.select([id]);
        const ratio = kindOfNode(n) === 'image' ? r.height / r.width : null;
        begin(e, { kind: 'resize', id, dir, start: r, p0: toWorld(e), ratio });
      },
      startScale(e) {
        if (e.button !== 0) return;
        e.stopPropagation();
        const ids = withMembers(canvas, canvas.state.selection);
        const start: Record<string, Rect> = {};
        let min = 0;
        for (const nid of ids) {
          const r = canvas.rectOf(nid);
          if (!r) continue;
          start[nid] = r;
          min = Math.max(min, MIN_W / Math.max(1, r.width), MIN_H / Math.max(1, r.height));
        }
        const box = bounds(Object.values(start));
        if (!box || box.width < 1 || box.height < 1) return;
        begin(e, { kind: 'scale', ids, start, box, p0: toWorld(e), min: Math.min(1, min) });
      },
      startConnect(e, id, side) {
        if (e.button !== 0) return;
        e.stopPropagation();
        begin(e, { kind: 'connect', from: id, side });
        onMove({ clientX: e.clientX, clientY: e.clientY, altKey: false });
      },
      startRehang(e, edgeId, endName) {
        if (e.button !== 0) return;
        e.stopPropagation();
        begin(e, { kind: 'rehang', edgeId, end: endName });
      },
      nodeMenu(at, id) {
        openMenu(at as DOMRect, nodeMenuItems(canvas, id, board));
      },
      edgeMenu(at, edgeId) {
        openMenu(at as DOMRect, edgeMenuItems(canvas, edgeId));
      },
      openFile(file) {
        useTabs.getState().open(file);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvas, path, toWorld],
  );

  // ───── wheel (native, non-passive) ─────

  useEffect(() => {
    const root = rootRef.current!;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as Element;
      if (t.closest('.canvas-hud, .canvas-search, .canvas-toolbar')) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const k = e.deltaMode === 1 ? 0.05 : 0.0022;
        zoomAt(Math.exp(-e.deltaY * k), e);
        return;
      }
      const nodeEl = t.closest<HTMLElement>('.canvas-node');
      const sel = canvas.state.selection;
      if (nodeEl && !e.shiftKey && sel.length === 1 && sel[0] === nodeEl.dataset.id && !nodeEl.classList.contains('kind-image') && t.closest('.cn-body')) return;
      e.preventDefault();
      const m = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      let dx = e.deltaX * m;
      let dy = e.deltaY * m;
      if (e.shiftKey && !dx) (dx = dy), (dy = 0);
      const v = curView();
      commitView({ ...v, x: v.x - dx, y: v.y - dy });
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas, zoomAt, commitView]);

  // Space held = pan with the left button.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      // Focused buttons, links and menu items keep their own Space (activate).
      const own = (e.target as Element | null)?.closest?.('button, a[href], summary, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="radio"], [role="checkbox"], [role="tab"]');
      if (e.code === 'Space' && !isTyping(e.target) && !own && rootRef.current?.contains(document.activeElement)) {
        space.current = true;
        rootRef.current.dataset.space = '1';
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        space.current = false;
        if (rootRef.current) delete rootRef.current.dataset.space;
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Esc ends "Nur Canvas" even when focus is elsewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isCanvasOnly() || e.defaultPrevented || canvas.state.selection.length > 0 || gesture.current) return;
      // Menus, dialogs and panels above close first.
      if (document.querySelector('.menu.fixed, .overlay, [data-panel-host]')) return;
      setCanvasOnly(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canvas]);

  // ───── keyboard ─────

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    if (isTyping(t) || (t.closest('.cn-body') && e.key !== 'Escape')) return;
    const st = canvas.state;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === 'Escape') {
      if (gesture.current) return handled(), end(null, true);
      if (search) return handled(), setSearch(false);
      if (st.selection.length || st.selectedEdge) {
        handled();
        canvas.store.setState({ selection: [], selectedEdge: null });
        rootRef.current?.focus({ preventScroll: true });
        return;
      }
      if (isCanvasOnly()) return handled(), setCanvasOnly(false);
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (st.selectedEdge) {
        handled();
        const id = st.selectedEdge;
        canvas.mutate((d) => void (d.edges = d.edges.filter((x) => x.id !== id)));
        canvas.store.setState({ selectedEdge: null });
      } else if (st.selection.length) {
        handled();
        removeFromCanvas(canvas, st.selection);
        rootRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    if (mod(e)) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) return handled(), void canvas.undo();
      if ((k === 'z' && e.shiftKey) || k === 'y') return handled(), void canvas.redo();
      if (k === 'a') return handled(), canvas.store.setState({ selection: (st.doc?.nodes ?? []).map((n) => n.id) });
      if (k === 'g') return handled(), groupSelection(canvas);
      if (k === '0') return handled(), zoomAt(1 / curView().zoom);
      if (k === '=' || k === '+') return handled(), zoomAt(1.25);
      if (k === '-') return handled(), zoomAt(0.8);
      if (k === 'f') return handled(), setSearch(true);
      return;
    }
    if (e.shiftKey && e.code === 'Digit1') return handled(), fitAll();
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const dir = arrows[e.key];
    if (dir && st.selection.length) {
      handled();
      const step = e.shiftKey ? 50 : 10;
      const ids = new Set(withMembers(canvas, st.selection));
      canvas.mutate(
        (d) => {
          for (const n of d.nodes) if (ids.has(n.id)) (n.x += dir[0] * step), (n.y += dir[1] * step);
        },
        { coalesce: 'nudge' },
      );
    }
  };

  // ───── clipboard, drop ─────

  const pointerWorld = (): Point => (lastPointer.current && rootRef.current ? toWorld(lastPointer.current) : canvas.controller!.viewCenter());
  const pointerInside = () => {
    const p = lastPointer.current;
    const r = rootRef.current?.getBoundingClientRect();
    return !!p && !!r && p.clientX >= r.left && p.clientX <= r.right && p.clientY >= r.top && p.clientY <= r.bottom;
  };

  const onCopy = (e: React.ClipboardEvent) => {
    if (isTyping(e.target) || (window.getSelection()?.toString() ?? '') !== '') return;
    const marker = copySelection(canvas);
    if (!marker) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', marker);
  };
  const onCut = (e: React.ClipboardEvent) => {
    if (isTyping(e.target) || (window.getSelection()?.toString() ?? '') !== '') return;
    const marker = copySelection(canvas);
    if (!marker) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', marker);
    removeFromCanvas(canvas, canvas.state.selection);
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (isTyping(e.target) || (e.target as Element).closest('.cn-body')) return;
    const at = pointerInside() ? pointerWorld() : canvas.controller!.viewCenter();
    const files = [...e.clipboardData.files];
    const text = e.clipboardData.getData('text/plain').trim();
    if (files.some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      void placeImages(canvas, files, at);
    } else if (text.startsWith(CLIP_MARKER) || (!text && hasClip())) {
      e.preventDefault();
      void pasteClip(canvas, pointerInside() ? at : undefined);
    } else if (isUrl(text)) {
      e.preventDefault();
      addLink(canvas, text, at);
    }
  };

  const [dragOver, setDragOver] = useState(false);
  const onDragOver = (e: React.DragEvent) => {
    const types = [...e.dataTransfer.types];
    if (!types.includes(TESSERA_PATH) && !types.includes('Files') && !types.includes('text/uri-list')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = types.includes(TESSERA_PATH) ? 'link' : 'copy';
    if (!dragOver) setDragOver(true);
  };
  const onDrop = (e: React.DragEvent) => {
    setDragOver(false);
    const at = toWorld(e);
    const vaultPath = e.dataTransfer.getData(TESSERA_PATH);
    if (vaultPath) {
      e.preventDefault();
      placeVaultPath(canvas, vaultPath, at);
      return;
    }
    if (e.dataTransfer.files.length) {
      e.preventDefault();
      void placeImages(canvas, [...e.dataTransfer.files], at);
      return;
    }
    const url = e.dataTransfer.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#'));
    if (url && isUrl(url)) {
      e.preventDefault();
      addLink(canvas, url, at);
    }
  };

  // ───── menus ─────

  const onContextMenu = (e: React.MouseEvent) => {
    if (!isBackground(e.target)) return;
    e.preventDefault();
    const at = toWorld(e);
    const st = canvas.state;
    const flowItems: MenuItem[] = [
      { label: 'Leerer Flow', icon: icon(Workflow), onSelect: () => addFrame(canvas, { x: at.x, y: at.y, width: 760, height: 460 }, 'Flow', { flow: { freshRuns: true } }) },
    ];
    if (templates?.length) {
      flowItems.push('sep', { label: 'Vorlagen', kind: 'label' });
      for (const t of templates)
        flowItems.push({
          label: t.name,
          onSelect: () =>
            void api.flows
              .fromTemplate(path, t.id, Math.round(at.x), Math.round(at.y))
              .then(({ groupId }) => showNew(groupId))
              .catch(() => toast('Flow-Vorlagen gehen gerade nicht')),
        });
    } else
      flowItems.push({
        label: 'Aus Vorlage …',
        onSelect: () =>
          void api.flows
            .templates()
            .then((t) => {
              setTemplates(t);
              toast(t.length ? 'Vorlagen geladen, öffne das Menü noch einmal' : 'Es gibt noch keine Flow-Vorlagen');
            })
            .catch(() => toast('Flow-Vorlagen gibt es noch nicht')),
      });
    openMenu(e, [
      { label: 'Neuer Chat', icon: icon(MessageSquarePlus), hint: 'Doppelklick', onSelect: () => void createAt(canvas, 'chat', at) },
      { label: 'Neue Notiz', icon: icon(StickyNote), onSelect: () => void createAt(canvas, 'note', at) },
      { label: 'Neue Karte', icon: icon(AppWindow), onSelect: () => void createAt(canvas, 'card', at) },
      { label: 'Neuer Rahmen hier', icon: icon(SquareDashed), onSelect: () => addFrame(canvas, { x: at.x, y: at.y, width: 520, height: 360 }) },
      { label: 'Neuer Flow', icon: icon(Workflow), submenu: flowItems },
      { label: 'Web-Seite hinzufügen …', icon: icon(Globe), onSelect: () => void promptDialog({ title: 'Web-Seite hinzufügen', placeholder: 'https://…', confirmLabel: 'Hinzufügen' }).then((url) => url && addLink(canvas, url, at)) },
      'sep',
      { label: 'Einfügen', icon: icon(ClipboardPaste), hint: formatShortcut('Mod+V'), disabled: !hasClip(), onSelect: () => void pasteClip(canvas, at) },
      { label: 'Rückgängig', icon: icon(Undo2), hint: formatShortcut('Mod+Z'), disabled: !st.canUndo, onSelect: () => canvas.undo() },
      { label: 'Wiederholen', icon: icon(Redo2), hint: formatShortcut('Mod+Shift+Z'), disabled: !st.canRedo, onSelect: () => canvas.redo() },
    ]);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!isBackground(e.target)) return;
    void createAt(canvas, 'chat', toWorld(e));
  };

  // ───── render ─────

  const visible = useMemo(() => {
    if (!doc) return { groups: [] as string[], nodes: [] as string[] };
    const z = view.zoom;
    const margin = 0.5;
    const vp = {
      x: (-view.x - size.width * margin) / z,
      y: (-view.y - size.height * margin) / z,
      width: (size.width * (1 + margin * 2)) / z,
      height: (size.height * (1 + margin * 2)) / z,
    };
    const sel = new Set(selection);
    const keep = new Set(busyChats);
    const groups = doc.nodes.filter((n) => n.type === 'group').sort((a, b) => b.width * b.height - a.width * a.height);
    // Document order in the DOM (stacking comes from z-index): moving DOM nodes would break double clicks.
    const nodes = doc.nodes
      .filter((n) => n.type !== 'group' && (sel.has(n.id) || (n.type === 'file' && keep.has(n.file)) || intersects(n, vp)))
      .map((n) => n.id);
    return { groups: groups.map((g) => g.id), nodes };
  }, [doc, view, size, selection, busyChats]);
  const zoom100 = useCallback(() => zoomAt(1 / curView().zoom), [zoomAt]); // eslint-disable-line react-hooks/exhaustive-deps
  /** One step of ten percentage points, to the next full ten. */
  const zoomStep = useCallback((dir: 1 | -1) => {
    const tens = curView().zoom * 10;
    zoomAt(Math.max(1, dir > 0 ? Math.floor(tens + 1e-6) + 1 : Math.ceil(tens - 1e-6) - 1) / tens);
  }, [zoomAt]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A flow just made from a template: into view once the file change has arrived. */
  const showNew = (groupId: string) => {
    if (canvas.state.index[groupId]) return void reveal(groupId);
    const off = canvas.store.subscribe((s) => {
      if (!s.index[groupId]) return;
      off();
      reveal(groupId);
    });
    setTimeout(off, 5000);
  };

  const dot = 20 * view.zoom < 9 ? 40 * view.zoom : 20 * view.zoom;
  const empty = doc && doc.nodes.length === 0;
  const twoChats = chatFiles.length >= 2;
  useEffect(() => {
    if (twoChats) markStep('canvas');
  }, [twoChats]);
  const middle = () => ({ x: (size.width / 2 - view.x) / view.zoom, y: (size.height / 2 - view.y) / view.zoom });
  const pingPong = () => {
    const at = middle();
    void api.flows
      .fromTemplate(path, 'ping-pong', Math.round(at.x - 500), Math.round(at.y - 300))
      .then(({ groupId }) => {
        showNew(groupId);
        markStep('connect');
      })
      .catch((err: Error) => toast(`Anlegen ging nicht: ${err.message}`));
  };

  return (
    <BoardContext.Provider value={board}>
      <div
        ref={rootRef}
        className={`canvas-view${dragOver ? ' is-dragover' : ''}`}
        tabIndex={0}
        role="application"
        aria-label="Canvas"
        aria-roledescription="Canvas"
        style={{ backgroundSize: `${dot}px ${dot}px`, backgroundPosition: `${view.x}px ${view.y}px`, ['--head-k' as string]: headScale(view.zoom) }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => end(null, true)}
        onLostPointerCapture={() => gesture.current && end(lastPointer.current)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          // Focusing something near the edge must not scroll the viewport itself; the view pans instead.
          e.currentTarget.scrollLeft = 0;
          e.currentTarget.scrollTop = 0;
        }}
        onContextMenu={onContextMenu}
        onDoubleClick={onDoubleClick}
        onCopy={onCopy}
        onCut={onCut}
        onPaste={onPaste}
        onDragOver={onDragOver}
        onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
        onDrop={onDrop}
      >
        <div className="canvas-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {visible.groups.map((id) => (
            <GroupView key={id} id={id} />
          ))}
          <EdgeLayer />
          {visible.nodes.map((id) => (
            // An element that cannot render at all disappears (error in the console) instead of taking the board down.
            <ErrorBoundary key={id} silent>
              <NodeView id={id} />
            </ErrorBoundary>
          ))}
          <EdgeLabels />
          <SelectionBox />
          <Marquee />
        </div>
        {error && <div className="view-empty canvas-error">{error}</div>}
        {!doc && !error && <div className="view-empty">Lädt …</div>}
        {empty && (
          <div className="view-empty canvas-empty">
            <strong>Eine leere Canvas</strong>
            <span>Eine freie Fläche: Leg Chats nebeneinander und verbinde sie, damit sie sich Antworten weiterreichen.</span>
            <span className="canvas-empty-actions">
              <button className="btn primary" onClick={() => void createAt(canvas, 'chat', middle())}>
                {icon(MessageSquarePlus)}
                Chat hinzufügen
              </button>
              <button className="btn" onClick={pingPong}>
                {icon(ArrowLeftRight)}
                Zwei Agenten im Wechsel
              </button>
            </span>
            <span>Doppelklick für einen Chat · Rechtsklick für mehr · Scrollen schwenkt, {isMac ? '⌘' : 'Strg'}+Scroll zoomt</span>
          </div>
        )}
        <SelectionToolbar />
        {search && (
          <SearchBox
            onClose={() => {
              setSearch(false);
              rootRef.current?.focus({ preventScroll: true });
            }}
            onJump={reveal}
          />
        )}
        <MapHud onFit={fitAll} onZoom100={zoom100} onZoomStep={zoomStep} setView={centerOn} />
      </div>
    </BoardContext.Provider>
  );
}

const icon = (C: LucideIcon) => <C size={14} strokeWidth={1.75} />;

/**
 * How much the head of an element grows when the view is zoomed out, so its name stays about 11 px on screen.
 * In steps, not continuously: a step re-lays out the elements, which must not happen on every zoom frame.
 */
const HEAD_STEPS = [0.92, 0.75, 0.6, 0.48, 0.38, 0.3, 0.22];
function headScale(zoom: number): number {
  if (zoom >= HEAD_STEPS[0]!) return 1;
  const low = HEAD_STEPS.find((s) => zoom >= s) ?? 0.17;
  return Math.round((11 / (12 * low)) * 100) / 100;
}

/** The selection rectangle while dragging over the background (own subscription: the board does not re-render per frame). */
const Marquee = memo(function Marquee() {
  const { canvas } = useBoard();
  const m = useStore(canvas.store, (s) => s.temp.marquee);
  if (!m) return null;
  return <div className="canvas-marquee" style={{ transform: `translate(${m.x}px, ${m.y}px)`, width: m.width, height: m.height }} />;
});

/** Box around a multiple selection; its lower right corner scales all selected elements together. */
const SelectionBox = memo(function SelectionBox() {
  const board = useBoard();
  const { canvas } = board;
  const box = useStore(
    canvas.store,
    useShallow((s) => {
      if (s.selection.length < 2 || (s.busy && !Object.keys(s.overrides).length)) return null;
      const rects = s.selection.flatMap((id) => {
        const r = s.overrides[id] ?? s.index[id];
        return r ? [{ x: r.x, y: r.y, width: r.width, height: r.height }] : [];
      });
      if (rects.length < 2) return null;
      const b = bounds(rects)!;
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    }),
  );
  if (!box) return null;
  return (
    <div className="canvas-selbox" style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, height: box.height }}>
      <span className="rz rz-se" title="Auswahl skalieren" onPointerDown={(e) => board.startScale(e)} aria-hidden />
    </div>
  );
});

function nodeMenuItems(canvas: CanvasStore, id: string, board: BoardApi): MenuItem[] {
  const n = canvas.state.index[id];
  if (!n) return [];
  const ids = canvas.state.selection.includes(id) ? canvas.state.selection : [id];
  if (n.type === 'group') {
    const extra = getGroupMenuItems({ canvas: canvas.path, group: n, update: (patch) => canvas.updateNode(id, patch as Partial<CanvasNode>) });
    return [
      ...(extra.length ? ([...extra, 'sep'] as MenuItem[]) : []),
      { label: 'An Inhalt anpassen', icon: icon(Scan), onSelect: () => fitFrame(canvas, id) },
      { label: 'Farbe', icon: icon(Frame), submenu: colorItems(canvas, [id]) },
      { label: 'Umbenennen', icon: icon(Pencil), onSelect: () => canvas.store.setState({ renaming: id }) },
      {
        label: 'Inhalt auswählen',
        icon: icon(SquareDashed),
        onSelect: () => canvas.select(withMembers(canvas, [id]).filter((x) => x !== id)),
      },
      'sep',
      {
        label: 'Rahmen löschen',
        icon: icon(Trash2),
        hint: 'Inhalt bleibt',
        onSelect: () => {
          const removed = canvas.removeNodes([id]);
          toast('Rahmen gelöscht', {
            action: {
              label: 'Rückgängig',
              onSelect: () => canvas.mutate((d) => void (d.nodes.unshift(...removed.nodes), d.edges.push(...removed.edges))),
            },
          });
        },
      },
    ];
  }
  const file = n.type === 'file' ? n.file : null;
  const items: MenuItem[] = [];
  if (file) {
    items.push({ label: 'Öffnen', icon: icon(ExternalLink), onSelect: () => board.openFile(file) });
    items.push({ label: 'Umbenennen', icon: icon(Pencil), onSelect: () => canvas.store.setState({ renaming: id }) });
  }
  if (n.type === 'link') {
    items.push({ label: 'Im Browser öffnen', icon: icon(ExternalLink), onSelect: () => void openExternal(n.url) });
    items.push({
      label: 'Adresse ändern …',
      icon: icon(Globe),
      onSelect: () => void promptDialog({ title: 'Adresse', value: n.url }).then((url) => url && canvas.updateNode(id, { url } as Partial<CanvasNode>)),
    });
  }
  items.push(
    { label: 'Farbe', icon: icon(Frame), submenu: colorItems(canvas, ids) },
    {
      label: 'In neuen Rahmen',
      icon: icon(SquareDashed),
      hint: formatShortcut('Mod+G'),
      onSelect: () => {
        canvas.select(ids);
        groupSelection(canvas);
      },
    },
  );
  if (file) items.push({ label: 'Fokus', icon: icon(Columns3), onSelect: () => void openFocus(canvas, ids) });
  const extra = file ? getEntryActions(file, 'canvas') : [];
  if (extra.length) items.push('sep', ...extra);
  items.push('sep', { label: 'Vom Canvas nehmen', icon: icon(X), hint: 'Entf', onSelect: () => removeFromCanvas(canvas, ids) });
  return items;
}

function edgeMenuItems(canvas: CanvasStore, edgeId: string): MenuItem[] {
  const doc = canvas.state.doc as CanvasFile | null;
  const edge = doc?.edges.find((e) => e.id === edgeId);
  if (!doc || !edge) return [];
  const update = (patch: Partial<CanvasEdge>) => canvas.updateEdge(edgeId, patch);
  const extra = getEdgeMenuItems({ canvas: canvas.path, edge, group: groupOfEdge(doc, edge), update });
  return [
    {
      label: 'Beschriftung …',
      icon: icon(Tag),
      onSelect: () =>
        void promptDialog({ title: 'Beschriftung', value: edge.label ?? '' }).then((label) => {
          if (label !== null) update({ label: label || undefined });
        }),
    },
    {
      label: 'Richtung umkehren',
      icon: icon(ArrowLeftRight),
      onSelect: () => update({ fromNode: edge.toNode, toNode: edge.fromNode, fromSide: edge.toSide, toSide: edge.fromSide }),
    },
    ...(extra.length ? (['sep', ...extra] as MenuItem[]) : []),
    'sep',
    {
      label: 'Pfeil löschen',
      icon: icon(Trash2),
      danger: true,
      onSelect: () => canvas.mutate((d) => void (d.edges = d.edges.filter((x) => x.id !== edgeId))),
    },
  ];
}

