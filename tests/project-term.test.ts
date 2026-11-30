import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createTessera, type Tessera } from '../server/index';
import { SessionRegistry } from '../server/term/sessions';
import { tmpDir } from './helpers';

let t: Tessera;
let port: number;
let tmp: string;
let work: string;
let linkedWork: string;

const url = (qs: Record<string, string>) => `ws://127.0.0.1:${port}/ws/term?${new URLSearchParams(qs)}`;

/** Opens a socket and collects everything the server sends. */
function open(qs: Record<string, string>, headers: Record<string, string> = {}) {
  const ws = new WebSocket(url(qs), { headers: { cookie: t.ctx.auth.windowCookie(), ...headers } });
  const out = { text: '', control: [] as any[] };
  ws.on('message', (data, isBinary) => {
    if (isBinary) out.text += data.toString('utf8');
    else out.control.push(JSON.parse(data.toString('utf8')));
  });
  const ready = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { status: res.statusCode })));
  });
  const until = async (pred: () => boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (!pred()) {
      if (Date.now() > end) throw new Error('timeout; got: ' + JSON.stringify(out));
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  return { ws, out, ready, until, send: (s: string) => ws.send(Buffer.from(s)) };
}

async function status(qs: Record<string, string>, headers: Record<string, string> = {}): Promise<number> {
  const c = open(qs, headers);
  try {
    await c.ready;
    c.ws.close();
    return 101;
  } catch (e: any) {
    return e.status ?? 0;
  }
}

beforeAll(async () => {
  tmp = await tmpDir();
  work = path.join(tmp, 'work');
  await fs.mkdir(path.join(work, '.tessera', 'worktrees', 'wt1'), { recursive: true });
  linkedWork = work;
  t = await createTessera({ root: path.join(tmp, 'Vault'), port: 0, dev: true, watch: false });
  port = await t.listen();
  const base = `http://127.0.0.1:${port}`;
  await fetch(base + '/api/vault/create', { method: 'POST', headers: { cookie: t.ctx.auth.windowCookie(), 'content-type': 'application/json' }, body: JSON.stringify({ folder: '', kind: 'folder', name: 'Proj' }) });
  const r = await fetch(base + '/api/projects', { method: 'PUT', headers: { cookie: t.ctx.auth.windowCookie(), 'content-type': 'application/json' }, body: JSON.stringify({ folder: 'Proj', workdir: work }) });
  expect(r.status).toBe(200);
});
afterAll(async () => {
  await t.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('terminal handshake', () => {
  it('rejects a foreign or null origin', async () => {
    expect(await status({ folder: 'Proj' }, { Origin: 'null' })).toBe(403);
    expect(await status({ folder: 'Proj' }, { Origin: 'https://evil.example' })).toBe(403);
    expect(await status({ folder: 'Proj' }, { Host: 'evil.example' })).toBe(403);
    expect(await status({ folder: 'Proj' }, { Origin: `http://127.0.0.1:${port}` })).toBe(101);
  });

  it('only starts in allowed folders', async () => {
    expect(await status({ cwd: '/etc' })).toBe(403);
    expect(await status({ cwd: '/' })).toBe(403);
    expect(await status({ cwd: path.join(work, 'src') })).toBe(404);
    expect(await status({ cwd: 'relative' })).toBe(400);
    expect(await status({})).toBe(400);
    expect(await status({ folder: '../..' })).toBe(400);
    expect(await status({ folder: '.tessera' })).toBe(400);
    expect(await status({ folder: 'Proj/Sub' })).toBe(101); // below a project: its working folder
    expect(await status({ cwd: linkedWork })).toBe(101);
    // Own copies live below <appDir>/worktrees only; the old place inside a working folder is not a terminal folder.
    expect(await status({ cwd: path.join(work, '.tessera', 'worktrees', 'wt1') })).toBe(403);
    const copy = path.join(t.ctx.config.appDir, 'worktrees', 'wt1');
    await fs.mkdir(copy, { recursive: true });
    expect(await status({ cwd: copy })).toBe(101);
    expect(await status({ cwd: path.join(t.ctx.config.appDir, 'worktrees') })).toBe(403);
    expect(await status({ cwd: t.ctx.config.root })).toBe(101);
    expect(await status({ cwd: tmp })).toBe(403);
    expect(await status({ id: 'a b' , folder: 'Proj' })).toBe(400);
  });

  it('starts in the linked working folder, or in the vault folder without a link', async () => {
    const a = open({ folder: 'Proj' });
    await a.ready;
    a.send('pwd\n');
    await a.until(() => a.out.text.split(work).length > 2);
    a.ws.close();
    await fs.mkdir(path.join(t.ctx.config.root, 'Frei'), { recursive: true });
    const b = open({ folder: 'Frei' });
    await b.ready;
    b.send('pwd\n');
    await b.until(() => b.out.text.split(path.join(t.ctx.config.root, 'Frei')).length > 2);
    b.ws.close();
  });
});

describe('terminal sessions', () => {
  it('survives a reconnect and replays the output', async () => {
    const id = 'sess-echo-1';
    const a = open({ folder: 'Proj', id });
    await a.ready;
    a.send('echo tessera-$((40+2))\n');
    await a.until(() => /tessera-42\r?\n/.test(a.out.text));
    a.ws.close();
    await new Promise((r) => setTimeout(r, 100));

    const b = open({ folder: 'Proj', id });
    await b.ready;
    await b.until(() => /tessera-42\r?\n/.test(b.out.text));
    // still the same shell: a variable survives
    b.send('X=kept; echo $X\n');
    await b.until(() => /kept\r?\n/.test(b.out.text));
    b.ws.send(JSON.stringify({ resize: [100, 30] }));
    b.send('stty size\n');
    await b.until(() => /30 100\r?\n/.test(b.out.text));
    b.ws.send(JSON.stringify({ close: true }));
    await new Promise((r) => b.ws.once('close', r));

    // after close a fresh shell starts (variable gone, no replay)
    const c = open({ folder: 'Proj', id });
    await c.ready;
    c.send('echo "[$X]"\n');
    await c.until(() => /\[\]\r?\n/.test(c.out.text));
    expect(c.out.text).not.toContain('tessera-42');
    c.ws.send(JSON.stringify({ close: true }));
  });

  it('tells the client when the shell ends and keeps the output for a reload', async () => {
    const id = 'sess-exit-1';
    const a = open({ folder: 'Proj', id });
    await a.ready;
    a.send('echo bye-now; exit 3\n');
    await a.until(() => a.out.control.some((c) => c.exit === 3));
    a.ws.close();
    const b = open({ folder: 'Proj', id });
    await b.ready;
    await b.until(() => b.out.control.some((c) => c.exit === 3));
    expect(b.out.text).toContain('bye-now');
    b.ws.send(JSON.stringify({ close: true }));
  });

  it('treats text that merely looks like JSON as typed input', async () => {
    const a = open({ folder: 'Proj', id: 'sess-json-1' });
    await a.ready;
    a.ws.send('echo \'{"resize":1}\'\n'); // text frame, not a control frame
    await a.until(() => /\{"resize":1\}\r?\n/.test(a.out.text));
    a.ws.send(JSON.stringify({ close: true }));
  });

  it('limits live sessions to 12', async () => {
    const socks = [];
    for (let i = 0; i < 12; i++) {
      const c = open({ folder: 'Proj', id: `sess-lim-${i}` });
      await c.ready;
      socks.push(c);
    }
    const extra = open({ folder: 'Proj', id: 'sess-lim-x' });
    await extra.ready;
    await extra.until(() => extra.out.control.some((c) => c.error));
    for (const c of socks) c.ws.send(JSON.stringify({ close: true }));
    await new Promise((r) => setTimeout(r, 300));
    const again = open({ folder: 'Proj', id: 'sess-lim-again' });
    await again.ready;
    again.send('echo fine\n');
    await again.until(() => /fine\r?\n/.test(again.out.text));
    again.ws.send(JSON.stringify({ close: true }));
  });

  it('falls back to a plain shell without node-pty', async () => {
    process.env.TESSERA_TERM_NOPTY = '1';
    try {
      const a = open({ folder: 'Proj', id: 'sess-simple-1' });
      await a.ready;
      await a.until(() => a.out.control.some((c) => c.info === 'simple'));
      a.send('echo plain-ok\r');
      await a.until(() => /plain-ok\r?\n/.test(a.out.text.replace('echo plain-ok', '')));
      a.ws.send(JSON.stringify({ close: true }));
    } finally {
      delete process.env.TESSERA_TERM_NOPTY;
    }
  });
});

describe('cleanup', () => {
  it('ends idle sessions without a client after six hours', () => {
    const reg = new SessionRegistry();
    const s = reg.create('idle-1', work);
    s.lastActive = Date.now() - 5 * 3600_000;
    reg.sweep();
    expect(reg.get('idle-1')).toBeDefined();
    s.lastActive = Date.now() - 6.1 * 3600_000;
    reg.sweep();
    expect(reg.get('idle-1')).toBeUndefined();
    reg.closeAll();
  });

  it('leaves no shell behind when the server closes', async () => {
    const other = await createTessera({ root: path.join(tmp, 'Vault2'), port: 0, dev: true, watch: false });
    const p = await other.listen();
    const ws = new WebSocket(`ws://127.0.0.1:${p}/ws/term?cwd=${encodeURIComponent(other.ctx.config.root)}&id=zombie-test`, { headers: { cookie: other.ctx.auth.windowCookie() } });
    const pids: number[] = [];
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    ws.send(Buffer.from('echo PID=$$\n'));
    await new Promise<void>((resolve) =>
      ws.on('message', (d) => {
        const m = /PID=(\d+)\r?\n/.exec(d.toString());
        if (m && !pids.length) {
          pids.push(Number(m[1]));
          resolve();
        }
      }),
    );
    await other.close();
    await new Promise((r) => setTimeout(r, 500));
    let alive = true;
    try {
      process.kill(pids[0]!, 0);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
    void net;
  });
});
