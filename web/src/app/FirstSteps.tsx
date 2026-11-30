import { useState } from 'react';
import { ArrowLeftRight, Check, ChevronRight, Circle, Columns2, FolderSymlink, MessageSquare, X, type LucideIcon } from 'lucide-react';
import { hideFirstSteps, useFirstSteps, type FirstStep } from '../store/firstSteps';
import { startChat, startProject, startSideBySide, startTogether } from './starts';

/** The four ways in: the tiles of the start view and the steps in the sidebar are this one list. */
export const STEPS: { id: FirstStep; label: string; text: string; icon: LucideIcon; run: () => void }[] = [
  { id: 'chat', label: 'Einem Agenten schreiben', text: 'Ein Chat: Du schreibst, eine KI antwortet und arbeitet in deinen Dateien.', icon: MessageSquare, run: () => void startChat() },
  {
    id: 'canvas',
    label: 'Zwei Agenten nebeneinander',
    text: 'Eine Canvas – eine freie Fläche – mit zwei Chats, die gleichzeitig arbeiten.',
    icon: Columns2,
    run: () => void startSideBySide(),
  },
  {
    id: 'connect',
    label: 'Agenten zusammenarbeiten lassen',
    text: 'Eine Arbeitsweise wählen – etwa: einer baut, ein zweiter prüft. Du gibst nur die Aufgabe.',
    icon: ArrowLeftRight,
    run: startTogether,
  },
  {
    id: 'project',
    label: 'Eigenen Ordner verknüpfen',
    text: 'Agenten arbeiten dann direkt in einem Ordner auf deinem Rechner, etwa deinem Code-Projekt.',
    icon: FolderSymlink,
    run: startProject,
  },
];

/**
 * One line at the foot of the sidebar: how many of the first steps are done. A click unfolds the list; each step
 * ticks itself off. Gone once all are done or put away.
 */
export function FirstSteps() {
  const done = useFirstSteps((s) => s.done);
  const hidden = useFirstSteps((s) => s.hidden);
  const [open, setOpen] = useState(false);
  const count = STEPS.filter((s) => done.includes(s.id)).length;
  if (hidden || count === STEPS.length) return null;
  return (
    <section className="foot-section first-steps" aria-label="Erste Schritte">
      <div className="first-head">
        <button className="foot-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight size={13} className={`foot-chevron${open ? ' open' : ''}`} aria-hidden />
          <span className="foot-title">Erste Schritte</span>
          <span className="first-count">
            {count} von {STEPS.length}
          </span>
          <span className="first-bar" aria-hidden>
            <i style={{ width: `${(count / STEPS.length) * 100}%` }} />
          </span>
        </button>
        <button className="icon-btn sm" aria-label="Erste Schritte ausblenden" title="Ausblenden" onClick={hideFirstSteps}>
          <X size={13} />
        </button>
      </div>
      {open && (
        <ul className="foot-list">
          {STEPS.map((s) => {
            const ok = done.includes(s.id);
            return (
              <li key={s.id}>
                <button className={`foot-item first-step${ok ? ' is-done' : ''}`} onClick={s.run} aria-label={ok ? `${s.label} (erledigt)` : s.label}>
                  {ok ? <Check size={13} aria-hidden /> : <Circle size={13} aria-hidden />}
                  <span className="foot-name">{s.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
