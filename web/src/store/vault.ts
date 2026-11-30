import { useCallback, useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { EntryKind, ServerEvent, VaultEntry, VaultInfo } from '@shared/types';
import { api } from '../lib/api';
import { subscribe } from '../lib/ws';
import { dirname, extname, isSameOrBelow, joinPath, remapPath } from '../lib/paths';

export interface CachedFile {
  content: string;
  mtime: number;
  /** Local edits not yet written to disk. */
  dirty: boolean;
}

/** Fired for moves/deletes done through this client, so other stores (tabs, chats) can follow. */
export type VaultClientEvent = { type: 'moved'; from: string; to: string } | { type: 'removed'; path: string };

interface VaultState {
  info: VaultInfo | null;
  tree: VaultEntry | null;
  /** path → entry, for every entry in the tree (root is ""). */
  index: Record<string, VaultEntry>;
  error: string | null;
  files: Record<string, CachedFile>;

  refresh(): Promise<void>;
  loadFile(path: string, force?: boolean): Promise<CachedFile>;
  /** Write immediately (cancels a pending debounced save for that path). */
  saveFile(path: string, content: string): Promise<void>;
  /** Update the cached text now and write it after `delay` ms of quiet. */
  saveFileDebounced(path: string, content: string, delay?: number): void;
  create(folder: string, kind: EntryKind, name?: string): Promise<VaultEntry>;
  move(from: string, to: string): Promise<string>;
  /** Rename in place; keeps the extension of files. */
  rename(path: string, newName: string): Promise<string>;
  remove(path: string): Promise<string>;
  restore(trashId: string): Promise<string>;
  setOrder(folder: string, order: string[]): Promise<void>;
  /** Case-insensitive match on name and path; files and folders. */
  search(query: string, limit?: number): VaultEntry[];
}

const listeners = new Set<(e: VaultClientEvent) => void>();
export function onVaultEvent(fn: (e: VaultClientEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (e: VaultClientEvent) => listeners.forEach((fn) => fn(e));

const saveTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; content: string }>();
const inflight = new Map<string, Promise<CachedFile>>();

function indexTree(root: VaultEntry): Record<string, VaultEntry> {
  const out: Record<string, VaultEntry> = {};
  const walk = (e: VaultEntry) => {
    out[e.path] = e;
    e.children?.forEach(walk);
  };
  walk(root);
  return out;
}

export const useVault = create<VaultState>()((set, get) => ({
  info: null,
  tree: null,
  index: {},
  error: null,
  files: {},

  async refresh() {
    try {
      const [tree, info] = await Promise.all([api.vault.tree(), get().info ? Promise.resolve(get().info!) : api.vault.info()]);
      set({ tree, info, index: indexTree(tree), error: null });
    } catch (err) {
      set({ error: (err as Error).message });
    }
  },

  loadFile(path, force = false) {
    const cached = get().files[path];
    if (cached && !force) return Promise.resolve(cached);
    const running = inflight.get(path);
    if (running) return running;
    const p = api.vault
      .read(path)
      .then(({ content, mtime }) => {
        const current = get().files[path];
        if (current?.dirty) return current;
        const next: CachedFile = { content, mtime, dirty: false };
        if (!current || current.content !== content || current.mtime !== mtime) set({ files: { ...get().files, [path]: next } });
        return next;
      })
      .finally(() => inflight.delete(path));
    inflight.set(path, p);
    return p;
  },

  async saveFile(path, content) {
    const pending = saveTimers.get(path);
    if (pending) clearTimeout(pending.timer);
    saveTimers.delete(path);
    set({ files: { ...get().files, [path]: { content, mtime: get().files[path]?.mtime ?? 0, dirty: true } } });
    const { mtime } = await api.vault.write(path, content);
    const current = get().files[path];
    // Only clear `dirty` if nothing newer was typed meanwhile.
    if (current && current.content === content) set({ files: { ...get().files, [path]: { content, mtime, dirty: saveTimers.has(path) } } });
  },

  saveFileDebounced(path, content, delay = 400) {
    const prev = saveTimers.get(path);
    if (prev) clearTimeout(prev.timer);
    set({ files: { ...get().files, [path]: { content, mtime: get().files[path]?.mtime ?? 0, dirty: true } } });
    const timer = setTimeout(() => {
      saveTimers.delete(path);
      get().saveFile(path, content).catch((err) => console.error('[vault] save failed', path, err));
    }, delay);
    saveTimers.set(path, { timer, content });
  },

  async create(folder, kind, name) {
    const entry = await api.vault.create(folder, kind, name);
    await get().refresh();
    return entry;
  },

  async move(from, to) {
    await Promise.all([...saveTimers.keys()].filter((p) => isSameOrBelow(p, from)).map(flushSave));
    const { path } = await api.vault.move(from, to);
    const files: Record<string, CachedFile> = {};
    for (const [p, f] of Object.entries(get().files)) files[remapPath(p, from, path) ?? p] = f;
    set({ files });
    emit({ type: 'moved', from, to: path });
    await get().refresh();
    return path;
  },

  rename(path, newName) {
    const entry = get().index[path];
    const ext = entry && entry.kind !== 'folder' ? extname(path) : '';
    const clean = newName.trim().replace(/[\\/]/g, '-');
    const target = joinPath(dirname(path), clean.toLowerCase().endsWith(ext.toLowerCase()) && ext ? clean : clean + ext);
    return target === path ? Promise.resolve(path) : get().move(path, target);
  },

  async remove(path) {
    for (const p of [...saveTimers.keys()]) {
      if (isSameOrBelow(p, path)) {
        clearTimeout(saveTimers.get(p)!.timer);
        saveTimers.delete(p);
      }
    }
    const { trashId } = await api.vault.remove(path);
    const files = { ...get().files };
    for (const p of Object.keys(files)) if (isSameOrBelow(p, path)) delete files[p];
    set({ files });
    emit({ type: 'removed', path });
    await get().refresh();
    return trashId;
  },

  async restore(trashId) {
    const { path } = await api.vault.restore(trashId);
    await get().refresh();
    return path;
  },

  async setOrder(folder, order) {
    await api.vault.order(folder, order);
    await get().refresh();
  },

  search(query, limit = 50) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const all = Object.values(get().index).filter((e) => e.path !== '');
    const byName = all.filter((e) => e.name.toLowerCase().includes(q));
    const byPath = all.filter((e) => !e.name.toLowerCase().includes(q) && e.path.toLowerCase().includes(q));
    return [...byName, ...byPath].slice(0, limit);
  },
}));

/** Writes a pending debounced save right away. */
export function flushSave(path: string): Promise<void> {
  const pending = saveTimers.get(path);
  if (!pending) return Promise.resolve();
  clearTimeout(pending.timer);
  saveTimers.delete(path);
  return useVault.getState().saveFile(path, pending.content);
}

export function flushAllSaves(): Promise<void> {
  return Promise.all([...saveTimers.keys()].map(flushSave)).then(() => undefined);
}

// ───────────── live updates ─────────────

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void useVault.getState().refresh(), 60);
}

subscribe((event: ServerEvent) => {
  if (event.type === 'hello') {
    scheduleRefresh();
    for (const p of Object.keys(useVault.getState().files)) void useVault.getState().loadFile(p, true).catch(() => undefined);
  } else if (event.type === 'vault.changed') {
    scheduleRefresh();
    const { files, loadFile } = useVault.getState();
    for (const p of event.paths) {
      const f = files[p];
      if (f && !f.dirty && !saveTimers.has(p)) void loadFile(p, true).catch(() => undefined);
    }
  }
});

if (typeof window !== 'undefined') window.addEventListener('pagehide', () => void flushAllSaves());

// ───────────── hooks ─────────────

export const useEntry = (path: string | null | undefined) => useVault((s) => (path == null ? undefined : s.index[path]));

/**
 * Text content of a vault file with debounced saving.
 * `setText` updates immediately in the cache and writes after `delay` ms; pending saves flush on unmount.
 */
export function useFileText(path: string | null, delay = 400) {
  const file = useVault((s) => (path ? s.files[path] : undefined));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!path) return;
    setError(null);
    useVault
      .getState()
      .loadFile(path)
      .catch((err: Error) => setError(err.message));
    return () => void flushSave(path);
  }, [path]);

  const setText = useCallback(
    (text: string) => {
      if (path) useVault.getState().saveFileDebounced(path, text, delay);
    },
    [path, delay],
  );

  return { text: file?.content ?? '', loaded: file !== undefined, dirty: file?.dirty ?? false, mtime: file?.mtime ?? 0, error, setText };
}

/**
 * JSON content of a vault file (.canvas, .focus, .url, …). `data` is null while loading or when unparsable.
 * `update` accepts a value or an updater and saves debounced.
 */
export function useFileJson<T>(path: string | null, delay = 400) {
  const { text, loaded, dirty, error, setText } = useFileText(path, delay);
  const data = useMemo<T | null>(() => {
    if (!loaded) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }, [text, loaded]);
  const update = useCallback(
    (next: T | ((prev: T | null) => T)) => {
      let value = next as T;
      if (typeof next === 'function') {
        // Read the latest cached text so back-to-back updates compose.
        const latest = path ? useVault.getState().files[path]?.content : undefined;
        let prev: T | null = null;
        try {
          prev = latest ? (JSON.parse(latest) as T) : null;
        } catch {}
        value = (next as (prev: T | null) => T)(prev);
      }
      setText(JSON.stringify(value, null, 2) + '\n');
    },
    [path, setText],
  );
  const parseError = loaded && data === null && text.trim() !== '' ? 'Datei ist kein gültiges JSON' : null;
  return { data, loaded, dirty, error: error ?? parseError, update };
}
