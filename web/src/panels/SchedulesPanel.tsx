import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Schedule } from '@shared/types';
import { api } from '../lib/api';
import { displayName } from '../lib/paths';
import { subscribe } from '../lib/ws';
import { useVault } from '../store/vault';
import { toast } from '../ui/overlays';
import { request } from '../views/actions';
import { closePanel, usePanels } from './store';
import { describeFailure, describeSchedule, fmtIn, fmtWhen } from './format';

type When = 'm30' | 'h1' | 'h3' | 'tomorrow' | 'clock';
type Repeat = 'off' | 'm30' | 'h1' | 'h5' | 'd1';

const MIN = 60_000;
const WHENS: { id: When; label: string }[] = [
  { id: 'm30', label: 'in 30 Min.' },
  { id: 'h1', label: 'in 1 Std.' },
  { id: 'h3', label: 'in 3 Std.' },
  { id: 'tomorrow', label: 'morgen 9:00' },
  { id: 'clock', label: 'Uhrzeit …' },
];
const REPEATS: { id: Repeat; label: string; every?: NonNullable<Schedule['every']> }[] = [
  { id: 'off', label: 'aus' },
  { id: 'm30', label: 'alle 30 Min.', every: { unit: 'minutes', n: 30 } },
  { id: 'h1', label: 'stündlich', every: { unit: 'hours', n: 1 } },
  { id: 'h5', label: 'alle 5 Std.', every: { unit: 'hours', n: 5 } },
  { id: 'd1', label: 'täglich', every: { unit: 'days', n: 1 } },
];
const everyMs = (e: NonNullable<Schedule['every']>) => e.n * { minutes: MIN, hours: 60 * MIN, days: 24 * 60 * MIN }[e.unit];

/** "18:30" → today at that time; a time that has passed means tomorrow. Null for input that is no time. */
export function parseClock(text: string, now: number): number | null {
  const m = /^\s*(\d{1,2})\s*[:.]\s*(\d{2})\s*$/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  const d = new Date(now);
  d.setHours(h, min, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

function whenToAt(when: When, clock: string, now: number): number | null {
  if (when === 'm30') return now + 30 * MIN;
  if (when === 'h1') return now + 60 * MIN;
  if (when === 'h3') return now + 180 * MIN;
  if (when === 'clock') return parseClock(clock, now);
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

const targetOf = (s: Schedule) => (s.target.kind === 'chat' ? s.target.path : s.target.canvas);

export function SchedulesPanel({ title }: { title: string }) {
  const [list, setList] = useState<Schedule[] | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    const load = () => void api.schedules.list().then((l) => alive && setList(l)).catch(() => alive && setList((x) => x ?? []));
    load();
    const off = subscribe((e) => {
      if (e.type === 'schedules.changed') setList(e.schedules);
      else if (e.type === 'hello') load();
    });
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      alive = false;
      off();
      clearInterval(tick);
    };
  }, []);

  const remove = async (s: Schedule) => {
    try {
      await api.schedules.remove(s.id);
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    toast('Zeitplan gelöscht', {
      action: {
        label: 'Rückgängig',
        onSelect: () => {
          const { id: _id, nextAt: _n, ...rest } = s;
          void api.schedules.create(rest).catch((e: Error) => toast(`Wiederherstellen nicht möglich: ${e.message}`));
        },
      },
    });
  };

  return (
    <>
      <header className="panel-head">
        <h2>{title}</h2>
      </header>
      <div className="panel-body">
        <section>
          <h3 className="section-title">Geplant{list?.length ? ` · ${list.length}` : ''}</h3>
          {list && list.length === 0 ? (
            <p className="panel-note" data-testid="schedules-empty">
              Noch nichts geplant. Unten legst du fest, was später oder regelmäßig an einen Chat gesendet wird.
            </p>
          ) : null}
          <ul className="sched-list">
            {(list ?? []).map((s) => {
              const d = describeSchedule(s, now);
              const failure = describeFailure(s, now);
              const path = targetOf(s);
              return (
                <li key={s.id} className={`sched-row${failure ? ' failed' : ''}`} data-testid="schedule-row">
                  <div className="sched-main">
                    <button
                      className="sched-name"
                      onClick={() => {
                        closePanel();
                        request('reveal', { path });
                      }}
                    >
                      {displayName(path)}
                      {s.target.kind === 'flow' ? <span className="muted"> · Flow</span> : null}
                    </button>
                    <span className="sched-text">{s.text || 'Flow starten'}</span>
                    <span className="sched-meta">
                      <b>{d.rule}</b> · {s.every ? 'nächster Lauf ' : ''}
                      {d.next}
                    </span>
                    {failure ? (
                      <span className="sched-error" data-testid="schedule-error">
                        <span className="dot" data-status="error" />
                        {failure}
                      </span>
                    ) : null}
                  </div>
                  <button className="icon-btn sm sched-del" aria-label="Zeitplan löschen" title="Zeitplan löschen" onClick={() => void remove(s)}>
                    <X size={14} strokeWidth={1.75} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <NewSchedule now={now} />
      </div>
    </>
  );
}

function NewSchedule({ now }: { now: number }) {
  const presetTarget = usePanels((s) => s.scheduleTarget);
  const index = useVault((s) => s.index);
  const chats = useMemo(
    () =>
      Object.values(index)
        .filter((e) => e.kind === 'chat')
        .map((e) => e.path)
        .sort((a, b) => a.localeCompare(b, 'de')),
    [index],
  );
  const [target, setTarget] = useState(presetTarget ?? '');
  const [text, setText] = useState('');
  const [when, setWhen] = useState<When>('h1');
  const [clock, setClock] = useState('');
  const [repeat, setRepeat] = useState<Repeat>('off');
  const [daily, setDaily] = useState('09:00');
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!presetTarget) return;
    setTarget(presetTarget);
    formRef.current?.scrollIntoView({ block: 'end' });
    textRef.current?.focus({ preventScroll: true });
  }, [presetTarget]);
  const effectiveTarget = chats.includes(target) ? target : (chats[0] ?? '');

  const every = REPEATS.find((r) => r.id === repeat)?.every;
  const at = every ? null : whenToAt(when, clock, now);
  // Daily: the first date at the chosen time (today if still ahead, else tomorrow); the server keeps that time.
  const startAt = every?.unit === 'days' ? parseClock(daily, now) : null;
  const clockBad = (!every && when === 'clock' && at === null) || (every?.unit === 'days' && startAt === null);
  const ready = !!effectiveTarget && text.trim().length > 0 && !clockBad && !busy;

  const preview = every
    ? every.unit === 'days'
      ? startAt
        ? `Täglich um ${daily.trim().replace('.', ':').padStart(5, '0')}, zuerst ${fmtWhen(startAt, now)}.`
        : 'Gib die Uhrzeit so ein: 09:00'
      : `Erster Versand ${fmtIn(everyMs(every))}, danach ${REPEATS.find((r) => r.id === repeat)!.label}.`
    : at
      ? `Wird gesendet ${fmtIn(at - now)} · ${fmtWhen(at, now)}`
      : 'Gib die Uhrzeit so ein: 18:30';

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const body = { target: { kind: 'chat' as const, path: effectiveTarget }, text: text.trim() };
      const made = await api.schedules.create(every ? { ...body, every, ...(startAt ? { startAt } : {}) } : { ...body, at: at! });
      setText('');
      toast(`Eingeplant: ${describeSchedule(made).rule}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h3 className="section-title">Neu</h3>
      {chats.length === 0 ? (
        <p className="panel-note">Lege zuerst einen Chat an, dann kannst du ihm etwas für später schicken.</p>
      ) : (
        <form
          ref={formRef}
          className="sched-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="field">
            <label htmlFor="sched-target">An</label>
            <select id="sched-target" className="input" value={effectiveTarget} onChange={(e) => setTarget(e.target.value)}>
              {chats.map((p) => (
                <option key={p} value={p}>
                  {p.replace(/\.chat$/, '')}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sched-text">Nachricht</label>
            <textarea
              id="sched-text"
              ref={textRef}
              className="input"
              rows={3}
              placeholder="Was soll der Chat dann tun?"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
          </div>
          {!every ? (
            <div className="field">
              <label>Wann</label>
              <div className="chips" role="group" aria-label="Wann">
                {WHENS.map((w) => (
                  <button type="button" key={w.id} className={`chip${when === w.id ? ' accent' : ''}`} aria-pressed={when === w.id} onClick={() => setWhen(w.id)}>
                    {w.label}
                  </button>
                ))}
              </div>
              {when === 'clock' ? (
                <input
                  className="input clock-input"
                  inputMode="numeric"
                  placeholder="18:30"
                  aria-label="Uhrzeit"
                  value={clock}
                  autoFocus
                  onChange={(e) => setClock(e.target.value)}
                />
              ) : null}
            </div>
          ) : null}
          <div className="field">
            <label>Wiederholen</label>
            <div className="chips" role="group" aria-label="Wiederholen">
              {REPEATS.map((r) => (
                <button type="button" key={r.id} className={`chip${repeat === r.id ? ' accent' : ''}`} aria-pressed={repeat === r.id} onClick={() => setRepeat(r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            {every?.unit === 'days' ? (
              <label className="sched-daily">
                um
                <input className="input clock-input" inputMode="numeric" placeholder="09:00" aria-label="Uhrzeit (täglich)" value={daily} onChange={(e) => setDaily(e.target.value)} />
              </label>
            ) : null}
          </div>
          <p className={`sched-preview${clockBad ? ' bad' : ''}`}>{preview}</p>
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={!ready}>
              Einplanen
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
