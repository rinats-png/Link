import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerEvent } from '@shared/types';
import { createAether, type Aether } from '../server/index';
import { lanAddresses } from '../server/remote/listeners';
import { tmpDir } from './helpers';

/**
 * Example JSON of what the Android app reads, taken from a real server over the HTTPS access with a Bearer key.
 * Written to android/app/src/test/resources/contract/ (the app's contract tests decode them; docs/ANDROID-API.md).
 * Volatile values (ids, times, keys, addresses, the temp folder) are replaced by fixed ones, so a file changes only
 * when the shape of an answer does.
 */

process.env.AETHER_DEMO_SPEED = '50';
const OUT = fileURLToPath(new URL('../android/app/src/test/resources/contract/', import.meta.url));
const lan = lanAddresses()[0];

const FIXED_TIME = 1764547200000; // 2025-12-01
const ID_KEYS = new Set(['id', 'messageId', 'requestId', 'sessionId', 'runId', 'trashId']);

function normalize(value: unknown, swap: (s: string) => string, keepIds = false): unknown {
  const ids = new Map<string, string>();
  const walk = (v: unknown, key = ''): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    if (typeof v === 'number' && v > 1e12 && v < 1e14) return FIXED_TIME;
    if (typeof v === 'string') {
      if (!keepIds && ID_KEYS.has(key)) {
        if (!ids.has(v)) ids.set(v, `${key}-${ids.size + 1}`);
        return ids.get(v);
      }
      return swap(v);
    }
    return v;
  };
  return walk(value);
}

describe.skipIf(!lan)('Android contract examples', () => {
  let t: Aether;
  let root: string;
  let local: string;
  let secure: string;
  let key = '';
  let fingerprint = '';
  let httpsPort = 0;
  let port = 0;
  const events: ServerEvent[] = [];
  let ws: WebSocket;

  const swap = (s: string) =>
    s
      .split(root)
      .join('/home/nutzer/Aether Vault')
      .split(lan!)
      .join('192.168.1.20')
      .split(`:${httpsPort}`)
      .join(':4518')
      .split(`:${port}`)
      .join(':4517')
      .split(fingerprint || '\0')
      .join('5f'.repeat(32))
      .split(key || '\0')
      .join('0123456789abcdef'.repeat(4));

  const written: string[] = [];
  /** `keepIds`: the ids are names (KIs, models), not random. */
  async function save(name: string, data: unknown, keepIds = false): Promise<void> {
    let out = normalize(data, swap, keepIds) as Record<string, unknown>;
    if (name === 'remote-info' && out.https) out = { ...out, https: { ...(out.https as object), port: 4518 } };
    const text = JSON.stringify(out, null, 2) + '\n';
    const file = path.join(OUT, `${name}.json`);
    if ((await fs.readFile(file, 'utf8').catch(() => '')) !== text) await fs.writeFile(file, text);
    written.push(name);
  }

  /** For values the test fixes itself (a set mtime with a fraction): written as they are, not normalized. */
  async function saveExact(name: string, data: unknown): Promise<void> {
    await fs.writeFile(path.join(OUT, `${name}.json`), JSON.stringify(data, null, 2) + '\n');
    written.push(name);
  }

  const call = async (base: string, method: string, url: string, body?: unknown, opts: { bearer?: boolean; cookie?: string } = { bearer: true }) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (base === local) headers.cookie = t.ctx.auth.windowCookie();
    else if (opts.bearer) headers.authorization = `Bearer ${key}`;
    if (base !== local && opts.cookie) headers.cookie = opts.cookie;
    const target = new URL(base + url);
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const r = (target.protocol === 'https:' ? https : http).request(target, { method, headers, rejectUnauthorized: false, agent: false }, resolve);
      r.on('error', reject);
      r.end(body === undefined ? undefined : JSON.stringify(body));
    });
    let text = '';
    for await (const c of res) text += c;
    return { status: res.statusCode!, body: JSON.parse(text) as any };
  };
  const ok = async (method: string, url: string, body?: unknown) => {
    const r = await call(secure, method, url, body);
    expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBe(200);
    return r.body;
  };
  const until = async (what: string, test: () => boolean, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!test()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const firstEvent = <T extends ServerEvent['type']>(type: T, where: (e: Extract<ServerEvent, { type: T }>) => boolean = () => true) =>
    events.find((e) => e.type === type && where(e as Extract<ServerEvent, { type: T }>)) as Extract<ServerEvent, { type: T }> | undefined;

  beforeAll(async () => {
    await fs.mkdir(OUT, { recursive: true });
    root = path.join(await tmpDir(), 'Vault');
    t = await createAether({ root, port: 0, dev: true });
    port = await t.listen();
    local = `http://127.0.0.1:${port}`;
    const on = await call(local, 'PUT', '/api/remote', { enabled: true });
    fingerprint = on.body.https.fingerprint;
    httpsPort = on.body.https.port;
    secure = `https://${lan}:${httpsPort}`;
    // The examples use the demo KI; the default KI is set at the computer (a device may not).
    await call(local, 'PUT', '/api/settings', { defaultProvider: 'demo', defaultPermission: 'ask' });
  });
  afterAll(async () => {
    ws?.close();
    await t.close();
    await fs.rm(path.dirname(root), { recursive: true, force: true, maxRetries: 5 });
  });

  it('writes the examples the app decodes', { timeout: 60_000 }, async () => {
    // Pairing (the code comes from the QR code) and the first answers.
    const code = (await call(local, 'GET', '/api/remote')).body.code;
    const unpaired = await call(secure, 'GET', '/api/vault/tree', undefined, { bearer: false });
    expect(unpaired.status).toBe(401);
    await save('error-unpaired', unpaired.body);
    const pair = await call(secure, 'POST', '/api/remote/pair', { code, client: 'android' }, { bearer: false });
    expect(pair.status).toBe(200);
    key = pair.body.key;
    await save('remote-pair', pair.body);

    ws = new WebSocket(`wss://${lan}:${httpsPort}/ws`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${key}` } });
    ws.on('message', (data) => events.push(JSON.parse(String(data)) as ServerEvent));
    await new Promise((r, j) => (ws.once('open', r), ws.once('error', j)));
    await until('hello', () => !!firstEvent('hello'));

    await save('remote-info', await ok('GET', '/api/remote'));
    await save('vault-tree', await ok('GET', '/api/vault/tree'));
    await save('vault-file', await ok('GET', '/api/vault/file?path=Willkommen.md'));
    await save('vault-file-canvas', await ok('GET', '/api/vault/file?path=Beispiel%2FBoard.canvas'));
    await save('vault-file-put', await ok('PUT', '/api/vault/file', { path: 'Vom Handy.md', content: '# Vom Handy\n' }));
    await until('vault.changed', () => !!firstEvent('vault.changed', (e) => e.paths.includes('Vom Handy.md')));
    await save('vault-move', await ok('POST', '/api/vault/move', { from: 'Vom Handy.md', to: 'Notiz vom Handy.md' }));
    await until('vault.moved', () => !!firstEvent('vault.moved'));
    await save('providers', await ok('GET', '/api/providers'), true);
    await save('settings', await ok('GET', '/api/settings'));
    await save('settings-put', await ok('PUT', '/api/settings', { theme: 'light' }));
    await until('settings.changed', () => !!firstEvent('settings.changed'));

    // A chat: create, send, a question from the agent, the answer, done.
    const chat = await ok('POST', '/api/vault/create', { folder: '', kind: 'chat', name: 'Vom Handy' });
    await save('vault-create', chat);
    await save('chats-send', await ok('POST', '/api/chats/send', { path: chat.path, text: 'Eine frage bitte' }));
    await until('waiting', () => !!firstEvent('chat.status', (e) => e.path === chat.path && e.status === 'waiting'));
    const waiting = await ok('GET', `/api/chats/get?path=${encodeURIComponent(chat.path)}`);
    expect(waiting.pending?.[0]?.kind).toBe('question');
    await save('chats-get-waiting', waiting);
    await save('activity-waiting', await ok('GET', '/api/activity'));
    const waitingActivity = (e: Extract<ServerEvent, { type: 'activity' }>) => e.items.some((i) => i.path === chat.path && i.status === 'waiting');
    await until('activity event', () => !!firstEvent('activity', waitingActivity));
    await save(
      'chats-answer',
      await ok('POST', '/api/chats/answer', { path: chat.path, requestId: waiting.pending[0].id, answer: { kind: 'question', answers: [['Schlicht']] } }),
    );
    await until('done', () => !!firstEvent('chat.status', (e) => e.path === chat.path && e.status === 'done'));
    await save('chats-get', await ok('GET', `/api/chats/get?path=${encodeURIComponent(chat.path)}`));
    await save('activity', await ok('GET', '/api/activity'));
    await save('chats-stop', await ok('POST', '/api/chats/stop', { path: chat.path }));
    await save('flows-waiting-all', await ok('GET', '/api/flows/waiting/all'));
    await save('search', await ok('GET', '/api/search?q=Willkommen&limit=3'));

    // A real mtime has a fraction of a millisecond (the file system's mtimeMs); the app sends it back unchanged as
    // `ifMtime`. The times are set here so the examples do not change from run to run.
    const fracFile = path.join(root, 'Bruch.md');
    const setTime = (seconds: number) => fs.utimes(fracFile, seconds, seconds);
    await fs.writeFile(fracFile, 'Fassung 1\n');
    await setTime(1764547200.123456);
    const frac = await ok('GET', '/api/vault/file?path=Bruch.md');
    expect(Number.isInteger(frac.mtime), `mtime ${frac.mtime} has no fraction`).toBe(false);
    expect(Math.abs(frac.mtime - 1764547200123.456)).toBeLessThan(0.01);
    await saveExact('vault-file-fraction', frac);
    const put = await ok('PUT', '/api/vault/file', { path: 'Bruch.md', content: 'Fassung 2\n', ifMtime: frac.mtime });
    expect(put.mtime).toBeGreaterThan(frac.mtime);
    // Somebody else writes on the laptop meanwhile; the app's save with the mtime it knew is refused with the file's.
    await setTime(1764547260.654321);
    const stale = await call(secure, 'PUT', '/api/vault/file', { path: 'Bruch.md', content: 'Fassung 3\n', ifMtime: put.mtime });
    expect(stale.status).toBe(409);
    expect(Number.isInteger(stale.body.mtime)).toBe(false);
    expect((await ok('GET', '/api/vault/file?path=Bruch.md')).content).toBe('Fassung 2\n'); // nothing was overwritten
    await saveExact('error-conflict', stale.body);

    // What the app is refused, and how.
    const raise = await call(secure, 'PATCH', '/api/chats/meta', { path: chat.path, permission: 'full' });
    expect(raise.status).toBe(403);
    await save('error-forbidden', raise.body);
    const overHttp = await call(`http://${lan}:${port}`, 'GET', '/api/vault/tree');
    expect(overHttp.status).toBe(401);
    await save('error-bearer-over-http', overHttp.body);
    // The app's key as a cookie (a browser would send that over http too) is refused like the key over http.
    const asCookie = await call(`http://${lan}:${port}`, 'GET', '/api/vault/tree', undefined, { cookie: `aether_device=${key}` });
    expect(asCookie.status).toBe(401);
    await save('error-app-key-as-cookie', asCookie.body);

    // One example of each event the app listens to.
    await save('event-activity', firstEvent('activity', waitingActivity));
    for (const type of ['hello', 'vault.changed', 'vault.moved', 'settings.changed', 'chat.updated', 'chat.delta', 'chat.step', 'chat.step.update', 'chat.status'] as const) {
      const e = type.startsWith('chat.') ? firstEvent(type, (x) => (x as { path: string }).path === chat.path) : firstEvent(type);
      expect(e, type).toBeTruthy();
      await save(`event-${type.replace(/\./g, '-')}`, e);
    }
    await save('event-chat-status-waiting', firstEvent('chat.status', (e) => e.path === chat.path && e.status === 'waiting'));

    // Last: the app forgets itself; its key is dead afterwards.
    ws.close();
    await save('remote-device-self', await ok('DELETE', '/api/remote/device/self'));
    expect((await call(secure, 'GET', '/api/vault/tree')).status).toBe(401);

    // Nothing of the real key, address or temp folder leaks into the files.
    for (const name of written) {
      const text = await fs.readFile(path.join(OUT, `${name}.json`), 'utf8');
      expect(text, name).not.toContain(key);
      expect(text, name).not.toContain(root);
      expect(text, name).not.toContain(lan!);
    }
  });
});
