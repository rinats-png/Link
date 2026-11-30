import { Fragment, useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import type { EffortLevel, FlowTemplate, FlowTemplateRole, PermissionMode, ProviderInfo, RoleSetup } from '@shared/types';
import { api } from '../../lib/api';
import { formatShortcut, registerCommand } from '../../lib/commands';
import { displayName } from '../../lib/paths';
import { nearestEffort, READINESS_LABEL, readiness } from '../../lib/providers';
import { openSettings, revealInSidebar } from '../../app/shell';
import { markStep } from '../../store/firstSteps';
import { useTabs } from '../../store/tabs';
import { useVault } from '../../store/vault';
import { usePointerEntry } from '../../ui/motion';
import { toast } from '../../ui/overlays';
import { useModal } from '../../ui/useModal';
import { EFFORT_LABEL, PERMISSION_LABEL, toneVar } from '../../views/chat/util';
import { getCanvasStore, revealInCanvas } from '../api';
import { getActiveCanvas } from '../commands';
import { mountOverlay } from './dialogs';
import { useFlowUi } from './menus';
import { FlowSketch } from './sketch';
import { refreshFlow, reportError } from './state';
import './modes.css';

/**
 * "Agenten zusammenarbeiten lassen": pick a way of working (a flow template), see who plays which role with which KI,
 * model, effort and rights, change that, optionally give the task, and make it. One window, no steps.
 */

/** Where the flow goes; without it, a new folder with its own canvas. */
export interface ModesTarget {
  canvas: string;
  /** Top-left corner of the new frame, in canvas coordinates. */
  at: { x: number; y: number };
}

let open = false;

/** Opens the dialog. Without `target`: the canvas the user works in right now, else a new one. */
export function openModes(target?: ModesTarget): void {
  if (open) return;
  open = true;
  const active = getActiveCanvas();
  const mid = active ? getCanvasStore(active).controller?.viewCenter() : undefined;
  const where = target ?? (active && mid ? { canvas: active, at: { x: mid.x - 500, y: mid.y - 300 } } : undefined);
  mountOverlay((close) => <ModesDialog target={where} close={() => ((open = false), close())} />);
}

registerCommand({ id: 'flow.modes', title: 'Agenten zusammenarbeiten lassen …', group: 'Neu', keywords: 'arbeitsweise vorlage flow rollen prüfen bauen rat', run: () => openModes() });

interface Choice {
  provider: string;
  /** `default`: whatever the KI itself uses. */
  model: string;
  /** Empty: the KI decides. */
  effort: EffortLevel | '';
  permission: PermissionMode;
}

const PERMISSIONS = Object.keys(PERMISSION_LABEL) as PermissionMode[];

/** What the server would cast for this role right now. */
const preset = (r: FlowTemplateRole): Choice => ({ provider: r.provider ?? r.prefer[0] ?? '', model: r.model ?? 'default', effort: r.effort ?? '', permission: r.permission ?? 'edits' });
const same = (a: Choice, b: Choice) => a.provider === b.provider && a.model === b.model && a.effort === b.effort && a.permission === b.permission;

/** Templates whose roles are cast across several KIs come first; the others follow under their own heading. */
const isCast = (t: FlowTemplate) => !!t.setup?.some((r) => r.prefer.length > 1);
const firstSentence = (s: string) => /^.*?[.!?](?=\s|$)/.exec(s)?.[0] ?? s;
const code = (s: string) => s.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

/** Brings a frame that was just written into view, also on a canvas that is open already (its file change arrives a moment later). */
function showFrame(canvas: string, groupId: string): void {
  const store = getCanvasStore(canvas);
  if (store.state.index[groupId] && store.controller?.reveal(groupId)) return;
  revealInCanvas(canvas, groupId);
  const off = store.store.subscribe((s) => {
    if (!s.index[groupId] || !store.controller) return;
    off();
    store.controller.reveal(groupId);
  });
  setTimeout(off, 5000);
}

function ModesDialog({ target, close }: { target?: ModesTarget; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const taskRef = useRef<HTMLTextAreaElement>(null);
  const enter = usePointerEntry();
  useModal(ref, close, listRef);
  const [templates, setTemplates] = useState<FlowTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [id, setId] = useState('');
  /** The user's choices, per template and role; a role not in here keeps the server's cast. */
  const [picks, setPicks] = useState<Record<string, Record<string, Choice>>>({});
  const [task, setTask] = useState('');
  const [busy, setBusy] = useState(false);
  /** A canvas made by a first try that then failed: the next try uses it instead of making another. */
  const made = useRef<string | null>(null);

  useEffect(() => {
    api.flows
      .templates()
      .then((list) => {
        const sorted = [...list.filter(isCast), ...list.filter((t) => !isCast(t))];
        setTemplates(sorted);
        setId(sorted[0]?.id ?? '');
      })
      .catch((err: Error) => setError(`Die Arbeitsweisen ließen sich nicht laden: ${err.message}`));
  }, []);

  const tpl = templates?.find((t) => t.id === id);
  const roles = tpl?.setup ?? [];
  const pickOf = (r: FlowTemplateRole) => picks[id]?.[r.key] ?? preset(r);
  const setPick = (r: FlowTemplateRole, patch: Partial<Choice>) => setPicks((all) => ({ ...all, [id]: { ...all[id], [r.key]: { ...pickOf(r), ...patch } } }));
  const kis: ProviderInfo[] = roles[0]?.allowed ?? [];
  const ready = kis.filter((p) => p.available);
  const onlyDemo = ready.length > 0 && ready.every((p) => p.id === 'demo');
  const allDemo = !onlyDemo && roles.length > 0 && roles.every((r) => r.provider === 'demo');
  const firstOther = templates?.find((t) => !isCast(t))?.id;
  /** Why the server did not take a role's first KI. Moot once the user chose one; with only the demo agent ready, one sentence says it for all. */
  const noteOf = (r: FlowTemplateRole) => (r.note && !onlyDemo && pickOf(r).provider === preset(r).provider ? r.note : undefined);
  // KIs that cannot be chosen, with what to do about it — unless a role's note says exactly that already.
  const unready = kis.filter((p) => !p.available && !roles.some((r) => p.hint && noteOf(r)?.includes(p.hint)));

  useEffect(() => {
    if (id) document.getElementById(`mode-${id}`)?.scrollIntoView({ block: 'nearest' });
  }, [id]);

  const move = (to: number) => {
    if (!templates?.length) return;
    setId(templates[Math.max(0, Math.min(templates.length - 1, to))]!.id);
  };
  const onListKey = (e: React.KeyboardEvent) => {
    const at = templates?.findIndex((t) => t.id === id) ?? -1;
    if (e.key === 'ArrowDown') move(at + 1);
    else if (e.key === 'ArrowUp') move(at - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(Infinity);
    else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) taskRef.current?.focus(); // chosen: next comes the task
    else return;
    e.preventDefault();
  };

  const create = async () => {
    if (!tpl || busy) return;
    setBusy(true);
    setError(null);
    const chosen: Record<string, RoleSetup> = {};
    for (const r of roles) {
      const [p, was] = [pickOf(r), preset(r)];
      if (same(p, was)) continue;
      // The KI only when it is another one: a role that keeps its KI keeps the server's note about it.
      chosen[r.key] = { model: p.model, permission: p.permission, ...(p.provider !== was.provider ? { provider: p.provider } : {}), ...(p.effort ? { effort: p.effort } : {}) };
    }
    let canvas = target?.canvas ?? made.current;
    let flow: Awaited<ReturnType<typeof api.flows.fromTemplate>>;
    try {
      if (!canvas) {
        const vault = useVault.getState();
        const folder = (await vault.create('', 'folder', tpl.name)).path;
        canvas = made.current = (await vault.create(folder, 'canvas', tpl.name)).path;
      }
      const at = target?.at ?? { x: 0, y: 0 };
      flow = await api.flows.fromTemplate(canvas, tpl.id, Math.round(at.x), Math.round(at.y), chosen);
      // "Aufwand: Automatisch" cannot be said in `roles` (a role without effort gets the template's): set it afterwards.
      const auto = flow.roles.filter((r) => chosen[r.key] && !chosen[r.key]!.effort && r.effort);
      const failed = (r: { name: string }) => (err: Error) => toast(`${r.name}: Aufwand „Automatisch“ ließ sich nicht setzen (${err.message})`);
      await Promise.all(auto.map((r) => api.chats.setMeta(r.path, { effort: '' as EffortLevel }).catch(failed(r))));
    } catch (err) {
      setError(`Anlegen ging nicht: ${(err as Error).message}`);
      setBusy(false);
      return;
    }
    close();
    if (!target) revealInSidebar(canvas);
    useTabs.getState().open(canvas);
    showFrame(canvas, flow.groupId);
    markStep('connect');
    // What the server cast differently, as a reminder: the first reason of each note (the dialog showed all of them).
    const notes = flow.roles.filter((r) => r.note).map((r) => `${r.name}: ${r.note!.replace(/ · [^;]*/, '')}`);
    if (notes.length) toast(onlyDemo ? 'Alle Rollen spielt der Demo-Agent: Keine andere KI ist bereit.' : notes.join(' · ').replace(/`/g, ''), { ms: 12000 });
    const text = task.trim();
    const { groupId } = flow;
    if (!text) return useFlowUi.setState({ start: { canvas, groupId } });
    api.flows.start(canvas, groupId, text).then(
      () => refreshFlow(canvas, groupId),
      (err) => reportError(err, 'Start ging nicht'),
    );
  };

  return (
    <div className="overlay modes-overlay" data-enter={enter} onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={ref}
        className="dialog modes"
        data-enter={enter}
        role="dialog"
        aria-modal="true"
        aria-label="Agenten zusammenarbeiten lassen"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), void create());
        }}
      >
        <header className="modes-head">
          <h2>Agenten zusammenarbeiten lassen</h2>
          <p>Wähle links, wie sie zusammenarbeiten. Rechts steht, wer welche Rolle übernimmt – ändere, was du magst.</p>
        </header>
        <div className="modes-body">
          <div
            ref={listRef}
            className="modes-list"
            role="listbox"
            tabIndex={0}
            aria-label="Arbeitsweisen"
            aria-activedescendant={id ? `mode-${id}` : undefined}
            onKeyDown={onListKey}
          >
            {templates === null && !error ? <p className="modes-quiet">Lädt …</p> : null}
            {templates?.map((t) => (
              <Fragment key={t.id}>
                {t.id === firstOther ? (
                  <div className="modes-sub" role="presentation">
                    Weitere Vorlagen
                  </div>
                ) : null}
                <div id={`mode-${t.id}`} className="modes-item" role="option" aria-selected={t.id === id} onClick={() => setId(t.id)}>
                  <span className="modes-name">{t.name}</span>
                  <FlowSketch template={t} mini />
                  <span className="modes-purpose">{t.purpose ?? t.description}</span>
                </div>
              </Fragment>
            ))}
          </div>
          {tpl ? (
            <section className="modes-detail" aria-label={`Rollen von ${tpl.name}`}>
              <FlowSketch template={tpl} />
              {tpl.steps ? <p className="modes-steps">{tpl.steps}</p> : null}
              {onlyDemo || allDemo ? (
                <p className="modes-say">
                  <Info size={14} strokeWidth={1.75} aria-hidden />
                  {onlyDemo ? (
                    <span>
                      Gerade ist nur der Demo-Agent bereit. Mit ihm kannst du jede Arbeitsweise ohne Konto ausprobieren: Er antwortet mit vorbereiteten Texten, und ein
                      Prüfer bemängelt einmal etwas, bevor er abnimmt.{' '}
                      <button className="modes-link" onClick={() => (close(), openSettings('providers'))}>
                        KIs einrichten
                      </button>
                    </span>
                  ) : (
                    <span>Der Demo-Agent ist deine Standard-KI, darum spielt er hier jede Rolle. Stell einzelne Rollen auf eine andere KI um, wenn du magst.</span>
                  )}
                </p>
              ) : null}
              <div className="modes-roles">
                {roles.map((r) => (
                  <Role key={r.key} role={r} pick={pickOf(r)} set={(patch) => setPick(r, patch)} note={noteOf(r)} />
                ))}
              </div>
              {unready.length ? (
                <ul className="modes-unready" aria-label="Nicht bereit">
                  {unready.map((p) => (
                    <li key={p.id}>
                      <span className="modes-tone" style={{ background: toneVar(p.id) }} aria-hidden />
                      <span>
                        {p.name} – {p.hint ? code(p.hint) : READINESS_LABEL[readiness(p)]}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : (
            <section className="modes-detail" />
          )}
        </div>
        <footer className="modes-foot">
          <label htmlFor="modes-task">
            Aufgabe <span>– wenn du magst. Ohne Aufgabe wird nur angelegt.</span>
          </label>
          <textarea
            ref={taskRef}
            id="modes-task"
            className="input"
            rows={2}
            placeholder="z. B. Bau in src/app eine Suche über alle Notizen ein, mit Tests."
            value={task}
            onChange={(e) => setTask(e.target.value)}
          />
          {error ? (
            <p className="modes-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="dialog-actions">
            <span className="modes-where">
              {tpl ? (target ? `Kommt auf die Canvas „${displayName(target.canvas)}“.` : `Kommt in einen neuen Ordner „${tpl.name}“ in deiner Vault, mit eigener Canvas.`) : null}
            </span>
            <span className="modes-keys">{formatShortcut('Mod+Enter')}</span>
            <button className="btn ghost" onClick={close}>
              Abbrechen
            </button>
            <button className="btn primary" disabled={!tpl || busy} onClick={() => void create()}>
              {task.trim() ? 'Anlegen und starten' : 'Anlegen'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function Role({ role, pick, set, note }: { role: FlowTemplateRole; pick: Choice; set: (patch: Partial<Choice>) => void; note?: string }) {
  const was = preset(role);
  const ki = role.allowed.find((p) => p.id === pick.provider);
  const models = (ki?.models ?? []).filter((m) => m.id !== 'default');
  const modelLabel = (mid: string) => ki?.models.find((m) => m.id === mid)?.label ?? mid;
  const judges = was.permission === 'readonly' && (pick.permission === 'edits' || pick.permission === 'full');
  return (
    <div className="modes-role" role="group" aria-label={role.name}>
      <div className="modes-role-head">
        <span className="modes-tone" style={{ background: toneVar(pick.provider) }} aria-hidden />
        <strong>{role.name}</strong>
        <span className="modes-job" title={role.job}>
          {firstSentence(role.job)}
        </span>
      </div>
      {note ? <p className="modes-note">{code(note)}</p> : null}
      <div className="modes-picks">
        <label>
          <span>KI</span>
          <select
            className="input"
            aria-label={`KI von ${role.name}`}
            value={pick.provider}
            onChange={(e) => {
              // Model and effort follow the KI: kept when the new one has them, else its own default / nearest level.
              const next = role.allowed.find((p) => p.id === e.target.value);
              set({ provider: e.target.value, model: next?.models.some((m) => m.id === pick.model) ? pick.model : 'default', effort: nearestEffort(pick.effort, next?.efforts) });
            }}
          >
            {!ki ? <option value={pick.provider}>{pick.provider}</option> : null}
            {role.allowed.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.available && p.id !== pick.provider} title={p.available ? undefined : p.hint}>
                {p.available ? p.name : `${p.name} – ${READINESS_LABEL[readiness(p)]}`}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Modell</span>
          <select className="input" aria-label={`Modell von ${role.name}`} value={pick.model} onChange={(e) => set({ model: e.target.value })}>
            <option value="default">{ki?.defaultModel ? `Vorgabe: ${modelLabel(ki.defaultModel)}` : 'Vorgabe der KI'}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === 'auto' ? 'Automatisch' : m.label}
              </option>
            ))}
            {pick.model !== 'default' && !models.some((m) => m.id === pick.model) ? <option value={pick.model}>{pick.model}</option> : null}
          </select>
        </label>
        <label>
          <span>Aufwand</span>
          {ki?.efforts?.length ? (
            <select className="input" aria-label={`Aufwand von ${role.name}`} value={pick.effort} onChange={(e) => set({ effort: e.target.value as Choice['effort'] })}>
              <option value="">Automatisch</option>
              {ki.efforts.map((x) => (
                <option key={x} value={x}>
                  {EFFORT_LABEL[x]}
                </option>
              ))}
            </select>
          ) : (
            <span className="modes-none">{ki?.name ?? pick.provider} kennt keine Stufen</span>
          )}
        </label>
        <label>
          <span>Rechte</span>
          <select className="input" aria-label={`Rechte von ${role.name}`} value={pick.permission} onChange={(e) => set({ permission: e.target.value as PermissionMode })}>
            {PERMISSIONS.map((p) => (
              <option key={p} value={p}>
                {PERMISSION_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {judges ? <p className="modes-note">Wer prüft, liest besser nur: Mit Schreibrechten könnte diese Rolle die Arbeit ändern, über die sie urteilen soll.</p> : null}
    </div>
  );
}
