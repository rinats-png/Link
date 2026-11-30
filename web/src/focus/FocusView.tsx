import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { Columns3, Ellipsis, FileX, Grid3x3, LayoutGrid, MessageSquarePlus, PanelLeft, Plus, Send, X } from 'lucide-react';
import type { FocusFile } from '@shared/types';
import { EntryView, type ViewProps } from '../views/registry';
import { getEntryActions, request } from '../views/actions';
import { useFileJson, useVault } from '../store/vault';
import { useChats } from '../store/chats';
import { useTabs } from '../store/tabs';
import { dirname, displayName, kindOfPath } from '../lib/paths';
import { formatShortcut } from '../lib/commands';
import { openMenu, toast } from '../ui/overlays';
import { KindIcon } from '../app/KindIcon';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { flattenSizes, parseSizes, rowCounts, LAYOUT_HINT, LAYOUT_LABEL, type Grid, type Layout } from './layout';
import { controllers, isChat, lastAnswer, plain, requestLine, STATUS_LABEL, useStatus } from './state';
import { Compare } from './Compare';
import './commands';
import './focus.css';
import { byKeyboard, prefersReducedMotion, useEscapeCancel, usePointerEntry } from '../ui/motion';
import { flushSync } from 'react-dom';

/** Tessera keeps the path shown big in "Bühne" in an extra field (unknown fields are preserved). */
type Focus = FocusFile & { stage?: string };

const TILE_TYPE = 'application/x-tessera-focus-tile';
const PATH_TYPE = 'application/x-tessera-path';
const PATHS_TYPE = 'application/x-tessera-paths';
const ic = { size: 14, strokeWidth: 1.75 } as const;

export function FocusView({ path, mode, active }: ViewProps) {
  if (mode !== 'tab') return <FocusCard path={path} />;
  return <FocusBoard key={path} path={path} active={active} />;
}

/** A focus shown inside a canvas or another focus: its members, small. */
function FocusCard({ path }: { path: string }) {
  const { data } = useFileJson<Focus>(path);
  return (
    <div className="focus-card">
      <ul>
        {(data?.items ?? []).map((p) => (
          <CardRow key={p} path={p} />
        ))}
      </ul>
      <button className="btn sm" onClick={() => useTabs.getState().open(path)}>
        Öffnen
      </button>
    </div>
  );
}
function CardRow({ path }: { path: string }) {
  const status = useStatus(path);
  return (
    <li>
      <KindIcon kind={kindOfPath(path)} size={13} />
      <span>{displayName(path)}</span>
      {isChat(path) && <span className="dot" data-status={status} role="img" aria-label={STATUS_LABEL[status]} />}
    </li>
  );
}

function FocusBoard({ path, active }: { path: string; active: boolean }) {
  const { data, loaded, error, update } = useFileJson<Focus>(path, 300);
  const treeLoaded = useVault((s) => s.tree !== null);
  const index = useVault((s) => s.index);
  const [max, setMax] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [broadcast, setBroadcast] = useState(false);
  const [wallOpen, setWallOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);

  const items = useMemo(() => data?.items ?? [], [data]);
  const layout: Layout = data?.layout === 'stage' || data?.layout === 'strip' ? data.layout : 'tiles';
  const chats = useMemo(() => items.filter(isChat), [items]);
  // Stable string so the memo below only changes when someone starts or stops waiting.
  const waitingKey = useChats((s) =>
    chats.filter((p) => (s.byPath[p]?.status ?? s.activity.find((a) => a.path === p)?.status) === 'waiting').join('\n'),
  );
  const waiting = useMemo(() => (waitingKey ? waitingKey.split('\n') : []), [waitingKey]);
  const stage = data?.stage && items.includes(data.stage) ? data.stage : items[0];

  const change = useCallback(
    (fn: (f: Focus) => Focus) => update((prev) => fn({ version: 1, layout: 'tiles', ...(prev ?? {}), items: prev?.items ?? [] } as Focus)),
    [update],
  );

  const add = useCallback(
    (paths: string[]) => {
      const vault = useVault.getState();
      const fresh = paths.filter((p) => p !== path && vault.index[p]?.kind !== 'folder');
      if (!fresh.length) return;
      change((f) => {
        const next = [...f.items, ...fresh.filter((p) => !f.items.includes(p))];
        return next.length === f.items.length ? f : { ...f, items: next, sizes: undefined };
      });
    },
    [change, path],
  );

  const remove = useCallback(
    (item: string) => {
      const before = data;
      change((f) => ({ ...f, items: f.items.filter((x) => x !== item), sizes: undefined }));
      if (max === item) setMax(null);
      if (wallOpen === item) setWallOpen(null);
      toast(`„${displayName(item)}“ aus dem Fokus genommen`, {
        action: { label: 'Rückgängig', onSelect: () => before && change((f) => ({ ...f, items: before.items, sizes: before.sizes })) },
      });
    },
    [change, data, max, wallOpen],
  );

  const newChat = useCallback(async () => {
    try {
      const entry = await useVault.getState().create(dirname(path), 'chat');
      change((f) => ({ ...f, items: [...f.items, entry.path], sizes: undefined, stage: f.layout === 'stage' ? entry.path : f.stage }));
      setSelected(entry.path);
      if (layout === 'strip') setWallOpen(entry.path);
    } catch (err) {
      toast(`Neuer Chat ging nicht: ${(err as Error).message}`);
    }
  }, [change, path, layout]);

  const setLayout = useCallback((l: Layout) => change((f) => ({ ...f, layout: l })), [change]);
  const setStage = useCallback((p: string) => change((f) => ({ ...f, stage: p })), [change]);
  const rootRef = useRef<HTMLDivElement>(null);

  /**
   * A click on a small tile swaps it with the big one as one short shared motion (View Transitions):
   * the picked tile grows into the stage, the former stage tile shrinks into the row. Keyboard, reduced motion
   * or a browser without the API: the swap happens at once.
   */
  const pickStage = useCallback(
    (p: string) => {
      const root = rootRef.current;
      const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
      if (!root || !doc.startViewTransition || byKeyboard() || prefersReducedMotion()) return setStage(p);
      const tileOf = (path: string | undefined) =>
        path ? root.querySelector<HTMLElement>(`.focus-tile[data-path="${CSS.escape(path)}"]`) : null;
      const before = stage;
      const name = (path: string | undefined, n: string) => {
        const el = tileOf(path);
        if (el) el.style.viewTransitionName = n;
      };
      name(p, 'stage-in');
      name(before, 'stage-out');
      const t = doc.startViewTransition(() => {
        flushSync(() => setStage(p));
        name(p, 'stage-in');
        name(before, 'stage-out');
      });
      void t.finished.finally(() => {
        name(p, '');
        name(before, '');
      });
    },
    [setStage, stage],
  );

  /** Next (or previous) chat that waits for the user, after the one in front. */
  const pickWaiting = useCallback(
    (dir: 1 | -1, from: string | null | undefined): string | null => {
      const list = waiting.filter((p) => p !== from);
      if (!list.length) return null;
      const order = items.filter((p) => list.includes(p));
      const at = from ? items.indexOf(from) : -1;
      const after = dir === 1 ? order.find((p) => items.indexOf(p) > at) ?? order[0] : [...order].reverse().find((p) => items.indexOf(p) < at) ?? order[order.length - 1];
      return after ?? null;
    },
    [items, waiting],
  );

  const nextWaiting = useCallback(
    (dir: 1 | -1) => {
      if (layout === 'stage') {
        const p = pickWaiting(dir, stage);
        if (p) setStage(p);
        else toast('Gerade wartet kein Chat auf dich');
      } else if (layout === 'strip') {
        const p = pickWaiting(dir, wallOpen);
        if (p) setWallOpen(p);
        else if (wallOpen) {
          // Nobody waits: step to the neighbouring tile.
          const i = items.indexOf(wallOpen);
          setWallOpen(items[(i + dir + items.length) % items.length] ?? null);
        } else toast('Gerade wartet kein Chat auf dich');
      } else {
        const p = pickWaiting(dir, selected);
        if (p) setSelected(p);
        else toast('Gerade wartet kein Chat auf dich');
      }
    },
    [layout, pickWaiting, stage, setStage, wallOpen, items, selected],
  );

  useEffect(() => {
    controllers.set(path, { setLayout, nextWaiting, openBroadcast: () => setBroadcast(true), newChat: () => void newChat() });
    return () => void controllers.delete(path);
  }, [path, setLayout, nextWaiting, newChat]);

  // Esc closes what lies on top: compare, the open wall tile, the enlarged tile.
  useEffect(() => {
    if (!active || (!compare && !wallOpen && !max)) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.menu, .overlay, [data-panel-host]')) return;
      if (compare) setCompare(false);
      else if (wallOpen) setWallOpen(null);
      else if (max) setMax(null);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active, compare, wallOpen, max]);

  useEffect(() => {
    if (!dropping) return;
    const off = () => setDropping(false);
    window.addEventListener('dragend', off);
    window.addEventListener('drop', off);
    return () => {
      window.removeEventListener('dragend', off);
      window.removeEventListener('drop', off);
    };
  }, [dropping]);

  if (error) return <div className="view-empty">{error}</div>;
  if (!loaded || !data) return <div className="view-empty">Lädt …</div>;

  const missing = (p: string) => treeLoaded && !index[p];
  const canvas = data.canvas;

  const tile = (p: string, opts: { small?: boolean; onPick?: () => void; big?: boolean } = {}) => (
    <ErrorBoundary key={p} compact title="Diese Kachel konnte nicht angezeigt werden">
    <FocusTile
      path={p}
      canvas={canvas}
      missing={missing(p)}
      active={active && (selected === p || (opts.big ?? false) || items.length === 1)}
      maxed={max === p}
      small={opts.small}
      onPick={opts.onPick}
      onSelect={() => setSelected(p)}
      onRemove={() => remove(p)}
      onToggleMax={() => setMax(max === p ? null : p)}
      onSwap={(from) =>
        change((f) => {
          const a = f.items.indexOf(from);
          const b = f.items.indexOf(p);
          if (a < 0 || b < 0 || a === b) return f;
          const next = [...f.items];
          [next[a], next[b]] = [next[b]!, next[a]!];
          return { ...f, items: next };
        })
      }
    />
    </ErrorBoundary>
  );

  const nextUp = layout === 'stage' ? pickWaiting(1, stage) : null;

  // Paths from the sidebar become members wherever they are dropped (also over a chat, which would attach them).
  const fromSidebar = (e: DragEvent) => {
    const t = e.dataTransfer.types;
    return t.includes(PATH_TYPE) && !t.includes(TILE_TYPE);
  };
  const onDragOverCapture = (e: DragEvent) => {
    if (!fromSidebar(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
  };
  const onDrop = (e: DragEvent) => {
    if (!fromSidebar(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropping(false);
    const many = e.dataTransfer.getData(PATHS_TYPE);
    let paths: string[] = [];
    try {
      paths = many ? (JSON.parse(many) as string[]) : [];
    } catch {}
    if (!paths.length) {
      const one = e.dataTransfer.getData(PATH_TYPE);
      if (one) paths = [one];
    }
    add(paths);
  };

  let body: ReactNode;
  if (items.length === 0) {
    body = (
      <div className="view-empty focus-empty">
        <Columns3 size={20} strokeWidth={1.5} aria-hidden />
        <strong>Dieser Fokus ist leer</strong>
        <span>Ein Fokus zeigt mehrere Chats bildschirmfüllend nebeneinander. Zieh Chats, Notizen oder Karten aus der Seitenleiste hierher.</span>
        <button className="btn" onClick={() => void newChat()}>
          <MessageSquarePlus {...ic} />
          Neuer Chat
        </button>
      </div>
    );
  } else if (max && items.includes(max)) {
    body = <div className="focus-max">{tile(max)}</div>;
  } else if (layout === 'stage') {
    const others = items.filter((p) => p !== stage);
    // Waiting chats first, the rest in their order. Nothing jumps onto the stage by itself.
    const side = [...others.filter((p) => waiting.includes(p)), ...others.filter((p) => !waiting.includes(p))];
    body = (
      <div className="focus-stage">
        <div className="stage-main">{stage && tile(stage, { big: true })}</div>
        {side.length > 0 && (
          <div className={`stage-side${side.length > 4 ? ' is-scroll' : ''}`}>
            {side.map((p) => (
              <div key={p} className="stage-small">
                {tile(p, { small: true, onPick: () => pickStage(p) })}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  } else if (layout === 'strip') {
    body = (
      <Wall
        items={items}
        missing={missing}
        onOpen={setWallOpen}
        open={wallOpen && items.includes(wallOpen) ? wallOpen : null}
        renderOpen={(p) => tile(p, { big: true })}
        onClose={() => setWallOpen(null)}
      />
    );
  } else {
    body = <Tiles items={items} sizes={data.sizes} onSizes={(sizes) => change((f) => ({ ...f, sizes }))} render={(p) => tile(p)} />;
  }

  return (
    <div
      ref={rootRef}
      className="focus-view"
      onDragOverCapture={onDragOverCapture}
      onDropCapture={onDrop}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
    >
      <FocusBar
        path={path}
        layout={layout}
        chats={chats}
        waiting={waiting}
        canvas={canvas}
        nextUp={nextUp}
        onNext={() => nextWaiting(1)}
        broadcast={broadcast}
        setBroadcast={setBroadcast}
        onLayout={setLayout}
        onNewChat={() => void newChat()}
        onCompare={() => setCompare(true)}
      />
      <div className="focus-body">{body}</div>
      {compare && <Compare chats={chats} onClose={() => setCompare(false)} />}
      {dropping && (
        <div className="focus-drop">
          <span>Loslassen, um es in den Fokus zu holen</span>
        </div>
      )}
    </div>
  );
}

// ───────────── top bar ─────────────

function FocusBar(props: {
  path: string;
  layout: Layout;
  chats: string[];
  waiting: string[];
  canvas?: string;
  nextUp: string | null;
  onNext: () => void;
  broadcast: boolean;
  setBroadcast: (on: boolean) => void;
  onLayout: (l: Layout) => void;
  onNewChat: () => void;
  onCompare: () => void;
}) {
  const { path, layout, chats, waiting, nextUp, broadcast, setBroadcast } = props;
  const summary = [chats.length === 1 ? '1 Chat' : `${chats.length} Chats`, waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'wartet' : 'warten'} auf dich` : null]
    .filter(Boolean)
    .join(' · ');
  const LAYOUTS: [Layout, typeof LayoutGrid][] = [
    ['tiles', LayoutGrid],
    ['stage', PanelLeft],
    ['strip', Grid3x3],
  ];
  return (
    <div className="focus-bar">
      <div className="focus-title">
        <span className="focus-name">{displayName(path)}</span>
        {chats.length > 0 && <span className={`focus-sum${waiting.length ? ' needs-you' : ''}`}>{summary}</span>}
      </div>
      <div className="focus-tools">
        {nextUp && (
          <button className="chip accent focus-next" onClick={props.onNext} title={formatShortcut('Mod+ArrowRight').replace('ArrowRight', '→')}>
            Nächster wartet: {displayName(nextUp)} →
          </button>
        )}
        {chats.length > 0 && <Broadcast chats={chats} open={broadcast} setOpen={setBroadcast} />}
        <button className="icon-btn" aria-label="Neuer Chat im Fokus" title="Neuer Chat im Fokus" onClick={props.onNewChat}>
          <Plus size={16} strokeWidth={1.75} />
        </button>
        <div className="segmented focus-layouts" role="group" aria-label="Ansicht">
          {LAYOUTS.map(([l, Icon]) => (
            <button key={l} aria-pressed={layout === l} aria-label={LAYOUT_LABEL[l]} title={LAYOUT_HINT[l]} onClick={() => props.onLayout(l)}>
              <Icon {...ic} />
              <span>{LAYOUT_LABEL[l]}</span>
            </button>
          ))}
        </div>
        <button
          className="icon-btn"
          aria-label="Mehr"
          title="Mehr"
          onClick={(e) =>
            openMenu(e.currentTarget.getBoundingClientRect(), [
              { label: 'Letzte Antworten vergleichen', disabled: chats.length < 2, onSelect: props.onCompare },
              ...(props.canvas ? [{ label: 'Canvas öffnen', onSelect: () => useTabs.getState().open(props.canvas!) }] : []),
            ])
          }
        >
          <Ellipsis size={16} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}

function Broadcast({ chats, open, setOpen }: { chats: string[]; open: boolean; setOpen: (on: boolean) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) ref.current?.focus();
  }, [open]);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      const r = await useChats.getState().broadcast(chats, t);
      setText('');
      setOpen(false);
      const n = r.sent.length + r.queued.length;
      toast(`An ${n === 1 ? '1 Chat' : `${n} Chats`} gesendet${r.queued.length ? ` (${r.queued.length} eingereiht)` : ''}`);
    } catch (err) {
      toast(`Senden ging nicht: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <button className="btn ghost sm focus-bc-open" onClick={() => setOpen(true)}>
        <Send {...ic} />
        An alle senden
      </button>
    );
  return (
    <div className="focus-bc">
      <textarea
        ref={ref}
        className="input"
        rows={1}
        aria-label="An alle senden"
        placeholder={`An alle ${chats.length} Chats …`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => !text.trim() && setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.stopPropagation(), setOpen(false));
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send());
        }}
      />
      <button className="icon-btn" aria-label="Senden" title="Senden (Enter)" disabled={!text.trim() || busy} onMouseDown={(e) => e.preventDefault()} onClick={() => void send()}>
        <Send {...ic} />
      </button>
    </div>
  );
}

// ───────────── tile ─────────────

function FocusTile(props: {
  path: string;
  canvas?: string;
  missing: boolean;
  active: boolean;
  maxed: boolean;
  small?: boolean;
  onPick?: () => void;
  onSelect: () => void;
  onRemove: () => void;
  onToggleMax: () => void;
  onSwap: (from: string) => void;
}) {
  const { path, canvas, missing, small } = props;
  const status = useStatus(path);
  const [over, setOver] = useState(false);
  const chat = isChat(path);
  const menu = (at: DOMRect) =>
    openMenu(at, [
      ...getEntryActions(path, 'focus'),
      ...(getEntryActions(path, 'focus').length ? (['sep'] as const) : []),
      { label: props.maxed ? 'Wieder verkleinern' : 'Groß zeigen', hint: 'Doppelklick', onSelect: props.onToggleMax },
      ...(canvas ? [{ label: 'Auf der Canvas zeigen', onSelect: () => request('reveal', { path, canvas }) }] : []),
      { label: 'Aus dem Fokus nehmen', onSelect: props.onRemove },
    ]);
  return (
    <section
      className={['focus-tile', small && 'is-small', status === 'waiting' && 'is-waiting', status === 'working' && 'is-working', over && 'is-dropover', props.active && 'is-active']
        .filter(Boolean)
        .join(' ')}
      data-path={path}
      onPointerDownCapture={props.onSelect}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(TILE_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(TILE_TYPE);
        if (!from) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        props.onSwap(from);
      }}
    >
      <header
        className="ft-head"
        draggable={!small}
        onDragStart={(e) => {
          e.dataTransfer.setData(TILE_TYPE, path);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDoubleClick={(e) => !(e.target as Element).closest('button') && !small && props.onToggleMax()}
        onClick={() => small && props.onPick?.()}
        onContextMenu={(e) => {
          e.preventDefault();
          menu(new DOMRect(e.clientX, e.clientY - 4, 0, 0));
        }}
      >
        <KindIcon kind={kindOfPath(path)} size={14} />
        <span className="ft-name" title={path}>
          {displayName(path)}
        </span>
        {chat && <span className="dot" data-status={status} role="img" aria-label={STATUS_LABEL[status]} title={STATUS_LABEL[status]} />}
        <span className="ft-spacer" />
        {!small && (
          <>
            <button className="icon-btn sm ft-hover" aria-label="Mehr" title="Mehr" onClick={(e) => menu(e.currentTarget.getBoundingClientRect())}>
              <Ellipsis {...ic} />
            </button>
            <button className="icon-btn sm ft-hover" aria-label="Aus dem Fokus nehmen" title="Aus dem Fokus nehmen" onClick={props.onRemove}>
              <X {...ic} />
            </button>
          </>
        )}
      </header>
      <div className="ft-body">
        {missing ? (
          <div className="view-empty">
            <FileX size={18} strokeWidth={1.75} aria-hidden />
            <strong>Diese Datei gibt es nicht mehr</strong>
            <button className="btn sm" onClick={props.onRemove}>
              Aus dem Fokus nehmen
            </button>
          </div>
        ) : (
          <EntryView path={path} mode="focus" active={props.active && !small} />
        )}
        {small && <button className="ft-pick" aria-label={`${displayName(path)} auf die Bühne`} onClick={props.onPick} />}
      </div>
    </section>
  );
}

// ───────────── tiles ─────────────

function Tiles({ items, sizes, onSizes, render }: { items: string[]; sizes?: number[]; onSizes: (s: number[]) => void; render: (p: string) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 1200, h: 800 });
  const [live, setLive] = useState<Grid | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const read = () => setBox({ w: el.clientWidth || 1200, h: el.clientHeight || 800 });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const counts = rowCounts(items.length, box.w, box.h);
  const key = counts.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const grid0 = useMemo(() => parseSizes(sizes, counts), [sizes, key]);
  const grid = live ?? grid0;

  const drag = useRef<{ kind: 'row' | 'col'; r: number; c: number; p0: number; pa: number; pb: number; fa: number; fb: number; base: Grid } | null>(null);
  const start = (e: RPointerEvent<HTMLDivElement>, kind: 'row' | 'col', r: number, c = 0) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const prev = el.previousElementSibling as HTMLElement;
    const next = el.nextElementSibling as HTMLElement;
    const ra = prev.getBoundingClientRect();
    const rb = next.getBoundingClientRect();
    const horiz = kind === 'col';
    const fa = kind === 'row' ? grid.rows[r]! : grid.cols[r]![c]!;
    const fb = kind === 'row' ? grid.rows[r + 1]! : grid.cols[r]![c + 1]!;
    drag.current = { kind, r, c, p0: horiz ? e.clientX : e.clientY, pa: horiz ? ra.width : ra.height, pb: horiz ? rb.width : rb.height, fa, fb, base: grid };
    el.setPointerCapture(e.pointerId);
    ref.current?.classList.add('is-resizing');
    e.preventDefault();
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const delta = (d.kind === 'col' ? e.clientX : e.clientY) - d.p0;
    const total = d.pa + d.pb;
    const MIN = 140;
    const na = Math.min(total - MIN, Math.max(MIN, d.pa + delta));
    const fa = ((d.fa + d.fb) * na) / total;
    const fb = d.fa + d.fb - fa;
    const g: Grid = { rows: [...d.base.rows], cols: d.base.cols.map((c) => [...c]) };
    if (d.kind === 'row') (g.rows[d.r] = fa), (g.rows[d.r + 1] = fb);
    else (g.cols[d.r]![d.c] = fa), (g.cols[d.r]![d.c + 1] = fb);
    setLive(g);
  };
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    ref.current?.classList.remove('is-resizing');
    if (live) onSizes(flattenSizes(live));
    setLive(null);
  };
  useEscapeCancel(live !== null, () => {
    drag.current = null;
    ref.current?.classList.remove('is-resizing');
    setLive(null);
  });
  const even = (kind: 'row' | 'col', r: number) => {
    const g: Grid = { rows: [...grid.rows], cols: grid.cols.map((c) => [...c]) };
    if (kind === 'row') g.rows = g.rows.map(() => 1);
    else g.cols[r] = g.cols[r]!.map(() => 1);
    onSizes(flattenSizes(g));
  };
  const gutter = (kind: 'row' | 'col', r: number, c = 0) => (
    <div
      className={`ft-gutter is-${kind}`}
      role="separator"
      aria-orientation={kind === 'row' ? 'horizontal' : 'vertical'}
      title="Ziehen ändert die Größe · Doppelklick gleicht aus"
      onPointerDown={(e) => start(e, kind, r, c)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => even(kind, r)}
    />
  );

  let k = 0;
  const rows = counts.map((n) => {
    const row = items.slice(k, k + n);
    k += n;
    return row;
  });
  return (
    <div className="focus-tiles" ref={ref}>
      {rows.map((row, r) => (
        <Fragment key={r}>
          {r > 0 && gutter('row', r - 1)}
          <div className="ft-row" style={{ flex: `${grid.rows[r] ?? 1} 1 0` }}>
            {row.map((p, c) => (
              <Fragment key={p}>
                {c > 0 && gutter('col', r, c - 1)}
                <div className="ft-cell" style={{ flex: `${grid.cols[r]?.[c] ?? 1} 1 0` }}>
                  {render(p)}
                </div>
              </Fragment>
            ))}
          </div>
        </Fragment>
      ))}
    </div>
  );
}

// ───────────── wall ─────────────

function Wall({
  items,
  missing,
  open,
  onOpen,
  onClose,
  renderOpen,
}: {
  items: string[];
  missing: (p: string) => boolean;
  open: string | null;
  onOpen: (p: string) => void;
  onClose: () => void;
  renderOpen: (p: string) => ReactNode;
}) {
  return (
    <div className="focus-wall">
      <div className="wall-grid">
        {items.map((p) => (
          <WallTile key={p} path={p} missing={missing(p)} dim={!!open && open !== p} onOpen={() => onOpen(p)} />
        ))}
      </div>
      {open && (
        <WallOpen onClose={onClose}>
          <div className="wall-panel">{renderOpen(open)}</div>
        </WallOpen>
      )}
    </div>
  );
}

/** The opened wall tile; fades in when the pointer opened it, appears at once from the keyboard (Strg+→). */
function WallOpen({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const enter = usePointerEntry();
  return (
    <div className="wall-open" data-enter={enter} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      {children}
    </div>
  );
}

function WallTile({ path, missing, dim, onOpen }: { path: string; missing: boolean; dim: boolean; onOpen: () => void }) {
  const status = useStatus(path);
  const chat = isChat(path);
  const act = useChats((s) => (chat ? s.activity.find((a) => a.path === path) : undefined));
  const loaded = useChats((s) => s.byPath[path]?.chat);
  const ref = useRef<HTMLButtonElement>(null);

  // Load only tiles that come into view, and only once.
  useEffect(() => {
    if (!chat || loaded) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        void useChats.getState().load(path);
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [chat, loaded, path]);

  let line: string | null = null;
  if (missing) line = 'Diese Datei gibt es nicht mehr';
  else if (chat) {
    const pending = loaded?.pending?.[0];
    line =
      (status === 'waiting' && (requestLine(act) ?? (pending ? requestLine({ request: pending } as never) : null))) ||
      (status === 'working' && act?.line) ||
      (lastAnswer(loaded?.messages) ? plain(lastAnswer(loaded?.messages)!.text) : null) ||
      act?.line ||
      (loaded && loaded.messages.length === 0 ? 'Noch keine Nachricht' : null);
  } else line = kindOfPath(path) === 'note' ? 'Notiz' : kindOfPath(path) === 'card' ? 'Karte' : null;

  return (
    <button
      ref={ref}
      className={['wall-tile', status === 'waiting' && 'is-waiting', status === 'working' && 'is-working', dim && 'is-dim', missing && 'is-missing'].filter(Boolean).join(' ')}
      data-path={path}
      onClick={onOpen}
    >
      <span className="wall-head">
        <KindIcon kind={kindOfPath(path)} size={13} />
        <span className="wall-name">{displayName(path)}</span>
        {chat && <span className="dot" data-status={status} role="img" aria-label={STATUS_LABEL[status]} />}
      </span>
      <span className="wall-line">{line ?? ' '}</span>
    </button>
  );
}
