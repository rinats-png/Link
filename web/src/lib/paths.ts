import { KIND_BY_EXT, type EntryKind } from '@shared/types';

/** Vault-path helpers for the client (POSIX, relative, root = ""). */

export const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const extname = (p: string) => {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
};
export const joinPath = (...parts: string[]) => parts.filter(Boolean).join('/');
export const kindOfPath = (p: string): EntryKind => KIND_BY_EXT[extname(p).toLowerCase()] ?? 'other';
/** File name without extension. */
export const displayName = (p: string) => {
  const b = basename(p);
  const e = extname(b);
  return e ? b.slice(0, -e.length) : b;
};
export const isSameOrBelow = (p: string, prefix: string) => prefix === '' || p === prefix || p.startsWith(prefix + '/');
/** New location of `p` after `from` moved to `to`, or null if unaffected. */
export const remapPath = (p: string, from: string, to: string): string | null =>
  from !== '' && isSameOrBelow(p, from) ? to + p.slice(from.length) : null;

export const KIND_LABEL: Record<EntryKind, string> = {
  folder: 'Ordner',
  chat: 'Chat',
  note: 'Notiz',
  canvas: 'Canvas',
  card: 'Karte',
  focus: 'Fokus',
  web: 'Web',
  image: 'Bild',
  other: 'Datei',
};
