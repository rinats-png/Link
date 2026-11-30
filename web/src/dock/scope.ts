import { useMemo } from 'react';
import type { ProjectLink } from '@shared/types';
import { dirname, displayName } from '../lib/paths';
import { useTabs } from '../store/tabs';
import { useVault } from '../store/vault';

/** What the dock is about right now: the linked project of the open tab, or the vault itself. */
export interface Scope {
  /** Key for per-project state (project folder, "" for the vault). */
  key: string;
  /** Vault folder: the project folder when linked, else "" (vault root). */
  folder: string;
  link: ProjectLink | null;
  name: string;
}

export const VAULT_SCOPE: Scope = { key: '', folder: '', link: null, name: 'Vault' };

/** Nearest linked project at or above a vault path. */
export function projectOf(index: Record<string, { project?: ProjectLink }>, path: string): ProjectLink | null {
  let p = path;
  for (;;) {
    const link = index[p]?.project;
    if (link) return link;
    if (p === '') return null;
    p = dirname(p);
  }
}

export function scopeFor(link: ProjectLink | null): Scope {
  return link ? { key: link.folder, folder: link.folder, link, name: displayName(link.folder) } : VAULT_SCOPE;
}

const activePathOf = (s: ReturnType<typeof useTabs.getState>): string | null => {
  const pane = s.focused === 'split' && s.split ? s.split : s.main;
  return pane.tabs.find((t) => t.id === pane.activeId)?.path ?? null;
};

export function useActivePath(): string | null {
  return useTabs(activePathOf);
}

/** Same as useScope, for code outside React (commands). */
export function currentScope(): Scope {
  const path = activePathOf(useTabs.getState());
  return scopeFor(path === null ? null : projectOf(useVault.getState().index, path));
}

export function useScope(): Scope {
  const path = useActivePath();
  const index = useVault((s) => s.index);
  const link = path === null ? null : projectOf(index, path);
  const folder = link?.folder;
  const workdir = link?.workdir;
  return useMemo(() => scopeFor(link), [folder, workdir]); // eslint-disable-line react-hooks/exhaustive-deps
}
