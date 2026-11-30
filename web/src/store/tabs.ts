import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { isSameOrBelow, remapPath } from '../lib/paths';
import { onVaultEvent } from './vault';

export interface Tab {
  id: string;
  path: string;
}

export interface Pane {
  tabs: Tab[];
  activeId: string | null;
}

export type PaneId = 'main' | 'split';

interface TabsState {
  main: Pane;
  /** Right-hand column of the split view; null when not split. */
  split: Pane | null;
  /** Pane that receives `open()` by default. */
  focused: PaneId;

  /** Opens `path` (or activates its existing tab) in `pane` (default: focused pane). */
  open(path: string, pane?: PaneId): void;
  close(id: string): void;
  activate(id: string): void;
  /** Moves a tab to `index` within its pane, or into another pane. */
  moveTab(id: string, index: number, toPane?: PaneId): void;
  setFocused(pane: PaneId): void;
  /** Opens the split column (optionally with a path); closing it moves its tabs back. */
  openSplit(path?: string): void;
  closeSplit(): void;
  /** Tabs follow renames/moves (also of parent folders). */
  renamePath(from: string, to: string): void;
  /** Closes tabs of a deleted path (and everything below it). */
  removePath(path: string): void;
}

const newId = () => Math.random().toString(36).slice(2, 10);
const emptyPane = (): Pane => ({ tabs: [], activeId: null });

function paneOf(s: TabsState, id: string): PaneId | null {
  if (s.main.tabs.some((t) => t.id === id)) return 'main';
  if (s.split?.tabs.some((t) => t.id === id)) return 'split';
  return null;
}

function withoutTab(pane: Pane, id: string): Pane {
  const i = pane.tabs.findIndex((t) => t.id === id);
  if (i < 0) return pane;
  const tabs = pane.tabs.filter((t) => t.id !== id);
  const activeId = pane.activeId === id ? (tabs[i] ?? tabs[i - 1])?.id ?? null : pane.activeId;
  return { tabs, activeId };
}

export const useTabs = create<TabsState>()(
  persist(
    (set, get) => ({
      main: emptyPane(),
      split: null,
      focused: 'main',

      open(path, paneId) {
        const s = get();
        const target: PaneId = paneId ?? (s.focused === 'split' && s.split ? 'split' : 'main');
        const pane = (target === 'split' ? s.split : s.main) ?? emptyPane();
        const existing = pane.tabs.find((t) => t.path === path);
        const next: Pane = existing
          ? { ...pane, activeId: existing.id }
          : (() => {
              const tab = { id: newId(), path };
              const at = pane.tabs.findIndex((t) => t.id === pane.activeId);
              const tabs = [...pane.tabs];
              tabs.splice(at < 0 ? tabs.length : at + 1, 0, tab);
              return { tabs, activeId: tab.id };
            })();
        set({ [target]: next, focused: target } as Partial<TabsState>);
      },

      close(id) {
        const s = get();
        const p = paneOf(s, id);
        if (p === 'main') set({ main: withoutTab(s.main, id) });
        else if (p === 'split' && s.split) {
          const split = withoutTab(s.split, id);
          set(split.tabs.length ? { split } : { split: null, focused: 'main' });
        }
      },

      activate(id) {
        const s = get();
        const p = paneOf(s, id);
        if (p === 'main') set({ main: { ...s.main, activeId: id }, focused: 'main' });
        else if (p === 'split' && s.split) set({ split: { ...s.split, activeId: id }, focused: 'split' });
      },

      moveTab(id, index, toPane) {
        const s = get();
        const from = paneOf(s, id);
        if (!from) return;
        const to = toPane ?? from;
        const src = from === 'main' ? s.main : s.split!;
        const tab = src.tabs.find((t) => t.id === id)!;
        if (from === to) {
          const tabs = src.tabs.filter((t) => t.id !== id);
          tabs.splice(Math.max(0, Math.min(index, tabs.length)), 0, tab);
          set({ [from]: { ...src, tabs } } as Partial<TabsState>);
          return;
        }
        const srcNext = withoutTab(src, id);
        const dst = (to === 'main' ? s.main : s.split) ?? emptyPane();
        const tabs = dst.tabs.filter((t) => t.path !== tab.path);
        tabs.splice(Math.max(0, Math.min(index, tabs.length)), 0, tab);
        const patch: Partial<TabsState> = { [to]: { tabs, activeId: tab.id }, [from]: srcNext, focused: to };
        if (from === 'split' && srcNext.tabs.length === 0) patch.split = null;
        set(patch);
      },

      setFocused(pane) {
        if (pane === 'split' && !get().split) return;
        set({ focused: pane });
      },

      openSplit(path) {
        const s = get();
        const split = s.split ?? emptyPane();
        set({ split, focused: 'split' });
        const p = path ?? s.main.tabs.find((t) => t.id === s.main.activeId)?.path;
        if (p) get().open(p, 'split');
      },

      closeSplit() {
        const s = get();
        if (!s.split) return;
        const known = new Set(s.main.tabs.map((t) => t.path));
        const moved = s.split.tabs.filter((t) => !known.has(t.path));
        set({ main: { ...s.main, tabs: [...s.main.tabs, ...moved] }, split: null, focused: 'main' });
      },

      renamePath(from, to) {
        const fix = (pane: Pane): Pane => ({
          ...pane,
          tabs: pane.tabs.map((t) => {
            const next = remapPath(t.path, from, to);
            return next === null ? t : { ...t, path: next };
          }),
        });
        const s = get();
        set({ main: fix(s.main), split: s.split ? fix(s.split) : null });
      },

      removePath(path) {
        const s = get();
        const drop = (pane: Pane) => pane.tabs.filter((t) => isSameOrBelow(t.path, path)).reduce(withoutTab2, pane);
        const split = s.split ? drop(s.split) : null;
        set({ main: drop(s.main), split: split && split.tabs.length ? split : null, focused: split?.tabs.length ? s.focused : 'main' });
      },
    }),
    {
      name: 'tessera.tabs',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ main: s.main, split: s.split, focused: s.focused }),
    },
  ),
);

const withoutTab2 = (pane: Pane, tab: Tab) => withoutTab(pane, tab.id);

export function activeTab(pane: Pane | null): Tab | undefined {
  return pane?.tabs.find((t) => t.id === pane.activeId);
}

/** Path of the active tab in the focused pane. */
export function useActivePath(): string | null {
  return useTabs((s) => {
    const pane = s.focused === 'split' && s.split ? s.split : s.main;
    return activeTab(pane)?.path ?? null;
  });
}

onVaultEvent((e) => {
  if (e.type === 'moved') useTabs.getState().renamePath(e.from, e.to);
  else useTabs.getState().removePath(e.path);
});
