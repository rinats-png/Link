import { execFile } from 'node:child_process';
import { findExecutable } from '../agents/providers/exec';

let gitFile: string | undefined;

/**
 * Git by its full path, looked up once among the absolute PATH entries. Never the bare name: with a working folder
 * as `cwd`, Windows (and a PATH with ".") would start a file called `git` that lies in that folder.
 */
export function gitExecutable(): string | undefined {
  return (gitFile ??= findExecutable('git'));
}

/** Environment for every git call: no inherited repository variables, no prompts, stable output. */
function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('GIT_')) continue;
    env[k] = v;
  }
  env.LC_ALL = 'C';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_ASKPASS = '';
  env.GCM_INTERACTIVE = 'never';
  // Attributes come from an empty tree: no clean/smudge filter, diff driver or textconv named in a
  // .gitattributes runs (a filter's command would come from a config file the agent may have written).
  Object.assign(env, SAFE_GIT_ENV);
  return env;
}

/** Empty tree (SHA-1), used as attribute source. */
const SAFE_ATTR_SOURCE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * Overrides applied to every call (never written to any config): no line-ending conversion,
 * no fsmonitor daemons, no hooks, no programs named in a repository's config (pager, editor, gpg), paths unquoted.
 * Porcelain `diff` calls also pass --no-ext-diff --no-textconv (an empty `diff.external` would be run as a command).
 */
export const SAFE_GIT_CONFIG = [
  '-c', 'core.fsmonitor=false',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.untrackedCache=false',
  '-c', 'core.attributesFile=/dev/null',
  '-c', 'core.pager=cat',
  '-c', 'core.editor=:',
  '-c', 'sequence.editor=:',
  '-c', 'log.showSignature=false',
  '-c', 'submodule.recurse=false',
];

/** Environment additions that belong to SAFE_GIT_CONFIG. */
export const SAFE_GIT_ENV = { GIT_ATTR_SOURCE: SAFE_ATTR_SOURCE, GIT_PAGER: 'cat', GIT_EDITOR: ':' } as const;

const OVERRIDES = [
  ...SAFE_GIT_CONFIG,
  '-c', 'core.autocrlf=false',
  '-c', 'core.safecrlf=false',
  '-c', 'core.quotePath=false',
  '-c', 'gc.auto=0',
  '-c', 'maintenance.auto=false',
  '-c', 'advice.addEmbeddedRepo=false',
];

export class GitError extends Error {
  constructor(
    message: string,
    public code: number | null,
    public stderr: string,
    public timedOut = false,
  ) {
    super(message);
  }
}

export interface GitOptions {
  cwd?: string;
  env?: Record<string, string>;
  /** Milliseconds; the process is killed after that. */
  timeout?: number;
  input?: string | Buffer;
  /** Exit codes that count as success (default [0]). */
  ok?: number[];
  maxBuffer?: number;
}

export interface GitResult {
  stdout: Buffer;
  stderr: string;
  code: number;
}

/** Runs git with an argument array (never a shell). */
export function git(args: string[], opts: GitOptions = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const file = gitExecutable();
    if (!file) return reject(new GitError('git nicht gefunden', null, ''));
    const child = execFile(
      file,
      [...OVERRIDES, ...args],
      {
        cwd: opts.cwd,
        env: { ...baseEnv(), ...opts.env },
        timeout: opts.timeout ?? 30_000,
        killSignal: 'SIGKILL',
        maxBuffer: opts.maxBuffer ?? 256 * 1024 * 1024,
        encoding: 'buffer',
        windowsHide: true,
      },
      (err, stdout, stderrBuf) => {
        const stderr = stderrBuf?.toString('utf8') ?? '';
        const e = err as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean; signal?: string }) | null;
        if (e && typeof e.code === 'string') {
          reject(new GitError(e.code === 'ENOENT' ? 'git nicht gefunden' : e.message, null, stderr));
          return;
        }
        const code = e ? (typeof e.code === 'number' ? e.code : -1) : 0;
        if (e?.killed || e?.signal === 'SIGKILL') {
          reject(new GitError(`git ${args[0]}: Zeitlimit überschritten`, null, stderr, true));
          return;
        }
        if (!(opts.ok ?? [0]).includes(code)) {
          reject(new GitError(`git ${args[0]} fehlgeschlagen: ${stderr.trim().split('\n').pop() ?? code}`, code, stderr));
          return;
        }
        resolve({ stdout: stdout as Buffer, stderr, code });
      },
    );
    child.stdin?.on('error', () => {});
    if (opts.input !== undefined) child.stdin?.end(opts.input);
    else child.stdin?.end();
  });
}

export async function gitText(args: string[], opts: GitOptions = {}): Promise<string> {
  return (await git(args, opts)).stdout.toString('utf8');
}

/** Splits NUL-separated output, dropping the trailing empty entry. */
export function splitZ(buf: Buffer | string): string[] {
  const s = typeof buf === 'string' ? buf : buf.toString('utf8');
  const parts = s.split('\0');
  if (parts.at(-1) === '') parts.pop();
  return parts;
}

let version: Promise<[number, number] | null> | undefined;

/** Major and minor version of the installed git, null without git (cached). */
function gitVersion(): Promise<[number, number] | null> {
  version ??= gitText(['--version'], { timeout: 5000 })
    .then((v): [number, number] | null => {
      const m = /(\d+)\.(\d+)/.exec(v);
      return m ? [Number(m[1]), Number(m[2])] : null;
    })
    .catch(() => null);
  return version;
}

const atLeast = (v: [number, number] | null, major: number, minor: number) => !!v && (v[0] > major || (v[0] === major && v[1] >= minor));

/**
 * git ≥ 2.25 present? Enough for the shadow copies: they are the app's own repositories, and their own
 * `info/attributes` switches filters off in every version.
 */
export async function gitAvailable(): Promise<boolean> {
  return atLeast(await gitVersion(), 2, 25);
}

/**
 * git ≥ 2.41 present? Only from there GIT_ATTR_SOURCE (SAFE_GIT_ENV) is known; an older git ignores it and applies
 * the attributes of the repository it runs in (filters, diff drivers). Calls in a user's repository need this.
 */
export async function gitHardened(): Promise<boolean> {
  return atLeast(await gitVersion(), 2, 41);
}

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
