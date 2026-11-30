import { useEffect } from 'react';
import { X } from 'lucide-react';
import { closePanel, usePanels, type PanelKind } from './store';
import { usePresence } from '../ui/motion';
import { UsagePanel } from './UsagePanel';
import { SchedulesPanel } from './SchedulesPanel';
import { SkillsPanel } from './SkillsPanel';
import './panels.css';

const TITLE: Record<PanelKind, string> = { usage: 'Verbrauch', schedules: 'Zeitpläne', skills: 'Skills' };

/** Renders the open panel as a side sheet over the workspace. Esc or a click beside it closes it. */
export function PanelHost() {
  const open = usePanels((s) => s.open);
  // The panel slides out before it leaves the DOM (styles in panels.css).
  const { shown, ref, state, instant } = usePresence<PanelKind, HTMLElement>(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A menu or dialog above the panel closes first.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.menu.fixed, .overlay')) return;
      e.preventDefault();
      closePanel();
    };
    window.addEventListener('keydown', onKey);
    ref.current?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!shown) return null;
  return (
    <div
      className="panel-scrim"
      data-panel-host={state === 'open' ? '' : undefined}
      data-state={state}
      onPointerDown={(e) => e.target === e.currentTarget && closePanel()}
    >
      <aside
        ref={ref}
        className="panel"
        role="dialog"
        aria-label={TITLE[shown]}
        tabIndex={-1}
        data-panel={shown}
        data-state={state}
        data-instant={instant || undefined}
        inert={state === 'closed' || undefined}
      >
        {shown === 'usage' ? <UsagePanel title={TITLE.usage} /> : null}
        {shown === 'schedules' ? <SchedulesPanel title={TITLE.schedules} /> : null}
        {shown === 'skills' ? <SkillsPanel title={TITLE.skills} /> : null}
        <button className="icon-btn panel-close" aria-label="Schließen" title="Schließen" onClick={closePanel}>
          <X size={16} strokeWidth={1.75} />
        </button>
      </aside>
    </div>
  );
}
