import { create } from 'zustand';
import type { ProjectFileEntry } from '@shared/types';
import { api } from '../lib/api';

export interface Touched {
  path: string;
  chats: string[];
}

export interface Tree {
  /** dir (relative, "" = root) → entries; undefined = not loaded yet */
  dirs: Record<string, ProjectFileEntry[] | undefined>;
  expanded: Record<string, boolean>;
  git: { branch?: string; changed: number } | null | undefined;
  touched: Touched[];
  error: string | null;
}

const empty = (): Tree => ({ dirs: {}, expanded: {}, git: undefined, touched: [], error: null });

interface FilesState {
  trees: Record<string, Tree>;
  load(folder: string, dir: string): Promise<void>;
  toggle(folder: string, dir: string): void;
  /** Reloads root, expanded levels, git and "in progress" for a project. */
  refresh(folder: string): Promise<void>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const useFiles = create<FilesState>()((set, get) => {
  const patch = (folder: string, f: (t: Tree) => Tree) =>
    set((s) => ({ trees: { ...s.trees, [folder]: f(s.trees[folder] ?? empty()) } }));

  return {
    trees: {},

    async load(folder, dir) {
      try {
        const entries = await api.project.files(folder, dir);
        if (!same(get().trees[folder]?.dirs[dir], entries)) patch(folder, (t) => ({ ...t, dirs: { ...t.dirs, [dir]: entries }, error: null }));
        else if (get().trees[folder]?.error) patch(folder, (t) => ({ ...t, error: null }));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (dir === '') patch(folder, (t) => ({ ...t, error: message }));
        else patch(folder, (t) => ({ ...t, dirs: { ...t.dirs, [dir]: undefined }, expanded: { ...t.expanded, [dir]: false } }));
      }
    },

    toggle(folder, dir) {
      const open = !get().trees[folder]?.expanded[dir];
      patch(folder, (t) => ({ ...t, expanded: { ...t.expanded, [dir]: open } }));
      if (open) void get().load(folder, dir);
    },

    async refresh(folder) {
      const tree = get().trees[folder] ?? empty();
      const dirs = ['', ...Object.keys(tree.expanded).filter((d) => tree.expanded[d])];
      await Promise.all([
        ...dirs.map((d) => get().load(folder, d)),
        api.project
          .git(folder)
          .then((git) => !same(get().trees[folder]?.git, git) && patch(folder, (t) => ({ ...t, git })))
          .catch(() => undefined),
        fetch(`/api/project/touched?folder=${encodeURIComponent(folder)}`)
          .then((r) => (r.ok ? (r.json() as Promise<Touched[]>) : []))
          .then((touched) => !same(get().trees[folder]?.touched, touched) && patch(folder, (t) => ({ ...t, touched })))
          .catch(() => undefined),
      ]);
    },
  };
});
