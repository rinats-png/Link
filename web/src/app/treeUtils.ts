import type { VaultEntry } from '@shared/types';
import { scoreWords } from './fuzzy';

/** Keeps entries whose name matches all words, folders that contain a match, and everything under a matching folder. */
export function filterTree(entry: VaultEntry, words: string[]): VaultEntry | null {
  const self = entry.path !== '' && scoreWords(entry.name.toLowerCase(), words) >= 0;
  if (self) return entry;
  const kids = (entry.children ?? []).map((c) => filterTree(c, words)).filter((c): c is VaultEntry => c !== null);
  if (kids.length || entry.path === '') return { ...entry, children: kids };
  return null;
}

export interface Row {
  entry: VaultEntry;
  depth: number;
}

/** Visible rows in display order. */
export function flatten(root: VaultEntry, isOpen: (path: string) => boolean): Row[] {
  const out: Row[] = [];
  const walk = (e: VaultEntry, depth: number) => {
    for (const c of e.children ?? []) {
      out.push({ entry: c, depth });
      if (c.kind === 'folder' && isOpen(c.path)) walk(c, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

/** First file (not folder) in display order. */
export function firstFile(root: VaultEntry): VaultEntry | null {
  for (const c of root.children ?? []) {
    if (c.kind !== 'folder') return c;
    const inner = firstFile(c);
    if (inner) return inner;
  }
  return null;
}
