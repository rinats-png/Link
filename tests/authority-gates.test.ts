import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAether } from '../server/index';
import { isChatName } from '../server/remote/access';
import { guardUpgrades } from '../server/security';
import { startServer, until, writeBoard, type TestServer } from './harness';
import { appDirOf, tmpDir } from './helpers';

/** Gates that must hold from the first request on, for every spelling and for every way a request can arrive. */

const DEVICE_TOKEN = 'dummy-device-token';
const LAN = { 'x-forwarded-for': '192.168.50.7' };
const device = { cookie: `aether_device=${DEVICE_TOKEN}`, ...LAN };

async function serverWithDevice(): Promise<TestServer> {
  const root = path.join(await tmpDir(), 'Vault');
  const app = appDirOf(root);
  await fs.mkdir(app, { recursive: true });
  const now = Date.now();
  const hash = createHash('sha256').update(DEVICE_TOKEN).digest('hex');
  await fs.writeFile(path.join(app, 'remote.json'), JSON.stringify({ enabled: true, devices: [{ id: 'dummy1', hash, name: 'Dummy', created: now, lastSeen: now }] }));
  const s = await startServer(root);
  await until(async () => (await s.call<{ enabled: boolean }>('GET', '/api/remote')).body.enabled === true);
  return s;
}

const raw = async (s: TestServer, method: string, url: string, headers: Record<string, string> = {}, body?: unknown) => {
  const res = await fetch(s.base + url, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, body: parsed, headers: res.headers };
};

const closeAll = async (s: TestServer) => {
  await s.close(true);
  await fs.rm(path.dirname(s.root), { recursive: true, force: true });
};

/**
 * Emits a handshake on `server` with a stand-in socket and returns what was written to it right away. `direct` hands it
 * to the `upgrade` listeners themselves, as if no check had run before them.
 */
function handshake(server: http.Server, url: string, direct = false): string {
  let written = '';
  const socket: Record<string, unknown> = { write: (d: string) => void (written += d), end: (d?: string) => void (written += d ?? ''), destroy: () => undefined };
  socket.on = socket.once = () => socket;
  const req = { url, method: 'GET', headers: { host: '127.0.0.1:4517' }, socket: { remoteAddress: '127.0.0.1', once: () => undefined } };
  if (direct) for (const listener of server.listeners('upgrade')) (listener as (...args: unknown[]) => void)(req, socket, Buffer.alloc(0));
  else server.emit('upgrade', req, socket, Buffer.alloc(0));
  return written;
}

/** Status of a raw WebSocket handshake without any proof; 0 when the connection is refused or cut. */
const rawHandshake = (port: number, url: string) =>
  new Promise<number>((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
    req.on('upgrade', (res, socket) => (socket.destroy(), resolve(res.statusCode ?? 101)));
    req.on('response', (res) => (res.resume(), resolve(res.statusCode ?? 0)));
    req.on('error', () => resolve(0));
    req.end();
  });

describe('WebSocket handshakes are checked from the start', () => {
  it('with no check registered, a handshake is refused', () => {
    const server = http.createServer();
    guardUpgrades(server);
    expect(handshake(server, '/ws')).toMatch(/^HTTP\/1\.1 503 /);
  });

  it('the check is in place as soon as the server exists, before it listens', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const t = await createAether({ root, port: 0, dev: true, watch: false });
    try {
      expect(handshake(t.server, '/ws/x')).toMatch(/^HTTP\/1\.1 401 /);
    } finally {
      await t.close();
      await fs.rm(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('terminal and event channel take no handshake that no check let through', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const t = await createAether({ root, port: 0, dev: true, watch: false });
    try {
      expect(handshake(t.server, '/ws/term?folder=', true)).toMatch(/^HTTP\/1\.1 401 /);
      expect(handshake(t.server, '/ws', true)).toMatch(/^HTTP\/1\.1 401 /);
    } finally {
      await t.close();
      await fs.rm(path.dirname(root), { recursive: true, force: true });
    }
  });

  it("a handshake right from 'listening' without proof is refused", async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const t = await createAether({ root, port: 0, dev: true, watch: false });
    try {
      const first = new Promise<number>((resolve) => t.server.once('listening', () => resolve(rawHandshake((t.server.address() as { port: number }).port, '/ws/term'))));
      await t.listen();
      expect(await first).toBe(401);
    } finally {
      await t.close();
      await fs.rm(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('while the server closes, a handshake without proof is refused', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const t = await createAether({ root, port: 0, dev: true, watch: false });
    const port = await t.listen();
    const closing = t.close();
    const seen: number[] = [];
    let done = false;
    void closing.then(() => (done = true));
    while (!done) seen.push(await rawHandshake(port, '/ws/term'));
    await closing;
    await fs.rm(path.dirname(root), { recursive: true, force: true });
    expect(seen.length).toBeGreaterThan(0);
    for (const status of seen) expect([0, 401, 503]).toContain(status);
  });
});

describe('agent tokens and other chats', () => {
  let s: TestServer;
  beforeAll(async () => {
    s = await startServer();
  });
  afterAll(() => s.close());

  it('a queued message runs only in the chat it was queued for', async () => {
    const busy = await s.newChat('Beschäftigt');
    const other = await s.newChat('Anderer');
    s.script.scripts.set(busy, { hang: true });
    await s.call('POST', '/api/chats/send', { path: busy, text: 'eins' });
    const queued = await s.call<{ id: string }>('POST', '/api/chats/send', { path: busy, text: 'nur für den beschäftigten Chat' });
    expect(queued.status).toBe(409);
    // the id written into another chat's file
    const file = JSON.parse(await fs.readFile(path.join(s.root, other), 'utf8'));
    await fs.writeFile(path.join(s.root, other), JSON.stringify({ ...file, queue: [{ id: queued.body.id, text: 'x', at: 1 }] }));
    await s.call('POST', '/api/chats/send', { path: other, text: 'echt' });
    await s.finished(other);
    await new Promise((r) => setTimeout(r, 200));
    expect(s.script.inputs.filter((i) => i.chatPath === other).map((i) => i.text)).toEqual(['echt']);
    expect((await s.readChat(other)).queue ?? []).toEqual([]);
    // the message still goes out where it was queued
    await s.call('POST', '/api/chats/stop', { path: busy });
    await until(() => s.script.inputs.some((i) => i.chatPath === busy && i.text === 'nur für den beschäftigten Chat'));
  });

  it("an agent's token feeds no chat with more rights, not even through a confirmed flow", async () => {
    const own = await s.newChat('Agent');
    const low = await s.newChat('Niedrig');
    const high = await s.newChat('Hoch');
    const lone = await s.newChat('Allein');
    await s.call('PATCH', '/api/chats/meta', { path: own, permission: 'readonly' });
    await s.call('PATCH', '/api/chats/meta', { path: low, permission: 'readonly' });
    await s.call('PATCH', '/api/chats/meta', { path: lone, permission: 'readonly' });
    await s.call('PATCH', '/api/chats/meta', { path: high, permission: 'full' });
    await writeBoard(s, '', { a: low, b: high }, [{ fromNode: 'a', toNode: 'b' }], 'Gefaelle');
    await writeBoard(s, '', { a: lone }, [], 'Einzeln');

    const seen: Record<string, number> = {};
    s.script.scripts.set(own, async (turn, sink) => {
      const auth = { authorization: `Bearer ${turn.env.AETHER_TOKEN}` };
      const send = async (label: string, p: string) => (seen[label] = (await raw(s, 'POST', '/api/chats/send', auth, { path: p, text: 'MARKE' })).status);
      await send('send into flow with stronger chat', low);
      await send('send into flow without stronger chat', lone);
      sink.text('fertig');
      sink.done();
    });
    await s.call('POST', '/api/chats/send', { path: own, text: 'los' });
    await s.finished(own);
    await s.finished(lone);
    await new Promise((r) => setTimeout(r, 300));
    expect(seen).toEqual({
      'send into flow with stronger chat': 403,
      'send into flow without stronger chat': 200,
    });
    expect(s.script.inputs.filter((i) => i.chatPath === low || i.chatPath === high)).toEqual([]);
  });
});

describe('without a paired device', () => {
  let s: TestServer;
  beforeAll(async () => {
    s = await serverWithDevice();
  });
  afterAll(() => closeAll(s));

  const send = (method: string, url: string, body: string) =>
    new Promise<number>((resolve, reject) => {
      const u = new URL(s.base);
      const req = http.request({ host: u.hostname, port: u.port, path: url, method, headers: { ...LAN, 'content-type': 'application/json', 'transfer-encoding': 'chunked' } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      req.on('error', reject);
      req.write(body.slice(0, 2500));
      req.write(body.slice(2500));
      req.end();
    });

  it('every reachable route reads at most 1 KiB, whatever the method or spelling', async () => {
    const big = JSON.stringify({ code: '000000', pad: 'x'.repeat(5000) });
    for (const [method, url] of [
      ['POST', '/api/remote/pair//'],
      ['POST', '/x/../api/remote/pair'],
      ['POST', '/api/remote/%2e/pair'],
      ['GET', '/pair'],
      ['HEAD', '/pair'],
      ['GET', '/icon.svg'],
    ] as const)
      expect(await send(method, url, big), `${method} ${url}`).toBe(413);
    // the pairing still works, and so does its page
    expect(await send('POST', '/api/remote/pair', '{"code":"000000"}')).toBe(401);
    expect((await raw(s, 'GET', '/pair', LAN)).status).toBe(200);
  });

  it('a paired device writes no chat file through a separator at the end', async () => {
    for (const p of ['Probe.chat/', 'Probe.chat\\', 'Probe.chat/.', 'A/Probe.CHAT. /'])
      expect((await raw(s, 'PUT', '/api/vault/file', device, { path: p, content: '{}' })).status, p).toBe(403);
    await fs.writeFile(path.join(s.root, 'x.md'), 'x');
    expect((await raw(s, 'POST', '/api/vault/move', device, { from: 'x.md', to: 'x.chat/' })).status).toBe(403);
    expect((await raw(s, 'PUT', '/api/vault/file', device, { path: 'Notiz.md', content: 'x' })).status).toBe(200);
  });
});

describe('ticket addresses', () => {
  let s: TestServer;
  beforeAll(async () => {
    s = await serverWithDevice();
    await fs.mkdir(path.join(s.root, 'Karten'), { recursive: true });
    await fs.mkdir(path.join(s.root, 'Ordner'), { recursive: true });
    await fs.writeFile(path.join(s.root, 'Karten', 'Karte.html'), '<img src="bild.txt">');
    await fs.writeFile(path.join(s.root, 'Karten', 'bild.txt'), 'bild');
    await fs.writeFile(path.join(s.root, 'Karten', 'anders.txt'), 'anders');
    await fs.writeFile(path.join(s.root, 'Wurzel.html'), '<p>w</p>');
    await fs.writeFile(path.join(s.root, 'Bild.txt'), 'wurzelbild');
    await fs.writeFile(path.join(s.root, 'Notiz.md'), 'notiz');
    await fs.writeFile(path.join(s.root, 'Ordner', 'x.md'), 'x');
  });
  afterAll(() => closeAll(s));

  /** The ticket part (`/vault-raw/~<ticket>/`) of the address the server hands out for `p`. */
  const ticketFor = async (p: string, headers: Record<string, string> = { cookie: s.cookie }) => {
    const r = await raw(s, 'GET', `/vault-raw/${p}`, headers);
    expect(r.status, p).toBe(302);
    return /^\/vault-raw\/~[0-9a-f]{32}\//.exec(r.headers.get('location')!)![0];
  };

  it('a file handed out alone opens that file and nothing else', async () => {
    const t = await ticketFor('Bild.txt?ticket=1');
    expect((await raw(s, 'GET', t + 'Bild.txt')).body).toBe('wurzelbild');
    for (const other of ['Notiz.md', 'Ordner/x.md', 'Wurzel.html']) expect((await raw(s, 'GET', t + other)).status, other).toBe(401);
    const inFolder = await ticketFor('Karten/bild.txt?ticket=1');
    expect((await raw(s, 'GET', inFolder + 'Karten/bild.txt')).body).toBe('bild');
    expect((await raw(s, 'GET', inFolder + 'Karten/anders.txt')).status).toBe(401);
  });

  it('a card keeps its folder; a card in the vault root gets only itself', async () => {
    const card = await ticketFor('Karten/Karte.html');
    expect((await raw(s, 'GET', card + 'Karten/bild.txt')).body).toBe('bild');
    const root = await ticketFor('Wurzel.html');
    expect((await raw(s, 'GET', root + 'Wurzel.html')).status).toBe(200);
    for (const other of ['Notiz.md', 'Bild.txt', 'Karten/bild.txt']) expect((await raw(s, 'GET', root + other)).status, other).toBe(401);
  });

  it('ends with the device it was handed to, and when remote access goes off', async () => {
    const t = await ticketFor('Karten/Karte.html', device);
    expect((await raw(s, 'GET', t + 'Karten/bild.txt', LAN)).body).toBe('bild');
    expect((await s.call('DELETE', '/api/remote/device?id=dummy1')).status).toBe(200);
    expect((await raw(s, 'GET', t + 'Karten/bild.txt', LAN)).status).toBe(401);
    expect((await raw(s, 'GET', t + 'Karten/bild.txt')).status).toBe(401);
    // a fresh address works again
    const fresh = await ticketFor('Karten/Karte.html');
    expect((await raw(s, 'GET', fresh + 'Karten/bild.txt')).body).toBe('bild');
    expect((await s.call('PUT', '/api/remote', { enabled: false })).status).toBe(200);
    expect((await raw(s, 'GET', fresh + 'Karten/bild.txt')).status).toBe(401);
  });
});

describe('isChatName', () => {
  it('reads the last segment the way the vault writes it', () => {
    for (const p of ['X.chat', 'X.chat/', 'X.chat\\', 'X.chat/.', 'a/X.CHAT. /', 'a\\b\\X.chat//./']) expect(isChatName(p), p).toBe(true);
    for (const p of ['X.chat/y.md', 'Notiz.md', 'chat', '', 'X.chat/ ']) expect(isChatName(p), p).toBe(false);
  });
});
