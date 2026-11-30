import { useCallback, useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { EntryKind, ServerEvent, TrashItem, VaultEntry, VaultInfo } from '@shared/types';
import { api, ApiError } from '../lib/api';
import { subscribe } from '../lib/ws';
import { basename, dirname, displayName, extname, isSameOrBelow, joinPath, remapPath } from '../lib/paths';

export interface CachedFile {
  content: string;
  mtime: number;
  /** Local edits not yet written to disk. */
  dirty: boolean;
  /**
   * The last save met a newer version on disk (409): `content` is now the disk text and `mine` the text
   * this client wanted to write. Views resolve it and call `clearConflict`.
   */
  conflict?: boolean;
  mine?: string;
  /** Why the last save failed (not a conflict); cleared by the next successful save. */
  saveError?: string;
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
  /** Deleted entries still restorable (loaded on demand, see loadTrash). */
  trash: TrashItem[];

  refresh(): Promise<void>;
  loadFile(path: string, force?: boolean): Promise<CachedFile>;
  /** Write immediately (cancels a pending debounced save for that path). */
  saveFile(path: string, content: string): Promise<void>;
  /** Update the cached text now and write it after `delay` ms of quiet. */
  saveFileDebounced(path: string, content: string, delay?: number): void;
  /** Writes the cached text again after a failed save. */
  retrySave(path: string): Promise<void>;
  /** The view has dealt with a conflict (see CachedFile.conflict). */
  clearConflict(path: string): void;
  create(folder: string, kind: EntryKind, name?: string): Promise<VaultEntry>;
  move(from: string, to: string): Promise<string>;
  /** Rename in place; keeps the extension of files. */
  rename(path: string, newName: string): Promise<string>;
  remove(path: string): Promise<string>;
  restore(trashId: string): Promise<string>;
  setOrder(folder: string, order: string[]): Promise<void>;
  /** Moves several entries into `folder` (same names). Entries already there or that cannot move are reported, not thrown. */
  moveMany(paths: string[], folder: string): Promise<{ moved: { from: string; to: string }[]; failed: { path: string; error: string }[] }>;
  /** Copies a note, card or canvas next to the original ("Name Kopie"). */
  duplicate(path: string): Promise<string>;
  loadTrash(): Promise<TrashItem[]>;
  /** Names of a folder's children in display order (what `setOrder` expects). */
  childNames(folder: string): string[];
  /** Case-insensitive match on name and path; files and folders. */
  search(query: string, limit?: number): VaultEntry[];
}

const listeners = new Set<(e: VaultClientEvent) => void>();
export function onVaultEvent(fn: (e: VaultClientEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (e: VaultClientEvent) => listeners.forEach((fn) => fn(e));

/** Moves done by this client; the server echoes them as `vault.moved`, which must not be applied twice. */
const echoes = new Map<string, number>();
const echoKey = (from: string, to: string) => `${from}\0${to}`;
function markEcho(from: string, to: string) {
  const now = Date.now();
  for (const [k, t] of echoes) if (now - t > 5000) echoes.delete(k);
  echoes.set(echoKey(from, to), now);
}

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
  trash: [],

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
        // An unresolved conflict stays until the view has seen it.
        const next: CachedFile = { content, mtime, dirty: false, ...(current?.conflict ? { conflict: true, mine: current.mine } : {}) };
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
    const before = get().files[path];
    // Only overwrite the version this client has seen (mtime 0 = never loaded, e.g. a fresh copy).
    const ifMtime = before?.mtime || undefined;
    set({ files: { ...get().files, [path]: { ...before, content, mtime: before?.mtime ?? 0, dirty: true } } });
    let mtime: number;
    try {
      ({ mtime } = await api.vault.write(path, content, ifMtime));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) return onConflict(path);
      const current = get().files[path];
      if (current) set({ files: { ...get().files, [path]: { ...current, saveError: (err as Error).message || 'Speichern fehlgeschlagen' } } });
      throw err;
    }
    const current = get().files[path];
    if (!current) return;
    // Only clear `dirty` if nothing newer was typed meanwhile; the new mtime is ours either way.
    const next: CachedFile =
      current.content === content ? { content, mtime, dirty: saveTimers.has(path) } : { ...current, mtime, saveError: undefined };
    set({ files: { ...get().files, [path]: next } });
  },

  saveFileDebounced(path, content, delay = 400) {
    const prev = saveTimers.get(path);
    if (prev) clearTimeout(prev.timer);
    const cur = get().files[path];
    set({ files: { ...get().files, [path]: { ...cur, content, mtime: cur?.mtime ?? 0, dirty: true } } });
    const timer = setTimeout(() => {
      saveTimers.delete(path);
      get().saveFile(path, content).catch((err) => console.error('[vault] save failed', path, err));
    }, delay);
    saveTimers.set(path, { timer, content });
  },

  retrySave(path) {
    const f = get().files[path];
    return f ? get().saveFile(path, f.content) : Promise.resolve();
  },

  clearConflict(path) {
    const f = get().files[path];
    if (f?.conflict) set({ files: { ...get().files, [path]: { content: f.content, mtime: f.mtime, dirty: f.dirty } } });
  },

  async create(folder, kind, name) {
    const entry = await api.vault.create(folder, kind, name);
    await get().refresh();
    return entry;
  },

  async move(from, to) {
    await Promise.all([...saveTimers.keys()].filter((p) => isSameOrBelow(p, from)).map(flushSave));
    markEcho(from, to); // the server's echo can arrive before this request resolves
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

  async moveMany(paths, folder) {
    const moved: { from: string; to: string }[] = [];
    const failed: { path: string; error: string }[] = [];
    // A selected folder already carries its selected children along.
    const top = paths.filter((p) => !paths.some((q) => q !== p && isSameOrBelow(p, q)));
    for (const from of top) {
      if (dirname(from) === folder) continue;
      if (isSameOrBelow(folder, from)) {
        failed.push({ path: from, error: 'Ein Ordner kann nicht in sich selbst liegen' });
        continue;
      }
      try {
        moved.push({ from, to: await get().move(from, joinPath(folder, basename(from))) });
      } catch (err) {
        failed.push({ path: from, error: (err as Error).message });
      }
    }
    return { moved, failed };
  },

  async duplicate(path) {
    const entry = get().index[path];
    if (!entry || entry.kind === 'folder') throw new Error('Nur Dateien lassen sich duplizieren');
    const { content } = await get().loadFile(path, true);
    const copy = await api.vault.create(dirname(path), entry.kind, `${displayName(path)} Kopie`);
    await get().saveFile(copy.path, content);
    await get().refresh();
    return copy.path;
  },

  async loadTrash() {
    const trash = await api.vault.trash();
    set({ trash });
    return trash;
  },

  childNames(folder) {
    return (get().index[folder]?.children ?? []).map((c) => basename(c.path));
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

/**
 * A save met a newer version on disk: take the disk version into the cache and mark the conflict.
 * Pending local saves of that path are dropped (they would overwrite the disk text before the view decided).
 */
async function onConflict(path: string): Promise<void> {
  const pending = saveTimers.get(path);
  if (pending) clearTimeout(pending.timer);
  saveTimers.delete(path);
  const { files } = useVault.getState();
  const mine = files[path]?.content ?? '';
  const disk = await api.vault.read(path);
  useVault.setState({ files: { ...useVault.getState().files, [path]: { content: disk.content, mtime: disk.mtime, dirty: false, conflict: true, mine } } });
}

/**
 * Sends pending saves when the page goes away. `keepalive` lets the request outlive the page
 * (browsers cap such bodies at 64 KB; bigger ones go the normal way, best effort).
 */
export function flushOnPageHide(): void {
  for (const [path, pending] of [...saveTimers]) {
    clearTimeout(pending.timer);
    saveTimers.delete(path);
    const ifMtime = useVault.getState().files[path]?.mtime || undefined;
    const body = JSON.stringify({ path, content: pending.content, ifMtime });
    if (body.length > 60_000) {
      void useVault.getState().saveFile(path, pending.content).catch(() => undefined);
      continue;
    }
    void fetch('/api/vault/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
  }
}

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
  if (event.type === 'vault.moved') {
    // Rename or move by an agent, a script or another window: caches and tabs follow.
    if (echoes.delete(echoKey(event.from, event.to))) return;
    const files: Record<string, CachedFile> = {};
    for (const [p, f] of Object.entries(useVault.getState().files)) files[remapPath(p, event.from, event.to) ?? p] = f;
    useVault.setState({ files });
    emit({ type: 'moved', from: event.from, to: event.to });
    scheduleRefresh();
  } else if (event.type === 'hello') {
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

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushOnPageHide);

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

  return {
    text: file?.content ?? '',
    loaded: file !== undefined,
    dirty: file?.dirty ?? false,
    mtime: file?.mtime ?? 0,
    saveError: file?.saveError ?? null,
    error,
    setText,
  };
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
