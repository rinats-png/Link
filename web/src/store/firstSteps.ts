import { create } from 'zustand';

/** The short "Erste Schritte" list in the sidebar: which steps are done, and whether the user put it away. */
export type FirstStep = 'chat' | 'canvas' | 'connect' | 'project';

const KEY = 'tessera.firstSteps';

interface Saved {
  done: FirstStep[];
  hidden: boolean;
}

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    return { done: Array.isArray(raw?.done) ? raw.done : [], hidden: raw?.hidden === true };
  } catch {
    return { done: [], hidden: false };
  }
}

export const useFirstSteps = create<Saved>(() => load());

useFirstSteps.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ done: s.done, hidden: s.hidden }));
  } catch {}
});

export function markStep(step: FirstStep): void {
  if (!useFirstSteps.getState().done.includes(step)) useFirstSteps.setState((s) => ({ done: [...s.done, step] }));
}

export const hideFirstSteps = () => useFirstSteps.setState({ hidden: true });
