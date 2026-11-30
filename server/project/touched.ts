import path from 'node:path';
import type { ChatStep } from '@shared/types';

/** Which chats changed which files of a working folder lately. In memory only; empty after a restart. */
const WINDOW_MS = 3 * 60 * 60 * 1000;
// workdir → relative file → chat path → time
const store = new Map<string, Map<string, Map<string, number>>>();

function relativeTo(workdir: string, detail: string): string | null {
  let p = detail.trim().replace(/^["'`]|["'`]$/g, '');
  if (!p || p.length > 600 || /[\n\0]/.test(p)) return null;
  if (path.isAbsolute(p)) p = path.relative(workdir, p);
  p = p.split(path.sep).join('/').replace(/^\.\//, '');
  if (!p || p.startsWith('..') || path.isAbsolute(p)) return null;
  return p;
}

export function recordTouched(workdir: string, chatPath: string, steps: ChatStep[], at = Date.now()): void {
  for (const s of steps) {
    if ((s.kind !== 'edit' && s.kind !== 'create') || s.ok === false || !s.detail) continue;
    const rel = relativeTo(workdir, s.detail);
    if (!rel) continue;
    const files = store.get(workdir) ?? new Map();
    store.set(workdir, files);
    const chats = files.get(rel) ?? new Map();
    files.set(rel, chats);
    chats.set(chatPath, at);
  }
}

/** Chats that changed `rel` (or, for a folder, something below it) within the window, newest first. */
export function touchedBy(workdir: string, rel: string, dir: boolean, now = Date.now()): string[] {
  const files = store.get(workdir);
  if (!files) return [];
  const found = new Map<string, number>();
  for (const [file, chats] of files) {
    if (file !== rel && !(dir && file.startsWith(rel + '/'))) continue;
    for (const [chat, at] of chats) if (now - at <= WINDOW_MS) found.set(chat, Math.max(found.get(chat) ?? 0, at));
  }
  return [...found].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/** Files of a working folder touched within the window (relative paths), newest first. */
export function recentFiles(workdir: string, now = Date.now()): { path: string; chats: string[] }[] {
  const files = store.get(workdir);
  if (!files) return [];
  const out: { path: string; chats: string[]; at: number }[] = [];
  for (const [file, chats] of files) {
    const live = [...chats].filter(([, at]) => now - at <= WINDOW_MS).sort((a, b) => b[1] - a[1]);
    if (live.length) out.push({ path: file, chats: live.map(([c]) => c), at: live[0]![1] });
  }
  return out.sort((a, b) => b.at - a.at).map(({ path: p, chats }) => ({ path: p, chats }));
}

export function renameChat(from: string, to: string): void {
  for (const files of store.values())
    for (const chats of files.values()) {
      const at = chats.get(from);
      if (at !== undefined) {
        chats.delete(from);
        chats.set(to, at);
      }
    }
}

export function clearTouched(): void {
  store.clear();
}
