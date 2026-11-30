import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FileChange } from '@shared/types';
import { EMPTY_TREE, git, gitAvailable, gitText, splitZ, type GitOptions } from './git';
import { secretPathspecs } from '../secrets';
import { writeFileAtomic } from '../vault/fsutil';

/**
 * Shadow copies of a working folder in a git store of our own:
 *   <appDir>/checkpoints/<hash of workdir>/   used as GIT_DIR, the folder (or its repository root) as GIT_WORK_TREE,
 *   own persistent index (stat cache → fast), own info/exclude and info/attributes.
 * A snapshot is a tree object (`git add -A` into our index + `git write-tree --prefix`), kept alive by refs.
 * The user's repository and index are only ever read.
 */

export const LIMITS = {
  /** Budget for a snapshot before a turn may continue without one. */
  waitMs: 5000,
  /** Hard limit for a snapshot that keeps running in the background (warms the index). */
  hardMs: 90_000,
  maxFileBytes: 50 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxFiles: 200_000,
  maxAgeMs: 7 * 24 * 3600_000,
  maxStoreBytes: 2 * 1024 * 1024 * 1024,
  maxIgnoredEntries: 20_000,
};

/** Largest diff text read into memory at once (per call); bigger diffs are marked as truncated. */
const DIFF_MAX_BYTES = 20 * 1024 * 1024;

/** Never copied, in addition to the project's own ignore rules. */
const DEFAULT_EXCLUDES = [
  '.git',
  'node_modules/',
  '.venv/',
  'venv/',
  '__pycache__/',
  '.next/',
  '.nuxt/',
  '.svelte-kit/',
  '.turbo/',
  '.parcel-cache/',
  '.cache/',
  'dist/',
  'build/',
  'target/',
  'coverage/',
  '.gradle/',
  '.DS_Store',
  '.tessera/',
];

/** Inside the vault, Tessera's own files change on the side (chats, canvases). */
const VAULT_EXCLUDES = ['*.chat', '*.canvas', '*.focus'];

/** No line-ending conversion, no clean/smudge filters (Git LFS etc.), whatever the project's .gitattributes say. */
const ATTRIBUTES = '* -text -filter -ident -working-tree-encoding\n';

export interface Store {
  key: string;
  dir: string;
  /** Real path of the chat's working folder. */
  workdir: string;
  /** Root git walks: the repository root when the folder lies in one (so all .gitignore files apply), else workdir. */
  workTree: string;
  /** workdir relative to workTree, POSIX, "" or "sub/dir". */
  prefix: string;
  /** The user's repository (common dir) when there is one; only read. */
  userGitDir?: string;
}

export interface Snapshot {
  tree: string;
  /** Ignored entries present at that moment (workdir-relative, dirs end with "/"). Never touched by undo. */
  ignored: string[];
  /** Files skipped for size. */
  large: string[];
  /**
   * Secret files (never in the copy) by workdir-relative path → fingerprint, so a turn that changed `.env`
   * can still say so (listed as changed, content hidden; undo leaves them alone).
   */
  secrets: Record<string, string>;
}

/** How many secret files a snapshot fingerprints at most. */
const MAX_SECRETS = 200;

/** Compares two secret fingerprint maps: what was added, changed or removed (content never read beyond a hash). */
export function secretChanges(before: Record<string, string>, after: Record<string, string>): FileChange[] {
  const out: FileChange[] = [];
  for (const [p, h] of Object.entries(after)) {
    if (!(p in before)) out.push({ path: p, status: 'added', added: 0, removed: 0 });
    else if (before[p] !== h) out.push({ path: p, status: 'modified', added: 0, removed: 0 });
  }
  for (const p of Object.keys(before)) if (!(p in after)) out.push({ path: p, status: 'deleted', added: 0, removed: 0 });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export type SkipReason = 'no-git' | 'too-big' | 'timeout' | 'error';

export interface CheckpointMeta {
  id: string;
  workdir: string;
  chat: string;
  /** Id of the chat in the register; ties the copy to its chat whatever the chat file says. */
  chatId?: string;
  messageId: string;
  before: string;
  after: string;
  at: number;
  end: number;
  ignored: string[];
  /** Other chats that worked in the same folder during this turn. */
  concurrent?: string[];
  /** Files undone one by one (whole-turn undo uses TurnChanges.undone). */
  undoneFiles?: string[];
}

export interface RawEntry {
  path: string;
  status: string;
  oldMode: string;
  newMode: string;
  oldSha: string;
  newSha: string;
  /** Renames: the old path. */
  from?: string;
}

const ZERO = /^0+$/;
const isGitlink = (mode: string) => mode === '160000';

export function isCovered(rel: string, ignored: string[]): boolean {
  for (const i of ignored) {
    if (i.endsWith('/') ? rel.startsWith(i) || rel + '/' === i : rel === i) return true;
  }
  return false;
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Real path of the deepest existing ancestor of `abs` (resolves symlinks on the way). */
async function realAncestor(abs: string): Promise<string> {
  let probe = abs;
  for (;;) {
    try {
      return await fs.realpath(probe);
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return probe;
      probe = parent;
    }
  }
}

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else total += (await fs.lstat(p).catch(() => null))?.size ?? 0;
  }
  return total;
}

type FileState = { kind: 'absent' } | { kind: 'file'; sha: string } | { kind: 'link'; target: string } | { kind: 'other' };

export class Checkpoints {
  private locks = new Map<string, Promise<unknown>>();
  private tooBig = new Map<string, number>();

  constructor(
    readonly root: string,
    private extraExcludes: (store: Store) => string[] = () => [],
  ) {}

  /** Serializes every operation on one store (shared index). */
  lock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    this.locks.set(key, next);
    const drop = () => this.locks.get(key) === next && this.locks.delete(key);
    next.then(drop, drop);
    return next;
  }

  static keyFor(workdirReal: string): string {
    return crypto.createHash('sha1').update(workdirReal).digest('hex').slice(0, 16);
  }

  /** Finds (and creates) the store for a working folder. */
  async locate(workdir: string): Promise<Store> {
    const real = await fs.realpath(workdir);
    const key = Checkpoints.keyFor(real);
    const dir = path.join(this.root, key);
    let workTree = real;
    let userGitDir: string | undefined;
    try {
      const out = (await gitText(['rev-parse', '--show-toplevel', '--git-common-dir'], { cwd: real, timeout: 5000 })).split('\n');
      if (out[0]) {
        workTree = await fs.realpath(out[0]);
        userGitDir = out[1] ? path.resolve(real, out[1]) : undefined;
      }
    } catch {
      /* not a repository */
    }
    const prefix = path.relative(workTree, real).split(path.sep).join('/');
    const store: Store = { key, dir, workdir: real, workTree, prefix, userGitDir };
    if (!(await fs.stat(path.join(dir, 'HEAD')).catch(() => null))) {
      await fs.mkdir(dir, { recursive: true });
      await git(['init', '--bare', '-q', dir], { timeout: 10_000 });
      for (const [k, v] of [
        ['core.bare', 'false'],
        ['core.autocrlf', 'false'],
        ['core.logAllRefUpdates', 'false'],
        ['gc.auto', '0'],
        ['core.untrackedCache', 'true'],
      ]) {
        await git(['--git-dir', dir, 'config', k, v], { timeout: 5000 });
      }
      await fs.mkdir(path.join(dir, 'meta'), { recursive: true });
    }
    await fs.writeFile(path.join(dir, 'tessera.json'), JSON.stringify({ workdir: real }) + '\n');
    return store;
  }

  private env(store: Store, index = 'index'): Record<string, string> {
    return { GIT_DIR: store.dir, GIT_WORK_TREE: store.workTree, GIT_INDEX_FILE: path.join(store.dir, index) };
  }

  private g(store: Store, args: string[], opts: GitOptions = {}) {
    return git(args, { cwd: store.workdir, env: this.env(store), ...opts });
  }

  /** Exclude rules: ours, the user's repository's info/exclude, plus what the caller adds (vault files). */
  private async writeRules(store: Store): Promise<void> {
    const lines = [...DEFAULT_EXCLUDES];
    if (store.userGitDir) {
      const own = await fs.readFile(path.join(store.userGitDir, 'info', 'exclude'), 'utf8').catch(() => '');
      lines.push(...own.split('\n').filter((l) => l.trim() && !l.startsWith('#')));
    }
    lines.push(...this.extraExcludes(store));
    await fs.mkdir(path.join(store.dir, 'info'), { recursive: true });
    await fs.writeFile(path.join(store.dir, 'info', 'exclude'), lines.join('\n') + '\n');
    await fs.writeFile(path.join(store.dir, 'info', 'attributes'), ATTRIBUTES);
  }

  /**
   * Takes a snapshot. Returns a skip reason instead when the folder is too big, git is missing or
   * the hard limit hits. Callers race this against LIMITS.waitMs; it keeps running (and warms the index).
   */
  snapshot(store: Store, hardMs = LIMITS.hardMs): Promise<Snapshot | { skip: SkipReason }> {
    return this.lock(store.key, async () => {
      if (!(await gitAvailable())) return { skip: 'no-git' as const };
      const big = this.tooBig.get(store.key);
      if (big && Date.now() - big < 10 * 60_000) return { skip: 'too-big' as const };
      const end = Date.now() + hardMs;
      const left = () => Math.max(1000, end - Date.now());
      try {
        await this.writeRules(store);
        await fs.rm(path.join(store.dir, 'index.lock'), { force: true });

        // Cheap estimate first: what git would have to read now (new + modified files).
        const pending = splitZ((await this.g(store, ['ls-files', '-z', '-o', '-m', '--exclude-standard', '--', '.'], { timeout: left() })).stdout);
        if (pending.length > LIMITS.maxFiles) {
          this.tooBig.set(store.key, Date.now());
          return { skip: 'too-big' as const };
        }
        let total = 0;
        const large: string[] = [];
        for (const rel of new Set(pending)) {
          if (Date.now() > end) throw new Error('timeout');
          const st = await fs.lstat(path.join(store.workdir, rel)).catch(() => null);
          if (!st?.isFile()) continue;
          if (st.size > LIMITS.maxFileBytes) large.push(rel);
          else total += st.size;
        }
        if (total > LIMITS.maxTotalBytes) {
          this.tooBig.set(store.key, Date.now());
          return { skip: 'too-big' as const };
        }

        const ignored = splitZ(
          (await this.g(store, ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory', '--', '.'], { timeout: left() })).stdout,
        ).slice(0, LIMITS.maxIgnoredEntries);

        const secrets = secretPathspecs();
        const spec = ['.', ...large.map((l) => `:(exclude,literal)${l}`), ...secrets.map((s) => s.replace(':(', ':(exclude,'))];
        await this.g(store, ['add', '-A', '--ignore-errors', '--', ...spec], { timeout: left(), ok: [0, 1] });
        // Secrets never go into a shadow copy (also drops ones an older version had taken in).
        await this.g(store, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...secrets], { timeout: left(), ok: [0, 1, 128] });
        const secretFiles = splitZ(
          // Only our own exclude rules (node_modules …), not the project's .gitignore: an ignored `.env` that a turn
          // changes is worth naming too, and a turn that edits .gitignore must not make an untouched one look new.
          (await this.g(store, ['ls-files', '-z', '-o', `--exclude-from=${path.join(store.dir, 'info', 'exclude')}`, '--', ...secrets], { timeout: left(), ok: [0, 1, 128] })).stdout,
        ).slice(0, MAX_SECRETS);
        const prints: Record<string, string> = Object.create(null);
        for (const rel of secretFiles) {
          const abs = path.join(store.workdir, rel);
          const st = await fs.lstat(abs).catch(() => null);
          if (!st?.isFile()) continue;
          prints[rel] = st.size > LIMITS.maxFileBytes ? `${st.size}:${st.mtimeMs}` : crypto.createHash('sha256').update(await fs.readFile(abs)).digest('hex');
        }
        let tree = EMPTY_TREE;
        try {
          const args = store.prefix ? ['write-tree', `--prefix=${store.prefix}/`] : ['write-tree'];
          tree = (await this.g(store, args, { timeout: left() })).stdout.toString().trim();
        } catch {
          // Prefix not in the index: the folder is empty (for us).
          await this.g(store, ['hash-object', '-t', 'tree', '-w', '--stdin'], { input: '' });
        }
        return { tree, ignored, large, secrets: prints };
      } catch (err) {
        const timedOut = (err as { timedOut?: boolean }).timedOut || (err as Error).message === 'timeout';
        if (!timedOut) console.error('[changes] snapshot failed:', (err as Error).message);
        return { skip: timedOut ? ('timeout' as const) : ('error' as const) };
      }
    });
  }

  // ───────────── reading diffs ─────────────

  async raw(store: Store, a: string, b: string, renames: boolean, paths?: string[]): Promise<RawEntry[]> {
    const args = ['diff-tree', '-r', '-z', '--no-abbrev', renames ? '-M' : '--no-renames', a, b];
    if (paths) args.push('--', ...paths.map((p) => `:(literal)${p}`));
    const parts = splitZ((await this.g(store, args)).stdout);
    const out: RawEntry[] = [];
    for (let i = 0; i < parts.length; ) {
      const head = parts[i++];
      if (!head.startsWith(':')) continue;
      const [oldMode, newMode, oldSha, newSha, status] = head.slice(1).split(' ');
      if (status.startsWith('R') || status.startsWith('C')) {
        const from = parts[i++];
        const to = parts[i++];
        out.push({ path: to, from, status: status[0], oldMode, newMode, oldSha, newSha });
      } else {
        out.push({ path: parts[i++], status, oldMode, newMode, oldSha, newSha });
      }
    }
    return out.filter((e) => !isGitlink(e.oldMode) && !isGitlink(e.newMode));
  }

  /** File list between two trees, biggest change first. */
  async files(store: Store, a: string, b: string, opts: { ignored?: string[]; paths?: string[] } = {}): Promise<FileChange[]> {
    const raw = await this.raw(store, a, b, true, opts.paths);
    const nargs = ['diff-tree', '-r', '-z', '-M', '--numstat', a, b];
    if (opts.paths) nargs.push('--', ...opts.paths.map((p) => `:(literal)${p}`));
    const parts = splitZ((await this.g(store, nargs)).stdout);
    const counts = new Map<string, [number, number]>();
    for (let i = 0; i < parts.length; ) {
      const [add, del, p] = parts[i++].split('\t');
      let name = p;
      if (p === '' || p === undefined) {
        i++; // old path
        name = parts[i++];
      }
      counts.set(name, [add === '-' ? 0 : Number(add), del === '-' ? 0 : Number(del)]);
    }
    const ignored = opts.ignored ?? [];
    const files: FileChange[] = [];
    for (const e of raw) {
      // Present before the turn but not covered (ignored): not the turn's change, never undone.
      if (e.status === 'A' && isCovered(e.path, ignored)) continue;
      const [added, removed] = counts.get(e.path) ?? [0, 0];
      const status: FileChange['status'] = e.status === 'A' ? 'added' : e.status === 'D' ? 'deleted' : e.status === 'R' ? 'renamed' : 'modified';
      files.push({ path: e.path, status, added, removed });
    }
    return files.sort((x, y) => y.added + y.removed - (x.added + x.removed) || x.path.localeCompare(y.path));
  }

  /** Unified diff per file (same order as `raw` with renames). `null` = the file's diff is larger than DIFF_MAX_BYTES. */
  async patches(store: Store, a: string, b: string, paths?: string[], context = 3): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    if (paths && !paths.length) return out;
    const spec = paths ? ['--', ...paths.map((p) => `:(literal)${p}`)] : [];
    const u = `-U${context}`;
    const tooBig = (err: unknown) => /maxBuffer/i.test((err as Error)?.message ?? '');
    let text: string | null = null;
    try {
      text = (
        await this.g(store, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', u, a, b, ...spec], { maxBuffer: DIFF_MAX_BYTES })
      ).stdout.toString('utf8');
    } catch (err) {
      if (!tooBig(err)) throw err;
    }
    const raw = await this.raw(store, a, b, true, paths);
    if (text !== null) {
      const chunks = text.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '));
      if (chunks.length === raw.length) {
        raw.forEach((e, i) => out.set(e.path, chunks[i]));
        return out;
      }
    }
    // Order could not be matched (unusual names) or the whole diff is too big: one call per file.
    for (const p of paths ?? raw.map((e) => e.path)) {
      try {
        const one = (
          await this.g(store, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', u, a, b, '--', `:(literal)${p}`], { maxBuffer: DIFF_MAX_BYTES })
        ).stdout.toString('utf8');
        if (one) out.set(p, one);
      } catch (err) {
        if (!tooBig(err)) throw err;
        out.set(p, null);
      }
    }
    return out;
  }

  // ───────────── metadata and refs ─────────────

  async save(store: Store, meta: CheckpointMeta): Promise<void> {
    await this.g(store, ['update-ref', `refs/tessera/${meta.id}/before`, meta.before]);
    await this.g(store, ['update-ref', `refs/tessera/${meta.id}/after`, meta.after]);
    await fs.mkdir(path.join(store.dir, 'meta'), { recursive: true });
    await writeFileAtomic(path.join(store.dir, 'meta', `${meta.id}.json`), JSON.stringify(meta) + '\n');
  }

  async load(key: string, id: string): Promise<CheckpointMeta | null> {
    if (!/^[0-9a-f]{16}$/.test(key) || !/^[\w-]{1,64}$/.test(id)) return null;
    try {
      const meta = JSON.parse(await fs.readFile(path.join(this.root, key, 'meta', `${id}.json`), 'utf8')) as CheckpointMeta;
      const dir = path.join(this.root, key);
      await git(['--git-dir', dir, 'cat-file', '-e', `${meta.after}^{tree}`], { timeout: 5000 });
      await git(['--git-dir', dir, 'cat-file', '-e', `${meta.before}^{tree}`], { timeout: 5000 });
      return meta;
    } catch {
      return null;
    }
  }

  async update(key: string, meta: CheckpointMeta): Promise<void> {
    await writeFileAtomic(path.join(this.root, key, 'meta', `${meta.id}.json`), JSON.stringify(meta) + '\n');
  }

  // ───────────── undo / redo ─────────────

  private async stateOf(store: Store, rel: string): Promise<FileState> {
    const abs = path.join(store.workdir, rel);
    const st = await fs.lstat(abs).catch(() => null);
    if (!st) return { kind: 'absent' };
    if (st.isSymbolicLink()) return { kind: 'link', target: await fs.readlink(abs) };
    if (!st.isFile()) return { kind: 'other' };
    const sha = (await this.g(store, ['hash-object', '--no-filters', '--', rel])).stdout.toString().trim();
    return { kind: 'file', sha };
  }

  private async matches(store: Store, state: FileState, mode: string, sha: string): Promise<boolean> {
    if (ZERO.test(sha)) return state.kind === 'absent';
    if (mode === '120000') {
      if (state.kind !== 'link') return false;
      const target = (await this.g(store, ['cat-file', 'blob', sha])).stdout.toString('utf8');
      return target === state.target;
    }
    return state.kind === 'file' && state.sha === sha;
  }

  /** Writes `sha` (or removes the file when absent), never through a symlink and never outside the folder. */
  private async put(store: Store, rel: string, mode: string, sha: string, createdAfter?: number): Promise<boolean> {
    const abs = path.join(store.workdir, rel);
    if (!isInside(store.workdir, abs) || rel.split('/').includes('.git')) return false;
    if (!isInside(store.workdir, await realAncestor(path.dirname(abs)))) return false;
    const st = await fs.lstat(abs).catch(() => null);
    if (ZERO.test(sha)) {
      if (!st) return true;
      if (st.isDirectory()) return false;
      // A file can only have been created by the turn if its inode changed during or after it.
      if (createdAfter !== undefined && st.ctimeMs < createdAfter - 2000) return false;
      await fs.unlink(abs);
      await this.pruneEmptyDirs(store, path.dirname(abs), createdAfter);
      return true;
    }
    const blob = (await this.g(store, ['cat-file', 'blob', sha])).stdout;
    await fs.mkdir(path.dirname(abs), { recursive: true });
    if (!isInside(store.workdir, await fs.realpath(path.dirname(abs)))) return false;
    if (st && (st.isSymbolicLink() || mode === '120000')) await fs.unlink(abs);
    else if (st?.isDirectory()) return false;
    if (mode === '120000') {
      await fs.symlink(blob.toString('utf8'), abs);
    } else {
      await fs.writeFile(abs, blob);
      await fs.chmod(abs, mode === '100755' ? 0o755 : (st?.mode ?? 0o644) & 0o666);
    }
    return true;
  }

  /** Removes directories that became empty, but only ones created during or after the turn. */
  private async pruneEmptyDirs(store: Store, dir: string, createdAfter?: number): Promise<void> {
    while (createdAfter !== undefined && dir !== store.workdir && isInside(store.workdir, dir)) {
      const st = await fs.stat(dir).catch(() => null);
      if (!st || !st.birthtimeMs || st.birthtimeMs < createdAfter - 2000) return;
      if ((await fs.readdir(dir).catch(() => ['x'])).length) return;
      await fs.rmdir(dir).catch(() => {});
      dir = path.dirname(dir);
    }
  }

  /**
   * Moves the files of a checkpoint from one side to the other: undo = after → before, redo = before → after.
   * Only files that are exactly in the expected state are touched; the rest are returned as `kept`.
   * `only`: workdir-relative paths (a renamed file brings its old name along).
   */
  async restore(store: Store, meta: CheckpointMeta, direction: 'undo' | 'redo', only?: string[]): Promise<{ changed: string[]; kept: string[] }> {
    return this.lock(store.key, async () => {
      let entries = await this.raw(store, meta.before, meta.after, false);
      if (only) {
        const want = new Set(only);
        for (const r of await this.raw(store, meta.before, meta.after, true)) if (r.from && want.has(r.path)) want.add(r.from);
        entries = entries.filter((e) => want.has(e.path));
      }
      const changed: string[] = [];
      const kept: string[] = [];
      for (const e of entries) {
        if (e.status === 'A' && isCovered(e.path, meta.ignored)) continue;
        const [fromMode, fromSha, toMode, toSha] =
          direction === 'undo' ? [e.newMode, e.newSha, e.oldMode, e.oldSha] : [e.oldMode, e.oldSha, e.newMode, e.newSha];
        const state = await this.stateOf(store, e.path);
        if (await this.matches(store, state, toMode, toSha)) continue; // already there
        if (!(await this.matches(store, state, fromMode, fromSha))) {
          kept.push(e.path);
          continue;
        }
        const ok = await this.put(store, e.path, toMode, toSha, direction === 'undo' && e.status === 'A' ? meta.at : undefined);
        (ok ? changed : kept).push(e.path);
      }
      return { changed, kept };
    });
  }

  // ───────────── cleanup ─────────────

  async metas(key: string): Promise<CheckpointMeta[]> {
    const dir = path.join(this.root, key, 'meta');
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    const out: CheckpointMeta[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      try {
        out.push(JSON.parse(await fs.readFile(path.join(dir, n), 'utf8')));
      } catch {
        await fs.rm(path.join(dir, n), { force: true });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }

  private async drop(key: string, ids: string[]): Promise<void> {
    const dir = path.join(this.root, key);
    for (const id of ids) {
      for (const side of ['before', 'after']) await git(['--git-dir', dir, 'update-ref', '-d', `refs/tessera/${id}/${side}`], { ok: [0, 1] }).catch(() => {});
      await fs.rm(path.join(dir, 'meta', `${id}.json`), { force: true });
    }
  }

  /** Removes checkpoints older than maxAge, then the oldest while a store is over maxStoreBytes; stores of vanished folders. */
  async cleanup(now = Date.now(), limits = { maxAgeMs: LIMITS.maxAgeMs, maxStoreBytes: LIMITS.maxStoreBytes }): Promise<{ removed: number }> {
    let removed = 0;
    const keys = await fs.readdir(this.root).catch(() => [] as string[]);
    for (const key of keys) {
      if (!/^[0-9a-f]{16}$/.test(key)) continue;
      const dir = path.join(this.root, key);
      await this.lock(key, async () => {
        const info = await fs.readFile(path.join(dir, 'tessera.json'), 'utf8').then(JSON.parse).catch(() => null);
        if (info?.workdir && !(await fs.stat(info.workdir).catch(() => null))) {
          await fs.rm(dir, { recursive: true, force: true });
          return;
        }
        const metas = await this.metas(key);
        const old = metas.filter((m) => now - (m.end ?? m.at) > limits.maxAgeMs);
        await this.drop(key, old.map((m) => m.id));
        removed += old.length;
        let rest = metas.filter((m) => !old.includes(m));
        if (old.length) await this.gc(dir);
        for (let i = 0; i < 30 && rest.length && (await dirSize(dir)) > limits.maxStoreBytes; i++) {
          const n = Math.max(1, Math.ceil(rest.length / 4));
          await this.drop(key, rest.slice(0, n).map((m) => m.id));
          removed += Math.min(n, rest.length);
          rest = rest.slice(n);
          await this.gc(dir);
        }
      });
    }
    return { removed };
  }

  private async gc(dir: string): Promise<void> {
    await git(['--git-dir', dir, 'gc', '--prune=now', '--quiet'], { timeout: 120_000, env: { GIT_INDEX_FILE: path.join(dir, 'index') } }).catch((err) =>
      console.error('[changes] gc failed:', (err as Error).message),
    );
  }

  /** Text helper for routes (patch of one file between trees). */
  text(store: Store, args: string[]): Promise<string> {
    return gitText(args, { cwd: store.workdir, env: this.env(store) });
  }
}
