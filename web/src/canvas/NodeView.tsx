import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { ExternalLink, Ellipsis, FileX, Type, X } from 'lucide-react';
import type { CanvasFile, CanvasGroupNode, CanvasNode, CanvasSide } from '@shared/types';
import { EntryView } from '../views/registry';
import { useVault, useFileJson } from '../store/vault';
import { useChats } from '../store/chats';
import { useTabs } from '../store/tabs';
import { displayName, kindOfPath } from '../lib/paths';
import { KindIcon } from '../app/KindIcon';
import { useBoard, type ResizeDir } from './context';
import { useGroupBar } from './api';
import { groupMembers, rectOf, bounds } from './geometry';
import { hostOf, nodeLabel, removeFromCanvas } from './ops';
import { embeddable, fromThisComputer, openExternal, safeHttpUrl } from '../lib/urls';
import { isValidNode } from './doc';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { Markdown } from '../views/chat/markdown';
import { countRender } from '../lib/devRenders';

const SIDES: CanvasSide[] = ['top', 'right', 'bottom', 'left'];
const DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/** Kinds whose body can be dragged (nothing inside takes pointer input until the node is the only one selected). */
const BODY_DRAG = new Set(['image', 'card', 'web', 'canvas', 'link', 'other']);

export const colorVar = (c?: string) => (!c ? undefined : /^[1-6]$/.test(c) ? `var(--c${c})` : /^#[0-9a-f]{3,8}$/i.test(c) ? c : undefined);

export function useChatStatus(path: string | null) {
  return useChats((s) => (path ? (s.byPath[path]?.status ?? s.activity.find((a) => a.path === path)?.status ?? 'idle') : 'idle'));
}

/** A non-group node. */
export const NodeView = memo(function NodeView({ id }: { id: string }) {
  countRender('NodeView');
  const board = useBoard();
  const { canvas } = board;
  const node = useStore(canvas.store, (s) => s.index[id]);
  const over = useStore(canvas.store, (s) => s.overrides[id]);
  const selected = useStore(canvas.store, (s) => s.selection.includes(id));
  const solo = useStore(canvas.store, (s) => s.selection.length === 1 && s.selection[0] === id);
  const front = useStore(canvas.store, (s) => s.front[id] ?? 0);
  const renaming = useStore(canvas.store, (s) => s.renaming === id);
  const connectTarget = useStore(canvas.store, (s) => s.temp.connect?.target === id);
  // What this chat does in its flow (the frame keeps the roles by node id): shown next to the name.
  const role = useStore(canvas.store, (s) => {
    for (const n of s.doc?.nodes ?? []) if (n.type === 'group' && n.flow?.jobs?.[id]) return n.flow.jobs[id];
    return undefined;
  });
  const file = node?.type === 'file' ? node.file : null;
  // Link nodes: only http(s), and never the app's own origin (the frame has allow-same-origin).
  const linkUrl = node?.type === 'link' ? safeHttpUrl(node.url) : null;
  const linkFramed = !!linkUrl && embeddable(linkUrl);
  const kind = file ? kindOfPath(file) : node?.type ?? 'text';
  const status = useChatStatus(kind === 'chat' ? file : null);
  const treeLoaded = useVault((s) => s.tree !== null);
  const exists = useVault((s) => (file ? !!s.index[file] : true));
  const [editing, setEditing] = useState(false);
  if (!node || node.type === 'group') return null;
  const r = over ?? node;
  const missing = file !== null && treeLoaded && !exists;
  const overlayHead = kind === 'image' || node.type === 'link';
  const zoom = Math.min(2, Math.max(0.5, node.zoom ?? 1));
  const style: CSSProperties = {
    transform: `translate(${r.x}px, ${r.y}px)`,
    width: r.width,
    height: r.height,
    zIndex: 10 + front + (selected ? 100000 : 0),
    ['--node-color' as string]: colorVar(node.color),
  };
  const drag = BODY_DRAG.has(kind) && !(solo && (kind === 'card' || kind === 'web' || node.type === 'link' || kind === 'canvas'));

  return (
    <div
      className={[
        'canvas-node',
        `kind-${kind}`,
        selected && 'is-selected',
        solo && 'is-solo',
        node.color && 'has-color',
        overlayHead && 'overlay-head',
        status === 'waiting' && 'is-waiting',
        status === 'working' && 'is-working',
        connectTarget && 'is-target',
        missing && 'is-missing',
      ]
        .filter(Boolean)
        .join(' ')}
      data-id={id}
      style={style}
      tabIndex={0}
      role="group"
      aria-label={nodeLabel(node)}
      onFocus={(e) => {
        // Keyboard focus (Tab) selects; a mouse press selects through pressNode.
        if (e.target !== e.currentTarget || !e.currentTarget.matches(':focus-visible')) return;
        if (!canvas.state.selection.includes(id)) canvas.select([id]);
        canvas.controller?.ensureVisible(id);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          e.preventDefault();
          board.nodeMenu(e.currentTarget.getBoundingClientRect(), id);
          return;
        }
        if (e.key === 'F2' && file) {
          e.preventDefault();
          canvas.store.setState({ renaming: id });
          return;
        }
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (file) board.openFile(file);
        else if (node.type === 'text') setEditing(true);
      }}
    >
      <ErrorBoundary key={file ?? id} compact title="Dieses Element konnte nicht angezeigt werden">
      <header
        className="cn-head"
        onPointerDown={(e) => board.pressNode(e, id, true)}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest('button, input, .cn-name')) return;
          if (file) board.openFile(file);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          board.nodeMenu(e, id);
        }}
      >
        {node.type === 'text' ? <Type size={14} strokeWidth={1.75} aria-hidden className="kind-icon" /> : null}
        {node.type === 'link' ? <KindIcon kind="web" size={14} /> : null}
        {file ? <KindIcon kind={kindOfPath(file)} size={14} /> : null}
        {renaming && file ? (
          <InlineRename
            value={displayName(file)}
            onDone={(v) => {
              canvas.store.setState({ renaming: null });
              if (v && v !== displayName(file)) void useVault.getState().rename(file, v).catch(() => undefined);
            }}
          />
        ) : (
          <span
            className="cn-name"
            title={file ?? (node.type === 'link' ? node.url : undefined)}
            onDoubleClick={() => file && !missing && canvas.store.setState({ renaming: id })}
          >
            {node.type === 'link' ? hostOf(node.url) : node.type === 'text' ? 'Text' : file ? displayName(file) : String(node.type)}
          </span>
        )}
        {kind === 'chat' && <span className="dot" data-status={status} role="img" aria-label={STATUS_LABEL[status]} />}
        {kind === 'chat' && role && !renaming ? (
          <span className="cn-role" title={`Rolle im Flow: ${role}`}>
            {role}
          </span>
        ) : null}
        <span className="cn-spacer" />
        {node.type === 'link' && (
          <button tabIndex={-1} className="icon-btn sm" aria-label="Im Browser öffnen" title="Im Browser öffnen" onClick={() => openExternal(node.url)} disabled={!linkUrl}>
            <ExternalLink size={14} strokeWidth={1.75} />
          </button>
        )}
        <button tabIndex={-1} className="icon-btn sm cn-hover" aria-label="Mehr" title="Mehr" onClick={(e) => board.nodeMenu(e.currentTarget.getBoundingClientRect(), id)}>
          <Ellipsis size={14} strokeWidth={1.75} />
        </button>
        <button tabIndex={-1} className="icon-btn sm cn-hover" aria-label="Vom Canvas nehmen" title="Vom Canvas nehmen" onClick={() => removeFromCanvas(canvas, [id])}>
          <X size={14} strokeWidth={1.75} />
        </button>
      </header>
      <div
        className="cn-body"
        onPointerDown={(e) => board.pressNode(e, id, drag)}
        onDoubleClick={() => {
          if (kind === 'image' && file) board.openFile(file);
          else if (node.type === 'text' && !editing) setEditing(true);
        }}
      >
        <div className="cn-zoom" style={zoom === 1 ? undefined : { transform: `scale(${zoom})`, width: `${100 / zoom}%`, height: `${100 / zoom}%` }}>
          {missing ? (
            <div className="view-empty cn-missing">
              <FileX size={18} strokeWidth={1.75} aria-hidden />
              <strong>Diese Datei gibt es nicht mehr</strong>
              <button className="btn sm" onClick={() => removeFromCanvas(canvas, [id])}>
                Vom Canvas nehmen
              </button>
            </div>
          ) : node.type === 'text' ? (
            editing ? (
              <textarea
                className="cn-text"
                aria-label="Text"
                autoFocus
                value={node.text}
                placeholder="Schreib etwas …"
                onChange={(e) => canvas.updateNode(id, { text: e.target.value }, { coalesce: `text:${id}` })}
                onBlur={() => setEditing(false)}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  e.preventDefault();
                  e.stopPropagation();
                  setEditing(false);
                  (e.currentTarget.closest('.canvas-node') as HTMLElement | null)?.focus({ preventScroll: true });
                }}
              />
            ) : (
              <div className="cn-text cn-text-md" title="Doppelklick oder Enter bearbeitet">
                {node.text.trim() ? <Markdown text={node.text} /> : <span className="cn-text-empty">Schreib etwas …</span>}
              </div>
            )
          ) : node.type === 'link' ? (
            linkFramed ? (
              // A new address gets a new frame, so `credentialless` is in place before it loads.
              <iframe
                key={linkUrl}
                className="cn-frame"
                src={linkUrl!}
                title={node.url}
                sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
                referrerPolicy="no-referrer"
                {...(fromThisComputer(linkUrl!) ? { credentialless: true } : {})}
              />
            ) : (
              <div className="view-empty cn-missing">
                <span>Diese Adresse wird nicht geladen</span>
              </div>
            )
          ) : !file ? (
            <div className="view-empty cn-missing">
              <strong>Unbekanntes Element</strong>
              <span>Typ „{String(node.type)}“ bleibt in der Datei erhalten</span>
            </div>
          ) : (
            <EntryView key={file!} path={file!} mode="canvas" active={selected} />
          )}
        </div>
      </div>
      </ErrorBoundary>
      <span className="cn-stripe" aria-hidden />
      {DIRS.map((d) => (
        <span key={d} className={`rz rz-${d}`} onPointerDown={(e) => board.startResize(e, id, d)} aria-hidden />
      ))}
      {SIDES.map((s) => (
        <span key={s} className={`cn-port port-${s}`} onPointerDown={(e) => board.startConnect(e, id, s)} title="Pfeil ziehen" aria-hidden />
      ))}
    </div>
  );
});

const STATUS_LABEL: Record<string, string> = {
  idle: 'bereit',
  working: 'arbeitet',
  waiting: 'wartet auf dich',
  done: 'fertig',
  error: 'Fehler',
  stopped: 'gestoppt',
};

/** A frame: dashed outline, name bar above it, resize handles. */
export const GroupView = memo(function GroupView({ id }: { id: string }) {
  const board = useBoard();
  const { canvas } = board;
  const node = useStore(canvas.store, (s) => s.index[id]) as CanvasGroupNode | undefined;
  const over = useStore(canvas.store, (s) => s.overrides[id]);
  const selected = useStore(canvas.store, (s) => s.selection.includes(id));
  const drop = useStore(canvas.store, (s) => s.temp.dropGroup === id);
  const renaming = useStore(canvas.store, (s) => s.renaming === id);
  const zoom = useStore(canvas.store, (s) => s.view.zoom);
  if (!node) return null;
  const r = over ?? node;
  const barScale = zoom < 0.7 ? Math.min(3, 0.7 / zoom) : 1;
  return (
    <div
      className={['canvas-group', selected && 'is-selected', drop && 'is-drop', node.flow && 'is-flow', node.color && 'has-color'].filter(Boolean).join(' ')}
      data-id={id}
      style={{
        transform: `translate(${r.x}px, ${r.y}px)`,
        width: r.width,
        height: r.height,
        ['--node-color' as string]: colorVar(node.color),
      }}
    >
      <div
        className="canvas-group-bar"
        style={barScale !== 1 ? { transform: `scale(${barScale})` } : undefined}
        onPointerDown={(e) => board.pressNode(e, id, true)}
        onContextMenu={(e) => {
          e.preventDefault();
          board.nodeMenu(e, id);
        }}
        tabIndex={0}
        role="group"
        aria-label={`Rahmen ${node.label || ''}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target === e.currentTarget) canvas.select([id]);
        }}
      >
        {renaming ? (
          <InlineRename
            value={node.label ?? ''}
            onDone={(v) => {
              canvas.store.setState({ renaming: null });
              if (v !== null && v !== (node.label ?? '')) canvas.updateNode(id, { label: v } as Partial<CanvasNode>);
            }}
          />
        ) : (
          <span className="cg-name" onDoubleClick={() => canvas.store.setState({ renaming: id })}>
            {node.label || (node.flow ? 'Flow' : 'Rahmen')}
          </span>
        )}
        {node.flow ? <FlowBarSlot group={node} /> : null}
        <button tabIndex={-1} className="icon-btn sm cg-more" aria-label="Rahmen-Menü" title="Mehr" onClick={(e) => board.nodeMenu(e.currentTarget.getBoundingClientRect(), id)}>
          <Ellipsis size={14} strokeWidth={1.75} />
        </button>
      </div>
      {DIRS.map((d) => (
        <span key={d} className={`rz rz-${d}`} onPointerDown={(e) => board.startResize(e, id, d)} aria-hidden />
      ))}
    </div>
  );
});

function FlowBarSlot({ group }: { group: CanvasGroupNode }) {
  const Bar = useGroupBar();
  const board = useBoard();
  const doc = useStore(board.canvas.store, (s) => s.doc);
  if (!Bar || !doc) return <span className="cg-flow-slot" />;
  const ids = new Set(groupMembers({ ...rectOf(group), id: group.id }, doc.nodes.map((n) => ({ ...rectOf(n), id: n.id }))));
  const nodes = doc.nodes.filter((n) => ids.has(n.id));
  const edges = doc.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode));
  return (
    <span className="cg-flow-slot" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Bar canvas={board.path} group={group} nodes={nodes} edges={edges} update={(patch) => board.canvas.updateNode(group.id, patch as Partial<CanvasNode>)} />
    </span>
  );
}

export function InlineRename({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (val: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(val === null ? null : val.trim());
  };
  return (
    <input
      ref={ref}
      className="cn-rename"
      aria-label="Name"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(v);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(v)}
    />
  );
}

/** A .canvas shown inside another canvas: a small live map with one block per node. */
export function CanvasCard({ path }: { path: string }) {
  const { data } = useFileJson<CanvasFile>(path);
  const nodes = useMemo(() => (Array.isArray(data?.nodes) ? data.nodes.filter(isValidNode) : []), [data]);
  const b = bounds(nodes.map(rectOf));
  let body: ReactNode = <div className="view-empty">Leere Canvas</div>;
  if (b && nodes.length) {
    const pad = 40;
    body = (
      <svg className="canvas-card-map" viewBox={`${b.x - pad} ${b.y - pad} ${b.width + pad * 2} ${b.height + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
        {nodes.map((n) =>
          n.type === 'group' ? (
            <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} rx={12} className="ccm-group" vectorEffect="non-scaling-stroke" />
          ) : (
            <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} rx={14} className={`ccm-node ccm-${n.type === 'file' ? kindOfPath(n.file) : n.type}`} style={{ fill: colorVar(n.color) }} />
          ),
        )}
      </svg>
    );
  }
  return (
    <div className="canvas-card">
      {body}
      <button className="btn sm canvas-card-open" onClick={() => useTabs.getState().open(path)}>
        Öffnen
      </button>
    </div>
  );
}
