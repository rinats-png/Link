import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  AArrowDown,
  AArrowUp,
  ChevronDown,
  ChevronUp,
  Columns3,
  Ellipsis,
  Frame,
  LayoutGrid,
  Link2,
  Megaphone,
  Minus,
  Palette,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import type { CanvasNode } from '@shared/types';
import { api } from '../lib/api';
import { formatShortcut } from '../lib/commands';
import { kindOfPath } from '../lib/paths';
import { useChats } from '../store/chats';
import { openMenu, toast, type MenuItem } from '../ui/overlays';
import { useBoard } from './context';
import { bounds, rectOf, type Rect } from './geometry';
import { arrangeGrid, groupSelection, nodeLabel, openFocus, removeFromCanvas } from './ops';
import type { CanvasStore } from './store';
import { colorVar } from './NodeView';
import { connectMenuItems } from './flow/connect';

const I = { size: 15, strokeWidth: 1.75 } as const;
const MI = { size: 14, strokeWidth: 1.75 } as const;

export function colorItems(canvas: CanvasStore, ids: string[]): MenuItem[] {
  const current = ids.length === 1 ? canvas.state.index[ids[0]!]?.color : undefined;
  const set = (color: string | undefined) =>
    canvas.mutate((d) => {
      for (const n of d.nodes)
        if (ids.includes(n.id)) {
          if (color) n.color = color;
          else delete n.color;
        }
    });
  const names = ['Rot', 'Kupfer', 'Gelb', 'Seegrün', 'Blau', 'Lila'];
  return [
    ...names.map((label, i) => ({
      label,
      checked: current === String(i + 1),
      icon: <span className="swatch" style={{ background: `var(--c${i + 1})` }} />,
      onSelect: () => set(String(i + 1)),
    })),
    'sep' as const,
    { label: 'Keine Farbe', checked: !current, icon: <span className="swatch none" />, onSelect: () => set(undefined) },
  ];
}

/** Floating toolbar above the selection. */
export const SelectionToolbar = memo(function SelectionToolbar() {
  const { canvas } = useBoard();
  const selection = useStore(canvas.store, (s) => s.selection);
  const index = useStore(canvas.store, (s) => s.index);
  const overrides = useStore(canvas.store, (s) => s.overrides);
  const view = useStore(canvas.store, (s) => s.view);
  const busy = useStore(canvas.store, (s) => s.busy);
  const size = useStore(canvas.store, (s) => s.size);
  const [broadcast, setBroadcast] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [barW, setBarW] = useState(0);
  useLayoutEffect(() => {
    const w = barRef.current?.offsetWidth ?? 0;
    if (w !== barW) setBarW(w);
  });
  useEffect(() => setBroadcast(null), [selection]);
  useEffect(() => {
    if (broadcast !== null) inputRef.current?.focus({ preventScroll: true });
  }, [broadcast !== null]);

  const nodes = selection.map((id) => index[id]).filter((n): n is CanvasNode => !!n);
  if (nodes.length === 0 || busy) return null;
  const b = bounds(nodes.map((n) => overrides[n.id] ?? rectOf(n)))!;
  const sx = b.x * view.zoom + view.x + (b.width * view.zoom) / 2;
  let sy = b.y * view.zoom + view.y - 12;
  const groupsOnly = nodes.every((n) => n.type === 'group');
  // One frame alone: its name bar has the menu already; a lone "⋯" floating above it would only be in the way.
  if (groupsOnly && nodes.length === 1) return null;
  if (nodes.some((n) => n.type === 'group')) sy -= 30 * Math.max(1, 0.7 / view.zoom);
  const below = sy < 56;
  if (below) sy = Math.min(size.height - 50, (b.y + b.height) * view.zoom + view.y + 12);
  const chats = nodes.filter((n) => n.type === 'file' && kindOfPath(n.file) === 'chat').map((n) => (n as { file: string }).file);
  const files = nodes.filter((n) => n.type === 'file');
  const ids = nodes.map((n) => n.id);
  const step = (d: number) =>
    canvas.mutate((doc) => {
      for (const n of doc.nodes)
        if (ids.includes(n.id) && n.type !== 'group') {
          const z = Math.round(Math.min(2, Math.max(0.5, (n.zoom ?? 1) + d)) * 10) / 10;
          if (z === 1) delete n.zoom;
          else n.zoom = z;
        }
    });
  // Everything that is not the point of a selection lives behind "⋯".
  const more: MenuItem[] = [
    { label: 'Rahmen', icon: <Frame {...MI} />, hint: formatShortcut('Mod+G'), onSelect: () => groupSelection(canvas) },
    ...(nodes.filter((n) => n.type !== 'group').length >= 2 ? [{ label: 'Ordentliches Raster', icon: <LayoutGrid {...MI} />, onSelect: () => arrangeGrid(canvas) }] : []),
    { label: 'Farbe', icon: <Palette {...MI} />, submenu: colorItems(canvas, ids) },
    ...(groupsOnly
      ? []
      : [
          { label: 'Text größer', icon: <AArrowUp {...MI} />, onSelect: () => step(0.1) },
          { label: 'Text kleiner', icon: <AArrowDown {...MI} />, onSelect: () => step(-0.1) },
        ]),
    'sep',
    { label: 'Vom Canvas nehmen', icon: <X {...MI} />, hint: 'Entf', onSelect: () => removeFromCanvas(canvas, ids) },
  ];
  const send = async () => {
    const text = broadcast?.trim();
    if (!text) return;
    try {
      const res = await api.chats.broadcast(chats, text);
      toast(`An ${res.sent.length + res.queued.length} Chats gesendet${res.queued.length ? ` (${res.queued.length} warten)` : ''}`);
      setBroadcast(null);
    } catch (err) {
      toast(`Senden ging nicht: ${(err as Error).message}`);
    }
  };

  return (
    <div
      className={`canvas-toolbar toolbar${below ? ' below' : ''}`}
      ref={barRef}
      style={{ left: Math.max(barW / 2 + 8, Math.min(size.width - barW / 2 - 8, sx)), top: sy }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      role="toolbar"
      aria-label="Auswahl"
    >
      {broadcast !== null ? (
        <form
          className="tb-broadcast"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            ref={inputRef}
            className="input"
            placeholder={`An ${chats.length} Chats …`}
            value={broadcast}
            aria-label="Nachricht an alle"
            onChange={(e) => setBroadcast(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setBroadcast(null);
            }}
          />
          <button className="icon-btn" type="submit" aria-label="Senden" title="Senden" disabled={!broadcast.trim()}>
            <Send {...I} />
          </button>
          <button className="icon-btn" type="button" aria-label="Abbrechen" title="Abbrechen" onClick={() => setBroadcast(null)}>
            <X {...I} />
          </button>
        </form>
      ) : (
        <>
          {files.length > 0 && (
            <button className="icon-btn tb-text" aria-label="Fokus" title="Fokus: die gewählten Elemente bildschirmfüllend nebeneinander" onClick={() => void openFocus(canvas, ids)}>
              <Columns3 {...I} />
              <span>Fokus</span>
            </button>
          )}
          {chats.length >= 2 && (
            <>
              <button className="icon-btn tb-text" aria-label="An alle senden" title="Eine Nachricht an alle gewählten Chats" onClick={() => setBroadcast('')}>
                <Megaphone {...I} />
                <span>An alle senden</span>
              </button>
              <button
                className="icon-btn tb-text"
                aria-label="Verbinden"
                aria-haspopup="menu"
                title="Verbinden: Antworten gehen von einem Chat zum anderen weiter"
                onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), connectMenuItems(canvas, ids))}
              >
                <Link2 {...I} />
                <span>Verbinden</span>
              </button>
            </>
          )}
          <button className="icon-btn" aria-label="Mehr" aria-haspopup="menu" title="Mehr" onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), more)}>
            <Ellipsis {...I} />
          </button>
        </>
      )}
    </div>
  );
});

const MAP_W = 208;
const MAP_H = 136;

/** Minimap + zoom readout, bottom right. */
export const MapHud = memo(function MapHud({ onFit, onZoom100, onZoomStep, setView }: { onFit(): void; onZoom100(): void; onZoomStep(dir: 1 | -1): void; setView(x: number, y: number): void }) {
  const { canvas } = useBoard();
  const doc = useStore(canvas.store, (s) => s.doc);
  const view = useStore(canvas.store, (s) => s.view);
  const size = useStore(canvas.store, (s) => s.size);
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem('tessera.canvas.minimap') !== '0';
    } catch {
      return true;
    }
  });
  const nodes = doc?.nodes ?? [];
  // Only the status of the chats on this canvas: a streaming delta in some chat does not redraw the map.
  const chatFiles = useMemo(() => nodes.flatMap((n) => (n.type === 'file' && kindOfPath(n.file) === 'chat' ? [n.file] : [])), [nodes]);
  const statuses = useChats(
    useShallow((s) => {
      const out: Record<string, string | undefined> = {};
      for (const f of chatFiles) out[f] = s.byPath[f]?.status ?? s.activity.find((a) => a.path === f)?.status;
      return out;
    }),
  );
  const vp: Rect = { x: -view.x / view.zoom, y: -view.y / view.zoom, width: size.width / view.zoom, height: size.height / view.zoom };
  const world = useMemo(() => bounds(nodes.map(rectOf)), [nodes]);
  const all = bounds(world ? [world, vp] : [vp])!;
  const pad = 80;
  const box = { x: all.x - pad, y: all.y - pad, width: all.width + pad * 2, height: all.height + pad * 2 };
  const s = Math.min(MAP_W / box.width, MAP_H / box.height);
  const ox = (MAP_W - box.width * s) / 2;
  const oy = (MAP_H - box.height * s) / 2;
  const tx = (x: number) => ox + (x - box.x) * s;
  const ty = (y: number) => oy + (y - box.y) * s;
  const statusOf = (file: string) => statuses[file];

  const jump = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const wx = (e.clientX - r.left - ox) / s + box.x;
    const wy = (e.clientY - r.top - oy) / s + box.y;
    setView(wx, wy);
  };
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem('tessera.canvas.minimap', open ? '0' : '1');
    } catch {}
  };

  return (
    <div className="canvas-hud" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {open && (
        <svg
          className="canvas-minimap"
          width={MAP_W}
          height={MAP_H}
          role="img"
          aria-label="Übersichtskarte"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            jump(e);
          }}
          onPointerMove={(e) => e.buttons & 1 && jump(e)}
        >
          {nodes.map((n) => {
            const st = n.type === 'file' && kindOfPath(n.file) === 'chat' ? statusOf(n.file) : undefined;
            const cls = n.type === 'group' ? 'mm-group' : st === 'working' ? 'mm-node is-working' : st === 'waiting' ? 'mm-node is-waiting' : 'mm-node';
            return (
              <rect
                key={n.id}
                className={cls}
                x={tx(n.x)}
                y={ty(n.y)}
                width={Math.max(2, n.width * s)}
                height={Math.max(2, n.height * s)}
                rx={n.type === 'group' ? 2 : 1.5}
                style={n.type !== 'group' && !st && n.color ? { fill: colorVar(n.color) } : undefined}
              >
                <title>{nodeLabel(n)}</title>
              </rect>
            );
          })}
          <rect className="mm-view" x={tx(vp.x)} y={ty(vp.y)} width={vp.width * s} height={vp.height * s} rx={2} />
        </svg>
      )}
      <div className="canvas-zoombar">
        <button className="icon-btn sm" aria-label={open ? 'Übersichtskarte einklappen' : 'Übersichtskarte zeigen'} title={open ? 'Karte einklappen' : 'Karte zeigen'} onClick={toggle}>
          {open ? <ChevronDown size={14} strokeWidth={1.75} /> : <ChevronUp size={14} strokeWidth={1.75} />}
        </button>
        <button className="icon-btn sm" aria-label="Verkleinern" title="Verkleinern (Strg+−)" onClick={() => onZoomStep(-1)}>
          <Minus size={14} strokeWidth={1.75} />
        </button>
        <button className="canvas-zoom" aria-label="Zoom auf 100 %" title="Auf 100 % (Strg+0)" onClick={onZoom100}>
          {Math.round(view.zoom * 100)} %
        </button>
        <button className="icon-btn sm" aria-label="Vergrößern" title="Vergrößern (Strg++)" onClick={() => onZoomStep(1)}>
          <Plus size={14} strokeWidth={1.75} />
        </button>
        <button className="canvas-fit" aria-label="Alles zeigen" title="Alles zeigen (Umschalt+1)" onClick={onFit}>
          Alles zeigen
        </button>
      </div>
    </div>
  );
});

/** Ctrl+F: finds names, text nodes and the loaded text of elements; Enter jumps to the next hit. */
export function SearchBox({ onClose, onJump }: { onClose(): void; onJump(id: string): void }) {
  const { canvas } = useBoard();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<string[]>([]);
  const [at, setAt] = useState(-1);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return setHits([]), setAt(-1);
    const doc = canvas.state.doc;
    const found: string[] = [];
    for (const n of doc?.nodes ?? []) {
      const own = [nodeLabel(n), n.type === 'text' ? n.text : '', n.type === 'link' ? n.url : '', n.type === 'file' ? n.file : ''].join('\n').toLowerCase();
      const el = document.querySelector(`.canvas-node[data-id="${n.id}"] .cn-body`);
      if (own.includes(needle) || el?.textContent?.toLowerCase().includes(needle)) found.push(n.id);
    }
    setHits(found);
    setAt(-1);
  }, [q, canvas]);
  const next = (dir: 1 | -1) => {
    if (hits.length === 0) return;
    const i = (at + dir + hits.length) % hits.length;
    setAt(i);
    onJump(hits[i]!);
  };
  return (
    <div className="canvas-search" onPointerDown={(e) => e.stopPropagation()} role="search">
      <Search size={14} strokeWidth={1.75} aria-hidden />
      <input
        ref={ref}
        value={q}
        placeholder="Auf der Canvas suchen"
        aria-label="Auf der Canvas suchen"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') next(e.shiftKey ? -1 : 1);
          if (e.key === 'Escape') onClose();
        }}
      />
      {q.trim() && <span className="cs-count">{hits.length ? `${at < 0 ? '–' : at + 1}/${hits.length}` : 'keine'}</span>}
      <button className="icon-btn sm" aria-label="Suche schließen" title="Suche schließen" onClick={onClose}>
        <X size={14} strokeWidth={1.75} />
      </button>
    </div>
  );
}
