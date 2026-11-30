import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProjectLink } from '@shared/types';
import { HttpError } from '../errors';
import { corruptText, type Health } from '../health';
import { readJson, withLock, writeJson } from './fsutil';
import { dirnameOf, isSameOrBelow, normalizeVaultPath } from './paths';

const isInside = (root: string, target: string): boolean => {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** Vault folders linked to a working directory. Stored in `<appDir>/projects.json`. */
export class ProjectStore {
  private links: ProjectLink[] = [];
  private file: string;

  constructor(
    appDir: string,
    private vaultRoot: string,
    private health?: Health,
    /** Folders no agent may work in or above (the app data): a link there is refused. */
    private reserved: string[] = [],
  ) {
    this.file = path.join(appDir, 'projects.json');
  }

  async load(): Promise<void> {
    const raw = await readJson<ProjectLink[]>(this.file, [], {
      onCorrupt: (backup) =>
        this.health?.add(
          'error',
          corruptText('Projekt-Verknüpfungen (projects.json)', backup, 'Agenten arbeiten bis zur Reparatur im Vault-Ordner statt im verknüpften Arbeitsordner.'),
        ),
    });
    this.links = Array.isArray(raw) ? raw.filter((l) => l && typeof l.folder === 'string' && typeof l.workdir === 'string' && !this.isReserved(l.workdir)) : [];
  }

  private isReserved(workdir: string): boolean {
    const w = path.resolve(workdir);
    return this.reserved.some((r) => isInside(w, r) || isInside(r, w));
  }

  list(): ProjectLink[] {
    return this.links.map((l) => ({ ...l }));
  }

  get(folder: string): ProjectLink | undefined {
    return this.links.find((l) => l.folder === folder);
  }

  async set(input: { folder?: unknown; workdir?: unknown; color?: unknown }): Promise<ProjectLink> {
    const folder = normalizeVaultPath(input.folder);
    if (folder === '') throw new HttpError(400, 'Die Vault-Wurzel kann kein Projekt sein');
    const st = await fs.stat(path.join(this.vaultRoot, folder)).catch(() => null);
    if (!st?.isDirectory()) throw new HttpError(400, 'Vault-Ordner existiert nicht');
    if (typeof input.workdir !== 'string' || !path.isAbsolute(input.workdir)) throw new HttpError(400, 'Arbeitsordner muss ein absoluter Pfad sein');
    const workdir = path.resolve(input.workdir);
    const wst = await fs.stat(workdir).catch(() => null);
    if (!wst?.isDirectory()) throw new HttpError(400, 'Arbeitsordner existiert nicht');
    if (this.isReserved(await fs.realpath(workdir))) throw new HttpError(400, 'Dieser Ordner enthält die App-Daten von Aether und kann kein Arbeitsordner sein');
    const link: ProjectLink = { folder, workdir };
    if (typeof input.color === 'string' && input.color) link.color = input.color;
    this.links = [...this.links.filter((l) => l.folder !== folder), link];
    await this.save();
    return { ...link };
  }

  async remove(folder: string): Promise<void> {
    this.links = this.links.filter((l) => l.folder !== folder);
    await this.save();
  }

  /** Keeps links attached when a linked folder (or one of its ancestors) is renamed/moved. */
  async onMoved(from: string, to: string): Promise<void> {
    let changed = false;
    this.links = this.links.map((l) => {
      if (!isSameOrBelow(l.folder, from)) return l;
      changed = true;
      return { ...l, folder: to + l.folder.slice(from.length) };
    });
    if (changed) await this.save();
  }

  /** Nearest linked project at or above a vault path. */
  projectFor(vaultPath: string): ProjectLink | undefined {
    let best: ProjectLink | undefined;
    for (const l of this.links) {
      if (isSameOrBelow(vaultPath, l.folder) && (!best || l.folder.length > best.folder.length)) best = l;
    }
    return best;
  }

  /**
   * Where an agent for `vaultPath` (usually a .chat file) runs: the nearest linked workdir upwards,
   * otherwise the vault folder containing the file.
   */
  workdirFor(vaultPath: string): string {
    const p = this.projectFor(vaultPath);
    if (p) return p.workdir;
    return path.join(this.vaultRoot, ...dirnameOf(vaultPath).split('/').filter(Boolean));
  }

  /** Writes the links as they are when the write runs, one write after another. */
  private save(): Promise<void> {
    return withLock(this.file, () => writeJson(this.file, this.links));
  }
}
