import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { X509Certificate, createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import express from 'express';
import { createAether, type Aether } from '../server/index';
import { setRemoteAccess } from '../server/security';
import { LanListeners, PER_ADDRESS, isTailscale, lanAddresses } from '../server/remote/listeners';
import { DeviceStore, authorize, bearerOf } from '../server/remote/access';
import { CERT_FILE, KEY_FILE, loadOrCreateTls } from '../server/remote/tls';
import { appPairUrl } from '../server/remote/index';
import { tmpDir } from './helpers';

const KEY = 'ab'.repeat(32);

describe('HTTPS certificate', () => {
  it('is made once in the app data (0600), kept, and fingerprinted over its DER', async () => {
    const dir = await tmpDir();
    const a = await loadOrCreateTls(dir);
    for (const f of [KEY_FILE, CERT_FILE]) expect((await fs.stat(path.join(dir, f))).mode & 0o777, f).toBe(0o600);
    const x = new X509Certificate(a.cert);
    expect(x.verify(x.publicKey)).toBe(true); // self-signed
    expect(x.subject).toBe('CN=Aether');
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(a.fingerprint).toBe(createHash('sha256').update(x.raw).digest('hex'));
    const b = await loadOrCreateTls(dir);
    expect(b).toEqual(a);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('narrows a kept key with wider rights back to 0600 when it is used again', async () => {
    const dir = await tmpDir();
    const a = await loadOrCreateTls(dir);
    await fs.chmod(path.join(dir, KEY_FILE), 0o644);
    expect(await loadOrCreateTls(dir)).toEqual(a);
    expect((await fs.stat(path.join(dir, KEY_FILE))).mode & 0o777).toBe(0o600);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('makes a new pair when the kept files do not belong together', async () => {
    const dir = await tmpDir();
    const a = await loadOrCreateTls(dir);
    await fs.writeFile(path.join(dir, KEY_FILE), 'kaputt');
    const b = await loadOrCreateTls(dir);
    expect(b.fingerprint).not.toBe(a.fingerprint);
    expect(new X509Certificate(b.cert).checkPrivateKey((await import('node:crypto')).createPrivateKey(b.key))).toBe(true);
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('app pairing address and Tailscale', () => {
  it('has the documented form', () => {
    const url = appPairUrl({ name: 'Mein Laptop', hosts: ['192.168.1.20', '100.101.102.103'], port: 4518, fingerprint: 'ab'.repeat(32), code: '012345' });
    expect(url).toBe(`aether://pair?v=2&n=Mein%20Laptop&h=192.168.1.20,100.101.102.103&p=4518&fp=${'ab'.repeat(32)}&c=012345`);
    const u = new URL(url);
    expect(u.protocol).toBe('aether:');
    expect(u.searchParams.get('h')!.split(',')).toEqual(['192.168.1.20', '100.101.102.103']);
  });

  it('recognises Tailscale addresses (100.64.0.0/10)', () => {
    for (const ip of ['100.64.0.1', '100.101.102.103', '100.127.255.254']) expect(isTailscale(ip), ip).toBe(true);
    for (const ip of ['100.63.0.1', '100.128.0.1', '10.0.0.1', '192.168.1.20']) expect(isTailscale(ip), ip).toBe(false);
  });
});

describe('Bearer key: rules without a network', () => {
  let dir: string;
  let store: DeviceStore;
  beforeAll(async () => {
    dir = await tmpDir();
    setRemoteAccess(true);
    store = new DeviceStore(path.join(dir, 'remote.json'));
    store.enabled = true;
    store.add(KEY, 'Android-App', 'app');
  });
  afterAll(async () => {
    setRemoteAccess(false);
    await store.save();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const req = (url: string, encrypted: boolean, method = 'GET', authorization = `Bearer ${KEY}`) => ({
    method,
    url,
    headers: { host: '127.0.0.1:4518', authorization },
    socket: { remoteAddress: '192.168.1.50', encrypted },
  });

  it('reads only a well-formed key', () => {
    expect(bearerOf({ authorization: `Bearer ${KEY}` })).toBe(KEY);
    expect(bearerOf({ authorization: `bearer ${KEY.toUpperCase()}` })).toBe(KEY);
    expect(bearerOf({ authorization: 'Bearer kurz' })).toBeNull();
    expect(bearerOf({})).toBeNull();
  });

  it('counts like the cookie over HTTPS, and is refused over plain http', () => {
    expect(authorize(req('/api/vault/tree', true), store)).toMatchObject({ ok: true, caller: { kind: 'device' } });
    expect(authorize(req('/api/vault/tree', false), store)).toMatchObject({ ok: false, status: 401 });
    // even where no pairing is needed, a key sent over http is not taken
    expect(authorize(req('/api/vault/tree', true, 'GET', `Bearer ${'cd'.repeat(32)}`), store)).toMatchObject({ ok: false, status: 401 });
  });

  it("takes an app device's key only as Bearer over TLS, never as a cookie; older devices keep their cookie", () => {
    const withCookie = (token: string, encrypted: boolean) => ({
      method: 'GET',
      url: '/api/vault/tree',
      headers: { host: '127.0.0.1:4518', cookie: `aether_device=${token}` },
      socket: { remoteAddress: '192.168.1.50', encrypted },
    });
    expect(authorize(withCookie(KEY, false), store)).toMatchObject({ ok: false, status: 401 });
    expect(authorize(withCookie(KEY, true), store)).toMatchObject({ ok: false, status: 401 });
    expect(authorize(req('/api/vault/tree', true), store)).toMatchObject({ ok: true });
    // a record from before the marking (browser or older app pairing) is unchanged
    const old = 'ef'.repeat(32);
    store.add(old, 'iPhone');
    expect(authorize(withCookie(old, false), store)).toMatchObject({ ok: true });
    expect(authorize(req('/api/vault/tree', true, 'GET', `Bearer ${old}`), store)).toMatchObject({ ok: true });
  });

  it('keeps every device limit', () => {
    for (const [method, url] of [
      ['GET', '/ws/term'],
      ['PUT', '/api/remote'],
      ['DELETE', '/api/remote/device?id=x'],
      ['GET', '/api/fs/list'],
      ['PUT', '/api/projects'],
      ['POST', '/api/project/open'],
      ['POST', '/api/schedules'],
      ['PUT', '/api/skills'],
      ['POST', '/api/chats/worktree'],
      ['POST', '/api/chats/undo'],
    ] as const)
      expect(authorize(req(url, true, method), store), `${method} ${url}`).toMatchObject({ ok: false, status: 403 });
  });
});

describe('HTTPS listeners follow the addresses', () => {
  it('open on new addresses, close on vanished ones, keep one port', async () => {
    const dir = await tmpDir();
    const material = await loadOrCreateTls(dir);
    const main = http.createServer();
    await new Promise<void>((r) => main.listen(0, '127.0.0.1', r));
    const mainPort = (main.address() as { port: number }).port;
    // the preferred port (main + 1) is taken: another one is chosen and reported once
    const blocker = http.createServer();
    await new Promise<void>((r) => blocker.listen(mainPort + 1, '127.0.0.1', r));
    let port = 0;
    const ports: number[] = [];
    let addresses: string[] = [];
    const l = new LanListeners(express(), () => main, () => port, () => addresses, {
      material: () => material,
      onPort: (p) => {
        port = p;
        ports.push(p);
      },
    });
    await l.sync();
    expect(l.urls()).toEqual([]);
    addresses = ['127.0.0.1']; // e.g. Tailscale came up after Aether
    await l.sync();
    expect(ports).toHaveLength(1);
    expect(port).not.toBe(mainPort + 1);
    expect(l.urls()).toEqual([`https://127.0.0.1:${port}`]);
    addresses = ['127.0.0.1', '127.0.0.2'];
    await l.sync();
    expect(l.urls()).toEqual([`https://127.0.0.1:${port}`, `https://127.0.0.2:${port}`]);
    expect(ports).toHaveLength(1);
    addresses = ['127.0.0.2'];
    await l.sync();
    expect(l.urls()).toEqual([`https://127.0.0.2:${port}`]);
    await l.closeAll();
    blocker.close();
    main.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('HTTPS listener places', () => {
  it('64 idle TLS connections from one address do not lock out a paired app at another, and idle ones end within seconds', { timeout: 30_000 }, async () => {
    const dir = await tmpDir();
    setRemoteAccess(true);
    const store = new DeviceStore(path.join(dir, 'remote.json'));
    store.enabled = true;
    store.add(KEY, 'Android-App', 'app');
    const app = express();
    app.use((req, res) => {
      const v = authorize(req, store);
      res.status(v.ok ? 200 : v.status).json(v.ok ? { ok: true } : { error: v.error });
    });
    const material = await loadOrCreateTls(dir);
    const main = http.createServer();
    let port = 0;
    const l = new LanListeners(app, () => main, () => port, () => ['127.0.0.1'], { material: () => material, onPort: (p) => (port = p) });
    await l.sync();

    const idle = await Promise.all(
      Array.from(
        { length: 64 },
        () =>
          new Promise<{ s: tls.TLSSocket; open: boolean }>((resolve) => {
            const s = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false });
            s.once('secureConnect', () => resolve({ s, open: true }));
            s.once('error', () => resolve({ s, open: false }));
            s.once('close', () => resolve({ s, open: false }));
          }),
      ),
    );
    const held = idle.filter((x) => x.open);
    expect(held.length).toBeLessThanOrEqual(PER_ADDRESS);

    const status = await new Promise<number>((resolve, reject) => {
      const r = https.request(
        { host: '127.0.0.1', port, path: '/api/vault/tree', localAddress: '127.0.0.2', headers: { authorization: `Bearer ${KEY}` }, rejectUnauthorized: false, agent: false },
        (res) => (res.resume(), resolve(res.statusCode!)),
      );
      r.on('error', reject);
      r.end();
    });
    expect(status).toBe(200);

    // A connection that never sends a request is closed by the server after the headers timeout (10 s), not 30 s later.
    const t0 = Date.now();
    await Promise.all(held.map((x) => (x.s.destroyed ? null : new Promise((r) => x.s.once('close', r)))));
    expect(Date.now() - t0).toBeLessThan(13_000);

    await l.closeAll();
    setRemoteAccess(false);
    await store.save();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
});

// ───────────── The real thing over the computer's LAN address ─────────────

const lan = lanAddresses()[0];

describe.skipIf(!lan)('HTTPS access over a real LAN address', () => {
  let t: Aether;
  let root: string;
  let port: number;
  let local: string;
  let plain: string;
  let secure: string;
  let fingerprint: string;
  let httpsPort: number;

  const call = async (base: string, method: string, url: string, opts: { body?: unknown; bearer?: string; cookie?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (base === local) headers.cookie = t.ctx.auth.windowCookie();
    else if (opts.cookie) headers.cookie = opts.cookie;
    if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
    const data = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const target = new URL(base + url);
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const r = (target.protocol === 'https:' ? https : http).request(target, { method, headers, rejectUnauthorized: false, agent: false }, (res) => {
        // the app's pinning: only this certificate counts, no CA
        if (target.protocol === 'https:') {
          const got = (res.socket as tls.TLSSocket).getPeerX509Certificate()?.fingerprint256.replace(/:/g, '').toLowerCase();
          if (got !== fingerprint) return reject(new Error('fingerprint mismatch'));
        }
        resolve(res);
      });
      r.on('error', reject);
      r.end(data);
    });
    let text = '';
    for await (const chunk of res) text += chunk;
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: res.statusCode!, body, headers: res.headers };
  };
  const wss = (url: string, bearer?: string, cookie?: string) =>
    new WebSocket(url, { rejectUnauthorized: false, headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(cookie ? { cookie } : {}) } });
  const wsStatus = (url: string, bearer?: string, cookie?: string) =>
    new Promise<number | 'open'>((resolve) => {
      const ws = wss(url, bearer, cookie);
      ws.on('open', () => (ws.close(), resolve('open')));
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => resolve(0));
    });

  async function pairApp(): Promise<string> {
    const info = await call(local, 'GET', '/api/remote');
    const r = await call(secure, 'POST', '/api/remote/pair', { body: { code: info.body.code, client: 'android' } });
    expect(r.status).toBe(200);
    return r.body.key;
  }
  async function freshStart() {
    await call(local, 'PUT', '/api/remote', { body: { enabled: false } });
    await call(local, 'PUT', '/api/remote', { body: { enabled: true } });
  }

  beforeAll(async () => {
    root = path.join(await tmpDir(), 'Vault');
    t = await createAether({ root, port: 0, dev: true, watch: false });
    port = await t.listen();
    local = `http://127.0.0.1:${port}`;
    plain = `http://${lan}:${port}`;
    const on = await call(local, 'PUT', '/api/remote', { body: { enabled: true } });
    expect(on.status).toBe(200);
    fingerprint = on.body.https.fingerprint;
    httpsPort = on.body.https.port;
    secure = `https://${lan}:${httpsPort}`;
  });
  afterAll(async () => {
    await t.close();
    await fs.rm(path.dirname(root), { recursive: true, force: true, maxRetries: 5 });
  });

  it('switching on makes the certificate in the app data and reports the HTTPS access', async () => {
    const info = (await call(local, 'GET', '/api/remote')).body;
    const cert = await fs.readFile(path.join(t.ctx.config.appDir, CERT_FILE), 'utf8');
    expect(info.https).toEqual({ port: httpsPort, urls: expect.arrayContaining([secure]), fingerprint: new X509Certificate(cert).fingerprint256.replace(/:/g, '').toLowerCase() });
    expect(httpsPort).not.toBe(port);
    expect(info.addresses).toContainEqual({ ip: lan, tailscale: isTailscale(lan) });
    // nothing of it in the vault
    expect(await fs.readdir(root)).not.toContain(CERT_FILE);
  });

  it('the TLS handshake shows exactly the pinned certificate, which no CA vouches for', async () => {
    const pinned = await new Promise<string>((resolve, reject) => {
      const s = tls.connect({ host: lan, port: httpsPort, rejectUnauthorized: false }, () => {
        resolve(s.getPeerX509Certificate()!.fingerprint256.replace(/:/g, '').toLowerCase());
        s.end();
      });
      s.on('error', reject);
    });
    expect(pinned).toBe(fingerprint);
    const withCAs = await new Promise<string>((resolve) => {
      const s = tls.connect({ host: lan, port: httpsPort }, () => (s.end(), resolve('trusted')));
      s.on('error', (e) => resolve((e as NodeJS.ErrnoException).code ?? 'error'));
    });
    expect(withCAs).not.toBe('trusted');
  });

  it('serves the same app behind the same gate', async () => {
    expect((await call(secure, 'GET', '/api/vault/tree')).status).toBe(401);
    expect((await call(secure, 'GET', '/pair')).status).toBe(200);
    expect(await wsStatus(`wss://${lan}:${httpsPort}/ws`)).toBe(401);
  });

  it('the QR content for the app carries name, addresses, port, fingerprint and code', async () => {
    const info = (await call(local, 'GET', '/api/remote')).body;
    const u = new URL(info.appPairUrl);
    expect(u.protocol).toBe('aether:');
    expect(u.host).toBe('pair');
    expect(u.searchParams.get('v')).toBe('2');
    expect(u.searchParams.get('n')).toBe(os.hostname());
    expect(u.searchParams.get('h')!.split(',')).toContain(lan);
    expect(Number(u.searchParams.get('p'))).toBe(httpsPort);
    expect(u.searchParams.get('fp')).toBe(fingerprint);
    expect(u.searchParams.get('c')).toBe(info.code);
  });

  it('pairing with client "android" over http is refused and spends the code (it crossed the network in clear)', async () => {
    await freshStart();
    const info = await call(local, 'GET', '/api/remote');
    const before = info.body.devices.length;
    const overHttp = await call(plain, 'POST', '/api/remote/pair', { body: { code: info.body.code, client: 'android' } });
    expect(overHttp.status).toBe(400);
    expect(overHttp.headers['set-cookie']).toBeUndefined();
    expect((await call(local, 'GET', '/api/remote')).body.code).not.toBe(info.body.code);
    // nobody who read it pairs with it, neither a browser over http nor the app over https
    expect((await call(plain, 'POST', '/api/remote/pair', { body: { code: info.body.code } })).status).toBe(401);
    expect((await call(secure, 'POST', '/api/remote/pair', { body: { code: info.body.code, client: 'android' } })).status).toBe(401);
    expect((await call(local, 'GET', '/api/remote')).body.devices).toHaveLength(before);
  });

  it('pairing with client "android" answers with the key over HTTPS, without a cookie', async () => {
    await freshStart();
    const info = await call(local, 'GET', '/api/remote');
    const r = await call(secure, 'POST', '/api/remote/pair', { body: { code: info.body.code, client: 'android' } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, key: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(r.headers['set-cookie']).toBeUndefined();
    const devices = (await call(local, 'GET', '/api/remote')).body.devices;
    expect(devices[0].name).toBe('Android-App');
    expect(JSON.stringify(devices)).not.toContain(r.body.key);
    // without client "android" the answer stays as it was
    const next = await call(local, 'GET', '/api/remote');
    const browser = await call(secure, 'POST', '/api/remote/pair', { body: { code: next.body.code } });
    expect(browser.body).toEqual({ ok: true });
    // a browser cookie set through the HTTPS access is Secure: the browser never sends it over http
    expect(String(browser.headers['set-cookie'])).toMatch(/^aether_device=[0-9a-f]{64};.*; Secure$/);
    const overHttp = await call(plain, 'POST', '/api/remote/pair', { body: { code: (await call(local, 'GET', '/api/remote')).body.code } });
    expect(String(overHttp.headers['set-cookie'])).not.toContain('Secure');
  });

  it("the app's key is refused as a cookie, over http and over HTTPS", async () => {
    await freshStart();
    const key = await pairApp();
    for (const base of [plain, secure]) {
      const r = await call(base, 'GET', '/api/vault/tree', { cookie: `aether_device=${key}` });
      expect(r.status, base).toBe(401);
      expect(r.body.pair, base).toBeUndefined();
    }
    expect(await wsStatus(`ws://${lan}:${port}/ws`, undefined, `aether_device=${key}`)).toBe(401);
    expect((await call(secure, 'GET', '/api/vault/tree', { bearer: key })).status).toBe(200);
  });

  it('the pairing page mentions the missing encryption only over http', async () => {
    const note = 'nicht verschlüsselt';
    expect((await call(plain, 'GET', '/pair')).body).toContain(note);
    const overTls = await call(secure, 'GET', '/pair');
    expect(overTls.status).toBe(200);
    expect(overTls.body).toContain('Dieses Gerät koppeln');
    expect(overTls.body).not.toContain(note);
  });

  it('a paired device unpairs itself: record, WebSocket and ticket addresses go', async () => {
    await freshStart();
    const key = await pairApp();
    const ws = wss(`wss://${lan}:${httpsPort}/ws`, key);
    await new Promise((r) => ws.once('open', r));
    const closed = new Promise((r) => ws.once('close', r));
    const ticket = `/vault-raw/~${t.ctx.auth.rawTicket({ file: 'y.png' })}/y.png`;
    const ids = () => call(local, 'GET', '/api/remote').then((r) => (r.body.devices as { id: string }[]).map((d) => d.id));
    const before = await ids();
    const r = await call(secure, 'DELETE', '/api/remote/device/self', { bearer: key });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    await closed;
    const after = await ids();
    expect(after).toHaveLength(before.length - 1);
    expect(before.filter((id) => !after.includes(id))).toHaveLength(1);
    expect(t.ctx.auth.ticketPath(ticket)).toBeNull();
    expect((await call(secure, 'GET', '/api/vault/tree', { bearer: key })).status).toBe(401);
    expect((await call(secure, 'DELETE', '/api/remote/device/self', { bearer: key })).status).toBe(401);
    // the window is no paired device; it unpairs by id
    expect((await call(local, 'DELETE', '/api/remote/device/self')).status).toBe(404);
  });

  it('the Bearer key works over HTTPS and is refused over http', async () => {
    await freshStart();
    const key = await pairApp();
    expect((await call(secure, 'GET', '/api/vault/tree', { bearer: key })).status).toBe(200);
    expect((await call(secure, 'GET', '/api/activity', { bearer: key })).status).toBe(200);
    expect(await wsStatus(`wss://${lan}:${httpsPort}/ws`, key)).toBe('open');
    const overHttp = await call(plain, 'GET', '/api/vault/tree', { bearer: key });
    expect(overHttp.status).toBe(401);
    expect(overHttp.body.error).toContain('https');
    expect(await wsStatus(`ws://${lan}:${port}/ws`, key)).toBe(401);
    // the device sees the HTTPS access, but neither the code nor the app's pairing address
    const seen = (await call(secure, 'GET', '/api/remote', { bearer: key })).body;
    expect(seen.https.fingerprint).toBe(fingerprint);
    expect(seen.code).toBeUndefined();
    expect(seen.appPairUrl).toBeUndefined();
  });

  it('a Bearer device hits the same limits as a cookie device', async () => {
    await freshStart();
    const key = await pairApp();
    await fs.writeFile(path.join(root, 'App.chat'), JSON.stringify({ version: 1, id: 'app', provider: 'demo', permission: 'ask', messages: [], createdAt: 1, updatedAt: 1 }));
    const meta = (body: object) => call(secure, 'PATCH', '/api/chats/meta', { bearer: key, body: { path: 'App.chat', ...body } });
    expect((await meta({ permission: 'full' })).status).toBe(403);
    expect((await meta({ provider: 'claude' })).status).toBe(403);
    expect((await meta({ permission: 'readonly' })).status).toBe(200);
    for (const p of ['/ws/term?folder=', '/ws/./term', '/ws/%2e/term'])
      expect(await wsStatus(`wss://${lan}:${httpsPort}${p}`, key), p).toBe(403);
    expect((await call(secure, 'PUT', '/api/settings', { bearer: key, body: { defaultPermission: 'full' } })).status).toBe(403);
    expect((await call(secure, 'PUT', '/api/remote', { bearer: key, body: { enabled: false } })).status).toBe(403);
    expect((await call(secure, 'DELETE', '/api/remote/device?id=x', { bearer: key })).status).toBe(403);
    expect((await call(secure, 'GET', '/api/fs/list', { bearer: key })).status).toBe(403);
  });

  it('unpairing closes the Bearer WebSocket, locks the key out and ends ticket addresses', async () => {
    await freshStart();
    const key = await pairApp();
    const ws = wss(`wss://${lan}:${httpsPort}/ws`, key);
    await new Promise((r) => ws.once('open', r));
    const closed = new Promise((r) => ws.once('close', r));
    const ticket = `/vault-raw/~${t.ctx.auth.rawTicket({ file: 'x.png' })}/x.png`;
    expect(t.ctx.auth.ticketPath(ticket)).toBe('x.png');
    const list = (await call(local, 'GET', '/api/remote')).body.devices as { id: string; name: string }[];
    const app = list.find((d) => d.name === 'Android-App')!;
    expect((await call(local, 'DELETE', `/api/remote/device?id=${app.id}`)).status).toBe(200);
    await closed;
    expect((await call(secure, 'GET', '/api/vault/tree', { bearer: key })).status).toBe(401);
    expect(t.ctx.auth.ticketPath(ticket)).toBeNull();
  });

  it('keeps port and certificate across off/on and a restart', async () => {
    await freshStart();
    let info = (await call(local, 'GET', '/api/remote')).body;
    expect(info.https.port).toBe(httpsPort);
    expect(JSON.parse(await fs.readFile(path.join(t.ctx.config.appDir, 'remote.json'), 'utf8')).httpsPort).toBe(httpsPort);
    await t.close();
    t = await createAether({ root, port: 0, dev: true, watch: false });
    port = await t.listen();
    local = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 5000;
    do {
      info = (await call(local, 'GET', '/api/remote')).body;
      if (info.https) break;
      await new Promise((r) => setTimeout(r, 100));
    } while (Date.now() < deadline);
    expect(info.https).toMatchObject({ port: httpsPort, fingerprint });
  });
});
