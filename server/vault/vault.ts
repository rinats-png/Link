import fs from 'node:fs/promises';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import type {
  CanvasFile,
  EntryKind,
  FileContent,
  FocusFile,
  ProjectLink,
  Settings,
  TrashItem,
  VaultEntry,
  VaultInfo,
} from '@shared/types';
import type { Bus } from '../bus';
import { HttpError } from '../errors';
import type { Health } from '../health';
import { DEFAULT_NAME, EXT_BY_KIND, defaultContent } from './defaults';
import { ensurePlainDir, exists, isPlainDirIn, readJson, renameRetrying, withLock, writeFileAtomic, writeJson } from './fsutil';
import { remapPath, rewriteCanvasRefs, rewriteFocusRefs } from './refs';
import {
  dirnameOf,
  displayName,
  isHiddenName,
  isSameOrBelow,
  joinVault,
  kindOfPath,
  normalizeVaultPath,
  resolveInVault,
} from './paths';

export const TRASH_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

type OrderMap = Record<string, string[]>;

export interface VaultOptions {
  root: string;
  /** `<vault>/.aether`: trash and order. Content of the vault, no authority (see docs/MODULES.md). */
  appDir: string;
  bus?: Bus;
  /** Current settings, used for default chat contents. */
  settings: () => Settings;
  /** Where problems go that the user should see (optional in tests). */
  health?: Health;
}

/** Largest file `readFile` returns (413 above); chats get more room. */
export const MAX_READ_BYTES = 5 * 1024 * 1024;
const MAX_CHAT_BYTES = 50 * 1024 * 1024;

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/** Everything that touches files in the vault goes through here. All paths are vault paths. */
export interface WriteOptions {
  /**
   * false: the content comes from a paired device or was triggered by an agent. Default true: the server writes on
   * behalf of the user at this computer. Decides whether a changed flow on a canvas counts as confirmed.
   */
  trusted?: boolean;
}

export class Vault {
  readonly root: string;
  readonly appDir: string;
  /** Told about every canvas written through the vault, with the text before and after (set by the flow engine). */
  onCanvasWrite?: (vaultPath: string, before: string | null, after: string, trusted: boolean) => Promise<void>;
  private trashDir: string;
  private orderFile: string;

  constructor(private opts: VaultOptions) {
    this.root = opts.root;
    this.appDir = opts.appDir;
    this.trashDir = path.join(opts.appDir, 'trash');
    this.orderFile = path.join(opts.appDir, 'order.json');
  }

  info(): VaultInfo {
    return { root: this.root, name: path.basename(this.root) };
  }

  /** Absolute path for a client-supplied vault path; throws on escape attempts. */
  abs(vaultPath: string): Promise<string> {
    return resolveInVault(this.root, vaultPath);
  }

  // ───────────── reading ─────────────

  async tree(projects: ProjectLink[] = []): Promise<VaultEntry> {
    const order = await this.readOrder();
    const byFolder = new Map(projects.map((p) => [p.folder, p]));
    const realRoot = await fs.realpath(this.root);

    const build = async (rel: string, abs: string, st: Stats): Promise<VaultEntry> => {
      const isDir = st.isDirectory();
      const entry: VaultEntry = {
        path: rel,
        name: rel === '' ? path.basename(this.root) : displayName(rel, isDir),
        kind: isDir ? 'folder' : kindOfPath(rel),
        mtime: st.mtimeMs,
        size: isDir ? 0 : st.size,
      };
      if (!isDir) return entry;
      const project = byFolder.get(rel);
      if (project) entry.project = project;
      const names = (await fs.readdir(abs).catch(() => [] as string[])).filter((n) => !isHiddenName(n));
      const children: VaultEntry[] = [];
      for (const name of names) {
        const childAbs = path.join(abs, name);
        const childStat = await this.safeStat(childAbs, realRoot);
        if (!childStat || !(childStat.isFile() || childStat.isDirectory())) continue;
        children.push(await build(joinVault(rel, name), childAbs, childStat));
      }
      entry.children = sortChildren(children, Object.hasOwn(order, rel) && Array.isArray(order[rel]) ? order[rel] : undefined);
      return entry;
    };

    return build('', this.root, await fs.stat(this.root));
  }

  /** Single entry (folders get an empty `children` array). */
  async entry(vaultPath: string): Promise<VaultEntry> {
    const rel = normalizeVaultPath(vaultPath);
    const st = await fs.stat(await this.abs(rel));
    const isDir = st.isDirectory();
    return {
      path: rel,
      name: rel === '' ? path.basename(this.root) : displayName(rel, isDir),
      kind: isDir ? 'folder' : kindOfPath(rel),
      mtime: st.mtimeMs,
      size: isDir ? 0 : st.size,
      ...(isDir ? { children: [] } : {}),
    };
  }

  async readFile(vaultPath: string): Promise<FileContent> {
    const rel = normalizeVaultPath(vaultPath);
    const abs = await this.abs(rel);
    const st = await fs.stat(abs);
    if (st.isDirectory()) throw new HttpError(400, 'Ist ein Ordner');
    // Chats are written by the server and only grow with use; everything else above 5 MB is no text to edit here.
    const max = rel.endsWith('.chat') ? MAX_CHAT_BYTES : MAX_READ_BYTES;
    if (st.size > max) throw new HttpError(413, `Die Datei ist zu groß zum Öffnen (${Math.round(st.size / 1024 / 1024)} MB, höchstens ${max / 1024 / 1024} MB).`);
    return { path: rel, content: await fs.readFile(abs, 'utf8'), mtime: st.mtimeMs };
  }

  /**
   * Runs `fn` after every earlier withLock/writeFile/updateJson on the same vault path has finished.
   * Every read-modify-write of a vault file goes through here, so concurrent writers never lose changes.
   */
  withLock<T>(vaultPath: string, fn: () => Promise<T>): Promise<T> {
    return withLock(`vault\0${this.root}\0${normalizeVaultPath(vaultPath)}`, fn);
  }

  /**
   * Reads the JSON file, lets `mutate` change it (in place or by returning a new value) and writes it back,
   * all under the path's lock. A blank file starts as `empty()`; a file that is not JSON is refused (422).
   */
  updateJson<T>(vaultPath: string, mutate: (data: T) => T | void | Promise<T | void>, empty?: () => T, opts?: WriteOptions): Promise<{ data: T; mtime: number }> {
    return this.withLock(vaultPath, async () => {
      const { content } = await this.readFile(vaultPath);
      let data: T;
      try {
        data = !content.trim() && empty ? empty() : (JSON.parse(content) as T);
      } catch {
        throw new HttpError(422, 'Datei ist kein gültiges JSON');
      }
      data = (await mutate(data)) ?? data;
      const { mtime } = await this.writeUnlocked(vaultPath, JSON.stringify(data, null, 2) + '\n', undefined, opts);
      return { data, mtime };
    });
  }

  /** Writes atomically; with `ifMtime` only if the file still has that mtime (checked under the path's lock, else 409). */
  writeFile(vaultPath: string, content: string, ifMtime?: number, opts?: WriteOptions): Promise<{ mtime: number }> {
    return this.withLock(vaultPath, () => this.writeUnlocked(vaultPath, content, ifMtime, opts));
  }

  /** writeFile for callers that already hold the path's lock. */
  async writeUnlocked(vaultPath: string, content: string, ifMtime?: number, opts: WriteOptions = {}): Promise<{ mtime: number }> {
    const rel = normalizeVaultPath(vaultPath);
    if (rel === '') throw new HttpError(400, 'Pfad fehlt');
    const abs = await this.abs(rel);
    const st = await fs.stat(abs).catch(() => null);
    if (st?.isDirectory()) throw new HttpError(400, 'Ist ein Ordner');
    if (typeof ifMtime === 'number' && st && Math.abs(st.mtimeMs - ifMtime) > 1) {
      throw new HttpError(409, 'Datei wurde inzwischen geändert', { mtime: st.mtimeMs });
    }
    const hook = rel.toLowerCase().endsWith('.canvas') ? this.onCanvasWrite : undefined;
    const before = hook ? await fs.readFile(abs, 'utf8').catch(() => null) : null;
    await writeFileAtomic(abs, content);
    await hook?.(rel, before, content, opts.trusted !== false).catch((err) => console.error('[vault] canvas hook failed:', err));
    return { mtime: (await fs.stat(abs)).mtimeMs };
  }

  // ───────────── creating ─────────────

  async create(folderPath: string, kind: EntryKind, name?: string): Promise<VaultEntry> {
    const folder = normalizeVaultPath(folderPath ?? '');
    const folderAbs = await this.abs(folder);
    const fst = await fs.stat(folderAbs).catch(() => null);
    if (!fst?.isDirectory()) throw new HttpError(400, 'Zielordner existiert nicht');
    const ext = kind === 'folder' ? '' : EXT_BY_KIND[kind];
    if (ext === undefined) throw new HttpError(400, `Art "${kind}" kann nicht angelegt werden`);

    let base = sanitizeName(name ?? '');
    if (ext && base.toLowerCase().endsWith(ext)) base = base.slice(0, -ext.length).trim();
    if (!base) base = DEFAULT_NAME[kind] ?? 'Neu';

    const fileName = await uniqueName(folderAbs, base, ext);
    const rel = joinVault(folder, fileName);
    const abs = path.join(folderAbs, fileName);
    if (kind === 'folder') await fs.mkdir(abs);
    else await writeFileAtomic(abs, defaultContent(kind, displayName(fileName, false), this.opts.settings()));
    return this.entry(rel);
  }

  // ───────────── moving ─────────────

  async move(fromPath: string, toPath: string): Promise<{ path: string }> {
    const from = normalizeVaultPath(fromPath);
    const to = normalizeVaultPath(toPath);
    if (!from || !to) throw new HttpError(400, 'Die Vault-Wurzel kann nicht verschoben werden');
    if (from === to) return { path: to };
    if (isSameOrBelow(to, from)) throw new HttpError(400, 'Ein Ordner kann nicht in sich selbst verschoben werden');
    const fromAbs = await this.abs(from);
    const toAbs = await this.abs(to);
    await fs.lstat(fromAbs);
    const caseOnly = from.toLowerCase() === to.toLowerCase();
    if (!caseOnly && (await exists(toAbs))) throw new HttpError(409, 'Ziel existiert bereits');
    await fs.mkdir(path.dirname(toAbs), { recursive: true });
    await renameRetrying(fromAbs, toAbs);

    // The move has happened: everyone must hear of it, even if the follow-up work fails.
    try {
      await this.rewriteRefs(from, to);
      await this.moveOrder(from, to);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[vault] follow-up after move failed:', err);
      this.opts.health?.add('warn', `„${from}“ wurde nach „${to}“ verschoben, aber Verweise oder Reihenfolge konnten nicht nachgezogen werden: ${msg}`);
    } finally {
      this.opts.bus?.emit('vault.moved', { from, to });
    }
    return { path: to };
  }

  /** Rewrites references to `from` (or below) in every .canvas and .focus file. Returns touched files. */
  async rewriteRefs(from: string, to: string): Promise<string[]> {
    const touched: string[] = [];
    for (const rel of await this.listFiles((p) => p.endsWith('.canvas') || p.endsWith('.focus'))) {
      const abs = path.join(this.root, rel);
      await this.withLock(rel, async () => {
        let data: unknown;
        try {
          data = JSON.parse(await fs.readFile(abs, 'utf8'));
        } catch {
          return;
        }
        if (!data || typeof data !== 'object') return;
        const changed = rel.endsWith('.canvas')
          ? rewriteCanvasRefs(data as CanvasFile, from, to)
          : rewriteFocusRefs(data as FocusFile, from, to);
        if (changed) {
          await writeJson(abs, data);
          touched.push(rel);
        }
      });
    }
    return touched;
  }

  /** All visible files (vault paths) matching `filter`, recursively. */
  async listFiles(filter: (vaultPath: string) => boolean = () => true): Promise<string[]> {
    const out: string[] = [];
    const walk = async (rel: string, abs: string) => {
      const dirents = await fs.readdir(abs, { withFileTypes: true }).catch(() => []);
      for (const d of dirents) {
        if (isHiddenName(d.name)) continue;
        const childRel = joinVault(rel, d.name);
        if (d.isDirectory()) await walk(childRel, path.join(abs, d.name));
        else if (d.isFile() && filter(childRel)) out.push(childRel);
      }
    };
    await walk('', this.root);
    return out;
  }

  // ───────────── trash ─────────────

  /** The trash is used only while `.aether` and `trash` are real folders inside the vault; otherwise the user is told. */
  private async trashUsable(create = false): Promise<boolean> {
    const ok = create ? await ensurePlainDir(this.root, this.trashDir) : await isPlainDirIn(this.root, this.trashDir);
    if (!ok && (await exists(this.trashDir)))
      this.opts.health?.add('error', `Der Papierkorb (${this.trashDir}) ist eine Verknüpfung oder liegt nicht in der Vault und wird nicht benutzt. Bitte die Verknüpfung entfernen.`, 'trash-unusable');
    return ok;
  }

  async remove(vaultPath: string): Promise<{ trashId: string }> {
    const rel = normalizeVaultPath(vaultPath);
    if (!rel) throw new HttpError(400, 'Die Vault-Wurzel kann nicht gelöscht werden');
    const abs = await this.abs(rel);
    const st = await fs.lstat(abs);
    if (!(await this.trashUsable(true))) throw new HttpError(409, 'Der Papierkorb ist nicht verfügbar (Verknüpfung statt Ordner).');
    const trashId = `${Date.now()}-${nanoid(8)}`;
    const item: TrashItem = { trashId, path: rel, kind: st.isDirectory() ? 'folder' : kindOfPath(rel), deletedAt: Date.now() };
    // Metadata first: an item without it would be cleaned up as an orphan.
    const metaFile = path.join(this.trashDir, `${trashId}.json`);
    await writeJson(metaFile, item);
    try {
      await renameRetrying(abs, path.join(this.trashDir, trashId));
    } catch (err) {
      await fs.rm(metaFile, { force: true });
      throw err;
    }
    await this.dropFromOrder(rel);
    this.opts.bus?.emit('vault.deleted', { path: rel, trashId });
    return { trashId };
  }

  async listTrash(): Promise<TrashItem[]> {
    if (!(await this.trashUsable())) return [];
    const names = await fs.readdir(this.trashDir).catch(() => [] as string[]);
    const items: TrashItem[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      const item = await readJson<TrashItem | null>(path.join(this.trashDir, n), null);
      if (item?.trashId && (await exists(path.join(this.trashDir, item.trashId)))) items.push(item);
    }
    return items.sort((a, b) => b.deletedAt - a.deletedAt);
  }

  async restore(trashId: string): Promise<{ path: string }> {
    if (!/^[\w-]+$/.test(trashId ?? '')) throw new HttpError(400, 'Ungültige trashId');
    if (!(await this.trashUsable())) throw new HttpError(409, 'Der Papierkorb ist nicht verfügbar (Verknüpfung statt Ordner).');
    const meta = await readJson<TrashItem | null>(path.join(this.trashDir, `${trashId}.json`), null);
    const stored = path.join(this.trashDir, trashId);
    if (!meta || !(await exists(stored))) throw new HttpError(404, 'Nicht im Papierkorb');
    // The record lies in the vault: it is read like a path from a client (no hidden name, nothing outside).
    meta.path = normalizeVaultPath(meta.path);
    if (!meta.path) throw new HttpError(400, 'Ungültiger Eintrag im Papierkorb');
    const folder = dirnameOf(meta.path);
    const folderAbs = await this.abs(folder);
    await fs.mkdir(folderAbs, { recursive: true });
    const base = path.posix.basename(meta.path);
    const ext = meta.kind === 'folder' ? '' : path.posix.extname(base);
    const name = await uniqueName(folderAbs, ext ? base.slice(0, -ext.length) : base, ext);
    const target = joinVault(folder, name);
    await renameRetrying(stored, path.join(folderAbs, name));
    await fs.rm(path.join(this.trashDir, `${trashId}.json`), { force: true });
    this.opts.bus?.emit('vault.restored', { path: target, trashId });
    return { path: target };
  }

  /** Permanently removes trash items older than `maxAgeMs`. Returns the number removed. */
  async cleanupTrash(maxAgeMs = TRASH_MAX_AGE_MS, now = Date.now()): Promise<number> {
    if (!(await this.trashUsable())) return 0;
    const names = await fs.readdir(this.trashDir).catch(() => [] as string[]);
    let removed = 0;
    for (const n of names) {
      if (n.includes('.corrupt-')) continue; // a broken metadata file that was set aside: keep it for the user
      if (n.endsWith('.json')) {
        let corrupt = false;
        const item = await readJson<TrashItem | null>(path.join(this.trashDir, n), null, { onCorrupt: () => (corrupt = true) });
        if (corrupt) continue;
        if (!item || now - item.deletedAt > maxAgeMs) {
          const id = n.slice(0, -5);
          await fs.rm(path.join(this.trashDir, id), { recursive: true, force: true });
          await fs.rm(path.join(this.trashDir, n), { force: true });
          removed++;
        }
      } else if (!names.includes(`${n}.json`) && !names.some((x) => x.startsWith(`${n}.json.corrupt-`))) {
        // Orphan without metadata (e.g. crash between rename and meta write).
        await fs.rm(path.join(this.trashDir, n), { recursive: true, force: true });
      }
    }
    return removed;
  }

  // ───────────── order ─────────────

  async setOrder(folderPath: string, order: unknown): Promise<void> {
    const folder = normalizeVaultPath(folderPath ?? '');
    if (!Array.isArray(order) || !order.every((n) => typeof n === 'string' && n && !n.includes('/'))) {
      throw new HttpError(400, '"order" muss eine Liste von Namen sein');
    }
    const st = await fs.stat(await this.abs(folder)).catch(() => null);
    if (!st?.isDirectory()) throw new HttpError(400, 'Ordner existiert nicht');
    await withLock(this.orderFile, async () => {
      const map = await this.readOrder();
      map[folder] = [...new Set(order as string[])];
      await writeJson(this.orderFile, map);
    });
  }

  async readOrder(): Promise<OrderMap> {
    const map = await readJson<OrderMap>(this.orderFile, {});
    // No prototype: folders may be called "constructor" or "__proto__".
    return Object.assign(Object.create(null) as OrderMap, map && typeof map === 'object' ? map : {});
  }

  private moveOrder(from: string, to: string): Promise<void> {
    return withLock(this.orderFile, () => this.moveOrderUnlocked(from, to));
  }

  private async moveOrderUnlocked(from: string, to: string): Promise<void> {
    const map = await this.readOrder();
    let changed = false;
    const fromDir = dirnameOf(from);
    const toDir = dirnameOf(to);
    const fromName = path.posix.basename(from);
    const list = map[fromDir];
    if (list?.includes(fromName)) {
      changed = true;
      map[fromDir] = fromDir === toDir ? list.map((n) => (n === fromName ? path.posix.basename(to) : n)) : list.filter((n) => n !== fromName);
    }
    for (const key of Object.keys(map)) {
      const next = remapPath(key, from, to);
      if (next !== null) {
        map[next] = map[key];
        delete map[key];
        changed = true;
      }
    }
    if (changed) await writeJson(this.orderFile, map);
  }

  private dropFromOrder(rel: string): Promise<void> {
    return withLock(this.orderFile, () => this.dropFromOrderUnlocked(rel));
  }

  private async dropFromOrderUnlocked(rel: string): Promise<void> {
    const map = await this.readOrder();
    const dir = dirnameOf(rel);
    const name = path.posix.basename(rel);
    let changed = false;
    if (map[dir]?.includes(name)) {
      map[dir] = map[dir].filter((n) => n !== name);
      changed = true;
    }
    for (const key of Object.keys(map)) {
      if (isSameOrBelow(key, rel)) {
        delete map[key];
        changed = true;
      }
    }
    if (changed) await writeJson(this.orderFile, map);
  }

  /** stat that follows symlinks but drops ones pointing outside the vault. */
  private async safeStat(abs: string, realRoot: string): Promise<Stats | null> {
    try {
      const lst = await fs.lstat(abs);
      if (!lst.isSymbolicLink()) return lst;
      const real = await fs.realpath(abs);
      const relToRoot = path.relative(realRoot, real);
      if (relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) return null;
      if (relToRoot.split(path.sep).some((seg) => seg && isHiddenName(seg))) return null;
      return await fs.stat(abs);
    } catch {
      return null;
    }
  }
}

/** Saved order first (unknown names dropped), then everything else: folders first, A–Z. */
export function sortChildren(children: VaultEntry[], order?: string[]): VaultEntry[] {
  const byDefault = (a: VaultEntry, b: VaultEntry) => {
    const fa = a.kind === 'folder' ? 0 : 1;
    const fb = b.kind === 'folder' ? 0 : 1;
    return fa - fb || collator.compare(a.name, b.name) || collator.compare(a.path, b.path);
  };
  if (!order?.length) return [...children].sort(byDefault);
  const rank = new Map(order.map((n, i) => [n, i]));
  const baseName = (e: VaultEntry) => path.posix.basename(e.path);
  const ranked = children.filter((c) => rank.has(baseName(c))).sort((a, b) => rank.get(baseName(a))! - rank.get(baseName(b))!);
  const rest = children.filter((c) => !rank.has(baseName(c))).sort(byDefault);
  return [...ranked, ...rest];
}

export function sanitizeName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|\0-\x1f]/g, '-')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 120);
}

/** "Chat.chat", then "Chat 2.chat", "Chat 3.chat", … (case-insensitive against existing names). */
export async function uniqueName(folderAbs: string, base: string, ext: string): Promise<string> {
  const taken = new Set((await fs.readdir(folderAbs).catch(() => [] as string[])).map((n) => n.toLowerCase()));
  let candidate = `${base}${ext}`;
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) candidate = `${base} ${i}${ext}`;
  return candidate;
}
