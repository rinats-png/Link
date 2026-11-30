import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { CanvasGroupNode, CanvasNode, EffortLevel, FlowConfig, FlowSchedule } from '@shared/types';
import { api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { fetchChat, useChats } from '../../store/chats';
import { toast } from '../../ui/overlays';
import { formatShortcut } from '../../lib/commands';
import { getCanvasStore } from '../api';
import { flowMembers } from './state';
import { PRODUCT_NAME } from '../../lib/product';
import { EFFORT_LABEL, toneVar } from '../../views/chat/util';

/** Renders a dialog in its own root above everything; `close` unmounts it. */
export function mountOverlay(render: (close: () => void) => ReactNode): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const close = () => {
    root.unmount();
    host.remove();
  };
  root.render(render(close));
}

/** Shared frame of the flow dialogs: Esc cancels, Mod+Enter saves. */
export function Dialog({
  title,
  text,
  wide,
  onClose,
  onSave,
  saveLabel = 'Speichern',
  children,
}: {
  title: string;
  text?: string;
  wide?: boolean;
  onClose: () => void;
  onSave: () => void;
  saveLabel?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('textarea, input, select, button.primary');
    el?.focus();
  }, []);
  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className={`dialog flow-dialog${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.stopPropagation(), onClose());
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), onSave());
        }}
      >
        <h2>{title}</h2>
        {text ? <p>{text}</p> : null}
        <div className="flow-dialog-body">{children}</div>
        <div className="dialog-actions">
          <span className="flow-dialog-hint">{formatShortcut('Mod+Enter')}</span>
          <button className="btn ghost" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn primary" onClick={onSave}>
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function currentFlow(canvas: string, groupId: string): FlowConfig {
  const g = getCanvasStore(canvas).state.index[groupId] as CanvasGroupNode | undefined;
  return g?.flow ?? {};
}

/** Writes part of a flow's config into the canvas file (one undo step). */
export function setFlow(canvas: string, groupId: string, patch: Partial<FlowConfig>): void {
  const flow: FlowConfig = { ...currentFlow(canvas, groupId), ...patch };
  for (const k of Object.keys(flow) as (keyof FlowConfig)[]) if (flow[k] === undefined) delete flow[k];
  getCanvasStore(canvas).updateNode(groupId, { flow } as Partial<CanvasNode>);
}

// ───────────── Auftrag ─────────────

export function openBrief(canvas: string, groupId: string): void {
  mountOverlay((close) => <BriefDialog canvas={canvas} groupId={groupId} close={close} />);
}

function BriefDialog({ canvas, groupId, close }: { canvas: string; groupId: string; close: () => void }) {
  const [text, setText] = useState(currentFlow(canvas, groupId).brief ?? '');
  return (
    <Dialog
      title="Auftrag des Flows"
      text="Ziel und Grenzen für den ganzen Flow. Jeder Chat im Flow bekommt ihn mit allem, was ihn erreicht."
      wide
      onClose={close}
      onSave={() => {
        setFlow(canvas, groupId, { brief: text.trim() || undefined });
        close();
      }}
    >
      <textarea
        className="input flow-brief"
        aria-label="Auftrag"
        placeholder="z. B. Für Eltern, einfache Worte, höchstens 300 Wörter."
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </Dialog>
  );
}

// ───────────── Rollen ─────────────

export function openRoles(canvas: string, groupId: string): void {
  mountOverlay((close) => <RolesDialog canvas={canvas} groupId={groupId} close={close} />);
}

type ChatMeta = { provider: string; model: string; effort: EffortLevel | '' };
const modelName = (p: { models: { id: string; label: string }[] } | undefined, id: string) => p?.models.find((x) => x.id === id)?.label ?? id;

function RolesDialog({ canvas, groupId, close }: { canvas: string; groupId: string; close: () => void }) {
  const chats = flowMembers(canvas, groupId).filter((n): n is Extract<CanvasNode, { type: 'file' }> => n.type === 'file' && n.file.endsWith('.chat'));
  const [jobs, setJobs] = useState<Record<string, string>>(() => ({ ...(currentFlow(canvas, groupId).jobs ?? {}) }));
  const providers = useChats((s) => s.providers);
  // KI and model of each chat as they are now (`was`) and as chosen here (`meta`).
  const [was, setWas] = useState<Record<string, ChatMeta>>({});
  const [meta, setMeta] = useState<Record<string, ChatMeta>>({});
  /** Per chat: the model name that was dropped because the newly chosen KI does not have it. */
  const [reset, setReset] = useState<Record<string, string>>({});
  useEffect(() => {
    void useChats.getState().loadProviders(true).catch(() => {});
    for (const c of chats) {
      void fetchChat(c.file)
        .then((f) => {
          const m: ChatMeta = { provider: f.provider, model: f.model || 'default', effort: f.effort ?? '' };
          setWas((w) => ({ ...w, [c.id]: m }));
          setMeta((x) => (x[c.id] ? x : { ...x, [c.id]: m }));
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = () => {
    const keep = new Set(chats.map((c) => c.id));
    const clean = Object.fromEntries(Object.entries(jobs).filter(([id, t]) => t.trim() && (keep.has(id) || !chats.length)).map(([id, t]) => [id, t.trim()]));
    setFlow(canvas, groupId, { jobs: Object.keys(clean).length ? clean : undefined });
    for (const c of chats) {
      const m = meta[c.id];
      const w = was[c.id];
      if (!m || !w || (m.provider === w.provider && m.model === w.model && m.effort === w.effort)) continue;
      api.chats.setMeta(c.file, { provider: m.provider, model: m.model, effort: m.effort as EffortLevel }).catch((err: Error) => toast(`${displayName(c.file)}: ${err.message}`));
    }
    close();
  };
  return (
    <Dialog title="Rollen" text="Was jeder Chat in diesem Flow tut und mit welcher KI. Die Rolle geht mit jeder Nachricht an diesen Chat mit." wide onClose={close} onSave={save}>
      {chats.length === 0 ? (
        <p className="flow-dialog-empty">Im Rahmen liegt noch kein Chat.</p>
      ) : (
        <div className="flow-roles">
          {chats.map((c) => {
            const name = displayName(c.file);
            const m = meta[c.id];
            const p = providers.find((x) => x.id === m?.provider);
            return (
              <div key={c.id} className="flow-role">
                <div className="flow-role-head">
                  <span className="flow-role-name">{name}</span>
                  {m ? (
                    <span className="flow-role-ki">
                      <span className="flow-role-tone" style={{ background: toneVar(m.provider) }} aria-hidden />
                      <select
                        className="input"
                        aria-label={`KI von ${name}`}
                        value={m.provider}
                        onChange={(e) => {
                          // A model the new KI does not have falls back to the KI's own default (said below).
                          const next = providers.find((x) => x.id === e.target.value);
                          const keeps = next?.models.some((x) => x.id === m.model);
                          setMeta((x) => ({ ...x, [c.id]: { provider: e.target.value, model: keeps ? m.model : 'default', effort: m.effort && next?.efforts?.includes(m.effort) ? m.effort : '' } }));
                          setReset((r) => ({ ...r, [c.id]: !keeps && m.model !== 'default' ? modelName(p, m.model) : '' }));
                        }}
                      >
                        {!p && <option value={m.provider}>{m.provider}</option>}
                        {providers.map((x) => (
                          <option key={x.id} value={x.id} disabled={!x.available && x.id !== m.provider}>
                            {x.available || x.id === m.provider ? x.name : `${x.name} – nicht verfügbar`}
                          </option>
                        ))}
                      </select>
                      <select
                        className="input"
                        aria-label={`Modell von ${name}`}
                        value={m.model}
                        onChange={(e) => {
                          setMeta((x) => ({ ...x, [c.id]: { ...m, model: e.target.value } }));
                          setReset((r) => ({ ...r, [c.id]: '' }));
                        }}
                      >
                        <option value="default">Vorgabe der KI{p?.defaultModel ? ` (${modelName(p, p.defaultModel)})` : ''}</option>
                        {(p?.models ?? [])
                          .filter((x) => x.id !== 'default')
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.id === 'auto' ? 'Automatisch' : x.label}
                            </option>
                          ))}
                        {/* A stored model this KI does not have: shown as what it is, never offered as a choice. */}
                        {m.model !== 'default' && !(p?.models ?? []).some((x) => x.id === m.model) && (
                          <option value={m.model}>
                            {m.model} (bei {p?.name ?? m.provider} nicht vorhanden)
                          </option>
                        )}
                      </select>
                      {p?.efforts?.length ? (
                        <select
                          className="input flow-role-effort"
                          aria-label={`Aufwand von ${name}`}
                          value={m.effort}
                          onChange={(e) => setMeta((x) => ({ ...x, [c.id]: { ...m, effort: e.target.value as ChatMeta['effort'] } }))}
                        >
                          <option value="">Aufwand: automatisch</option>
                          {p.efforts.map((e) => (
                            <option key={e} value={e}>
                              Aufwand: {EFFORT_LABEL[e]}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </span>
                  ) : null}
                </div>
                {p && !p.available ? <p className="flow-role-hint">{p.hint ?? `${p.name} ist nicht verfügbar.`}</p> : null}
                {reset[c.id] ? (
                  <p className="flow-role-hint">
                    {p?.name ?? m?.provider} hat kein Modell „{reset[c.id]}“. Der Chat nimmt die Vorgabe der KI.
                  </p>
                ) : null}
                <textarea
                  className="input"
                  rows={2}
                  aria-label={`Rolle von ${name}`}
                  placeholder="Was soll dieser Chat tun?"
                  value={jobs[c.id] ?? ''}
                  onChange={(e) => setJobs((j) => ({ ...j, [c.id]: e.target.value }))}
                />
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

// ───────────── Zeitplan ─────────────

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
type Every = 'off' | FlowSchedule['every'];

export function scheduleLabel(s: FlowSchedule | undefined): string | null {
  if (!s || s.paused) return null;
  if (s.every === 'hour') return `stündlich um :${(s.at ?? '00').replace(/^.*:/, '').padStart(2, '0')}`;
  if (s.every === 'day') return `täglich um ${s.at ?? '09:00'}`;
  return `${WEEKDAYS[s.weekday ?? 1]}s um ${s.at ?? '09:00'}`;
}

export function openSchedule(canvas: string, groupId: string): void {
  mountOverlay((close) => <ScheduleDialog canvas={canvas} groupId={groupId} close={close} />);
}

function ScheduleDialog({ canvas, groupId, close }: { canvas: string; groupId: string; close: () => void }) {
  const cur = currentFlow(canvas, groupId).schedule;
  const [every, setEvery] = useState<Every>(cur ? cur.every : 'off');
  const [time, setTime] = useState(cur?.every !== 'hour' && cur?.at ? cur.at : '09:00');
  const [minute, setMinute] = useState(cur?.every === 'hour' ? Number((cur.at ?? '0').replace(/^.*:/, '')) || 0 : 0);
  const [weekday, setWeekday] = useState(cur?.weekday ?? 1);
  const [text, setText] = useState(cur?.text ?? '');
  const save = () => {
    if (every === 'off') setFlow(canvas, groupId, { schedule: undefined });
    else {
      const s: FlowSchedule = { every, text: text.trim() || undefined };
      if (every === 'hour') s.at = `00:${String(Math.min(59, Math.max(0, minute))).padStart(2, '0')}`;
      else s.at = time || '09:00';
      if (every === 'week') s.weekday = weekday;
      setFlow(canvas, groupId, { schedule: s });
    }
    close();
  };
  const OPTIONS: [Every, string][] = [
    ['off', 'Aus'],
    ['hour', 'Stündlich'],
    ['day', 'Täglich'],
    ['week', 'Wöchentlich'],
  ];
  return (
    <Dialog title="Zeitplan" text={`Der Flow startet von selbst, solange ${PRODUCT_NAME} läuft.`} onClose={close} onSave={save}>
      <div className="segmented flow-every" role="group" aria-label="Wie oft">
        {OPTIONS.map(([v, l]) => (
          <button key={v} aria-pressed={every === v} onClick={() => setEvery(v)}>
            {l}
          </button>
        ))}
      </div>
      {every !== 'off' && (
        <>
          <div className="flow-when">
            {every === 'week' && (
              <select className="input" aria-label="Wochentag" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <option key={d} value={d}>
                    {WEEKDAYS[d]}
                  </option>
                ))}
              </select>
            )}
            {every === 'hour' ? (
              <label className="flow-inline">
                <span>zur Minute</span>
                <input className="input" type="number" min={0} max={59} aria-label="Minute" value={minute} onChange={(e) => setMinute(Number(e.target.value))} />
              </label>
            ) : (
              <label className="flow-inline">
                <span>um</span>
                <input className="input" type="time" aria-label="Uhrzeit" value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
            )}
          </div>
          <div className="field">
            <label htmlFor="flow-sched-text">Womit er startet</label>
            <textarea
              id="flow-sched-text"
              className="input"
              rows={3}
              placeholder="Leer: jeder Start-Chat beginnt mit seiner Rolle."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
        </>
      )}
    </Dialog>
  );
}

// ───────────── Obergrenzen ─────────────

export function openBudget(canvas: string, groupId: string): void {
  mountOverlay((close) => <BudgetDialog canvas={canvas} groupId={groupId} close={close} />);
}

function BudgetDialog({ canvas, groupId, close }: { canvas: string; groupId: string; close: () => void }) {
  const cur = currentFlow(canvas, groupId).budget;
  const [hops, setHops] = useState(cur?.maxHops ? String(cur.maxHops) : '');
  const [cost, setCost] = useState(cur?.maxCostUsd ? String(cur.maxCostUsd) : '');
  const save = () => {
    const maxHops = Math.round(Number(hops));
    const maxCostUsd = Number(cost.replace(',', '.'));
    const budget = { maxHops: maxHops > 0 ? maxHops : undefined, maxCostUsd: maxCostUsd > 0 ? maxCostUsd : undefined };
    setFlow(canvas, groupId, { budget: budget.maxHops || budget.maxCostUsd ? JSON.parse(JSON.stringify(budget)) : undefined });
    close();
  };
  return (
    <Dialog title="Obergrenzen" text="Wird eine Grenze erreicht, hält der Flow an und fragt dich." onClose={close} onSave={save}>
      <div className="flow-budget">
        <label className="field">
          <span className="flow-label">Weitergaben je Lauf</span>
          <input className="input" type="number" min={1} placeholder="24" value={hops} onChange={(e) => setHops(e.target.value)} />
        </label>
        <label className="field">
          <span className="flow-label">Kosten je Lauf in $</span>
          <input className="input" inputMode="decimal" placeholder="ohne Grenze" value={cost} onChange={(e) => setCost(e.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}
