import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { closePanel, usePanels, type PanelKind } from './store';
import { UsagePanel } from './UsagePanel';
import { SchedulesPanel } from './SchedulesPanel';
import { SkillsPanel } from './SkillsPanel';
import './panels.css';

const TITLE: Record<PanelKind, string> = { usage: 'Verbrauch', schedules: 'Zeitpläne', skills: 'Skills' };

/** Renders the open panel as a side sheet over the workspace. Esc or a click beside it closes it. */
export function PanelHost() {
  const open = usePanels((s) => s.open);
  const ref = useRef<HTMLElement>(null);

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

  if (!open) return null;
  return (
    <div className="panel-scrim" data-panel-host onPointerDown={(e) => e.target === e.currentTarget && closePanel()}>
      <aside key={open} ref={ref} className="panel" role="dialog" aria-label={TITLE[open]} tabIndex={-1} data-panel={open}>
        {open === 'usage' ? <UsagePanel title={TITLE.usage} /> : null}
        {open === 'schedules' ? <SchedulesPanel title={TITLE.schedules} /> : null}
        {open === 'skills' ? <SkillsPanel title={TITLE.skills} /> : null}
        <button className="icon-btn panel-close" aria-label="Schließen" onClick={closePanel}>
          <X size={16} strokeWidth={1.75} />
        </button>
      </aside>
    </div>
  );
}
