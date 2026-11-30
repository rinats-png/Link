import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Express } from 'express';
import type { FileContent, ProjectFileEntry } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { launch } from '../agents/providers/exec';
import { renameRetrying } from '../vault/fsutil';
import { codeOf, gitInfo, invalidateGit } from './git';
import { isHiddenInList, isSecretName, isSecretPath, resolveInWorkdir, workdirOf } from './safe';
import { recentFiles, recordTouched, renameChat, touchedBy } from './touched';

const MAX_READ = 2 * 1024 * 1024;
const MAX_WRITE = 8 * 1024 * 1024;
const MAX_ENTRIES = 3000;
const EDITORS = ['code', 'cursor', 'zed', 'codium', 'windsurf'];

const q = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Project files: lists, reads and writes the working folder of a linked vault folder, with git status.
 * Routes: see shared/types.ts, section "Erweiterungen (Runde 2)". Extras (not in the contract):
 *   GET /api/project/file?…&stat=1   → { path, mtime, size }  (cheap change polling)
 *   GET /api/project/touched?folder= → { path, chats }[]      (files agents changed in the last 3 hours)
 */
export function registerProject(app: Express, ctx: ServerContext): void {
  ctx.bus.on('chat.finished', async ({ path: chatPath, messageId, workdir }) => {
    const chat = await ctx.chats.read(chatPath).catch(() => null);
    const steps = chat?.messages.find((m) => m.id === messageId)?.steps;
    if (steps?.length) {
      recordTouched(workdir, chatPath, steps);
      invalidateGit(workdir);
    }
  });
  ctx.bus.on('vault.moved', ({ from, to }) => renameChat(from, to));

  app.get('/api/project/files', async (req, res) => {
    const wd = await workdirOf(ctx, q(req.query.folder));
    const dirRel = q(req.query.dir);
    const { abs, rel } = await resolveInWorkdir(wd, dirRel, { secrets: true });
    const dirents = await fs.readdir(abs, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOTDIR') throw new HttpError(400, 'Das ist kein Ordner');
      throw err;
    });
    const git = await gitInfo(wd.link.workdir);
    const out: ProjectFileEntry[] = [];
    for (const d of dirents.slice(0, MAX_ENTRIES)) {
      let dir = d.isDirectory();
      let size = 0;
      if (d.isSymbolicLink()) {
        // Only links that stay inside the working folder are shown.
        const real = await fs.realpath(path.join(abs, d.name)).catch(() => null);
        if (!real || (real !== wd.real && !real.startsWith(wd.real + path.sep))) continue;
        if (isSecretPath(path.relative(wd.real, real).split(path.sep).join('/'))) continue;
        const st = await fs.stat(real).catch(() => null);
        if (!st) continue;
        dir = st.isDirectory();
      } else if (!dir && !d.isFile()) continue;
      if (isHiddenInList(d.name, dir) || isSecretName(d.name, dir)) continue;
      const entryRel = rel ? `${rel}/${d.name}` : d.name;
      if (!dir) size = (await fs.stat(path.join(abs, d.name)).catch(() => null))?.size ?? 0;
      const entry: ProjectFileEntry = { name: d.name, path: entryRel, dir, size };
      const code = git && codeOf(git, entryRel, dir);
      if (code) entry.git = code;
      const by = touchedBy(wd.link.workdir, entryRel, dir);
      if (by.length) entry.touchedBy = by;
      out.push(entry);
    }
    out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    res.json(out);
  });

  app.get('/api/project/touched', async (req, res) => {
    const wd = await workdirOf(ctx, q(req.query.folder));
    const list = [];
    for (const f of recentFiles(wd.link.workdir)) {
      const st = await fs.stat(path.join(wd.link.workdir, f.path)).catch(() => null);
      if (st?.isFile() && !isSecretPath(f.path)) list.push(f);
    }
    res.json(list);
  });

  app.get('/api/project/file', async (req, res) => {
    const wd = await workdirOf(ctx, q(req.query.folder));
    const { abs, rel } = await resolveInWorkdir(wd, req.query.path, { secrets: true });
    const st = await fs.stat(abs).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') throw new HttpError(404, 'Datei nicht gefunden');
      throw err;
    });
    if (!st.isFile()) throw new HttpError(400, 'Das ist keine Datei');
    if (req.query.stat) {
      res.json({ path: rel, mtime: Math.floor(st.mtimeMs), size: st.size });
      return;
    }
    if (st.size > MAX_READ) throw new HttpError(413, `Die Datei ist größer als ${MAX_READ / 1024 / 1024} MB und wird hier nicht angezeigt`);
    const buf = await fs.readFile(abs);
    if (buf.subarray(0, 8000).includes(0)) throw new HttpError(415, 'Das ist keine Textdatei');
    let content: string;
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      throw new HttpError(415, 'Das ist keine Textdatei (kein UTF-8)');
    }
    const body: FileContent = { path: rel, content, mtime: Math.floor(st.mtimeMs) };
    res.json(body);
  });

  app.put('/api/project/file', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const wd = await workdirOf(ctx, requireString(body.folder, 'folder'));
    const content = requireString(body.content, 'content');
    if (Buffer.byteLength(content) > MAX_WRITE) throw new HttpError(413, 'Zu groß zum Speichern');
    const { abs, rel } = await resolveInWorkdir(wd, body.path, { secrets: true });
    if (!rel) throw new HttpError(400, 'Pfad fehlt');
    // Write through a symlink to its (already verified) target, so the link itself survives.
    let target = abs;
    let mode: number | undefined;
    try {
      target = await fs.realpath(abs);
      const st = await fs.stat(target);
      if (!st.isFile()) throw new HttpError(400, 'Das ist keine Datei');
      mode = st.mode & 0o777;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      await fs.mkdir(path.dirname(abs), { recursive: true });
    }
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now().toString(36)}.tmp`);
    try {
      await fs.writeFile(tmp, content, { mode });
      await renameRetrying(tmp, target);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
    invalidateGit(wd.link.workdir);
    res.json({ mtime: Math.floor((await fs.stat(target)).mtimeMs) });
  });

  app.get('/api/project/git', async (req, res) => {
    const wd = await workdirOf(ctx, q(req.query.folder));
    const info = await gitInfo(wd.link.workdir);
    res.json(info ? { ...(info.branch ? { branch: info.branch } : {}), changed: info.changed } : null);
  });

  app.post('/api/project/open', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const wd = await workdirOf(ctx, requireString(body.folder, 'folder'));
    let target = wd.link.workdir;
    if (typeof body.path === 'string' && body.path) target = (await resolveInWorkdir(wd, body.path, { secrets: true })).abs;
    const configured = ctx.settings.get().editor?.trim() || undefined;
    const asked = typeof body.editor === 'string' && body.editor.trim() ? body.editor.trim() : undefined;
    if (asked && asked !== configured && !EDITORS.includes(asked)) throw new HttpError(400, 'Unbekannter Editor');
    const wanted = asked ?? configured;
    // A setting that is itself an executable file (a path with spaces: "C:\Program Files\…\code.cmd") is one word.
    const whole = wanted && path.isAbsolute(wanted) && (await isExecutable(wanted));
    const parts: string[] = whole ? [wanted] : wanted ? wanted.split(/\s+/) : [(await firstEditor()) ?? ''];
    const [cmd, ...args] = parts;
    if (!cmd) throw new HttpError(404, 'Kein Editor gefunden. Trage in den Einstellungen einen Editor ein, z. B. „code“.');
    const cmdPath = await onPath(cmd);
    if (!cmdPath) throw new HttpError(404, `Editor „${cmd}“ nicht gefunden. Prüfe die Einstellung „Editor“.`);
    await new Promise<void>((resolve, reject) => {
      const l = launch(cmdPath, [...args, target], { cmd: true });
      const child = spawn(l.file, l.args, { detached: true, stdio: 'ignore', shell: false, env: { ...process.env, ...l.env }, windowsVerbatimArguments: l.windowsVerbatimArguments });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    }).catch(() => {
      throw new HttpError(500, `Editor „${cmd}“ ließ sich nicht starten`);
    });
    res.json({});
  });
}

async function onPath(cmd: string): Promise<string | null> {
  if (path.isAbsolute(cmd)) return (await isExecutable(cmd)) ? cmd : null;
  if (/[\\/]/.test(cmd)) return null;
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean))
    for (const ext of exts) {
      const full = path.join(dir, cmd + ext);
      if (await isExecutable(full)) return full;
    }
  return null;
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    const st = await fs.stat(file);
    if (!st.isFile()) return false;
    await fs.access(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function firstEditor(): Promise<string | undefined> {
  for (const e of EDITORS) if (await onPath(e)) return e;
  return undefined;
}
