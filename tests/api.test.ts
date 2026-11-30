import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CanvasFile, Settings, VaultEntry } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import { placeNode, PLACE_GAP } from '../server/cards';
import { tmpDir } from './helpers';
import { CARD_CSP } from '../server/security';

let t: Tessera;
let base: string;
let root: string;

async function call<T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(base + url, {
    method,
    headers: { cookie: t.ctx.auth.windowCookie(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, body: parsed as T, headers: res.headers };
}

beforeAll(async () => {
  root = path.join(await tmpDir(), 'Vault');
  t = await createTessera({ root, port: 0, dev: true, watch: false });
  base = `http://127.0.0.1:${await t.listen()}`;
});
afterAll(async () => {
  await t.close();
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

describe('HTTP API', () => {
  it('seeds an empty vault and serves the tree', async () => {
    const { body } = await call<VaultEntry>('GET', '/api/vault/tree');
    const paths = (body.children ?? []).map((c) => c.path);
    expect(paths).toContain('Willkommen.md');
    expect(paths).toContain('Beispiel');
    const info = await call('GET', '/api/vault');
    expect(info.body).toMatchObject({ root, name: 'Vault' });
  });

  it('rejects path escapes with 400', async () => {
    expect((await call('GET', '/api/vault/file?path=../../etc/passwd')).status).toBe(400);
    expect((await call('GET', '/api/vault/file?path=.tessera/settings.json')).status).toBe(400);
    expect((await call('PUT', '/api/vault/file', { path: '/tmp/x', content: '' })).status).toBe(400);
    expect((await call('GET', '/vault-raw/..%2F..%2Fetc%2Fpasswd')).status).toBe(400);
  });

  it('serves raw files; cards get a sandbox CSP', async () => {
    const created = await call<VaultEntry>('POST', '/api/vault/create', { folder: '', kind: 'card', name: 'Uhr' });
    const raw = await call('GET', '/vault-raw/' + encodeURIComponent(created.body.path));
    expect(raw.status).toBe(200);
    expect(raw.headers.get('content-type')).toContain('text/html');
    expect(raw.headers.get('content-security-policy')).toBe(CARD_CSP);
    expect((await call('GET', '/vault-raw/gibtsnicht.png')).status).toBe(404);
  });

  it('places a file node on a canvas at a free spot', async () => {
    const res = await call('POST', '/api/canvas/place', { canvas: 'Beispiel/Board.canvas', file: 'Willkommen.md' });
    expect(res.status).toBe(200);
    const canvas = JSON.parse(await fs.readFile(path.join(root, 'Beispiel/Board.canvas'), 'utf8')) as CanvasFile;
    const node = canvas.nodes.find((n) => n.id === res.body.nodeId)!;
    const others = canvas.nodes.filter((n) => n !== node);
    expect(node).toMatchObject({ type: 'file', file: 'Willkommen.md', y: Math.min(...others.map((n) => n.y)) });
    expect(node.x).toBe(Math.max(...others.map((n) => n.x + n.width)) + PLACE_GAP);
    for (const o of others) expect(node.x >= o.x + o.width || node.y >= o.y + o.height).toBe(true);

    const explicit = await call('POST', '/api/canvas/place', { canvas: 'Beispiel/Board.canvas', file: 'Willkommen.md', x: -500, y: 10, width: 200, height: 100 });
    const c2 = JSON.parse(await fs.readFile(path.join(root, 'Beispiel/Board.canvas'), 'utf8')) as CanvasFile;
    expect(c2.nodes.find((n) => n.id === explicit.body.nodeId)).toMatchObject({ x: -500, y: 10, width: 200, height: 100 });

    expect((await call('POST', '/api/canvas/place', { canvas: 'Beispiel/Board.canvas', file: 'fehlt.md' })).status).toBe(404);
    expect((await call('POST', '/api/canvas/place', { canvas: 'Willkommen.md', file: 'Willkommen.md' })).status).toBe(400);
  });

  it('stores card data per card and moves it with the card', async () => {
    expect((await call('GET', '/api/cards/data?path=Uhr.html')).body).toEqual({ data: null });
    await call('PUT', '/api/cards/data', { path: 'Uhr.html', data: { n: 3 } });
    expect((await call('GET', '/api/cards/data?path=Uhr.html')).body).toEqual({ data: { n: 3 } });
    await call('POST', '/api/vault/move', { from: 'Uhr.html', to: 'Karten/Uhr.html' });
    await new Promise((r) => setTimeout(r, 50));
    expect((await call('GET', '/api/cards/data?path=Karten/Uhr.html')).body).toEqual({ data: { n: 3 } });
    expect((await call('GET', '/api/cards/data?path=Uhr.html')).body).toEqual({ data: null });
  });

  it('reads and validates settings', async () => {
    const s = await call<Settings>('GET', '/api/settings');
    expect(s.body.theme).toBe('dark');
    const u = await call<Settings>('PUT', '/api/settings', { theme: 'light', accent: '#336699' });
    expect(u.body).toMatchObject({ theme: 'light', accent: '#336699', defaultProvider: 'claude' });
    expect((await call('PUT', '/api/settings', { theme: 'pink' })).status).toBe(400);
    expect(s.body.palette).toBeUndefined();
    const p = await call<Settings>('PUT', '/api/settings', { palette: { id: 'eigene', hue: 140, chroma: 1.2 } });
    expect(p.body.palette).toEqual({ id: 'eigene', hue: 140, chroma: 1.2 });
    expect((await call('PUT', '/api/settings', { palette: { id: 'eigene', hue: 400 } })).status).toBe(400);
    expect((await call('PUT', '/api/settings', { palette: 'moos' })).status).toBe(400);
  });

  it('links projects and follows folder renames', async () => {
    expect((await call('PUT', '/api/projects', { folder: 'Beispiel', workdir: '/gibt/es/nicht' })).status).toBe(400);
    const ok = await call('PUT', '/api/projects', { folder: 'Beispiel', workdir: root });
    expect(ok.body).toEqual({ folder: 'Beispiel', workdir: root });
    await call('POST', '/api/vault/move', { from: 'Beispiel', to: 'Demo' });
    await new Promise((r) => setTimeout(r, 50));
    expect((await call('GET', '/api/projects')).body).toEqual([{ folder: 'Demo', workdir: root }]);
    const tree = await call<VaultEntry>('GET', '/api/vault/tree');
    expect(tree.body.children!.find((c) => c.path === 'Demo')!.project).toEqual({ folder: 'Demo', workdir: root });
    expect(t.ctx.projects.workdirFor('Demo/Sub/x.chat')).toBe(root);
    expect(t.ctx.projects.workdirFor('Other/x.chat')).toBe(path.join(root, 'Other'));
    await call('DELETE', '/api/projects?folder=Demo');
    expect((await call('GET', '/api/projects')).body).toEqual([]);
  });

  it('lists directories for the workdir picker', async () => {
    const res = await call('GET', '/api/fs/list?path=' + encodeURIComponent(root));
    expect(res.body).toMatchObject({ path: root, parent: path.dirname(root) });
    expect(res.body.dirs).toContain('Demo');
    expect(res.body.dirs).not.toContain('.tessera');
  });

  it('lists providers and answers unknown routes with 404', async () => {
    const providers = (await call('GET', '/api/providers')).body as { id: string }[];
    expect(providers.map((p) => p.id)).toEqual(expect.arrayContaining(['claude', 'demo']));
    expect(Array.isArray((await call('GET', '/api/activity')).body)).toBe(true);
    expect((await call('GET', '/api/nope')).status).toBe(404);
  });
});

describe('placeNode', () => {
  it('starts at the origin on an empty canvas and uses kind sizes', () => {
    const c: CanvasFile = { nodes: [], edges: [] };
    const n = placeNode(c, 'a/b.chat');
    expect(n).toMatchObject({ x: 0, y: 0, width: 440, height: 560, type: 'file', file: 'a/b.chat' });
    expect(n.id).toMatch(/^[0-9a-f]{16}$/);
    const m = placeNode(c, 'n.md');
    expect(m.x).toBe(440 + PLACE_GAP);
  });
});
