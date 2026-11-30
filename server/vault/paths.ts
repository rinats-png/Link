import fs from 'node:fs/promises';
import path from 'node:path';
import { KIND_BY_EXT, type EntryKind } from '@shared/types';
import { HttpError } from '../errors';

/** Names never shown in the tree and never reachable through the API. */
export function isHiddenName(name: string): boolean {
  // `*.corrupt-<timestamp>` are safety copies of broken files (see server/health.ts): kept on disk, not shown.
  return name.startsWith('.') || name === 'node_modules' || /\.corrupt-\d+$/.test(name);
}

/**
 * Normalizes a client-supplied vault path to POSIX, relative, without leading/trailing slash.
 * Rejects absolute paths, `..`, NUL bytes and hidden segments (`.tessera`, `.git`, dotfiles).
 * The vault root is "".
 */
export function normalizeVaultPath(input: unknown): string {
  if (typeof input !== 'string') throw new HttpError(400, 'Pfad fehlt');
  if (input.includes('\0')) throw new HttpError(400, 'Ungültiger Pfad');
  const p = input.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) throw new HttpError(400, 'Absoluter Pfad nicht erlaubt');
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw new HttpError(400, 'Pfad verlässt die Vault');
    if (isHiddenName(seg)) throw new HttpError(400, 'Versteckter Pfad nicht erlaubt');
    // On Windows "datei.md:name" opens a hidden data stream of the file, and names lose trailing dots and spaces.
    if (process.platform === 'win32' && (seg.includes(':') || /[. ]$/.test(seg))) throw new HttpError(400, 'Ungültiger Pfad');
    parts.push(seg);
  }
  return parts.join('/');
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolves a (normalized) vault path to an absolute path and verifies that it stays inside the vault,
 * following symlinks of the deepest existing ancestor.
 */
export async function resolveInVault(root: string, vaultPath: string): Promise<string> {
  const rel = normalizeVaultPath(vaultPath);
  const abs = path.join(root, ...rel.split('/').filter(Boolean));
  if (!isInside(root, abs)) throw new HttpError(400, 'Pfad verlässt die Vault');
  const realRoot = await fs.realpath(root);
  let probe = abs;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      if (!isInside(realRoot, real)) throw new HttpError(403, 'Pfad zeigt aus der Vault heraus');
      // The name was checked above; what counts is where it leads (a link or a short name may end in `.tessera` or `.git`).
      if (path.relative(realRoot, real).split(path.sep).some((seg) => seg && isHiddenName(seg))) throw new HttpError(403, 'Versteckter Pfad nicht erlaubt');
      return abs;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
      const parent = path.dirname(probe);
      if (parent === probe) return abs;
      probe = parent;
    }
  }
}

export function kindOfPath(p: string): EntryKind {
  return KIND_BY_EXT[path.posix.extname(p).toLowerCase()] ?? 'other';
}

export function displayName(p: string, isFolder: boolean): string {
  const base = path.posix.basename(p);
  if (isFolder) return base;
  const ext = path.posix.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

export const dirnameOf = (p: string): string => {
  const d = path.posix.dirname(p);
  return d === '.' ? '' : d;
};

export const joinVault = (...parts: string[]): string => parts.filter(Boolean).join('/');

/** True if `p` equals `prefix` or lies below it. */
export const isSameOrBelow = (p: string, prefix: string): boolean =>
  prefix === '' || p === prefix || p.startsWith(prefix + '/');
