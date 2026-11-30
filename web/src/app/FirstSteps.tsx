import { Check, Circle, X } from 'lucide-react';
import { hideFirstSteps, useFirstSteps, type FirstStep } from '../store/firstSteps';
import { startChat, startPingPong, startProject, startSideBySide } from './starts';

const STEPS: { id: FirstStep; label: string; run: () => void }[] = [
  { id: 'chat', label: 'Einem Agenten schreiben', run: () => void startChat() },
  { id: 'canvas', label: 'Zwei Agenten nebeneinander', run: () => void startSideBySide() },
  { id: 'connect', label: 'Zwei Agenten verbinden', run: () => void startPingPong() },
  { id: 'project', label: 'Eigenen Ordner verknüpfen', run: startProject },
];

/** A short list at the foot of the sidebar; each step ticks itself off when done. Gone once all are done or put away. */
export function FirstSteps() {
  const done = useFirstSteps((s) => s.done);
  const hidden = useFirstSteps((s) => s.hidden);
  if (hidden || STEPS.every((s) => done.includes(s.id))) return null;
  return (
    <section className="foot-section first-steps" aria-label="Erste Schritte">
      <div className="foot-head">
        <span className="foot-title">Erste Schritte</span>
        <span className="first-count">
          {STEPS.filter((s) => done.includes(s.id)).length} von {STEPS.length}
        </span>
        <button className="icon-btn sm" aria-label="Erste Schritte ausblenden" title="Ausblenden" onClick={hideFirstSteps}>
          <X size={13} />
        </button>
      </div>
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
    </section>
  );
}
