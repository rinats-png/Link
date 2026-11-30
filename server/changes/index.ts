import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { type Express } from 'express';
import type { ChatFile, ChatMessage, FileChange, TurnChanges, TurnDiff } from '@shared/types';
import type { ServerContext, TurnInfo } from '../context';
import { HttpError, requireString } from '../errors';
import { displayName } from '../vault/paths';
import { Checkpoints, LIMITS, type CheckpointMeta, type Snapshot, type Store } from './checkpoints';
import { formatReview, parseComments } from './review';
import { applyWorktree, createWorktree, removeWorktree, worktreeView } from './worktree';

/**
 * Change module: shadow copies around every turn (TurnChanges), diff/undo/redo, review comments
 * back to the agent, and a chat's own copy (git worktree). Routes: see shared/types.ts, "Erweiterungen (Runde 2)".
 */

/** Fields beyond the contract (wished for in shared/types.ts). */
export type TurnDiffX = Omit<TurnDiff, 'patches'> & {
  patches: (TurnDiff['patches'][number] & { truncated?: boolean })[];
  /** Other chats that worked in the same folder during the turn — some changes may be theirs. */
  concurrent?: string[];
  undone?: boolean;
  undoneFiles?: string[];
  /** Diff of the chat's own copy against what was last brought in. */
  worktree?: boolean;
};
export type UndoResult = TurnChanges & { kept: string[]; undoneFiles: string[] };

const PATCH_MAX_LINES = 4000;
const PATCH_MAX_BYTES = 400 * 1024;
const PERSONAL = ['Desktop', 'Documents', 'Downloads', 'Schreibtisch', 'Dokumente', 'OneDrive', 'iCloud Drive', 'Dropbox', 'Library/Mobile Documents'];

interface TurnState {
  start: number;
  store?: Store;
  before?: Snapshot;
}

interface Interval {
  path: string;
  messageId: string;
  start: number;
  end?: number;
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const realSync = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/** Resolves to undefined when `ms` passes first; the promise itself keeps running. */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      () => (clearTimeout(t), resolve(undefined)),
    );
  });
}

function truncatePatch(patch: string): { patch: string; truncated?: boolean } {
  const lines = patch.split('\n');
  if (lines.length <= PATCH_MAX_LINES && patch.length <= PATCH_MAX_BYTES) return { patch };
  let cut = Math.min(lines.length, PATCH_MAX_LINES);
  let bytes = 0;
  for (let i = 0; i < cut; i++) {
    bytes += lines[i].length + 1;
    if (bytes > PATCH_MAX_BYTES) {
      cut = i;
      break;
    }
  }
  // End at a hunk boundary so the client never sees half a hunk.
  let end = cut;
  while (end > 0 && !lines[end]?.startsWith('@@')) end--;
  if (end <= 0) end = cut;
  return { patch: lines.slice(0, end).join('\n') + '\n', truncated: true };
}

const isBinaryPatch = (p: string) => /^Binary files .* differ$/m.test(p) || /^GIT binary patch$/m.test(p);

/** Changes reported by the agent's own steps, when there is no shadow copy. */
export function changesFromSteps(m: ChatMessage | undefined, workdir: string): FileChange[] {
  const out = new Map<string, FileChange>();
  for (const s of m?.steps ?? []) {
    if ((s.kind !== 'edit' && s.kind !== 'create') || !s.detail || s.ok === false) continue;
    const abs = path.isAbsolute(s.detail) ? s.detail : path.join(workdir, s.detail);
    const rel = isInside(workdir, abs) ? path.relative(workdir, abs).split(path.sep).join('/') : abs;
    if (!rel || out.has(rel)) continue;
    out.set(rel, { path: rel, status: s.kind === 'create' ? 'added' : 'modified', added: 0, removed: 0 });
  }
  return [...out.values()];
}

export function registerChanges(app: Express, ctx: ServerContext): void {
  const vaultReal = realSync(ctx.config.root);
  const worktreesDir = path.join(ctx.config.appDir, 'worktrees');
  const cp = new Checkpoints(path.join(ctx.config.appDir, 'checkpoints'), (store) => {
    const extra: string[] = [];
    if (isInside(vaultReal, store.workTree)) extra.push('*.chat', '*.canvas', '*.focus', '/.tessera/');
    else if (isInside(store.workTree, vaultReal)) extra.push(`/${path.relative(store.workTree, vaultReal).split(path.sep).join('/')}/`);
    return extra;
  });
  const turns = new Map<string, TurnState>();
  const intervals = new Map<string, Interval[]>();
  /** Undo/redo notes for the agent, handed over with the next message this module sends. */
  const notes = new Map<string, string[]>();

  /** Why a folder gets no shadow copy (null = it does). */
  async function blockReason(workdir: string): Promise<string | null> {
    const real = await fsp.realpath(workdir).catch(() => null);
    if (!real) return 'missing';
    const home = realSync(os.homedir());
    if (path.parse(real).root === real) return 'root';
    if (isInside(real, home)) return 'home';
    if (PERSONAL.some((d) => path.join(home, d) === real)) return 'personal';
    if (isInside(realSync(worktreesDir), real)) return null;
    if (real === vaultReal) return 'vault';
    if (isInside(vaultReal, real)) {
      const projects = ctx.projects.list().map((l) => realSync(l.workdir));
      return projects.some((p) => p !== vaultReal && isInside(p, real)) ? null : 'vault';
    }
    return null;
  }

  function concurrentWith(key: string, own: Interval): string[] {
    const list = intervals.get(key) ?? [];
    const end = own.end ?? Date.now();
    const out = new Set<string>();
    for (const i of list) {
      if (i === own || i.path === own.path) continue;
      if (i.start < end && (i.end ?? Infinity) > own.start) out.add(i.path);
    }
    // Forget intervals that cannot overlap anything anymore.
    intervals.set(
      key,
      list.filter((i) => !i.end || Date.now() - i.end < 3600_000),
    );
    return [...out];
  }

  ctx.chats.onTurn({
    async before(info: TurnInfo) {
      const state: TurnState = { start: Date.now() };
      turns.set(info.messageId, state);
      if (await blockReason(info.workdir)) return;
      const store = await cp.locate(info.workdir);
      state.store = store;
      const list = intervals.get(store.key) ?? [];
      list.push({ path: info.path, messageId: info.messageId, start: state.start });
      intervals.set(store.key, list);
      const snap = await within(cp.snapshot(store), LIMITS.waitMs);
      if (snap && !('skip' in snap)) state.before = snap;
    },

    async after(info) {
      const state = turns.get(info.messageId);
      turns.delete(info.messageId);
      const msg = info.chat.messages.find((m) => m.id === info.messageId);
      if (state?.store) {
        const own = intervals.get(state.store.key)?.find((i) => i.messageId === info.messageId);
        if (own) own.end = Date.now();
        if (state.before) {
          const snap = await within(cp.snapshot(state.store), LIMITS.waitMs);
          if (snap && !('skip' in snap)) {
            const store = state.store;
            const files = await cp.files(store, state.before.tree, snap.tree, { ignored: state.before.ignored });
            if (!files.length) return;
            const concurrent = own ? concurrentWith(store.key, own) : [];
            const meta: CheckpointMeta = {
              id: info.messageId,
              workdir: store.workdir,
              chat: info.path,
              messageId: info.messageId,
              before: state.before.tree,
              after: snap.tree,
              at: state.start,
              end: Date.now(),
              ignored: state.before.ignored,
              ...(concurrent.length ? { concurrent } : {}),
            };
            await cp.save(store, meta);
            return { changes: { checkpoint: `${store.key}.${meta.id}`, files } };
          }
        }
      }
      const files = changesFromSteps(msg, info.workdir);
      return files.length ? { changes: { files } } : undefined;
    },
  });

  async function metaFor(ch: TurnChanges | undefined): Promise<{ meta: CheckpointMeta; store: Store } | null> {
    if (!ch?.checkpoint) return null;
    const [key, id] = ch.checkpoint.split('.');
    const meta = await cp.load(key, id ?? '');
    if (!meta) return null;
    const store = await cp.locate(meta.workdir).catch(() => null);
    if (!store || store.key !== key) return null;
    return { meta, store };
  }

  function findMessage(chat: ChatFile, messageId: unknown): ChatMessage {
    const id = requireString(messageId, 'messageId');
    const m = chat.messages.find((x) => x.id === id && x.role === 'assistant');
    if (!m) throw new HttpError(404, 'Zug nicht gefunden');
    return m;
  }

  /**
   * Patches for `files`. With `focus` (one path): only that file, with the whole file as context
   * (the client collapses unchanged runs itself and can then expand them).
   */
  async function buildPatches(store: Store, a: string, b: string, files: FileChange[], paths?: string[], focus?: string): Promise<TurnDiffX['patches']> {
    if (focus) {
      files = files.filter((f) => f.path === focus);
      const from = (await cp.raw(store, a, b, true, paths)).find((e) => e.path === focus)?.from;
      paths = from ? [focus, from] : [focus];
    }
    const map = await cp.patches(store, a, b, paths, focus ? 1_000_000 : 3);
    return files.map((f) => {
      const p = map.get(f.path);
      if (!p) return { path: f.path };
      if (isBinaryPatch(p)) return { path: f.path, binary: true };
      return { path: f.path, ...truncatePatch(p) };
    });
  }

  const inexact = (files: FileChange[]): TurnDiffX => ({ files, patches: files.map((f) => ({ path: f.path })), exact: false });

  async function turnDiff(chat: ChatFile, m: ChatMessage, focus?: string): Promise<TurnDiffX> {
    const ch = m.changes;
    if (!ch?.files.length) return { files: [], patches: [], exact: true };
    const found = await metaFor(ch);
    if (!found) return { ...inexact(ch.files), undone: ch.undone };
    const { meta, store } = found;
    return {
      files: ch.files,
      patches: await buildPatches(store, meta.before, meta.after, ch.files, undefined, focus),
      exact: true,
      ...(meta.concurrent?.length ? { concurrent: meta.concurrent } : {}),
      ...(ch.undone ? { undone: true } : {}),
      ...(meta.undoneFiles?.length ? { undoneFiles: meta.undoneFiles } : {}),
    };
  }

  /** Everything the chat changed since its first turn (in its current folder), as it is now. */
  async function chatDiff(chatPath: string, chat: ChatFile, focus?: string): Promise<TurnDiffX> {
    if (chat.worktree) {
      const { store, base, now } = await worktreeView(chat.worktree);
      const files = await cp.files(store, base, now);
      return { files, patches: await buildPatches(store, base, now, files, undefined, focus), exact: true, worktree: true };
    }
    const turnsWithChanges = chat.messages.filter((m) => m.role === 'assistant' && m.changes?.files.length && !m.changes.undone);
    const merged = new Map<string, FileChange>();
    for (const m of turnsWithChanges) {
      for (const f of m.changes!.files) {
        const prev = merged.get(f.path);
        merged.set(f.path, prev ? { ...prev, added: prev.added + f.added, removed: prev.removed + f.removed } : { ...f });
      }
    }
    const workdir = await fsp.realpath(await ctx.chats.workdirFor(chatPath)).catch(() => null);
    const metas: { meta: CheckpointMeta; store: Store }[] = [];
    for (const m of turnsWithChanges) {
      const f = await metaFor(m.changes);
      if (f && f.meta.workdir === workdir) metas.push(f);
    }
    if (!metas.length) return inexact([...merged.values()]);
    const { store } = metas[0];
    const first = metas.reduce((a, b) => (b.meta.at < a.meta.at ? b : a));
    const paths = new Set<string>();
    for (const { meta } of metas) {
      const undone = new Set(meta.undoneFiles ?? []);
      for (const e of await cp.raw(store, meta.before, meta.after, false)) if (!undone.has(e.path)) paths.add(e.path);
    }
    const now = await within(cp.snapshot(store), LIMITS.waitMs);
    if (!now || 'skip' in now || !paths.size) return inexact([...merged.values()]);
    const list = [...paths];
    const files = await cp.files(store, first.meta.before, now.tree, { paths: list, ignored: first.meta.ignored });
    const concurrent = [...new Set(metas.flatMap((x) => x.meta.concurrent ?? []))];
    return {
      files,
      patches: await buildPatches(store, first.meta.before, now.tree, files, list, focus),
      exact: true,
      ...(concurrent.length ? { concurrent } : {}),
    };
  }

  function note(chatPath: string, text: string): void {
    notes.set(chatPath, [...(notes.get(chatPath) ?? []), text].slice(-10));
  }

  function fileList(files: string[]): string {
    const shown = files.slice(0, 12).join(', ');
    return files.length > 12 ? `${shown} und ${files.length - 12} weitere` : shown;
  }

  async function undoRedo(direction: 'undo' | 'redo', body: Record<string, unknown>): Promise<UndoResult> {
    const chatPath = requireString(body.path, 'path');
    if (ctx.chats.isBusy(chatPath)) throw new HttpError(409, 'Nicht, während der Chat arbeitet');
    const chat = await ctx.chats.read(chatPath);
    const m = findMessage(chat, body.messageId);
    const ch = m.changes;
    if (!ch?.files.length) throw new HttpError(400, 'Dieser Zug hat nichts geändert');
    const found = await metaFor(ch);
    if (!found) throw new HttpError(409, 'Für diesen Zug gibt es keine Schattenkopie mehr; rückgängig machen geht nicht.');
    const { meta, store } = found;

    let file: string | undefined;
    if (body.file !== undefined && body.file !== null && body.file !== '') {
      file = requireString(body.file, 'file').replace(/\\/g, '/');
      const abs = path.resolve(store.workdir, file);
      if (path.isAbsolute(file) || file.split('/').includes('..') || !isInside(store.workdir, abs)) throw new HttpError(400, 'Datei liegt nicht im Arbeitsordner');
      if (!ch.files.some((f) => f.path === file)) throw new HttpError(400, 'Diese Datei gehört nicht zu diesem Zug');
    }

    const undoneFiles = new Set(meta.undoneFiles ?? []);
    let only: string[] | undefined;
    if (direction === 'undo') only = file ? [file] : undefined;
    else if (file) only = [file];
    else if (!ch.undone) {
      if (!undoneFiles.size) throw new HttpError(400, 'Es gibt nichts wiederherzustellen');
      only = [...undoneFiles];
    }
    const { changed, kept } = await cp.restore(store, meta, direction, only);

    let undone: boolean;
    if (direction === 'undo') {
      if (file) undoneFiles.add(file);
      else undoneFiles.clear();
      undone = !file || ch.files.every((f) => undoneFiles.has(f.path));
      if (undone) undoneFiles.clear();
    } else {
      if (file && ch.undone) {
        for (const f of ch.files) if (f.path !== file) undoneFiles.add(f.path);
      } else if (file) undoneFiles.delete(file);
      else undoneFiles.clear();
      undone = false;
    }
    meta.undoneFiles = [...undoneFiles];
    await cp.update(store.key, meta);
    const changes: TurnChanges = { ...ch, undone };
    if (!undone) delete changes.undone;
    await ctx.chats.update(chatPath, (c) => {
      const target = c.messages.find((x) => x.id === m.id);
      if (target) target.changes = changes;
    });

    if (changed.length) {
      note(
        chatPath,
        direction === 'undo'
          ? `Der Nutzer hat Änderungen aus einem deiner früheren Züge rückgängig gemacht (${fileList(changed)}). Diese Dateien haben wieder den Stand von vor jenem Zug; bau nicht auf den verworfenen Änderungen auf.`
          : `Der Nutzer hat zuvor rückgängig gemachte Änderungen wiederhergestellt (${fileList(changed)}).`,
      );
    }
    return { ...changes, kept, undoneFiles: meta.undoneFiles };
  }

  const r = express.Router();

  r.get('/chats/changes', async (req, res) => {
    const chatPath = requireString(req.query.path, 'path');
    const chat = await ctx.chats.read(chatPath);
    const id = req.query.messageId;
    // Extension: `file` returns only that file's patch, with the whole file as context.
    const focus = typeof req.query.file === 'string' && req.query.file ? req.query.file : undefined;
    res.json(typeof id === 'string' && id ? await turnDiff(chat, findMessage(chat, id), focus) : await chatDiff(chatPath, chat, focus));
  });

  r.post('/chats/undo', async (req, res) => {
    res.json(await undoRedo('undo', req.body ?? {}));
  });

  r.post('/chats/redo', async (req, res) => {
    res.json(await undoRedo('redo', req.body ?? {}));
  });

  r.post('/chats/review', async (req, res) => {
    const b = req.body ?? {};
    const chatPath = requireString(b.path, 'path');
    const comments = parseComments(b.comments);
    const noteText = typeof b.note === 'string' ? b.note.trim().slice(0, 20_000) : '';
    if (!comments.length && !noteText) throw new HttpError(400, 'Keine Anmerkungen');
    await ctx.chats.read(chatPath);
    const hidden = notes.get(chatPath);
    notes.delete(chatPath);
    const result = await ctx.chats.send(chatPath, formatReview(comments, noteText), {
      via: { kind: 'review', from: 'Review' },
      ...(hidden?.length ? { hiddenContext: hidden.join('\n') } : {}),
    });
    res.json(result);
  });

  r.post('/chats/worktree', async (req, res) => {
    const b = req.body ?? {};
    const chatPath = requireString(b.path, 'path');
    const action = b.action;
    if (action !== 'create' && action !== 'apply' && action !== 'remove') throw new HttpError(400, 'Unbekannte Aktion');
    const chat = await ctx.chats.read(chatPath);
    if (action !== 'apply' && ctx.chats.isBusy(chatPath)) throw new HttpError(409, 'Nicht, während der Chat arbeitet');

    if (action === 'create') {
      if (chat.worktree) throw new HttpError(409, 'Der Chat arbeitet schon in einer eigenen Kopie');
      const wt = await createWorktree(ctx.projects.workdirFor(chatPath), worktreesDir, displayName(chatPath, false));
      res.json(
        await ctx.chats.update(chatPath, (c) => {
          c.worktree = wt;
          delete c.sessionId;
          c.clearedAt = c.messages.length;
        }),
      );
      return;
    }
    if (!chat.worktree) throw new HttpError(400, 'Der Chat hat keine eigene Kopie');
    if (action === 'apply') {
      res.json(await applyWorktree(chat.worktree));
      return;
    }
    const { keptBranch } = await removeWorktree(chat.worktree);
    const updated = await ctx.chats.update(chatPath, (c) => {
      delete c.worktree;
      delete c.sessionId;
      c.clearedAt = c.messages.length;
    });
    res.json({ ...updated, ...(keptBranch ? { keptBranch } : {}) });
  });

  app.use('/api', r);

  const cleanup = () => void cp.cleanup().catch((err) => console.error('[changes] cleanup failed:', err));
  setTimeout(cleanup, 15_000).unref();
  setInterval(cleanup, 3600_000).unref();
}
