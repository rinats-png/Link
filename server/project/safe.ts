import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../errors';
import type { ServerContext } from '../context';
import { normalizeVaultPath } from '../vault/paths';

/** Folders that are never listed (huge or machine-made). They stay readable by path except `.git`. */
const HIDDEN_DIRS = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.next', '.nuxt', '.cache', '.gradle', '.tessera']);
const HIDDEN_FILES = new Set(['.DS_Store', 'Thumbs.db']);

const SECRET_DIRS = new Set(['.ssh', '.aws', '.gnupg']);
const SECRET_FILE = [
  /^\.env(\..*)?$/,
  /\.(pem|key|p12|pfx)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)/,
  /^\.npmrc$/,
  /^\.netrc$/,
  /^credentials/,
  /^secrets\./,
];

export function isHiddenInList(name: string, dir: boolean): boolean {
  return dir ? HIDDEN_DIRS.has(name) : HIDDEN_FILES.has(name);
}

/** True when a single path segment names a secret (file) or sits in a secret folder. */
export function isSecretName(name: string, dir = false): boolean {
  const n = name.toLowerCase();
  if (dir) return SECRET_DIRS.has(n);
  return SECRET_DIRS.has(n) || SECRET_FILE.some((re) => re.test(n));
}

/** Secret anywhere on a relative POSIX path (any folder segment or the file name). */
export function isSecretPath(rel: string): boolean {
  return rel.split('/').filter(Boolean).some((seg) => isSecretName(seg));
}

const isInside = (root: string, target: string) => {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

export interface Workdir {
  link: { folder: string; workdir: string };
  /** realpath of the working folder */
  real: string;
}

/** The linked working folder for a vault project folder (or one below it). 404 when none is linked. */
export async function workdirOf(ctx: ServerContext, folderInput: unknown): Promise<Workdir> {
  const folder = normalizeVaultPath(folderInput);
  const link = ctx.projects.projectFor(folder);
  if (!link) throw new HttpError(404, 'Kein Arbeitsordner verknüpft');
  let real: string;
  try {
    real = await fs.realpath(link.workdir);
  } catch {
    throw new HttpError(404, 'Arbeitsordner nicht gefunden');
  }
  return { link, real };
}

/**
 * Resolves a client path (relative to the working folder) to an absolute one and proves that neither the path
 * nor its symlink target leaves the working folder. `secrets: true` additionally refuses secret files and `.git`.
 */
export async function resolveInWorkdir(wd: Workdir, input: unknown, opts: { secrets: boolean }): Promise<{ abs: string; rel: string }> {
  if (typeof input !== 'string') throw new HttpError(400, 'Pfad fehlt');
  if (input.includes('\0')) throw new HttpError(400, 'Ungültiger Pfad');
  const p = input.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) throw new HttpError(400, 'Absoluter Pfad nicht erlaubt');
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw new HttpError(400, 'Pfad verlässt den Arbeitsordner');
    parts.push(seg);
  }
  const rel = parts.join('/');
  const abs = path.join(wd.link.workdir, ...parts);
  if (opts.secrets) {
    if (parts.includes('.git')) throw new HttpError(403, 'Dieser Ordner ist gesperrt');
    if (isSecretPath(rel)) throw new HttpError(403, 'Diese Datei ist gesperrt, weil sie Geheimnisse enthalten kann');
  }
  // Follow symlinks of the deepest existing ancestor.
  let probe = abs;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      if (!isInside(wd.real, real)) throw new HttpError(403, 'Pfad zeigt aus dem Arbeitsordner heraus');
      if (opts.secrets) {
        const relReal = path.relative(wd.real, real).split(path.sep).join('/');
        if (relReal.split('/').includes('.git') || isSecretPath(relReal)) throw new HttpError(403, 'Diese Datei ist gesperrt, weil sie Geheimnisse enthalten kann');
      }
      break;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }
  return { abs, rel };
}
