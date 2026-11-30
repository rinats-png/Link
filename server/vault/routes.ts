import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { type Express } from 'express';
import type { EntryKind } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { isHiddenName, normalizeVaultPath } from './paths';
import { writeFileAtomic } from './fsutil';
import { uniqueName } from './vault';
import { CARD_CSP } from '../security';

const KINDS: EntryKind[] = ['folder', 'chat', 'note', 'canvas', 'card', 'focus', 'web', 'image', 'other'];

/** Vault, projects, settings, fs/list and /vault-raw — exactly as in shared/types.ts. */
export function registerVaultRoutes(app: Express, ctx: ServerContext): void {
  const { vault, projects, settings, hub, bus } = ctx;
  const r = express.Router();

  r.get('/vault', (_req, res) => {
    res.json(vault.info());
  });

  r.get('/vault/tree', async (_req, res) => {
    res.json(await vault.tree(projects.list()));
  });

  r.get('/vault/file', async (req, res) => {
    res.json(await vault.readFile(requireString(req.query.path, 'path')));
  });

  r.put('/vault/file', async (req, res) => {
    const { path: p, content, ifMtime } = req.body ?? {};
    if (typeof content !== 'string') throw new HttpError(400, '"content" fehlt');
    res.json(await vault.writeFile(requireString(p, 'path'), content, typeof ifMtime === 'number' ? ifMtime : undefined));
  });

  // Binary upload (pictures dropped or pasted on a canvas, chat attachments). Body = raw bytes.
  r.post('/vault/upload', express.raw({ type: () => true, limit: '64mb' }), async (req, res) => {
    const folder = normalizeVaultPath(typeof req.query.folder === 'string' ? req.query.folder : '');
    const rawName = path.basename(requireString(req.query.name, 'name')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    const ext = path.extname(rawName);
    if (!ext || rawName.startsWith('.')) throw new HttpError(400, 'Dateiname braucht eine Endung');
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, 'Leere Datei');
    const folderAbs = await vault.abs(folder);
    const name = await uniqueName(folderAbs, path.basename(rawName, ext), ext);
    await writeFileAtomic(path.join(folderAbs, name), req.body);
    const rel = folder ? `${folder}/${name}` : name;
    hub.broadcast({ type: 'vault.changed', paths: [rel] });
    res.json(await vault.entry(rel));
  });

  r.post('/vault/create', async (req, res) => {
    const { folder, kind, name } = req.body ?? {};
    if (!KINDS.includes(kind)) throw new HttpError(400, 'Unbekannte Art');
    res.json(await vault.create(typeof folder === 'string' ? folder : '', kind, typeof name === 'string' ? name : undefined));
  });

  r.post('/vault/move', async (req, res) => {
    const { from, to } = req.body ?? {};
    res.json(await vault.move(requireString(from, 'from'), requireString(to, 'to')));
  });

  r.delete('/vault/file', async (req, res) => {
    res.json(await vault.remove(requireString(req.query.path, 'path')));
  });

  r.get('/vault/trash', async (_req, res) => {
    res.json(await vault.listTrash());
  });

  r.post('/vault/restore', async (req, res) => {
    res.json(await vault.restore(requireString(req.body?.trashId, 'trashId')));
  });

  r.put('/vault/order', async (req, res) => {
    const { folder, order } = req.body ?? {};
    await vault.setOrder(typeof folder === 'string' ? folder : '', order);
    hub.broadcast({ type: 'vault.changed', paths: [normalizeVaultPath(typeof folder === 'string' ? folder : '')] });
    res.json({});
  });

  r.get('/projects', (_req, res) => {
    res.json(projects.list());
  });

  r.put('/projects', async (req, res) => {
    const link = await projects.set(req.body ?? {});
    hub.broadcast({ type: 'vault.changed', paths: [link.folder] });
    res.json(link);
  });

  r.delete('/projects', async (req, res) => {
    const folder = normalizeVaultPath(requireString(req.query.folder, 'folder'));
    await projects.remove(folder);
    hub.broadcast({ type: 'vault.changed', paths: [folder] });
    res.json({});
  });

  r.get('/fs/list', async (req, res) => {
    const raw = typeof req.query.path === 'string' && req.query.path ? req.query.path : os.homedir();
    if (!path.isAbsolute(raw)) throw new HttpError(400, 'Pfad muss absolut sein');
    const dir = path.resolve(raw);
    const dirents = await fs.readdir(dir, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
      throw new HttpError(err.code === 'ENOENT' ? 404 : 400, `Ordner nicht lesbar: ${err.code ?? err.message}`);
    });
    const dirs = dirents
      .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !isHiddenName(d.name))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, 'de', { numeric: true, sensitivity: 'base' }));
    const parent = path.dirname(dir);
    res.json({ path: dir, parent: parent === dir ? null : parent, dirs });
  });

  r.get('/settings', (_req, res) => {
    res.json(settings.get());
  });

  r.put('/settings', async (req, res) => {
    const next = await settings.update(req.body);
    hub.broadcast({ type: 'settings.changed', settings: next });
    bus.emit('settings.changed', next);
    res.json(next);
  });

  app.use('/api', r);

  bus.on('vault.moved', ({ from, to }) => projects.onMoved(from, to));
  bus.on('vault.moved', ({ from, to }) => ctx.hub.broadcast({ type: 'vault.moved', from, to }));

  app.get('/vault-raw/*splat', async (req, res) => {
    const splat = (req.params as { splat: string[] }).splat;
    const rel = normalizeVaultPath(splat.join('/'));
    const abs = await vault.abs(rel);
    const st = await fs.stat(abs).catch(() => null);
    if (!st?.isFile()) throw new HttpError(404, 'Nicht gefunden');
    const ext = path.extname(abs).toLowerCase();
    // Cards run in their own opaque origin even when opened directly; everything else gets no scripts at all.
    // Cards get no network at all (connect-src/form-action 'none'): fresh data reaches them through their stored data.
    res.setHeader('Content-Security-Policy', ext === '.html' ? CARD_CSP : 'sandbox');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    // Hidden segments were already rejected by normalizeVaultPath; the vault root itself may be a dot-folder.
    res.sendFile(abs, { dotfiles: 'allow' });
  });
}
