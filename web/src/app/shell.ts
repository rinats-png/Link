import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { subscribe } from '../lib/ws';

/** UI state of the shell that several components share (sidebar, palette, settings, dialogs). */

export type PaletteMode = 'all' | 'trash' | 'shortcuts';
export type SettingsSection = 'look' | 'chats' | 'routing' | 'providers' | 'notify' | 'remote' | 'about';

interface ShellState {
  sidebarOpen: boolean;
  sidebarWidth: number;
  /** Share of the workspace the main column takes while split. */
  splitRatio: number;
  needsOpen: boolean;
  continueOpen: boolean;
  /** Chat path → time the user last looked at it (drives the "finished" dot). */
  seen: Record<string, number>;
  /** Anything that finished before this counts as seen. */
  baseline: number;

  palette: { mode: PaletteMode; query: string } | null;
  settings: { section: SettingsSection } | null;
  /** Vault folder the "link working folder" dialog is open for. */
  linkFolder: string | null;
  /** Sidebar row to put into rename mode. */
  renameRequest: { path: string; n: number } | null;
  /** Sidebar: expand to and select this path. */
  revealRequest: { path: string; n: number } | null;
  /** Sidebar: collapse every folder. */
  collapseTick: number;
  serverVersion: string;

  setSidebar(open: boolean): void;
  toggleSidebar(): void;
  setSidebarWidth(w: number): void;
  setSplitRatio(r: number): void;
  /** `at` guards against a server clock that runs ahead of this one. */
  markSeen(path: string, at?: number): void;
}

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 480;
export const SIDEBAR_DEFAULT = 264;

export const useShell = create<ShellState>()(
  persist(
    (set) => ({
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_DEFAULT,
      splitRatio: 0.5,
      needsOpen: true,
      continueOpen: true,
      seen: {},
      baseline: Date.now(),

      palette: null,
      settings: null,
      linkFolder: null,
      renameRequest: null,
      revealRequest: null,
      collapseTick: 0,
      serverVersion: '',

      setSidebar: (sidebarOpen) => set({ sidebarOpen }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setSidebarWidth: (w) => set({ sidebarWidth: Math.round(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, w))) }),
      setSplitRatio: (r) => set({ splitRatio: Math.max(0.2, Math.min(0.8, r)) }),
      markSeen: (path, at = 0) =>
        set((s) => {
          const entries = Object.entries({ ...s.seen, [path]: Math.max(Date.now(), at) });
          // Keep the record small.
          return { seen: Object.fromEntries(entries.slice(-200)) };
        }),
    }),
    {
      name: 'tessera.shell',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        sidebarOpen: s.sidebarOpen,
        sidebarWidth: s.sidebarWidth,
        splitRatio: s.splitRatio,
        needsOpen: s.needsOpen,
        continueOpen: s.continueOpen,
        seen: s.seen,
        baseline: s.baseline,
      }),
    },
  ),
);

export const openPalette = (mode: PaletteMode = 'all', query = '') => useShell.setState({ palette: { mode, query } });
export const closePalette = () => useShell.setState({ palette: null });
export const openSettings = (section: SettingsSection = 'look') => useShell.setState({ settings: { section } });
export const closeSettings = () => useShell.setState({ settings: null });
export const openLinkDialog = (folder: string) => useShell.setState({ linkFolder: folder });
export const closeLinkDialog = () => useShell.setState({ linkFolder: null });

let tick = 0;
/** Sidebar: show this path (expands parents, selects, scrolls). */
export function revealInSidebar(path: string): void {
  useShell.setState({ sidebarOpen: true, revealRequest: { path, n: ++tick } });
}
export function requestRename(path: string): void {
  useShell.setState({ sidebarOpen: true, renameRequest: { path, n: ++tick } });
}
export const collapseAll = () => useShell.setState((s) => ({ collapseTick: s.collapseTick + 1 }));

subscribe((e) => {
  if (e.type === 'hello') useShell.setState({ serverVersion: e.version });
});

/** Re-renders every `ms` so relative times ("10 min") stay current. */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** "jetzt", "10 min", "2 h", "4 T". */
export function formatAge(since: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - since) / 60_000));
  if (m < 1) return 'jetzt';
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h`;
  return `${Math.round(h / 24)} T`;
}
