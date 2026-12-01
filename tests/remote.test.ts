import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createAether, type Aether } from '../server/index';
import { setRemoteAccess } from '../server/security';
import { lanAddresses } from '../server/remote/listeners';
import {
  CODE_TTL_MS,
  DEVICE_TTL_MS,
  DeviceStore,
  MAX_DEVICES,
  PairingCode,
  authorize,
  clientIsLoopback,
  deviceForbidden,
  deviceName,
} from '../server/remote/access';
import { tmpDir } from './helpers';

const fakeReq = (over: { method?: string; url?: string; ip?: string; headers?: Record<string, string> } = {}) => ({
  method: over.method ?? 'GET',
  url: over.url ?? '/',
  headers: { host: '127.0.0.1:4517', ...(over.headers ?? {}) },
  socket: { remoteAddress: over.ip ?? '192.168.1.50' },
});

describe('remote access: rules without a network (made-up remoteAddress)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await tmpDir();
    setRemoteAccess(true);
  });
  afterAll(async () => {
    setRemoteAccess(false);
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  const storeWithDevice = async () => {
    const store = new DeviceStore(path.join(dir, 'remote.json'));
    store.enabled = true;
    store.add('token-1', 'iPhone');
    return store;
  };

  it('recognises this computer, also behind the dev proxy', () => {
    expect(clientIsLoopback(fakeReq({ ip: '127.0.0.1' }))).toBe(true);
    expect(clientIsLoopback(fakeReq({ ip: '::ffff:127.0.0.1' }))).toBe(true);
    expect(clientIsLoopback(fakeReq({ ip: '127.0.0.1', headers: { 'x-forwarded-for': '127.0.0.1' } }))).toBe(true);
    // The proxy appends the real client; whatever the client claimed before it does not count.
    expect(clientIsLoopback(fakeReq({ ip: '127.0.0.1', headers: { 'x-forwarded-for': '127.0.0.1, 192.168.1.50' } }))).toBe(false);
    expect(clientIsLoopback(fakeReq({ ip: '192.168.1.50', headers: { 'x-forwarded-for': '127.0.0.1' } }))).toBe(false);
  });

  it('lets this computer through without any cookie', async () => {
    const store = new DeviceStore(path.join(dir, 'a.json'));
    expect(authorize(fakeReq({ ip: '127.0.0.1', url: '/api/vault/tree' }), store)).toEqual({ ok: true });
  });

  it('turns everything away while remote access is off', () => {
    const store = new DeviceStore(path.join(dir, 'b.json'));
    expect(authorize(fakeReq({ url: '/pair' }), store)).toMatchObject({ ok: false, status: 403 });
    expect(authorize(fakeReq({ method: 'POST', url: '/api/remote/pair' }), store)).toMatchObject({ ok: false, status: 403 });
  });

  it('shows an unpaired device only the pairing page and the pairing call', async () => {
    const store = await storeWithDevice();
    expect(authorize(fakeReq({ url: '/pair' }), store)).toMatchObject({ ok: true });
    expect(authorize(fakeReq({ method: 'POST', url: '/api/remote/pair' }), store)).toMatchObject({ ok: true });
    for (const url of ['/', '/api/vault/tree', '/vault-raw/x.png', '/ws', '/ws/term?folder=', '/api/remote', '/assets/index.js', '//api/vault/tree', '/API/vault/tree'])
      expect(authorize(fakeReq({ url }), store), url).toMatchObject({ ok: false, status: 401 });
    expect(authorize(fakeReq({ method: 'PUT', url: '/api/remote' }), store)).toMatchObject({ ok: false, status: 401 });
  });

  it('lets an unpaired device load the tab and home-screen symbols, and only those', async () => {
    const store = await storeWithDevice();
    for (const url of ['/icon.svg', '/favicon.svg', '/favicon.ico', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-192.png', '/icon-maskable-512.png', '/manifest.webmanifest'])
      expect(authorize(fakeReq({ url }), store), url).toMatchObject({ ok: true });
    for (const url of ['/icon-maskable-.png', '/icon-1024.png', '/icons/icon.svg', '/favicon.svg/x', '/apple-touch-icon.svg'])
      expect(authorize(fakeReq({ url }), store), url).toMatchObject({ ok: false, status: 401 });
    expect(authorize(fakeReq({ method: 'POST', url: '/favicon.svg' }), store)).toMatchObject({ ok: false, status: 401 });
  });

  it('refuses foreign Host headers even with a valid cookie (DNS rebinding)', async () => {
    const store = await storeWithDevice();
    const r = authorize(fakeReq({ url: '/api/vault/tree', headers: { host: 'evil.example', cookie: 'aether_device=token-1' } }), store);
    expect(r).toMatchObject({ ok: false, status: 403 });
  });

  it('lets a paired device in, with the limits', async () => {
    const store = await storeWithDevice();
    const cookie = { cookie: 'a=b; aether_device=token-1' };
    expect(authorize(fakeReq({ url: '/api/vault/tree', headers: cookie }), store)).toMatchObject({ ok: true });
    expect(authorize(fakeReq({ method: 'POST', url: '/api/chats/send', headers: cookie }), store)).toMatchObject({ ok: true });
    expect(authorize(fakeReq({ method: 'PUT', url: '/api/vault/file', headers: cookie }), store)).toMatchObject({ ok: true });
    expect(authorize(fakeReq({ url: '/api/remote', headers: cookie }), store)).toMatchObject({ ok: true });
    for (const [method, url] of [
      ['GET', '/ws/term?folder='],
      ['GET', '/ws/term/'],
      ['GET', '/WS/TERM'],
      ['PUT', '/api/remote'],
      ['DELETE', '/api/remote/device?id=x'],
      ['PUT', '/api/projects'],
      ['DELETE', '/api/projects'],
      ['GET', '/api/fs/list'],
      ['GET', '/api/fs/list?path=/'],
      ['PUT', '/api/project/file'],
      ['POST', '/api/project/open'],
      ['PUT', '//api//projects/'],
      ['POST', '/api/schedules'],
      ['DELETE', '/api/schedules'],
      ['PUT', '/api/skills'],
      ['DELETE', '/api/skills'],
      ['POST', '/api/chats/worktree'],
      ['POST', '/api/flows/from-template'],
    ] as const)
      expect(authorize(fakeReq({ method, url, headers: cookie }), store), `${method} ${url}`).toMatchObject({ ok: false, status: 403 });
    expect(deviceForbidden('GET', '/api/projects')).toBeNull();
    expect(deviceForbidden('GET', '/api/schedules')).toBeNull();
    expect(deviceForbidden('GET', '/api/skills')).toBeNull();
  });

  it('ignores a wrong or removed cookie', async () => {
    const store = await storeWithDevice();
    const url = '/api/vault/tree';
    expect(authorize(fakeReq({ url, headers: { cookie: 'aether_device=nope' } }), store)).toMatchObject({ ok: false, status: 401 });
    const id = store.list()[0]!.id;
    expect(store.remove(id)).toBe(true);
    expect(authorize(fakeReq({ url, headers: { cookie: 'aether_device=token-1' } }), store)).toMatchObject({ ok: false, status: 401 });
  });

  it('names devices roughly', () => {
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe('iPhone');
    expect(deviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('Android');
    expect(deviceName('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Browser');
    expect(deviceName(undefined)).toBe('Browser');
  });
});

describe('pairing code', () => {
  it('is six digits, lasts 10 minutes, then a new one appears', () => {
    let now = 1_000_000;
    const c = new PairingCode(() => now);
    const first = c.current();
    expect(first.code).toMatch(/^\d{6}$/);
    expect(first.expiresAt).toBe(now + CODE_TTL_MS);
    now += CODE_TTL_MS - 1;
    expect(c.current().code).toBe(first.code);
    now += 2;
    expect(c.attempt(first.code)).toBe('bad'); // expired
    const second = c.current();
    expect(second.expiresAt).toBeGreaterThan(first.expiresAt);
  });

  it('works once; the next pairing needs a new code', () => {
    const c = new PairingCode();
    const { code } = c.current();
    expect(c.attempt(code)).toBe('ok');
    expect(c.attempt(code)).toBe('bad');
  });

  it('throttles one address after 5 misses a minute; the code and the others are not affected', () => {
    let now = 0;
    const c = new PairingCode(() => now);
    const { code } = c.current();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect(c.attempt(wrong, '192.168.1.66')).toBe('bad');
    expect(c.attempt(code, '192.168.1.66')).toBe('throttled'); // even the right one, from that address
    expect(c.current().code).toBe(code); // not invalidated
    expect(c.attempt(code, '192.168.1.50')).toBe('ok'); // another phone still pairs
    const again = c.current().code;
    now += 61_000;
    expect(c.attempt('999999', '192.168.1.66')).toBe('bad'); // the minute is over
    expect(c.current().code).toBe(again);
  });

  it('the total limit (20 misses an hour, all addresses) kills the code', () => {
    let now = 0;
    const c = new PairingCode(() => now);
    const { code } = c.current();
    const wrong = code === '999999' ? '888888' : '999999';
    for (let i = 0; i < 20; i++) {
      expect(c.attempt(wrong, `10.0.0.${i}`)).toBe('bad');
      now += 20_000;
    }
    expect(c.attempt(code, '10.0.0.99')).toBe('locked');
    expect(c.current().code).not.toBe(code);
  });
});

describe('device store', () => {
  it('keeps 8 devices; the longest unused one leaves', async () => {
    const dir = await tmpDir();
    let now = 1_000_000;
    const store = new DeviceStore(path.join(dir, 'remote.json'), () => now);
    for (let i = 0; i < MAX_DEVICES; i++) {
      store.add(`t${i}`, `Gerät ${i}`);
      now += 1000;
    }
    store.touch(store.find('t0')!); // t0 is now the most recently seen
    now += 61_000;
    store.add('t8', 'neu');
    expect(store.list()).toHaveLength(MAX_DEVICES);
    expect(store.find('t0')).not.toBeNull();
    expect(store.find('t1')).toBeNull();
    expect(store.find('t8')).not.toBeNull();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it('forgets devices unused for 30 days', async () => {
    const dir = await tmpDir();
    let now = 1_000_000;
    const store = new DeviceStore(path.join(dir, 'remote.json'), () => now);
    store.add('old', 'iPhone');
    now += DEVICE_TTL_MS - 1000;
    expect(store.find('old')).not.toBeNull();
    now += 2000;
    expect(store.find('old')).toBeNull();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it('survives a restart and stores only the hash', async () => {
    const dir = await tmpDir();
    const file = path.join(dir, 'remote.json');
    const a = new DeviceStore(file);
    a.enabled = true;
    a.add('secret-token', 'Android');
    await a.save();
    const raw = await fs.readFile(file, 'utf8');
    expect(raw).not.toContain('secret-token');
    const b = new DeviceStore(file);
    await b.load();
    expect(b.enabled).toBe(true);
    expect(b.find('secret-token')?.name).toBe('Android');
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
});

// ───────────── The real thing: a second listener on the computer's own LAN address ─────────────

const lan = lanAddresses()[0];

describe.skipIf(!lan)('remote access over a real LAN address', () => {
  let t: Aether;
  let root: string;
  let port: number;
  let local: string;
  let remote: string;

  const call = async (base: string, method: string, url: string, opts: { body?: unknown; cookie?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    // Calls on the loopback address are the window at the computer; it shows this server's secret.
    const cookies = [opts.cookie, base === local ? t.ctx.auth.windowCookie() : ''].filter(Boolean).join('; ');
    if (cookies) headers.cookie = cookies;
    const res = await fetch(base + url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: 'manual' });
    const text = await res.text();
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: res.status, body, headers: res.headers };
  };
  const wsStatus = (url: string, cookie?: string) =>
    new Promise<number | 'open'>((resolve) => {
      const ws = new WebSocket(url, { headers: cookie ? { cookie } : {} });
      ws.on('open', () => (ws.close(), resolve('open')));
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => resolve(0));
    });

  async function pairDevice(): Promise<string> {
    const info = await call(local, 'GET', '/api/remote');
    const r = await call(remote, 'POST', '/api/remote/pair', { body: { code: info.body.code } });
    expect(r.status).toBe(200);
    const set = r.headers.get('set-cookie') ?? '';
    return set.split(';')[0]!;
  }

  beforeAll(async () => {
    root = path.join(await tmpDir(), 'Vault');
    t = await createAether({ root, port: 0, dev: true, watch: false });
    port = await t.listen();
    local = `http://127.0.0.1:${port}`;
    remote = `http://${lan}:${port}`;
  });
  afterAll(async () => {
    await t.close();
    await fs.rm(path.dirname(root), { recursive: true, force: true, maxRetries: 5 });
  });

  it('puts the access gate in front of every route', () => {
    const stack = (t.app as any).router.stack as { handle: { name?: string } }[];
    expect(stack[0]!.handle.name).toBe('front');
  });

  it('is off by default: nobody listens on the LAN address', async () => {
    const info = await call(local, 'GET', '/api/remote');
    expect(info.body).toMatchObject({ enabled: false, urls: [] });
    expect(info.body.code).toBeUndefined();
    await expect(call(remote, 'GET', '/pair')).rejects.toThrow();
  });

  it('switching on opens the address; the code is shown to this computer only', async () => {
    const on = await call(local, 'PUT', '/api/remote', { body: { enabled: true } });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect(on.body.urls).toContain(`http://${lan}:${port}`);
    expect(on.body.code).toMatch(/^\d{6}$/);
    expect(on.body.codeExpiresAt).toBeGreaterThan(Date.now());

    const fromPhone = await call(remote, 'GET', '/api/remote');
    expect(fromPhone.status).toBe(401); // not even the status without pairing
    const page = await call(remote, 'GET', '/pair');
    expect(page.status).toBe(200);
    expect(page.body).toContain('Dieses Gerät koppeln');
  });

  it('refuses everything without a cookie: API, raw files, web app, WebSockets', async () => {
    expect((await call(remote, 'GET', '/api/vault/tree')).status).toBe(401);
    expect((await call(remote, 'GET', '/vault-raw/Willkommen.note')).status).toBe(401);
    expect((await call(remote, 'POST', '/api/chats/send', { body: {} })).status).toBe(401);
    const page = await call(remote, 'GET', '/');
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/pair');
    expect(await wsStatus(`ws://${lan}:${port}/ws`)).toBe(401);
    expect(await wsStatus(`ws://${lan}:${port}/ws/term?folder=`)).toBe(403);
  });

  it('the open pairing call takes small bodies only', async () => {
    const big = await call(remote, 'POST', '/api/remote/pair', { body: { code: '1'.repeat(5000) } });
    expect(big.status).toBe(413);
  });

  it('a wrong code gets 401; the sixth try from one address gets 429, the code stays valid', async () => {
    const info = await call(local, 'GET', '/api/remote');
    const wrong = info.body.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await call(remote, 'POST', '/api/remote/pair', { body: { code: wrong } })).status).toBe(401);
    expect((await call(remote, 'POST', '/api/remote/pair', { body: { code: info.body.code } })).status).toBe(429);
    expect((await call(local, 'GET', '/api/remote')).body.code).toBe(info.body.code);
  });

  // The throttle needs a clean slate: switch off and on again (counters reset), then pair.
  async function freshStart() {
    await call(local, 'PUT', '/api/remote', { body: { enabled: false } });
    await call(local, 'PUT', '/api/remote', { body: { enabled: true } });
  }

  it('the right code sets a device cookie and opens the door', async () => {
    await freshStart();
    const info = await call(local, 'GET', '/api/remote');
    const r = await call(remote, 'POST', '/api/remote/pair', { body: { code: info.body.code }, cookie: undefined });
    expect(r.status).toBe(200);
    const setCookie = r.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/^aether_device=[0-9a-f]{64};/);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain(`Max-Age=${180 * 24 * 3600}`);
    const cookie = setCookie.split(';')[0]!;

    expect((await call(remote, 'GET', '/api/vault/tree', { cookie })).status).toBe(200);
    expect((await call(remote, 'GET', '/api/activity', { cookie })).status).toBe(200);
    expect(await wsStatus(`ws://${lan}:${port}/ws`, cookie)).toBe('open');

    // the code was used up
    const next = await call(local, 'GET', '/api/remote');
    expect(next.body.code).not.toBe(info.body.code);
    expect((await call(remote, 'POST', '/api/remote/pair', { body: { code: info.body.code } })).status).toBe(401);

    // the phone sees the status, but not the code and not the devices
    const seen = await call(remote, 'GET', '/api/remote', { cookie });
    expect(seen.status).toBe(200);
    expect(seen.body.enabled).toBe(true);
    expect(seen.body.code).toBeUndefined();
    expect(seen.body.devices).toBeUndefined();
    // this computer sees the device
    expect(next.body.devices).toHaveLength(1);
    expect(JSON.stringify(next.body.devices)).not.toContain(cookie.split('=')[1]!);
  });

  it('paired devices hit the limits: no terminal, no folders, no projects, no switching', async () => {
    await freshStart();
    const cookie = await pairDevice();
    expect(await wsStatus(`ws://${lan}:${port}/ws/term?folder=`, cookie)).toBe(403);
    expect((await call(remote, 'GET', '/api/fs/list', { cookie })).status).toBe(403);
    expect((await call(remote, 'PUT', '/api/projects', { cookie, body: { folder: '', workdir: '/' } })).status).toBe(403);
    expect((await call(remote, 'PUT', '/api/project/file', { cookie, body: {} })).status).toBe(403);
    expect((await call(remote, 'POST', '/api/project/open', { cookie, body: {} })).status).toBe(403);
    expect((await call(remote, 'PUT', '/api/remote', { cookie, body: { enabled: false } })).status).toBe(403);
    expect((await call(remote, 'DELETE', '/api/remote/device?id=x', { cookie })).status).toBe(403);
    // the editor command can not be set from a phone (it would start programs on the computer)
    expect((await call(remote, 'PUT', '/api/settings', { cookie, body: { editor: 'sh' } })).status).toBe(403);
    expect((await call(remote, 'PUT', '/api/settings', { cookie, body: { accent: '#e0956a' } })).status).toBe(200);
    // what is allowed: vault read and write
    expect((await call(remote, 'PUT', '/api/vault/file', { cookie, body: { path: 'Phone.note', content: 'hi' } })).status).toBeLessThan(300);
    expect((await call(remote, 'GET', '/api/vault/file?path=Phone.note', { cookie })).body.content).toBe('hi');
    // and the computer itself keeps all of it
    expect((await call(local, 'GET', '/api/fs/list')).status).toBe(200);
  });

  it('the terminal stays shut however the path is spelled', async () => {
    await freshStart();
    const cookie = await pairDevice();
    for (const p of ['/ws/term?folder=', '/ws/./term?folder=', '/ws/%2e/term?folder=', '/ws/../ws/term?folder=', '/ws/%2e%2e/ws/term', '/WS/term', '/ws/term/', '/ws/other'])
      expect(await wsStatus(`ws://${lan}:${port}${p}`, cookie), p).toBe(403);
    expect(await wsStatus(`ws://${lan}:${port}/ws`, cookie)).toBe('open');
    // from this computer only the window gets through (it shows the server's secret); then the terminal answers on its own terms
    expect(await wsStatus(`ws://127.0.0.1:${port}/ws/./term?folder=`)).toBe(401);
    expect(await wsStatus(`ws://127.0.0.1:${port}/ws/./term?folder=`, t.ctx.auth.windowCookie())).not.toBe(401);
  });

  it('a paired device cannot raise rights or widen what agents may do', async () => {
    await freshStart();
    const cookie = await pairDevice();
    await fs.writeFile(path.join(root, 'Chat.chat'), JSON.stringify({ version: 1, id: 'x', provider: 'demo', permission: 'ask', messages: [], createdAt: 1, updatedAt: 1 }));
    const meta = (permission: string) => call(remote, 'PATCH', '/api/chats/meta', { cookie, body: { path: 'Chat.chat', permission } });
    expect((await meta('full')).status).toBe(403);
    expect((await meta('edits')).status).toBe(403);
    expect((await meta('ask')).status).toBe(200); // same
    expect((await meta('readonly')).status).toBe(200); // stricter
    expect((await meta('ask')).status).toBe(403); // raising again from readonly
    // settings: look and feel yes, anything that widens agents no
    const put = (body: object) => call(remote, 'PUT', '/api/settings', { cookie, body });
    expect((await put({ theme: 'light', accent: '#e0956a', notifications: true })).status).toBe(200);
    for (const body of [{ defaultPermission: 'full' }, { defaultProvider: 'codex' }, { routing: { heavy: 'x', medium: 'x', light: 'x', planner: 'x' } }, { editor: 'sh' }, { maxConcurrentAgents: 99 }])
      expect((await put(body)).status, JSON.stringify(body)).toBe(403);
    // unchanged values are fine (the app may send the whole object)
    const current = (await call(local, 'GET', '/api/settings')).body;
    expect((await put({ defaultPermission: current.defaultPermission, theme: 'dark' })).status).toBe(200);
    // schedules, skills, worktrees, flow templates, editor
    expect((await call(remote, 'POST', '/api/schedules', { cookie, body: {} })).status).toBe(403);
    expect((await call(remote, 'DELETE', '/api/schedules?id=x', { cookie })).status).toBe(403);
    expect((await call(remote, 'PUT', '/api/skills', { cookie, body: {} })).status).toBe(403);
    expect((await call(remote, 'DELETE', '/api/skills?name=x', { cookie })).status).toBe(403);
    expect((await call(remote, 'POST', '/api/chats/worktree', { cookie, body: {} })).status).toBe(403);
    expect((await call(remote, 'POST', '/api/flows/from-template', { cookie, body: {} })).status).toBe(403);
    expect((await call(remote, 'POST', '/api/project/open', { cookie, body: {} })).status).toBe(403);
    // reading stays possible, and this computer can still raise rights
    expect((await call(remote, 'GET', '/api/schedules', { cookie })).status).toBe(200);
    expect((await call(local, 'PATCH', '/api/chats/meta', { body: { path: 'Chat.chat', permission: 'full' } })).status).toBe(200);
  });

  it('a device cannot claim that its message came from a flow, schedule or card (via is dropped)', async () => {
    await freshStart();
    const cookie = await pairDevice();
    await fs.writeFile(path.join(root, 'Via.chat'), JSON.stringify({ version: 1, id: 'via', provider: 'demo', permission: 'ask', messages: [], createdAt: 1, updatedAt: 1 }));
    const sent = await call(remote, 'POST', '/api/chats/send', { cookie, body: { path: 'Via.chat', text: 'Vom Handy', via: { kind: 'flow', from: 'Nachtlauf' } } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const chat = (await call(local, 'GET', '/api/chats/get?path=Via.chat')).body;
    const mine = chat.messages.find((m: { role: string; text?: string }) => m.role === 'user' && m.text === 'Vom Handy');
    expect(mine).toBeTruthy();
    expect(mine.via).toBeUndefined();
    await call(local, 'POST', '/api/chats/stop', { body: { path: 'Via.chat' } });
  });

  it('unpairing locks the device out at once, WebSocket included', async () => {
    await freshStart();
    const cookie = await pairDevice();
    const ws = new WebSocket(`ws://${lan}:${port}/ws`, { headers: { cookie } });
    await new Promise((r) => ws.once('open', r));
    const closed = new Promise((r) => ws.once('close', r));
    const list = (await call(local, 'GET', '/api/remote')).body.devices as { id: string }[];
    const del = await call(local, 'DELETE', `/api/remote/device?id=${list[0]!.id}`);
    expect(del.status).toBe(200);
    await closed;
    expect((await call(remote, 'GET', '/api/vault/tree', { cookie })).status).toBe(401);
    expect((await call(local, 'DELETE', '/api/remote/device?id=gone')).status).toBe(404);
  });

  it('keeps the paired devices and the on-state in remote.json (and only hashes)', async () => {
    await freshStart();
    const cookie = await pairDevice();
    const raw = await fs.readFile(path.join(t.ctx.config.appDir, 'remote.json'), 'utf8');
    const file = JSON.parse(raw);
    expect(file.enabled).toBe(true);
    expect(file.devices.length).toBeGreaterThan(0);
    expect(raw).not.toContain(cookie.split('=')[1]!);
  });

  it('switching off closes the listener and drops connected devices', async () => {
    await freshStart();
    const cookie = await pairDevice();
    const ws = new WebSocket(`ws://${lan}:${port}/ws`, { headers: { cookie } });
    await new Promise((r) => ws.once('open', r));
    const closed = new Promise((r) => ws.once('close', r));
    const off = await call(local, 'PUT', '/api/remote', { body: { enabled: false } });
    expect(off.body).toMatchObject({ enabled: false, urls: [] });
    await closed;
    await expect(call(remote, 'GET', '/pair')).rejects.toThrow();
    // the computer keeps working
    expect((await call(local, 'GET', '/api/vault/tree')).status).toBe(200);
  });

  it('survives a restart: on again, same devices', async () => {
    await call(local, 'PUT', '/api/remote', { body: { enabled: true } });
    const cookie = await pairDevice();
    await t.close();
    t = await createAether({ root, port: 0, dev: true, watch: false });
    port = await t.listen();
    local = `http://127.0.0.1:${port}`;
    remote = `http://${lan}:${port}`;
    const deadline = Date.now() + 5000;
    let status = 0;
    while (Date.now() < deadline && status !== 200) {
      status = await call(remote, 'GET', '/api/vault/tree', { cookie }).then((r) => r.status, () => 0);
      if (status !== 200) await new Promise((r) => setTimeout(r, 100));
    }
    expect(status).toBe(200);
    expect((await call(local, 'GET', '/api/remote')).body.enabled).toBe(true);
  });
});
