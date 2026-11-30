import { create } from 'zustand';

export type PanelKind = 'usage' | 'schedules' | 'skills';

interface PanelState {
  open: PanelKind | null;
  /** Chat the schedule form starts with. */
  scheduleTarget: string | null;
}

export const usePanels = create<PanelState>(() => ({ open: null, scheduleTarget: null }));

export function openPanel(kind: PanelKind, opts: { target?: string } = {}): void {
  usePanels.setState({ open: kind, scheduleTarget: kind === 'schedules' ? (opts.target ?? null) : null });
}

export function closePanel(): void {
  usePanels.setState({ open: null });
}

export function togglePanel(kind: PanelKind): void {
  if (usePanels.getState().open === kind) closePanel();
  else openPanel(kind);
}

// Dev/test hook: lets Playwright open a panel without the command palette.
if (typeof window !== 'undefined') (window as unknown as { __tesseraPanels?: unknown }).__tesseraPanels = { usePanels, openPanel, closePanel };
