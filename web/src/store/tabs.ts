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
  /** Most recently opened paths, newest first (command palette). */
  recent: string[];
  /** Back/forward history of the active tab (not persisted). */
  nav: { list: string[]; index: number };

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
  closeOthers(id: string): void;
  /** Closes the tabs to the right of `id` within its pane. */
  closeRight(id: string): void;
  /** Main ⇄ split column. */
  moveToOtherPane(id: string): void;
  closeActive(): void;
  /** Next (1) or previous (-1) tab of the focused pane, wrapping around. */
  cycle(dir: 1 | -1): void;
  back(): void;
  forward(): void;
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

/**
 * `?open=<path>` (set by "In neuem Browser-Tab öffnen") starts an independent window:
 * its tabs live in sessionStorage so they neither read nor overwrite the other window's tabs.
 */
const openParam = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('open') : null;
const isolated = (() => {
  try {
    if (openParam) sessionStorage.setItem('tessera.isolated', '1');
    return sessionStorage.getItem('tessera.isolated') === '1';
  } catch {
    return false;
  }
})();

const RECENT_MAX = 24;
const pushRecent = (list: string[], path: string) => [path, ...list.filter((p) => p !== path)].slice(0, RECENT_MAX);

export const useTabs = create<TabsState>()(
  persist(
    (set, get) => ({
      main: emptyPane(),
      split: null,
      focused: 'main',
      recent: [],
      nav: { list: [], index: -1 },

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
        set({ [target]: next, focused: target, recent: pushRecent(s.recent, path) } as Partial<TabsState>);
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

      closeOthers(id) {
        const s = get();
        const p = paneOf(s, id);
        if (!p) return;
        const pane = p === 'main' ? s.main : s.split!;
        const keep = pane.tabs.filter((t) => t.id === id);
        set({ [p]: { tabs: keep, activeId: id }, focused: p } as Partial<TabsState>);
      },

      closeRight(id) {
        const s = get();
        const p = paneOf(s, id);
        if (!p) return;
        const pane = p === 'main' ? s.main : s.split!;
        const i = pane.tabs.findIndex((t) => t.id === id);
        const tabs = pane.tabs.slice(0, i + 1);
        const activeId = tabs.some((t) => t.id === pane.activeId) ? pane.activeId : id;
        set({ [p]: { tabs, activeId } } as Partial<TabsState>);
      },

      moveToOtherPane(id) {
        const s = get();
        const p = paneOf(s, id);
        if (p === 'main') get().moveTab(id, Number.MAX_SAFE_INTEGER, 'split');
        else if (p === 'split') get().moveTab(id, Number.MAX_SAFE_INTEGER, 'main');
      },

      closeActive() {
        const s = get();
        const pane = s.focused === 'split' && s.split ? s.split : s.main;
        if (pane.activeId) get().close(pane.activeId);
      },

      cycle(dir) {
        const s = get();
        const id: PaneId = s.focused === 'split' && s.split ? 'split' : 'main';
        const pane = id === 'split' ? s.split! : s.main;
        if (pane.tabs.length < 2) return;
        const i = pane.tabs.findIndex((t) => t.id === pane.activeId);
        get().activate(pane.tabs[(i + dir + pane.tabs.length) % pane.tabs.length]!.id);
      },

      back() {
        const { list, index } = get().nav;
        if (index > 0) goTo(index - 1, list);
      },

      forward() {
        const { list, index } = get().nav;
        if (index < list.length - 1) goTo(index + 1, list);
      },

      renamePath(from, to) {
        const mapAll = (list: string[]) => list.map((p) => remapPath(p, from, to) ?? p);
        set((s) => ({ recent: mapAll(s.recent), nav: { ...s.nav, list: mapAll(s.nav.list) } }));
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
        // Gone files leave the history, so back/forward never lands on a dead path.
        const keep = (p: string) => !isSameOrBelow(p, path);
        const list = s.nav.list.filter(keep);
        const index = Math.max(-1, Math.min(list.length - 1, s.nav.index - (s.nav.list.length - list.length)));
        set({
          main: drop(s.main),
          split: split && split.tabs.length ? split : null,
          focused: split?.tabs.length ? s.focused : 'main',
          recent: s.recent.filter(keep),
          nav: { list, index },
        });
      },
    }),
    {
      name: 'tessera.tabs',
      storage: createJSONStorage(() => (isolated ? sessionStorage : localStorage)),
      partialize: (s) => ({ main: s.main, split: s.split, focused: s.focused, recent: s.recent }),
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


// ───────────── back / forward history ─────────────

let navigating = false;

function pathOfFocused(s: TabsState): string | null {
  return activeTab(s.focused === 'split' && s.split ? s.split : s.main)?.path ?? null;
}

function goTo(index: number, list: string[]): void {
  const path = list[index];
  if (path === undefined) return;
  navigating = true;
  try {
    const s = useTabs.getState();
    const existing = [s.main, s.split].flatMap((p, i) => (p?.tabs.find((t) => t.path === path) ? [i === 0 ? 'main' : 'split'] : []));
    if (existing.length) {
      const pane = existing[0] as PaneId;
      useTabs.getState().activate((pane === 'main' ? s.main : s.split!).tabs.find((t) => t.path === path)!.id);
    } else s.open(path);
    useTabs.setState({ nav: { list, index } });
  } finally {
    navigating = false;
  }
}

useTabs.subscribe((s, prev) => {
  if (navigating) return;
  const path = pathOfFocused(s);
  if (!path || path === pathOfFocused(prev)) return;
  const { list, index } = s.nav;
  if (list[index] === path) return;
  const next = [...list.slice(0, index + 1), path].slice(-100);
  useTabs.setState({ nav: { list: next, index: next.length - 1 } });
});

// First path of the history for an already restored session.
{
  const s = useTabs.getState();
  const p = pathOfFocused(s);
  if (p) useTabs.setState({ nav: { list: [p], index: 0 } });
}

// `?open=<path>`: show exactly that file in this window.
if (openParam) useTabs.getState().open(openParam, 'main');
