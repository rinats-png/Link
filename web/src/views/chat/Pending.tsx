import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AgentAnswer, AgentQuestion, AgentRequest } from '@shared/types';
import { toast } from '../../ui/overlays';
import { useChats } from '../../store/chats';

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

/** Takes keyboard focus when it appears, unless the user is typing something. */
function useGrabFocus(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const a = document.activeElement;
    const typing = a instanceof HTMLTextAreaElement && a.value.trim() !== '';
    if (!typing) ref.current?.focus({ preventScroll: true });
  }, [ref]);
}

function PermissionCard({ path, req }: { path: string; req: Extract<Req, { kind: 'permission' }> }) {
  const { busy, send } = useAnswer(path, req.id);
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  useGrabFocus(ref);

  const deny = () => void send({ kind: 'permission', decision: 'deny', note: why?.trim() || undefined });
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      deny();
    } else if (e.key === 'Enter' && !e.shiftKey && t.tagName !== 'BUTTON' && t.tagName !== 'INPUT') {
      e.preventDefault();
      void send({ kind: 'permission', decision: 'allow' });
    }
  };

  return (
    <div className="ask" ref={ref} tabIndex={0} role="group" aria-label="Rückfrage" onKeyDown={onKey}>
      <div className="ask-title">Darf ich das ausführen?</div>
      <div className="ask-summary mono">
        <span className="ask-tool">{req.tool}</span>
        <span className="ask-text">{req.summary}</span>
      </div>
      {req.detail ? (
        <>
          <button className="ask-more" aria-expanded={more} onClick={() => setMore((v) => !v)}>
            <ChevronRight size={12} strokeWidth={1.75} className="chev" /> Details
          </button>
          {more ? <pre className="ask-detail mono">{req.detail}</pre> : null}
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
        <button className="btn" disabled={busy} onClick={() => void send({ kind: 'permission', decision: 'always' })} title="Für diese Sitzung immer erlauben">
          Immer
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
          <span className="kbd">Enter</span> erlauben · <span className="kbd">Esc</span> ablehnen
        </span>
      </div>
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
  return (
    <div className="q">
      {q.header ? <div className="q-header">{q.header}</div> : null}
      <div className="q-text">{q.question}</div>
      <div className="q-options" role={q.multiSelect ? 'group' : 'radiogroup'}>
        {q.options.map((o) => {
          const on = picked.includes(o.label);
          return (
            <button
              key={o.label}
              className="q-opt"
              role={q.multiSelect ? 'checkbox' : 'radio'}
              aria-checked={on}
              disabled={disabled}
              onClick={() => onPick(o.label)}
            >
              <span className={`q-mark${q.multiSelect ? ' multi' : ''}`} />
              <span className="q-label">{o.label}</span>
              {o.description ? <span className="q-desc">{o.description}</span> : null}
            </button>
          );
        })}
        <button className="q-opt" role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={otherOn} disabled={disabled} onClick={() => onPick(OTHER)}>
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

function QuestionCard({ path, req }: { path: string; req: Extract<Req, { kind: 'question' }> }) {
  const { busy, send } = useAnswer(path, req.id);
  const ref = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string[][]>(() => req.questions.map(() => []));
  const [other, setOther] = useState<string[]>(() => req.questions.map(() => ''));
  useGrabFocus(ref);

  const single = req.questions.length === 1 && !req.questions[0]!.multiSelect;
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
        <span className="grow" />
        <button className="btn primary" disabled={busy || count < req.questions.length} onClick={submit}>
          Antworten senden
        </button>
      </div>
    </div>
  );
}

export function PendingCards({ path, pending }: { path: string; pending: AgentRequest[] }) {
  const first = pending[0];
  if (!first) return null;
  return (
    <div className="ask-wrap">
      {first.kind === 'permission' ? <PermissionCard key={first.id} path={path} req={first} /> : <QuestionCard key={first.id} path={path} req={first} />}
      {pending.length > 1 ? <div className="ask-more-n">und {pending.length - 1} weitere</div> : null}
    </div>
  );
}
