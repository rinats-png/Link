import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Worktree, WorktreeApplyResult } from '@shared/types';
import { HttpError } from '../errors';
import { git, gitText, isolated, type GitOptions } from './git';
import type { Store } from './checkpoints';
import { readJson, withLock, writeJson } from '../vault/fsutil';

/**
 * A chat's own copy: `git worktree add` on a branch `tessera/<name>`, kept in <appDir>/worktrees.
 * Per-worktree refs remember where the copy started (`refs/worktree/tessera-fork`) and what was
 * last brought into the user's folder (`refs/worktree/tessera-base`); they vanish with the worktree.
 */

const BASE_REF = 'refs/worktree/tessera-base';
const FORK_REF = 'refs/worktree/tessera-fork';
const ZERO = /^0+$/;

const run = (cwd: string, args: string[], opts: GitOptions = {}) => git(args, { cwd, timeout: 60_000, ...opts });
const text = async (cwd: string, args: string[], opts: GitOptions = {}) => (await gitText(args, { cwd, timeout: 30_000, ...opts })).trim();

export function slug(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '');
  return s || 'chat';
}

const rand4 = () => crypto.randomBytes(3).toString('base64url').replace(/[^a-zA-Z0-9]/g, 'x').slice(0, 4).toLowerCase();

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Branches Tessera creates and is willing to delete. */
export const BRANCH_RE = /^tessera\/[a-z0-9][a-z0-9-]*$/;

/**
 * The trusted record of every chat's own copy: `<appDir>/worktrees.json` (chat id → path, repo, branch).
 * `chat.worktree` in the .chat file is only for display; everything that runs git, deletes or picks the agent's
 * folder takes the copy from here, after checking it again (path under `<appDir>/worktrees`, branch name, repository).
 */
export class WorktreeRegistry {
  readonly dir: string;
  private file: string;

  constructor(appDir: string) {
    this.dir = path.join(appDir, 'worktrees');
    this.file = path.join(appDir, 'worktrees.json');
  }

  private async all(): Promise<Record<string, Worktree>> {
    const raw = await readJson<Record<string, Worktree>>(this.file, {});
    const out: Record<string, Worktree> = Object.create(null);
    if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) out[k] = v;
    return out;
  }

  /** The chat's copy, or null when there is none or the record does not pass the checks. */
  async get(chatId: string | undefined): Promise<Worktree | null> {
    if (!chatId) return null;
    const wt = (await this.all())[chatId];
    return wt ? validWorktree(wt, this.dir) : null;
  }

  async set(chatId: string, wt: Worktree): Promise<void> {
    await withLock(this.file, async () => {
      const map = await this.all();
      map[chatId] = { path: wt.path, branch: wt.branch, repo: wt.repo };
      await writeJson(this.file, map);
    });
  }

  async remove(chatId: string): Promise<void> {
    await withLock(this.file, async () => {
      const map = await this.all();
      if (!(chatId in map)) return;
      delete map[chatId];
      await writeJson(this.file, map);
    });
  }
}

/**
 * Returns the worktree with real paths when it is one Tessera could have made: the folder lies (after symlinks)
 * strictly below `worktreesDir`, the branch is `tessera/…`, and the folder's repository is `repo`.
 */
export async function validWorktree(wt: unknown, worktreesDir: string): Promise<Worktree | null> {
  const w = wt as Partial<Worktree> | null;
  if (!w || typeof w.path !== 'string' || typeof w.branch !== 'string' || typeof w.repo !== 'string') return null;
  if (!BRANCH_RE.test(w.branch) || !path.isAbsolute(w.path) || !path.isAbsolute(w.repo)) return null;
  const base = await fs.realpath(worktreesDir).catch(() => null);
  const real = await fs.realpath(w.path).catch(() => null);
  const repo = await fs.realpath(w.repo).catch(() => null);
  if (!base || !real || !repo || real === base || !isInside(base, real) || isInside(base, repo)) return null;
  try {
    const common = await fs.realpath(path.resolve(real, await text(real, ['rev-parse', '--git-common-dir'])));
    const top = path.basename(common) === '.git' ? path.dirname(common) : common;
    if (top !== repo) return null;
  } catch {
    return null;
  }
  return { path: real, branch: w.branch, repo };
}

export async function createWorktree(workdir: string, worktreesDir: string, chatName: string): Promise<Worktree> {
  const real = await fs.realpath(workdir).catch(() => {
    throw new HttpError(400, 'Der Arbeitsordner existiert nicht');
  });
  let top: string;
  try {
    top = await fs.realpath(await text(real, ['rev-parse', '--show-toplevel']));
  } catch {
    throw new HttpError(400, 'Der Arbeitsordner liegt in keinem Git-Repository. Eine eigene Kopie braucht ein Repository mit mindestens einem Commit.');
  }
  let head: string;
  try {
    head = await text(top, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  } catch {
    throw new HttpError(400, 'Das Repository hat noch keinen Commit. Lege zuerst einen Commit an, dann kann der Chat in einer eigenen Kopie arbeiten.');
  }
  const short = slug(chatName);
  const tag = rand4();
  let branch = `tessera/${short}`;
  const exists = await run(top, ['show-ref', '--verify', '-q', `refs/heads/${branch}`], { ok: [0, 1] });
  if (exists.code === 0) branch = `tessera/${short}-${tag}`;
  const dir = path.join(worktreesDir, `${slug(path.basename(top))}-${short}-${tag}`);
  await fs.mkdir(worktreesDir, { recursive: true });
  try {
    // The files are written through the app's own git directory: a checkout in the repository would run the smudge
    // filters its config and info/attributes name (git.ts, isolated).
    await run(top, ['worktree', 'add', '--no-checkout', '-q', '-b', branch, '--', dir, head], { timeout: 300_000 });
    await isolated(dir, ({ env }) => run(dir, ['read-tree', '-u', '--reset', 'HEAD'], { env, timeout: 300_000 }));
  } catch (err) {
    throw new HttpError(500, `Die Kopie ließ sich nicht anlegen: ${(err as Error).message}`);
  }
  await run(dir, ['update-ref', FORK_REF, head]);
  await run(dir, ['update-ref', BASE_REF, head]);

  // Uncommitted .env files of the root come along (they are usually ignored, but the app needs them).
  for (const name of await fs.readdir(top)) {
    if (!name.startsWith('.env')) continue;
    const st = await fs.lstat(path.join(top, name)).catch(() => null);
    if (!st?.isFile()) continue;
    const tracked = await run(top, ['ls-files', '--error-unmatch', '--', name], { ok: [0, 1] });
    if (tracked.code === 0) continue;
    await fs.copyFile(path.join(top, name), path.join(dir, name), fs.constants.COPYFILE_EXCL).catch(() => {});
  }
  const sub = path.relative(top, real);
  return { path: sub ? path.join(dir, sub) : dir, branch, repo: top };
}

async function rootOf(wt: Worktree): Promise<string> {
  try {
    return await fs.realpath(await text(wt.path, ['rev-parse', '--show-toplevel']));
  } catch {
    throw new HttpError(409, 'Die eigene Kopie ist nicht mehr da');
  }
}

/**
 * Tree of everything in the copy right now (committed + uncommitted, respecting its ignore rules). `add` reads the
 * files through the app's own git directory, so no clean filter of the repository runs (git.ts, isolated).
 */
async function currentTree(root: string): Promise<string> {
  const index = path.join(os.tmpdir(), `tessera-wt-${crypto.randomBytes(6).toString('hex')}`);
  try {
    return await isolated(root, async (repo) => {
      const env = { ...repo.env, GIT_INDEX_FILE: index };
      await run(root, ['read-tree', 'HEAD'], { env });
      await run(root, ['add', '-A', '--ignore-errors', '--', '.'], { env, ok: [0, 1], timeout: 300_000 });
      return await text(root, ['write-tree'], { env });
    });
  } finally {
    await fs.rm(index, { force: true });
  }
}

async function baseOf(root: string): Promise<string> {
  for (const ref of [BASE_REF, FORK_REF]) {
    try {
      return await text(root, ['rev-parse', '--verify', '-q', `${ref}^{tree}`]);
    } catch {
      /* next */
    }
  }
  return text(root, ['merge-base', 'HEAD', 'HEAD']);
}

/** The copy as a read-only store for diffing: base (last bring-in) against what is there now. */
export async function worktreeView(wt: Worktree): Promise<{ store: Store; base: string; now: string }> {
  const root = await rootOf(wt);
  const gitDir = await text(root, ['rev-parse', '--absolute-git-dir']);
  const store: Store = { key: '', dir: gitDir, workdir: root, workTree: root, prefix: '' };
  return { store, base: await baseOf(root), now: await currentTree(root) };
}

type Entry = { path: string; oldMode: string; newMode: string; oldSha: string; newSha: string };

async function rawDiff(root: string, a: string, b: string): Promise<Entry[]> {
  const parts = (await run(root, ['diff-tree', '-r', '-z', '--no-abbrev', '--no-renames', a, b])).stdout.toString('utf8').split('\0');
  const out: Entry[] = [];
  for (let i = 0; i < parts.length - 1; ) {
    const head = parts[i++];
    if (!head.startsWith(':')) continue;
    const [oldMode, newMode, oldSha, newSha] = head.slice(1).split(' ');
    const p = parts[i++];
    if (oldMode === '160000' || newMode === '160000') continue;
    out.push({ path: p, oldMode, newMode, oldSha, newSha });
  }
  return out;
}

async function blob(root: string, sha: string): Promise<Buffer> {
  return (await run(root, ['cat-file', 'blob', sha])).stdout;
}

const isBinary = (b: Buffer) => b.subarray(0, 8000).includes(0);

/**
 * Brings what changed in the copy since the last bring-in into the user's folder as unstaged changes.
 * Per file: untouched there → written; changed there too → three-way merge with conflict markers (reported).
 */
export async function applyWorktree(wt: Worktree): Promise<WorktreeApplyResult> {
  const root = await rootOf(wt);
  const repo = await fs.realpath(wt.repo).catch(() => {
    throw new HttpError(409, 'Das ursprüngliche Repository ist nicht mehr da');
  });
  const base = await baseOf(root);
  const now = await currentTree(root);
  const applied: string[] = [];
  const conflicts: string[] = [];
  for (const e of await rawDiff(root, base, now)) {
    const abs = path.join(repo, e.path);
    if (!isInside(repo, abs) || e.path.split('/').includes('.git')) {
      conflicts.push(e.path);
      continue;
    }
    const st = await fs.lstat(abs).catch(() => null);
    const current = st?.isFile() ? await fs.readFile(abs) : null;
    const curSha = current ? await text(repo, ['hash-object', '--no-filters', '--stdin'], { input: current }) : null;
    const baseSha = ZERO.test(e.oldSha) ? null : e.oldSha;
    const theirSha = ZERO.test(e.newSha) ? null : e.newSha;
    if (st && !st.isFile() && !st.isSymbolicLink()) {
      conflicts.push(e.path);
      continue;
    }
    if (curSha === theirSha && !(st?.isSymbolicLink() && theirSha)) {
      applied.push(e.path);
      continue;
    }
    const untouched = st?.isSymbolicLink() ? false : curSha === baseSha;
    if (untouched || (st?.isSymbolicLink() && e.oldMode === '120000' && (await blob(root, e.oldSha)).toString() === (await fs.readlink(abs)))) {
      if (!theirSha) {
        await fs.unlink(abs).catch(() => {});
      } else {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        if (!isInside(repo, await fs.realpath(path.dirname(abs)))) {
          conflicts.push(e.path);
          continue;
        }
        if (st?.isSymbolicLink()) await fs.unlink(abs);
        if (e.newMode === '120000') await fs.symlink((await blob(root, theirSha)).toString('utf8'), abs);
        else {
          await fs.writeFile(abs, await blob(root, theirSha));
          if (e.newMode === '100755') await fs.chmod(abs, 0o755);
        }
      }
      applied.push(e.path);
      continue;
    }
    // Changed on both sides.
    const theirs = theirSha ? await blob(root, theirSha) : null;
    const baseBuf = baseSha ? await blob(root, baseSha) : Buffer.alloc(0);
    if (!current || !theirs || isBinary(current) || isBinary(theirs) || isBinary(baseBuf) || st?.isSymbolicLink()) {
      conflicts.push(e.path);
      continue;
    }
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-merge-'));
    try {
      const [o, b, t] = ['ours', 'base', 'theirs'].map((n) => path.join(tmp, n));
      await fs.writeFile(o, current);
      await fs.writeFile(b, baseBuf);
      await fs.writeFile(t, theirs);
      const r = await run(tmp, ['merge-file', '-p', '-L', 'dein Ordner', '-L', 'vorher', '-L', 'eigene Kopie', o, b, t], {
        ok: Array.from({ length: 128 }, (_, i) => i),
      });
      await fs.writeFile(abs, r.stdout);
      (r.code === 0 ? applied : conflicts).push(e.path);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }
  await run(root, ['update-ref', BASE_REF, now]);
  return { applied, conflicts };
}

/**
 * Removes the copy; its branch goes too unless it holds commits that were never brought in.
 * `wt` must come from WorktreeRegistry/validWorktree; the folder is only ever deleted below `worktreesDir`.
 */
export async function removeWorktree(wt: Worktree, worktreesDir: string): Promise<{ keptBranch?: string }> {
  if (!BRANCH_RE.test(wt.branch)) throw new HttpError(400, 'Ungültiger Zweig');
  const base = await fs.realpath(worktreesDir).catch(() => null);
  const repo = await fs.realpath(wt.repo).catch(() => wt.repo);
  let root: string | null = null;
  try {
    root = await rootOf(wt);
  } catch {
    /* already gone */
  }
  let keep = false;
  if (root) {
    try {
      const fork = await text(root, ['rev-parse', '--verify', '-q', `${FORK_REF}^{commit}`]).catch(() => '');
      const tip = await text(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
      if (!fork || tip !== fork) {
        const base = await baseOf(root);
        const same = await run(root, ['diff-tree', '--quiet', '-r', base, `${tip}^{tree}`], { ok: [0, 1] });
        keep = same.code === 1;
      }
    } catch {
      keep = true;
    }
    await run(repo, ['worktree', 'remove', '--force', '--force', '--', root], { timeout: 120_000 }).catch(async () => {
      if (base && root && root !== base && isInside(base, root)) await fs.rm(root, { recursive: true, force: true });
    });
  }
  await run(repo, ['worktree', 'prune'], { ok: [0, 1] }).catch(() => {});
  if (keep) return { keptBranch: wt.branch };
  await run(repo, ['branch', '-D', '--', wt.branch], { ok: [0, 1] }).catch(() => {});
  return {};
}
