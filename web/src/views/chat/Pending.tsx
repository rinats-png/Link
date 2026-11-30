import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AgentAnswer, AgentQuestion, AgentRequest } from '@shared/types';
import { toast } from '../../ui/overlays';
import { useChats } from '../../store/chats';
import type { ViewMode } from '../registry';
import { inlineCode } from './markdown';
import { permissionAsk } from './util';

type Req = AgentRequest;

function useAnswer(path: string, id: string) {
  const [busy, setBusy] = useState(false);
  const send = async (answer: AgentAnswer) => {
    if (busy) return;
    setBusy(true);
    try {
      await useChats.getState().answer(path, id, answer);
    } catch (err) {
      setBusy(false);
      toast(`Antwort nicht angekommen: ${(err as Error).message}`);
    }
  };
  return { busy, send };
}

export interface PendingScope {
  mode: ViewMode;
  /** The containing tab/tile/node is the active one. */
  active: boolean;
}

/**
 * Takes keyboard focus when it appears, but only where the user is looking: in the active tab or tile, or on a
 * canvas when its element is the only one selected — and never while the user is typing something.
 */
function useGrabFocus(ref: React.RefObject<HTMLElement | null>, { mode, active }: PendingScope) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    if (mode === 'canvas' && !el.closest('.canvas-node')?.classList.contains('is-solo')) return;
    const a = document.activeElement;
    const typing = (a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && a.value.trim() !== '';
    if (!typing && !(a as HTMLElement | null)?.closest?.('.overlay, .menu, .cm-editor')) el.focus({ preventScroll: true });
  }, [ref, mode, active]);
}

/** The server names what "Immer" allows in the last paragraph of `detail` ("Immer erlauben gilt für: …"). */
const ALWAYS_PREFIX = 'Immer erlauben gilt für: ';
export function splitAlways(raw?: string): { detail?: string; always?: string } {
  if (!raw) return {};
  const at = raw.lastIndexOf(ALWAYS_PREFIX);
  if (at < 0 || (at > 0 && raw.slice(at - 2, at) !== '\n\n')) return { detail: raw };
  return { detail: raw.slice(0, Math.max(0, at - 2)) || undefined, always: raw.slice(at + ALWAYS_PREFIX.length).trim() };
}

function PermissionCard({ path, req, scope }: { path: string; req: Extract<Req, { kind: 'permission' }>; scope: PendingScope }) {
  const { busy, send } = useAnswer(path, req.id);
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  useGrabFocus(ref, scope);

  const deny = () => void send({ kind: 'permission', decision: 'deny', note: why?.trim() || undefined });
  const { detail, always } = splitAlways(req.detail);
  const ask = permissionAsk(req.tool, req.summary);
  // Enter allows only on the "Erlauben" button itself (native button behaviour): an Enter meant for something
  // else must never release a command. Esc on the card denies, which is the safe direction.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      deny();
    }
  };

  return (
    <div className="ask" ref={ref} tabIndex={0} role="group" aria-label="Rückfrage" onKeyDown={onKey}>
      <div className="ask-title">{inlineCode(ask.title)}</div>
      {ask.body ? <div className="ask-summary mono">{ask.body}</div> : null}
      {detail ? (
        <>
          <button className="ask-more" aria-expanded={more} onClick={() => setMore((v) => !v)}>
            <ChevronRight size={12} strokeWidth={1.75} className="chev" /> Details
          </button>
          {/* The tool's own name is for those who look closer, not for the question. */}
          {more ? <pre className="ask-detail mono">{`Werkzeug: ${req.tool}\n\n${detail}`}</pre> : null}
        </>
      ) : null}
      {why !== null ? (
        <input
          className="input ask-why"
          autoFocus
          placeholder="Grund (optional), Enter lehnt ab"
          value={why}
          onChange={(e) => setWhy(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.preventDefault(), deny());
          }}
        />
      ) : null}
      <div className="ask-actions">
        <button className="btn primary" disabled={busy} onClick={() => void send({ kind: 'permission', decision: 'allow' })}>
          Erlauben
        </button>
        <button className="btn ask-always-btn" disabled={busy} onClick={() => void send({ kind: 'permission', decision: 'always' })}>
          Immer erlauben
        </button>
        <button className="btn ghost" disabled={busy} onClick={deny}>
          Ablehnen
        </button>
        {why === null ? (
          <button className="ask-reason" onClick={() => setWhy('')}>
            Grund nennen …
          </button>
        ) : null}
        <span className="ask-keys">
          <span className="kbd">Tab</span> wählen · <span className="kbd">Esc</span> ablehnen
        </span>
      </div>
      {/* What "Immer erlauben" covers: always there when the server names it, else only while the button is hovered or focused. */}
      <div className={`ask-always${always ? '' : ' on-demand'}`}>{always ? `„Immer erlauben“ gilt in diesem Chat dauerhaft für ${always}` : 'Gilt nur für diesen Chat.'}</div>
    </div>
  );
}

const OTHER = '\u0000other';

function QuestionBlock({
  q,
  picked,
  other,
  onPick,
  onOther,
  disabled,
}: {
  q: AgentQuestion;
  picked: string[];
  other: string;
  onPick(label: string): void;
  onOther(text: string): void;
  disabled: boolean;
}) {
  const otherOn = picked.includes(OTHER);
  const labels = [...q.options.map((o) => o.label), OTHER];
  // One tab stop per question (the picked option, else the first); arrows move between options,
  // Space/Enter picks (picking can send right away, so moving alone does not pick).
  const stop = labels.find((l) => picked.includes(l)) ?? labels[0];
  const onArrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    const dir = keys[e.key];
    const t = e.target as HTMLElement;
    if (!dir && e.key !== 'Home' && e.key !== 'End') return;
    if (!t.classList.contains('q-opt')) return;
    e.preventDefault();
    const opts = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.q-opt')];
    const i = opts.indexOf(t as HTMLButtonElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1 : (i + dir! + opts.length) % opts.length;
    opts[next]?.focus();
  };
  return (
    <div className="q">
      {q.header && !q.question.toLowerCase().includes(q.header.toLowerCase()) ? <div className="q-header">{q.header}</div> : null}
      <div className="q-text">{q.question}</div>
      <div className="q-options" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question} onKeyDown={onArrows}>
        {q.options.map((o) => {
          const on = picked.includes(o.label);
          return (
            <button
              key={o.label}
              className="q-opt"
              role={q.multiSelect ? 'checkbox' : 'radio'}
              aria-checked={on}
              tabIndex={o.label === stop ? 0 : -1}
              disabled={disabled}
              onClick={() => onPick(o.label)}
            >
              <span className={`q-mark${q.multiSelect ? ' multi' : ''}`} />
              <span className="q-label">{o.label}</span>
              {o.description ? <span className="q-desc">{o.description}</span> : null}
            </button>
          );
        })}
        <button
          className="q-opt"
          role={q.multiSelect ? 'checkbox' : 'radio'}
          aria-checked={otherOn}
          tabIndex={stop === OTHER ? 0 : -1}
          disabled={disabled}
          onClick={() => onPick(OTHER)}
        >
          <span className={`q-mark${q.multiSelect ? ' multi' : ''}`} />
          <span className="q-label">Etwas anderes …</span>
        </button>
        {otherOn ? (
          <input
            className="input q-other"
            autoFocus
            placeholder="Deine Antwort"
            value={other}
            onChange={(e) => onOther(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        ) : null}
      </div>
    </div>
  );
}

function QuestionCard({ path, req, scope }: { path: string; req: Extract<Req, { kind: 'question' }>; scope: PendingScope }) {
  const { busy, send } = useAnswer(path, req.id);
  const ref = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string[][]>(() => req.questions.map(() => []));
  const [other, setOther] = useState<string[]>(() => req.questions.map(() => ''));
  useGrabFocus(ref, scope);

  const single = req.questions.length === 1 && !req.questions[0]!.multiSelect;
  // One question with one choice: a click on an option answers. Only an own answer ("Etwas anderes …") needs the button.
  const oneClick = single && !picked[0]!.includes(OTHER);
  const answered = (i: number) => {
    const p = picked[i]!;
    if (p.length === 0) return false;
    return !p.includes(OTHER) || other[i]!.trim() !== '' || p.length > 1;
  };
  const count = req.questions.filter((_, i) => answered(i)).length;
  const answers = () =>
    req.questions.map((_, i) =>
      picked[i]!.map((l) => (l === OTHER ? other[i]!.trim() : l)).filter(Boolean),
    );

  const pick = (i: number, label: string) => {
    const q = req.questions[i]!;
    const cur = picked[i]!;
    let next: string[];
    if (q.multiSelect) next = cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label];
    else next = [label];
    const all = picked.map((p, k) => (k === i ? next : p));
    setPicked(all);
    if (single && label !== OTHER) void send({ kind: 'question', answers: [[label]] });
  };

  const submit = () => count === req.questions.length && void send({ kind: 'question', answers: answers() });

  return (
    <div
      className="ask"
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label="Rückfrage"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), submit());
      }}
    >
      <div className="ask-title">{req.questions.length === 1 ? 'Eine Frage an dich' : `${req.questions.length} Fragen an dich`}</div>
      {req.questions.map((q, i) => (
        <QuestionBlock
          key={i}
          q={q}
          picked={picked[i]!}
          other={other[i]!}
          disabled={busy}
          onPick={(l) => pick(i, l)}
          onOther={(t) => setOther((o) => o.map((x, k) => (k === i ? t : x)))}
        />
      ))}
      <div className="ask-actions">
        {req.questions.length > 1 ? (
          <span className="ask-count">
            {count} von {req.questions.length} beantwortet
          </span>
        ) : null}
        {oneClick ? <span className="ask-count">Ein Klick antwortet</span> : null}
        <span className="grow" />
        {oneClick ? null : (
          <button className="btn primary" disabled={busy || count < req.questions.length} onClick={submit}>
            {single ? 'Antwort senden' : 'Antworten senden'}
          </button>
        )}
      </div>
    </div>
  );
}

export function PendingCards({ path, pending, mode, active }: { path: string; pending: AgentRequest[] } & PendingScope) {
  const first = pending[0];
  if (!first) return null;
  const scope = { mode, active };
  return (
    <div className="ask-wrap">
      {first.kind === 'permission' ? (
        <PermissionCard key={first.id} path={path} req={first} scope={scope} />
      ) : (
        <QuestionCard key={first.id} path={path} req={first} scope={scope} />
      )}
      {pending.length > 1 ? <div className="ask-more-n">und {pending.length - 1} weitere</div> : null}
    </div>
  );
}
