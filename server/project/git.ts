import { execFile } from 'node:child_process';
import { gitExecutable, gitHardened, SAFE_GIT_CONFIG, SAFE_GIT_ENV } from '../changes/git';

export type GitCode = 'M' | 'U' | 'A' | 'D' | 'R';

export interface GitInfo {
  branch?: string;
  changed: number;
  /** path (relative to the working folder) → code; untracked folders end with "/" */
  files: Map<string, GitCode>;
  /** every folder (relative path) that contains a change */
  dirty: Set<string>;
  untrackedDirs: string[];
}

const TTL_MS = 2000;
const cache = new Map<string, { at: number; value: Promise<GitInfo | null> }>();

function run(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const file = gitExecutable();
    if (!file) return resolve(null);
    execFile(
      file,
      [...SAFE_GIT_CONFIG, '-c', 'core.quotepath=off', ...args],
      { cwd, encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...SAFE_GIT_ENV, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

function codeFor(xy: string): GitCode {
  if (xy === '??') return 'U';
  const [x, y] = [xy[0]!, xy[1]!];
  if (x === 'A') return 'A';
  if (x === 'D' || y === 'D') return 'D';
  if (x === 'R' || x === 'C' || y === 'R' || y === 'C') return 'R';
  return 'M';
}

function parseBranch(line: string): string | undefined {
  const rest = line.slice(3);
  if (rest.startsWith('No commits yet on ')) return rest.slice('No commits yet on '.length);
  if (rest.startsWith('HEAD (no branch)')) return 'HEAD';
  const m = /^(.+?)(\.\.\..*)?$/.exec(rest);
  return m?.[1];
}

/** Parses `git status --porcelain=v1 -z -b` relative to a working folder at `prefix` inside the repository. */
export function parseStatus(raw: string, prefix: string): GitInfo {
  const files = new Map<string, GitCode>();
  const dirty = new Set<string>();
  const untrackedDirs: string[] = [];
  let branch: string | undefined;
  const records = raw.split('\0');
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]!;
    if (!rec) continue;
    if (rec.startsWith('## ')) {
      branch = parseBranch(rec);
      continue;
    }
    const xy = rec.slice(0, 2);
    let file = rec.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // next record is the original path
    if (prefix) {
      if (!file.startsWith(prefix)) continue;
      file = file.slice(prefix.length);
    }
    if (!file) continue;
    const code = codeFor(xy);
    if (file.endsWith('/')) {
      untrackedDirs.push(file.slice(0, -1));
      files.set(file.slice(0, -1), code);
    } else files.set(file, code);
    const parts = file.replace(/\/$/, '').split('/');
    for (let d = 1; d < parts.length; d++) dirty.add(parts.slice(0, d).join('/'));
  }
  return { branch, changed: files.size, files, dirty, untrackedDirs };
}

async function load(workdir: string): Promise<GitInfo | null> {
  // This runs in the user's repository with its config: not with a git too old for the safe attribute source.
  if (!(await gitHardened())) return null;
  const prefix = await run(workdir, ['rev-parse', '--show-prefix']);
  if (prefix === null) return null;
  const raw = await run(workdir, ['status', '--porcelain=v1', '-z', '-b']);
  if (raw === null) return null;
  return parseStatus(raw, prefix.trim());
}

/** Status of the repository around `workdir`, shared between concurrent requests for 2 s. `null` = not a git repo (or no git ≥ 2.41). */
export function gitInfo(workdir: string, fresh = false): Promise<GitInfo | null> {
  const hit = cache.get(workdir);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = load(workdir);
  cache.set(workdir, { at: Date.now(), value });
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  return value;
}

export function invalidateGit(workdir: string): void {
  cache.delete(workdir);
}

/** Git code of a file or folder entry (relative path). */
export function codeOf(info: GitInfo, rel: string, dir: boolean): GitCode | undefined {
  const own = info.files.get(rel);
  if (own) return own;
  for (const u of info.untrackedDirs) if (rel.startsWith(u + '/')) return 'U';
  if (dir && info.dirty.has(rel)) return 'M';
  return undefined;
}
