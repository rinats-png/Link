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
import { CARD_CSP, callerOf, stripTicket } from '../security';
import { isChatName } from '../remote/access';
import type { ChatRuntime } from '../agents/runtime';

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

  /** Chat files are the server's: a paired device may not write, upload or rename into one. */
  const noChatFromDevice = (req: express.Request, target: unknown) => {
    if (callerOf(req)?.kind === 'device' && isChatName(target)) throw new HttpError(403, 'Chat-Dateien schreibt nur die App selbst.');
  };

  r.get('/vault/file', async (req, res) => {
    const p = requireString(req.query.path, 'path');
    // An agent's token (aether-ctl) reads canvases here, chats through /api/chats/get — not the rest of the vault.
    if (callerOf(req)?.kind === 'agent' && !/\.canvas$/i.test(p)) throw new HttpError(403, 'Mit dem Zugang eines Agenten lassen sich hier nur Canvases lesen.');
    res.json(await vault.readFile(p));
  });

  r.put('/vault/file', async (req, res) => {
    const { path: p, content, ifMtime } = req.body ?? {};
    if (typeof content !== 'string') throw new HttpError(400, '"content" fehlt');
    noChatFromDevice(req, p);
    // Only what the window writes counts as confirmed by the user (flows and their schedules, see flows/engine.ts).
    const trusted = callerOf(req)?.kind === 'window';
    res.json(await vault.writeFile(requireString(p, 'path'), content, typeof ifMtime === 'number' ? ifMtime : undefined, { trusted }));
  });

  // Binary upload (pictures dropped or pasted on a canvas, chat attachments). Body = raw bytes.
  r.post('/vault/upload', express.raw({ type: () => true, limit: '64mb', inflate: false }), async (req, res) => {
    const folder = normalizeVaultPath(typeof req.query.folder === 'string' ? req.query.folder : '');
    const rawName = path.basename(requireString(req.query.name, 'name')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    const ext = path.extname(rawName);
    if (!ext || rawName.startsWith('.')) throw new HttpError(400, 'Dateiname braucht eine Endung');
    noChatFromDevice(req, rawName);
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
    const caller = callerOf(req);
    if (caller?.kind === 'agent' && kind !== 'chat') throw new HttpError(403, 'Mit dem Zugang eines Agenten lassen sich nur Chats anlegen.');
    const entry = await vault.create(typeof folder === 'string' ? folder : '', kind, typeof name === 'string' ? name : undefined);
    if (kind === 'chat') {
      // The new chat goes into the register with the default settings; one an agent creates never above the agent's own rights.
      await (ctx.chats as ChatRuntime).registerCreated(entry.path, caller?.kind === 'agent' ? caller.grant.permission() : undefined);
      if (caller?.kind === 'agent') caller.grant.created.add(entry.path);
    }
    res.json(entry);
  });

  r.post('/vault/move', async (req, res) => {
    const { from, to } = req.body ?? {};
    // Renaming a chat stays possible; turning another file into one does not.
    if (!isChatName(from)) noChatFromDevice(req, to);
    // A device may rename a chat, but not turn it into a file it can then write.
    else if (callerOf(req)?.kind === 'device' && !isChatName(to)) throw new HttpError(403, 'Chat-Dateien schreibt nur die App selbst.');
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
    const caller = callerOf(req);
    // A ticket in the address stands for one file or the files of one folder; the gate let it through only when it fits.
    const rel = normalizeVaultPath((caller?.kind === 'ticket' ? (ctx.auth.ticketPath(req.originalUrl) ?? '..').split('/') : stripTicket(splat)).join('/'));
    const abs = await vault.abs(rel);
    const st = await fs.stat(abs).catch(() => null);
    if (!st?.isFile()) throw new HttpError(404, 'Nicht gefunden');
    const ext = path.extname(abs).toLowerCase();
    // A card runs without the app's origin, so it sends no cookie for its own pictures and scripts: it moves to an
    // address that carries a ticket for its folder. A folder ticket never covers the vault root: a card there gets
    // a ticket for itself alone.
    // (`?ticket=1`: the desktop shell asks for such an address for any file, to hand it to the user's browser; for
    // anything but a card the ticket is good for that one file.)
    if ((ext === '.html' || 'ticket' in req.query) && caller && caller.kind !== 'ticket' && stripTicket(splat) === splat) {
      const folder = rel.split('/').slice(0, -1).join('/');
      const ticket = ctx.auth.rawTicket(ext === '.html' && folder ? { folder } : { file: rel });
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(302, `/vault-raw/~${ticket}/${rel.split('/').map(encodeURIComponent).join('/')}`);
      return;
    }
    // Cards run in their own opaque origin even when opened directly; everything else gets no scripts at all.
    // Cards get no network at all (connect-src/form-action 'none'): fresh data reaches them through their stored data.
    res.setHeader('Content-Security-Policy', ext === '.html' ? CARD_CSP : 'sandbox');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    // Hidden segments were already rejected by normalizeVaultPath; the vault root itself may be a dot-folder.
    res.sendFile(abs, { dotfiles: 'allow' });
  });
}
