import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { Pause, Play, Square, X } from 'lucide-react';
import type { CanvasGroupNode, CanvasNode, FlowLogEntry } from '@shared/types';
import { ApiError, api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { useChats } from '../../store/chats';
import { getCanvasStore, type GroupBarProps } from '../api';
import { scheduleLabel, setFlow } from './dialogs';
import { useFlowUi } from './menus';
import { refreshFlow, reportError, retainFlow, startChats, useFlow, useFlowAsk, type WaitingItem } from './state';
import { reverseOf, roundsOf } from './connect';

const ic = { size: 14, strokeWidth: 1.75 } as const;

/** Stops React events from bubbling (through the portal) into the canvas board, which would treat them as canvas gestures. */
function Shield({ className, style, children, onKeyDown }: { className: string; style?: CSSProperties; children: ReactNode; onKeyDown?: (e: React.KeyboardEvent) => void }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div
      className={className}
      style={style}
      onPointerDown={stop}
      onMouseDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onCopy={stop}
      onCut={stop}
      onPaste={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        onKeyDown?.(e);
      }}
    >
      {children}
    </div>
  );
}

/** Screen rect of an element, kept current while the canvas pans or zooms. */
function useAnchor(ref: RefObject<HTMLElement | null>, canvas: string, on: boolean): DOMRect | null {
  const view = useStore(getCanvasStore(canvas).store, (s) => s.view);
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    const read = () => ref.current && setRect(ref.current.getBoundingClientRect());
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [on, view, ref]);
  return on ? rect : null;
}

/** Left edge of a popover of `width` under its anchor, kept inside the window (a phone is narrower than the popover's anchor allows). */
const popLeft = (anchor: DOMRect, width: number) => Math.max(8, Math.min(anchor.left, window.innerWidth - Math.min(width, window.innerWidth - 16) - 8));

/** Closes on a press outside `refs` and on Esc. */
function useDismiss(on: boolean, refs: RefObject<HTMLElement | null>[], close: () => void) {
  useEffect(() => {
    if (!on) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if ((t as Element).closest?.('.menu, .overlay, .toasts')) return;
      if (!refs.some((r) => r.current?.contains(t))) close();
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
}

export function relTime(at: number, now = Date.now()): string {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} min`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} h`;
  return `am ${new Date(at).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}`;
}

const chatsOf = (nodes: CanvasNode[]) => nodes.filter((n): n is Extract<CanvasNode, { type: 'file' }> => n.type === 'file' && n.file.endsWith('.chat'));

// ───────────── name bar ─────────────

export function FlowBar({ canvas, group, nodes, edges }: GroupBarProps) {
  const live = useFlow(canvas, group.id);
  useEffect(() => retainFlow(canvas, group.id), [canvas, group.id]);
  const chatPaths = useMemo(() => chatsOf(nodes).map((n) => n.file), [nodes]);
  // The working chats, as one string so the selector stays stable.
  const workingKey = useChats((s) => chatPaths.filter((p) => (s.byPath[p]?.status ?? s.activity.find((a) => a.path === p)?.status) === 'working').join('\n'));
  const workingChats = workingKey ? workingKey.split('\n') : [];
  const working = workingChats.length;
  const [open, setOpen] = useState<'start' | 'waiting' | null>(null);
  const logOpen = useFlowUi((s) => s.log?.canvas === canvas && s.log.groupId === group.id);
  const barRef = useRef<HTMLSpanElement>(null);
  const stateRef = useRef<HTMLButtonElement>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (live.state !== 'done') return;
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [live.state]);

  // Asked from elsewhere (a start tile) to open the start field.
  const startWanted = useFlowUi((s) => s.start?.canvas === canvas && s.start.groupId === group.id);
  useEffect(() => {
    if (!startWanted) return;
    useFlowUi.setState({ start: null });
    setOpen('start');
  }, [startWanted]);

  // Asked from "Braucht dich" to show what waits.
  const askWanted = useFlowAsk((s) => s.want?.canvas === canvas && s.want.groupId === group.id);
  useEffect(() => {
    if (!askWanted || !live.waiting.length) return;
    useFlowAsk.setState({ want: null });
    setOpen('waiting');
  }, [askWanted, live.waiting.length]);

  // Nothing waits any more: the popover has nothing to show.
  useEffect(() => {
    if (open === 'waiting' && live.waiting.length === 0) setOpen(null);
  }, [open, live.waiting.length]);

  const paused = live.paused || live.state === 'paused';
  const waiting = live.waiting.length;
  let status: { dot: string; text: string };
  if (waiting) status = { dot: 'waiting', text: `wartet auf dich (${waiting})` };
  else if (paused) status = { dot: 'idle', text: 'pausiert' };
  else if (working === 1) status = { dot: 'working', text: `${displayName(workingChats[0]!)} arbeitet${roundText(live, nodes, edges, workingChats[0]!)}` };
  else if (working) status = { dot: 'working', text: `${working} arbeiten` };
  else if (live.state === 'running') status = { dot: 'working', text: 'läuft' };
  else if (live.state === 'done' && live.doneAt) status = { dot: 'done', text: `fertig · ${relTime(live.doneAt)}` };
  else status = { dot: 'idle', text: 'bereit' };
  const sched = scheduleLabel(group.flow?.schedule);
  const inRun = !!waiting || paused || !!working || live.state === 'running' || live.state === 'waiting';

  const call = (p: Promise<unknown>, what: string) =>
    void p.then(() => refreshFlow(canvas, group.id)).catch((err) => reportError(err, what));

  return (
    <span ref={barRef} className={`flow-bar${open ? ' is-open' : ''}`}>
      <button
        ref={stateRef}
        className={`flow-state${waiting ? ' needs-you' : ''}`}
        data-state={status.dot}
        title={sched ? `Zeitplan: ${sched}` : undefined}
        aria-haspopup={waiting ? 'dialog' : undefined}
        aria-expanded={open === 'waiting'}
        onClick={() => waiting && setOpen(open === 'waiting' ? null : 'waiting')}
        tabIndex={waiting ? 0 : -1}
      >
        <span className="dot" data-status={status.dot} />
        <span>{status.text}</span>
      </button>
      {inRun ? (
        <span className="flow-actions">
          <button
            className="icon-btn sm"
            aria-label={paused ? 'Weiter' : 'Pausieren'}
            title={paused ? 'Weiter' : 'Pausieren'}
            aria-pressed={paused}
            onClick={() => call(api.flows.pause(canvas, group.id, !paused), paused ? 'Weiter ging nicht' : 'Pausieren ging nicht')}
          >
            {paused ? <Play {...ic} /> : <Pause {...ic} />}
          </button>
          <button className="icon-btn sm" aria-label="Stoppen" title="Stoppen" onClick={() => call(api.flows.stop(canvas, group.id), 'Stoppen ging nicht')}>
            <Square {...ic} />
          </button>
        </span>
      ) : (
        <button className="flow-start" aria-label="Flow starten" aria-expanded={open === 'start'} onClick={() => setOpen(open === 'start' ? null : 'start')}>
          <Play {...ic} />
          <span>Starten</span>
        </button>
      )}
      {open === 'start' && <StartField canvas={canvas} group={group} nodes={nodes} edges={edges} anchor={barRef} close={() => setOpen(null)} />}
      {open === 'waiting' && <WaitingPopover canvas={canvas} group={group} items={live.waiting} anchor={stateRef} close={() => setOpen(null)} />}
      {logOpen && <LogPanel canvas={canvas} group={group} tick={live.tick} />}
    </span>
  );
}

/** " · Runde 2 von 3" for a chat that works on what a pair's arrow just brought; empty where that cannot be told. */
function roundText(live: { hops?: Record<string, number>; lastEdge?: string }, nodes: CanvasNode[], edges: GroupBarProps['edges'], chat: string): string {
  const edge = edges.find((e) => e.id === live.lastEdge);
  const isChat = (id: string) => chatsOf(nodes).some((n) => n.id === id);
  const reverse = edge && reverseOf(edges, edge, isChat);
  if (!edge || !reverse || chatsOf(nodes).find((n) => n.id === edge.toNode)?.file !== chat) return '';
  const here = live.hops?.[edge.id] ?? 0;
  const round = here > (live.hops?.[reverse.id] ?? 0) ? here : here + 1;
  const of = roundsOf(edge, reverse);
  return of ? ` · Runde ${Math.min(round, of)} von ${of}` : ` · Runde ${round}`;
}

// ───────────── start ─────────────

function StartField({ canvas, group, nodes, edges, anchor, close }: Omit<GroupBarProps, 'update'> & { anchor: RefObject<HTMLElement | null>; close: () => void }) {
  const rect = useAnchor(anchor, canvas, true);
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const perLine = !!group.flow?.oneTaskPerLine;
  const starts = startChats(nodes, edges, group.flow?.start).map((n) => (n.type === 'file' ? displayName(n.file) : ''));
  useDismiss(true, [ref, anchor], close);

  const start = async (restart = false) => {
    setBusy(true);
    try {
      await api.flows.start(canvas, group.id, text, restart);
      refreshFlow(canvas, group.id);
      close();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setConflict(true);
      else reportError(err, 'Start ging nicht');
    } finally {
      setBusy(false);
    }
  };

  if (!rect) return null;
  return createPortal(
    <Shield
      className="flow-pop flow-startfield"
      style={{ left: popLeft(rect, 380), top: rect.bottom + 6 }}
      onKeyDown={(e) => e.key === 'Escape' && close()}
    >
      <div ref={ref}>
        <label className="flow-pop-title" htmlFor={`flow-start-${group.id}`}>
          Womit soll der Flow starten?
        </label>
        <p className="flow-pop-hint">Ein Flow reicht Antworten entlang der Pfeile von Chat zu Chat weiter. Gib hier die Aufgabe.</p>
        <textarea
          id={`flow-start-${group.id}`}
          className="input"
          rows={3}
          value={text}
          disabled={conflict}
          autoFocus
          placeholder={perLine ? 'Eine Aufgabe je Zeile' : 'Leer lassen: jeder Start-Chat beginnt mit seiner Rolle'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!busy) void start();
            }
          }}
        />
        {conflict ? (
          <div className="flow-conflict" role="alert">
            <span>Ein Lauf ist noch unterwegs.</span>
            <span className="grow" />
            <button className="btn ghost sm" onClick={close}>
              Abbrechen
            </button>
            <button className="btn primary sm" disabled={busy} onClick={() => void start(true)}>
              Stoppen und neu starten
            </button>
          </div>
        ) : (
          <div className="flow-startrow">
            <button
              className="switch"
              role="switch"
              aria-checked={perLine}
              aria-label="Eine Aufgabe je Zeile"
              onClick={() => setFlow(canvas, group.id, { oneTaskPerLine: !perLine || undefined })}
            />
            <span className="flow-switch-label">Eine Aufgabe je Zeile</span>
            <span className="grow" />
            <span className="flow-goes" title={starts.join(', ')}>
              {starts.length ? `geht an: ${starts.join(', ')}` : 'kein Start-Chat im Rahmen'}
            </span>
          </div>
        )}
      </div>
    </Shield>,
    document.body,
  );
}

// ───────────── waiting ─────────────

const KIND_LABEL: Record<WaitingItem['kind'], string> = {
  'ask-first': 'Freigabe',
  'no-route': 'Unklare Antwort',
  limit: 'Grenze erreicht',
  failed: 'Fehlgeschlagen',
  incomplete: 'Unvollständig',
};
/** What the usual words mean, for the buttons of an unclear answer. */
const WORD_MEANING: Record<string, string> = { PASS: 'Als bestanden weiter', FAIL: 'Als nicht bestanden zurück' };
const passFirst = (words: string[]) => [...words].sort((a, b) => Number(b.toUpperCase() === 'PASS') - Number(a.toUpperCase() === 'PASS'));

function WaitingPopover({ canvas, group, items, anchor, close }: { canvas: string; group: CanvasGroupNode; items: WaitingItem[]; anchor: RefObject<HTMLElement | null>; close: () => void }) {
  const rect = useAnchor(anchor, canvas, true);
  const ref = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState<string[]>([]);
  useDismiss(true, [ref, anchor], close);
  const shown = items.filter((i) => !gone.includes(i.id));

  const decide = (item: WaitingItem, decision: 'keep' | 'drop' | 'sendback' | 'accept', text?: string) => {
    setGone((g) => [...g, item.id]);
    api.flows
      .decide(canvas, group.id, item.id, decision, text)
      .then(() => refreshFlow(canvas, group.id))
      .catch((err) => {
        setGone((g) => g.filter((x) => x !== item.id));
        reportError(err, 'Ging nicht');
      });
  };

  if (!rect) return null;
  return createPortal(
    <Shield className="flow-pop flow-waiting" style={{ left: popLeft(rect, 420), top: rect.bottom + 6 }} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div ref={ref} role="dialog" aria-label="Wartet auf dich">
        <div className="flow-pop-title">Wie geht es weiter?</div>
        <ul className="fw-list">
          {shown.map((item) => (
            <WaitingRow key={item.id} canvas={canvas} item={item} decide={(d, t) => decide(item, d, t)} />
          ))}
        </ul>
      </div>
    </Shield>,
    document.body,
  );
}

function WaitingRow({ canvas, item, decide }: { canvas: string; item: WaitingItem; decide: (d: 'keep' | 'drop' | 'sendback' | 'accept', text?: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [sendback, setSendback] = useState<string | null>(null);
  const store = getCanvasStore(canvas);
  const reveal = () => {
    const doc = store.state.doc;
    const edge = item.edgeId ? doc?.edges.find((e) => e.id === item.edgeId) : undefined;
    const target = item.nodeId ?? edge?.toNode;
    if (target) store.controller?.reveal(target);
    if (edge) store.store.setState({ selectedEdge: edge.id, selection: [] });
  };
  const options = passFirst(
    item.options ??
      [...new Set((store.state.doc?.edges ?? []).filter((e) => e.fromNode === item.nodeId && e.when?.trim()).map((e) => e.when!.trim()))],
  );
  // An unclear answer in plain words; the answer itself stands once, in the box below.
  const node = store.state.doc?.nodes.find((n) => n.id === item.nodeId);
  const who = node?.type === 'file' ? displayName(node.file) : 'Der Chat';
  const text =
    item.kind !== 'no-route'
      ? item.text
      : options.length === 2
        ? `${who} hat weder ${options[0]} noch ${options[1]} geschrieben.`
        : options.length
          ? `${who} hat keines der Wörter ${options.join(', ')} geschrieben.`
          : `Von ${who} führt kein Pfeil weiter, der zu dieser Antwort passt.`;
  const targetOf = (word: string) => {
    const doc = store.state.doc;
    // The chat that said it: the entry's node, or for a limit (whose node is where the arrow leads) the arrow's start.
    const from = item.kind === 'limit' ? doc?.edges.find((e) => e.id === item.edgeId)?.fromNode : item.nodeId;
    const to = doc?.edges.find((e) => e.fromNode === from && e.when?.trim().toUpperCase() === word.toUpperCase())?.toNode;
    const n = doc?.nodes.find((x) => x.id === to);
    return n?.type === 'file' ? `Geht an ${displayName(n.file)}` : undefined;
  };

  let actions: ReactNode;
  switch (item.kind) {
    case 'ask-first':
      actions = (
        <>
          <button className="btn primary sm" onClick={() => decide('keep')}>
            Weitergeben
          </button>
          <button className="btn sm" onClick={() => setSendback(sendback === null ? '' : null)} aria-expanded={sendback !== null}>
            Zurückgeben …
          </button>
          <button className="btn ghost sm" onClick={() => decide('drop')}>
            Verwerfen
          </button>
        </>
      );
      break;
    case 'no-route':
      actions = (
        <>
          {options.map((w) => (
            <button key={w} className="btn sm" title={targetOf(w)} onClick={() => decide('keep', w)}>
              {WORD_MEANING[w.toUpperCase()] ? (
                <>
                  {WORD_MEANING[w.toUpperCase()]} <small>({w})</small>
                </>
              ) : (
                `Weiter als ${w}`
              )}
            </button>
          ))}
          <button className="btn ghost sm" onClick={() => decide('drop')}>
            Hier anhalten
          </button>
        </>
      );
      break;
    case 'limit':
      actions = (
        <>
          <button className="btn primary sm" onClick={() => decide('keep')}>
            Weiter
          </button>
          {item.accept ? (
            <button className="btn sm" title={`Die Antwort geht als ${item.accept} weiter`} onClick={() => decide('accept')}>
              Annehmen wie es ist
            </button>
          ) : null}
          <button className="btn ghost sm" onClick={() => decide('drop')}>
            Stopp
          </button>
        </>
      );
      break;
    case 'failed':
      actions = (
        <>
          <button className="btn primary sm" onClick={() => decide('keep')}>
            Nochmal senden
          </button>
          <button className="btn ghost sm" onClick={() => decide('drop')}>
            Überspringen
          </button>
        </>
      );
      break;
    case 'incomplete':
      actions = (
        <>
          <button className="btn primary sm" onClick={() => decide('keep')}>
            Senden, was da ist
          </button>
          <button className="btn ghost sm" onClick={() => decide('drop')}>
            Verwerfen
          </button>
        </>
      );
      break;
  }

  return (
    <li className="fw-item" data-kind={item.kind}>
      <button className="fw-text" onClick={reveal} title="Auf der Canvas zeigen">
        <span className="fw-kind">{KIND_LABEL[item.kind]}</span>
        <span>{text}</span>
      </button>
      {item.positions?.length ? (
        <dl className="fw-positions">
          {item.positions.map((p) => (
            <div key={p.name}>
              <dt>{p.name}</dt>
              <dd>{p.text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {/* With both positions shown, the held answer stands there already. */}
      {item.preview && !item.positions?.length ? (
        <button className={`fw-preview${expanded ? ' is-open' : ''}`} onClick={() => setExpanded(!expanded)} aria-expanded={expanded} title={expanded ? 'Weniger' : 'Ganz zeigen'}>
          {item.preview}
        </button>
      ) : null}
      {sendback !== null ? (
        <div className="fw-sendback">
          <textarea
            className="input"
            rows={2}
            autoFocus
            aria-label="Was soll anders werden?"
            placeholder="Was soll anders werden?"
            value={sendback}
            onChange={(e) => setSendback(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && sendback.trim()) {
                e.preventDefault();
                decide('sendback', sendback.trim());
              }
            }}
          />
          <button className="btn primary sm" disabled={!sendback.trim()} onClick={() => decide('sendback', sendback.trim())}>
            Zurückgeben
          </button>
        </div>
      ) : (
        <div className="fw-actions">{actions}</div>
      )}
      {item.kind === 'limit' && sendback === null ? (
        <p className="fw-hint">
          „Weiter“ erlaubt noch einmal so viele.
          {item.accept ? ` „Annehmen wie es ist“ gibt den letzten Stand als ${item.accept} weiter${targetOf(item.accept) ? ` (${targetOf(item.accept)!.replace(/^Geht/, 'geht')})` : ''}.` : ''}
        </p>
      ) : null}
    </li>
  );
}

// ───────────── log ─────────────

const fmtTime = (at: number) => new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtCost = (usd: number) => `${usd < 0.01 ? usd.toFixed(3) : usd.toFixed(2)} $`.replace('.', ',');

function LogPanel({ canvas, group, tick }: { canvas: string; group: CanvasGroupNode; tick: number }) {
  const [entries, setEntries] = useState<FlowLogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<DOMRect | null>(null);
  const close = () => useFlowUi.setState({ log: null });

  useEffect(() => {
    let alive = true;
    api.flows
      .log(canvas, group.id)
      .then((l) => alive && (setEntries(l), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => void (alive = false);
  }, [canvas, group.id, tick]);

  // The panel sits on the right edge of the canvas view.
  useLayoutEffect(() => {
    const el = document.querySelector<HTMLElement>(`.canvas-group[data-id="${CSS.escape(group.id)}"]`)?.closest<HTMLElement>('.canvas-view');
    const read = () => el && setFrame(el.getBoundingClientRect());
    read();
    const ro = el ? new ResizeObserver(read) : null;
    if (el) ro!.observe(el);
    return () => ro?.disconnect();
  }, [group.id]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.menu, .overlay') && close();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const runs = useMemo(() => {
    const out: { runId: string; start: number; cost: number; items: FlowLogEntry[] }[] = [];
    for (const e of entries ?? []) {
      let r = out.find((x) => x.runId === e.runId);
      if (!r) out.push((r = { runId: e.runId, start: e.at, cost: 0, items: [] }));
      r.items.push(e);
      r.start = Math.min(r.start, e.at);
      r.cost += e.costUsd ?? 0;
    }
    return out;
  }, [entries]);

  if (!frame) return null;
  return createPortal(
    <Shield className="flow-log" style={{ top: frame.top, right: window.innerWidth - frame.right, height: frame.height }} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <header className="flow-log-head">
        <div>
          <div className="flow-log-title">Protokoll</div>
          <div className="flow-log-sub">{group.label || 'Flow'}</div>
        </div>
        <button className="icon-btn" aria-label="Protokoll schließen" title="Schließen (Esc)" onClick={close}>
          <X size={16} strokeWidth={1.75} />
        </button>
      </header>
      <div className="flow-log-body">
        {error ? <div className="view-empty">{error}</div> : null}
        {!error && entries === null ? <div className="view-empty">Lädt …</div> : null}
        {!error && entries?.length === 0 ? (
          <div className="view-empty">
            <strong>Noch kein Lauf</strong>
            <span>Starte den Flow mit ▶ in seiner Namensleiste.</span>
          </div>
        ) : null}
        {runs.map((r) => (
          <section key={r.runId} className="flow-run">
            <div className="flow-run-head">
              <span>
                Lauf · {new Date(r.start).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </span>
              {r.cost > 0 ? <span>{fmtCost(r.cost)}</span> : null}
            </div>
            {r.items.map((e, i) => (
              <div key={i} className="flow-log-row" data-kind={e.kind}>
                <span className="flow-log-time">{fmtTime(e.at)}</span>
                <span className="flow-log-mark" aria-hidden />
                <span className="flow-log-text">{e.text}</span>
                {e.costUsd ? <span className="flow-log-cost">{fmtCost(e.costUsd)}</span> : null}
              </div>
            ))}
          </section>
        ))}
      </div>
    </Shield>,
    document.body,
  );
}
