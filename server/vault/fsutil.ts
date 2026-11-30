import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

/** Write via temp file + rename so readers never see a half-written file. */
export async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    await fs.writeFile(tmp, data);
    await renameRetrying(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

/**
 * True when every folder from `root` down to `dir` is a real folder (no link) and `dir` really lies below the
 * real `root`. Used before the server deletes, moves or writes inside a folder that people or agents can also reach.
 */
export async function isPlainDirIn(root: string, dir: string): Promise<boolean> {
  const rel = path.relative(root, dir);
  if (rel === '') return true;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  try {
    const realRoot = await fs.realpath(root);
    const parts = rel.split(path.sep);
    let cur = root;
    for (const part of parts) {
      cur = path.join(cur, part);
      if (!(await fs.lstat(cur)).isDirectory()) return false;
    }
    return path.relative(path.join(realRoot, ...parts), await fs.realpath(cur)) === '';
  } catch {
    return false;
  }
}

/** Like `isPlainDirIn`, but creates `dir` (one level) when nothing exists there yet. Never replaces or follows an existing entry. */
export async function ensurePlainDir(root: string, dir: string): Promise<boolean> {
  if (await isPlainDirIn(root, dir)) return true;
  if (await fs.lstat(dir).then(() => true, () => false)) return false;
  if (!(await isPlainDirIn(root, path.dirname(dir)))) return false;
  await fs.mkdir(dir).catch(() => {});
  return isPlainDirIn(root, dir);
}

/**
 * Windows refuses to replace a file another process holds open for a moment (virus scanner, indexer, an editor,
 * the watcher) with EPERM/EBUSY/EACCES. A few short retries ride that out; anything else fails at once.
 */
export async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      await new Promise((r) => setTimeout(r, 20 * 2 ** attempt));
    }
  }
}

export interface ReadJsonOptions {
  /** Called after a broken file was moved aside to `backup` (the caller decides whether to warn the user). */
  onCorrupt?(backup: string, file: string): void;
}

/**
 * Reads a JSON file. `fallback` only when the file does not exist. A file that is not valid JSON is moved
 * to `<name>.corrupt-<timestamp>` (so nothing overwrites it), logged loudly, reported to `onCorrupt`,
 * and then treated like a missing file. Every other read error is thrown.
 */
export async function readJson<T>(file: string, fallback: T, opts: ReadJsonOptions = {}): Promise<T> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    const backup = await backupFile(file, true);
    console.error(`[aether] ${file} ist kein gültiges JSON – gesichert als ${backup}`);
    opts.onCorrupt?.(backup, file);
    return fallback;
  }
}

/** Moves (or copies, `move: false`) `file` to `<file>.corrupt-<timestamp>`; returns the backup path. */
export async function backupFile(file: string, move: boolean): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let backup = `${file}.corrupt-${stamp}`;
  for (let i = 2; await exists(backup); i++) backup = `${file}.corrupt-${stamp}-${i}`;
  if (move) await renameRetrying(file, backup);
  else await fs.copyFile(file, backup);
  return backup;
}

const locks = new Map<string, Promise<unknown>>();

/** Runs `fn` after every earlier `withLock` call with the same key has settled (one promise chain per key). */
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  const release = () => {
    if (locks.get(key) === next) locks.delete(key);
  };
  next.then(release, release);
  return next;
}

export const writeJson = (file: string, value: unknown): Promise<void> =>
  writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n');

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.lstat(p);
    return true;
  } catch {
    return false;
  }
}
