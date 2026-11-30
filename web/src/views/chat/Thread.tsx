import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Brain,
  Check,
  ChevronRight,
  Copy,
  FilePlus,
  FileText,
  GitBranch,
  Globe,
  ListChecks,
  Pencil,
  Redo2,
  Search,
  Terminal,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import type { ChatFile, ChatMessage, ChatStep, RunStatus, StepKind, UndoResult } from '@shared/types';
import { api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { toast } from '../../ui/overlays';
import { request } from '../actions';
import { useChats } from '../../store/chats';
import { useTabs } from '../../store/tabs';
import { Markdown, inlineCode } from './markdown';
import { Tile } from './Tile';
import {
  copyText,
  fmtClock,
  fmtCost,
  fmtDuration,
  fmtStepTime,
  fmtTokens,
  isRunning,
  noUndoText,
  plural,
  splitUserText,
  stepCounts,
  viaLabel,
} from './util';
import { usePresence } from '../../ui/motion';

const WINDOW = 40;

/**
 * Scroll position per chat, so a thread that unmounts (a canvas element panned out of view, a closed tab)
 * comes back where it was. Pinned to the bottom stays pinned.
 */
const scrollMemory = new Map<string, { top: number; pinned: boolean; limit: number }>();

/** "Show this message" requests (from the shell's `reveal`), kept briefly for a thread that mounts a moment later. */
const pendingReveal = new Map<string, { id: string; at: number }>();
const revealListeners = new Set<(path: string) => void>();
const REVEAL_TTL = 10_000;
if (typeof window !== 'undefined')
  window.addEventListener('tessera:reveal-message', (e) => {
    const d = (e as CustomEvent<{ path?: string; messageId?: string }>).detail;
    if (!d?.path || !d.messageId) return;
    pendingReveal.set(d.path, { id: d.messageId, at: Date.now() });
    revealListeners.forEach((fn) => fn(d.path!));
  });
function takeReveal(path: string): string | null {
  const r = pendingReveal.get(path);
  pendingReveal.delete(path);
  return r && Date.now() - r.at < REVEAL_TTL ? r.id : null;
}

const STEP_ICON: Record<StepKind, typeof FileText> = {
  read: FileText,
  edit: Pencil,
  create: FilePlus,
  run: Terminal,
  search: Search,
  web: Globe,
  think: Brain,
  task: ListChecks,
  other: Wrench,
};

/** Re-renders every second while `on`, for running timers. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

function CopyBtn({ text, label = 'Kopieren' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="icon-btn sm"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        void copyText(text).then((ok) => {
          if (!ok) return;
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      {done ? <Check size={13} strokeWidth={1.75} /> : <Copy size={13} strokeWidth={1.75} />}
    </button>
  );
}

function Mono({ label, text }: { label: string; text: string }) {
  return (
    <div className="mono-block">
      <div className="mono-head">
        <span>{label}</span>
        <CopyBtn text={text} />
      </div>
      <pre>{text}</pre>
    </div>
  );
}

/** Everything the agent did on the way, folded into one line. */
function Fold({ m, status }: { m: ChatMessage; status: RunStatus }) {
  const steps = m.steps ?? [];
  const live = m.status === 'working' || m.status === 'waiting';
  const now = useNow(live);
  const [open, setOpen] = useState(false);
  // The list unfolds from the row (height via grid rows) and folds back before it unmounts.
  const body = usePresence<true, HTMLDivElement>(open && steps.length > 0 ? true : null);
  const [detail, setDetail] = useState<Set<string>>(new Set());
  const running = steps.find((s) => isRunning(s, m));
  const last = steps.at(-1);
  const counts = stepCounts(steps);
  if (!steps.length && !live) return null;

  let current: string;
  let since: number | undefined;
  if (m.status === 'waiting') current = 'Wartet auf dich';
  else if (running) (current = running.label), (since = running.at);
  else if (live && last) (current = last.label), (since = last.endedAt ?? last.at);
  else if (live) (current = 'Arbeitet …'), (since = m.startedAt);
  else current = '';

  const toggle = (id: string) =>
    setDetail((d) => {
      const n = new Set(d);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <div className="fold" data-open={open}>
      <button className="fold-row" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronRight size={13} strokeWidth={1.75} className="chev" />
        {live ? <span className="dot" data-status={m.status === 'waiting' ? 'waiting' : 'working'} /> : null}
        {live ? (
          <span className={`fold-now${running ? ' mono' : ''}`}>{inlineCode(current)}</span>
        ) : null}
        {live && since != null && m.status !== 'waiting' ? <span className="fold-time">{fmtDuration(now - since)}</span> : null}
        {counts ? <span className={`fold-counts${live ? ' dim' : ''}`}>{counts}</span> : null}
        {!live && !counts && status !== 'working' ? <span className="fold-counts">Schritte</span> : null}
      </button>
      {body.shown && (
        <div ref={body.ref} className="fold-body" data-state={body.state} data-instant={body.instant || undefined}>
        <div className="fold-clip">
        <ul className="fold-list">
          {steps.map((s: ChatStep) => {
            const Icon = STEP_ICON[s.kind] ?? Wrench;
            const run = isRunning(s, m);
            const has = !!(s.detail || s.output);
            const isOpen = detail.has(s.id);
            return (
              <li key={s.id}>
                <button className="step-row" aria-expanded={has ? isOpen : undefined} onClick={() => has && toggle(s.id)} data-has={has}>
                  {run ? <span className="dot" data-status="working" /> : <Icon size={13} strokeWidth={1.75} className="step-icon" />}
                  <span className="step-label mono">{inlineCode(s.label)}</span>
                  {!run && s.ok === true ? <Check size={12} strokeWidth={2} className="ok" aria-label="ok" /> : null}
                  {!run && s.ok === false ? <X size={12} strokeWidth={2} className="bad" aria-label="fehlgeschlagen" /> : null}
                  <span className="step-time">{s.endedAt ? fmtStepTime(s.endedAt - s.at) : ''}</span>
                </button>
                {isOpen && (
                  <div className="step-detail">
                    {s.detail ? <Mono label="Eingabe" text={s.detail} /> : null}
                    {s.output ? <Mono label="Ausgabe" text={s.output} /> : null}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        </div>
        </div>
      )}
    </div>
  );
}

const UserMessage = memo(function UserMessage({ m }: { m: ChatMessage }) {
  const parts = useMemo(() => splitUserText(m.text), [m.text]);
  const files = [...new Set([...(m.attachments ?? []).map((a) => a.path), ...parts.files])];
  return (
    <div className="msg msg-user" data-mid={m.id}>
      {m.via ? <div className="msg-via">{viaLabel(m.via)}</div> : null}
      <div className="bubble">
        {files.length > 0 && (
          <div className="tiles">
            {files.map((p) => (
              <Tile key={p} path={p} />
            ))}
          </div>
        )}
        {parts.body ? <div className="bubble-text">{parts.body}</div> : null}
        {(parts.skills.length > 0 || parts.refs.length > 0) && (
          <div className="pills">
            {parts.skills.map((s) => (
              <span key={s} className="pill">
                /{s}
              </span>
            ))}
            {parts.refs.map((r) => (
              <span key={r.path} className="pill" title={`${r.kind} · ${r.path}`}>
                @{displayName(r.path) || r.path}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

function Changes({ path, m }: { path: string; m: ChatMessage }) {
  const ch = m.changes;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!ch || ch.files.length === 0) return null;
  const add = ch.files.reduce((n, f) => n + f.added, 0);
  const rem = ch.files.reduce((n, f) => n + f.removed, 0);
  const [why, setWhy] = useState(false);
  // "1 Datei angelegt" says more than "geändert +0 −0" when every file is new (or gone).
  const verb = ch.files.every((f) => f.status === 'added') ? 'angelegt' : ch.files.every((f) => f.status === 'deleted') ? 'gelöscht' : 'geändert';
  const noUndo = noUndoText(path, ch.skipped);
  const act = async (fn: () => Promise<UndoResult>, what: string) => {
    setBusy(true);
    try {
      const res = await fn();
      if (res.kept?.length) toast(`${what === 'Rückgängig' ? 'Zug rückgängig gemacht' : 'Wiederhergestellt'}. Unberührt, weil seitdem geändert: ${res.kept.join(', ')}`, { ms: 9000 });
    } catch (err) {
      toast(`${what} geht gerade nicht: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="changes">
      <div className="changes-row">
        <button
          className="changes-main"
          aria-expanded={open}
          onClick={() => {
            if (!request('open-diff', { chat: path, messageId: m.id })) setOpen((o) => !o);
          }}
        >
          <ChevronRight size={13} strokeWidth={1.75} className="chev" data-open={open} />
          <span>
            {plural(ch.files.length, 'Datei', 'Dateien')} {verb}
          </span>
          {add || rem ? (
            <span className="diffstat">
              <span className="plus">+{add}</span> <span className="minus">−{rem}</span>
            </span>
          ) : null}
        </button>
        {ch.undone ? (
          <>
            <span className="changes-note">rückgängig gemacht</span>
            <button className="btn ghost sm" disabled={busy} onClick={() => void act(() => useChats.getState().redo(path, m.id), 'Wiederherstellen')}>
              <Redo2 size={13} strokeWidth={1.75} /> Wiederherstellen
            </button>
          </>
        ) : !ch.checkpoint ? (
          // No shadow copy: nothing to undo. Say so quietly, the reason one click away.
          <button className="changes-note changes-noundo" aria-expanded={why} title={ch.skipped} onClick={() => setWhy((v) => !v)}>
            ohne Rückgängig
          </button>
        ) : (
          <button className="btn ghost sm" disabled={busy} onClick={() => void act(() => useChats.getState().undo(path, m.id), 'Rückgängig')}>
            <Undo2 size={13} strokeWidth={1.75} /> Rückgängig
          </button>
        )}
      </div>
      {why && !ch.checkpoint ? (
        <div className="changes-why">
          <span>{noUndo.text}</span>
          {noUndo.link ? (
            <button className="btn sm" onClick={() => request('link-folder', { folder: noUndo.link! })}>
              Ordner verknüpfen …
            </button>
          ) : null}
        </div>
      ) : null}
      {open && (
        <ul className="changes-list">
          {ch.files.map((f) => (
            <li key={f.path}>
              <span className="mono changes-file">{f.path}</span>
              {f.status !== 'modified' ? <span className="changes-status">{{ added: 'neu', deleted: 'gelöscht', renamed: 'umbenannt' }[f.status]}</span> : null}
              <span className="diffstat">
                <span className="plus">+{f.added}</span> <span className="minus">−{f.removed}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Footer({ path, m, startId, onJump }: { path: string; m: ChatMessage; startId?: string; onJump(id: string): void }) {
  const u = m.usage;
  const bits: string[] = [];
  if (m.startedAt && m.endedAt) bits.push(fmtDuration(m.endedAt - m.startedAt));
  if (m.endedAt) bits.push(fmtClock(m.endedAt));
  if (u && u.outputTokens > 0) bits.push(`${fmtTokens(u.outputTokens)} Tokens`);
  if (u?.costUsd != null) bits.push(fmtCost(u.costUsd));
  if (u?.model) bits.push(u.model);
  const title = u ? `${fmtTokens(u.inputTokens)} gelesen${u.cacheReadTokens ? `, davon ${fmtTokens(u.cacheReadTokens)} aus dem Cache` : ''} · ${fmtTokens(u.outputTokens)} geschrieben` : undefined;
  const branch = async () => {
    try {
      const p = await useChats.getState().branch(path, m.id);
      useTabs.getState().open(p);
    } catch (err) {
      toast(`Abzweigen geht gerade nicht: ${(err as Error).message}`);
    }
  };
  if (!bits.length && !m.text) return null;
  return (
    <div className="foot">
      <span className="foot-info" title={title}>
        {bits.join(' · ')}
      </span>
      <span className="foot-actions">
        {m.text ? <CopyBtn text={m.text} label="Als Markdown kopieren" /> : null}
        <button className="icon-btn sm" aria-label="Hier abzweigen" title="Hier abzweigen" onClick={() => void branch()}>
          <GitBranch size={13} strokeWidth={1.75} />
        </button>
        {startId ? (
          <button className="icon-btn sm" aria-label="Zum Anfang des Zugs" title="Zum Anfang des Zugs" onClick={() => onJump(startId)}>
            <ArrowUp size={13} strokeWidth={1.75} />
          </button>
        ) : null}
      </span>
    </div>
  );
}

const AssistantMessage = memo(function AssistantMessage({
  path,
  m,
  status,
  prevUser,
  onJump,
}: {
  path: string;
  m: ChatMessage;
  status: RunStatus;
  prevUser?: ChatMessage;
  onJump(id: string): void;
}) {
  const live = m.status === 'working' || m.status === 'waiting';
  const finished = !live && (m.status === 'done' || m.status === 'stopped' || m.status === 'error' || m.status === undefined);
  const resend = () => {
    if (prevUser) void useChats.getState().send(path, prevUser.text).catch(() => undefined);
  };
  return (
    <div className="msg msg-ai" data-mid={m.id} data-status={m.status}>
      <Fold m={m} status={status} />
      {m.text ? <Markdown text={m.text} /> : null}
      {m.status === 'stopped' ? <div className="msg-note">Gestoppt</div> : null}
      {m.status === 'error' ? (
        <div className="msg-error">
          <span>{m.error ?? 'Der Zug ist mit einem Fehler beendet worden.'}</span>
          {prevUser ? (
            <button className="btn ghost sm" onClick={resend}>
              Nochmal senden
            </button>
          ) : null}
        </div>
      ) : null}
      {finished ? <Changes path={path} m={m} /> : null}
      {finished ? <Footer path={path} m={m} startId={prevUser?.id} onJump={onJump} /> : null}
    </div>
  );
});

/** The scrolling conversation: pinned to the bottom while you are there, "↓ Neueste" when you scrolled up. */
export function Thread({ path, chat, status, note }: { path: string; chat: ChatFile; status: RunStatus; note?: string[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const remembered = useRef(scrollMemory.get(path)).current;
  const pinned = useRef(remembered?.pinned ?? true);
  const [atBottom, setAtBottom] = useState(remembered?.pinned ?? true);
  const [limit, setLimit] = useState(remembered?.limit ?? WINDOW);
  const [reveal, setReveal] = useState<string | null>(() => takeReveal(path));
  const switched = useChats((s) => s.switched[path]);

  const messages = chat.messages;
  const first = Math.max(0, messages.length - limit);
  const visible = messages.slice(first);
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');

  const toBottom = () => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const onScroll = () => {
    const el = scrollRef.current!;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    setAtBottom(pinned.current);
    scrollMemory.set(path, { top: el.scrollTop, pinned: pinned.current, limit });
  };

  // Coming back: the old position (pinned threads go to the bottom below).
  const restoring = useRef(!!remembered && !remembered.pinned);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && remembered && !remembered.pinned) el.scrollTop = remembered.top;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    scrollMemory.set(path, { ...(scrollMemory.get(path) ?? { top: 0, pinned: pinned.current }), limit });
  }, [path, limit]);

  // Sending a message always brings you down (not the restore on mount).
  useLayoutEffect(() => {
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    pinned.current = true;
    toBottom();
  }, [lastUser?.id]);

  // Jump to a message someone asked for (search hit): load older ones if needed, scroll there, mark it briefly.
  useEffect(() => {
    const on = (p: string) => p === path && setReveal(takeReveal(path));
    revealListeners.add(on);
    return () => void revealListeners.delete(on);
  }, [path]);
  useEffect(() => {
    if (!reveal) return;
    const idx = messages.findIndex((m) => m.id === reveal);
    if (idx < 0) return setReveal(null);
    if (idx < first) return setLimit(messages.length - idx + 5);
    const el = colRef.current?.querySelector<HTMLElement>(`[data-mid="${CSS.escape(reveal)}"]`);
    setReveal(null);
    if (!el) return;
    pinned.current = false;
    setAtBottom(false);
    el.scrollIntoView({ block: 'center' });
    el.classList.add('is-revealed');
    setTimeout(() => el.classList.remove('is-revealed'), 1800);
  }, [reveal, messages, first]);

  useLayoutEffect(() => {
    if (pinned.current) toBottom();
  });

  useEffect(() => {
    const col = colRef.current;
    if (!col) return;
    const ro = new ResizeObserver(() => {
      if (pinned.current) toBottom();
      else {
        const el = scrollRef.current!;
        setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 48);
      }
    });
    ro.observe(col);
    return () => ro.disconnect();
  }, []);

  const jump = useCallback(
    (id: string) => colRef.current?.querySelector(`[data-mid="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
    [],
  );

  const showSwitched = switched && switched.messageCount === messages.length;

  return (
    <div className="thread">
      <div className="thread-scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="col thread-col" ref={colRef}>
          {first > 0 && (
            <button className="older" onClick={() => setLimit((l) => l + WINDOW)}>
              Ältere zeigen ({first})
            </button>
          )}
          {visible.map((m, i) => {
            const idx = first + i;
            const prevUser = m.role === 'assistant' ? [...messages.slice(0, idx)].reverse().find((x) => x.role === 'user') : undefined;
            return (
              <div key={m.id} className="turn-item">
                {chat.clearedAt === idx && idx > 0 ? <div className="cleared">Neues Gespräch</div> : null}
                {m.role === 'user' ? (
                  <UserMessage m={m} />
                ) : (
                  <AssistantMessage path={path} m={m} status={status} prevUser={prevUser} onJump={jump} />
                )}
              </div>
            );
          })}
          {showSwitched ? (
            <div className="msg-note">Gewechselt zu {switched.to} · deine nächste Nachricht nimmt den Verlauf mit</div>
          ) : null}
          {note?.map((l, i) => (
            <div key={i} className="msg-note">
              {l}
            </div>
          ))}
        </div>
      </div>
      {!atBottom && (
        <button
          className="jump"
          onClick={() => {
            pinned.current = true;
            scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
          }}
        >
          <ArrowDown size={13} strokeWidth={1.75} /> Neueste
        </button>
      )}
    </div>
  );
}
