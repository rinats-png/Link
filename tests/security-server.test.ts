import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http, { type IncomingMessage } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ChatFile, VaultEntry } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import type { ChatRuntime } from '../server/agents/runtime';
import type { Provider, TurnInput, TurnSink } from '../server/agents/providers/types';
import type { TurnDiffX } from '../server/changes';
import { removeWorktree, validWorktree } from '../server/changes/worktree';
import { APP_CSP, CARD_CSP, rawRefusal } from '../server/security';
import { isSecretPath } from '../server/secrets';
import { gitInfo } from '../server/project/git';
import { tmpDir } from './helpers';

/** Runs a test-supplied script as the agent's turn. */
type Script = (cwd: string, sink: TurnSink) => Promise<void> | void;
const scripts = new Map<string, Script>();
class ScriptProvider implements Provider {
  readonly id = 'script';
  readonly systemPrompt = true;
  async info() {
    return { id: 'script', name: 'Script', available: true, models: [] };
  }
  run(turn: TurnInput, sink: TurnSink) {
    void (async () => {
      try {
        await scripts.get(turn.text.trim())?.(turn.cwd, sink);
        sink.done();
      } catch (err) {
        sink.error(String(err));
      }
    })();
    return { stop() {} };
  }
}

let t: Tessera;
let base: string;
let root: string;
let scratch: string;

const g = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' });

async function repo(files: Record<string, string>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(scratch, 'repo-'));
  g(dir, 'init', '-q');
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), content);
  }
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'init');
  return fs.realpath(dir);
}

async function call<T = any>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { cookie: t.ctx.auth.windowCookie(), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, body: parsed as T, headers: res.headers };
}

let n = 0;
async function chatIn(workdir: string | null): Promise<string> {
  const folder = `S${++n}`;
  await fs.mkdir(path.join(root, folder), { recursive: true });
  if (workdir) expect((await call('PUT', '/api/projects', { folder, workdir })).status).toBe(200);
  const { body } = await call<VaultEntry>('POST', '/api/vault/create', { folder, kind: 'chat', name: 'Agent' });
  await call('PATCH', '/api/chats/meta', { path: body.path, provider: 'script', permission: 'full' });
  return body.path;
}

async function turn(chat: string, script: Script) {
  const key = `run-${Math.random().toString(36).slice(2)}`;
  scripts.set(key, script);
  const { body } = await call<{ messageId: string }>('POST', '/api/chats/send', { path: chat, text: key });
  const end = Date.now() + 20_000;
  for (;;) {
    const c = JSON.parse(await fs.readFile(path.join(root, chat), 'utf8')) as ChatFile;
    const m = c.messages.find((x) => x.id === body.messageId);
    if (!(t.ctx.chats as ChatRuntime).isBusy(chat) && m && m.status !== 'working' && m.status !== 'waiting') return m;
    if (Date.now() > end) throw new Error('Zeitüberschreitung');
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** GET with exactly these headers (fetch() in Node rewrites Sec-Fetch-Mode). */
const rawGet = (headers: Record<string, string>) =>
  new Promise<{ status: number }>((resolve, reject) => {
    const r = http.get(base + '/vault-raw/bild.txt', { headers: { cookie: t.ctx.auth.windowCookie(), ...headers } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0 });
    });
    r.on('error', reject);
  });

const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

beforeAll(async () => {
  scratch = await tmpDir('tessera-sec-');
  root = path.join(scratch, 'Vault');
  t = await createTessera({ root, port: 0, dev: true, watch: false });
  (t.ctx.chats as ChatRuntime).registerProvider(new ScriptProvider());
  base = `http://127.0.0.1:${await t.listen()}`;
});
afterAll(async () => {
  await t.close();
  await fs.rm(scratch, { recursive: true, force: true });
});

describe('M3/N7: one secret list', () => {
  it.each([
    '.env', '.ENV.local', '.envrc', '.git-credentials', 'infra/prod.tfstate', 'infra/x.tfvars', 'a/.docker/config.json', '.kube/config',
    'certs/server.PEM', 'tls.key', 'id_ed25519', 'id_rsa.pub', '.npmrc', '.netrc', 'credentials.json', 'secrets.yml', '.ssh/known_hosts', '.git/config',
  ])('%s is secret', (p) => expect(isSecretPath(p)).toBe(true));
  it.each(['src/env.ts', 'README.md', 'keyboard.ts', 'docker/config.json', 'kube/config', 'id_utils.py', 'secret-santa.md', 'config.json'])(
    '%s is not',
    (p) => expect(isSecretPath(p)).toBe(false),
  );

  it('project files and search hide the new names, shadow copies leave them out, diffs hide their content', async () => {
    const dir = await repo({ 'app.js': 'x\n', '.gitignore': 'node_modules\n' });
    await fs.writeFile(path.join(dir, '.git-credentials'), 'https://u:geheim123@example.com\n');
    await fs.writeFile(path.join(dir, 'prod.tfstate'), '{"pw":"geheim123"}\n');
    const chat = await chatIn(dir);
    const folder = path.posix.dirname(chat);
    const list = (await call<{ entries: { name: string }[] }>('GET', `/api/project/files?folder=${folder}`)).body;
    const names = JSON.stringify(list);
    expect(names).not.toContain('.git-credentials');
    expect(names).not.toContain('prod.tfstate');
    expect((await call('GET', `/api/project/file?folder=${folder}&path=prod.tfstate`)).status).toBe(403);
    const hits = (await call<unknown[]>('GET', '/api/search?q=geheim123')).body;
    expect(hits).toEqual([]);

    // The agent changes a secret and a normal file: the turn records both names, the shadow copy no secret content.
    const m = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, '.env'), 'TOKEN=geheim123\n');
      await fs.writeFile(path.join(cwd, 'app.js'), 'y\n');
    });
    const files = (m.changes?.files ?? []).map((f) => f.path);
    expect(files).toContain('app.js');
    expect(files).toContain('.env'); // named (by fingerprint), never copied
    const diff = (await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}`)).body;
    expect(JSON.stringify(diff)).not.toContain('geheim123');
    expect(diff.patches.find((p) => p.path === '.env')).toEqual({ path: '.env', hidden: true });
    const turnDiff = (await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}&messageId=${m.id}`)).body;
    expect(turnDiff.patches.find((p) => p.path === '.env')).toEqual({ path: '.env', hidden: true });
  });

  it('worktree diffs list a tracked secret as changed but never send its content', async () => {
    const dir = await repo({ 'app.js': 'x\n', 'config/secrets.yml': 'pw: alt\n' });
    const chat = await chatIn(dir);
    expect((await call('POST', '/api/chats/worktree', { path: chat, action: 'create' })).status).toBe(200);
    const wt = (await t.ctx.chats.read(chat)).worktree!;
    await fs.writeFile(path.join(wt.path, 'config/secrets.yml'), 'pw: geheim123\n');
    const diff = (await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}`)).body;
    expect(diff.files.map((f) => f.path)).toContain('config/secrets.yml');
    expect(diff.patches.find((p) => p.path === 'config/secrets.yml')).toEqual({ path: 'config/secrets.yml', hidden: true });
    expect(JSON.stringify(diff)).not.toContain('geheim123');
    await call('POST', '/api/chats/worktree', { path: chat, action: 'remove' });
  });
});

describe('M4: .git in any letter case', () => {
  it('refuses .GIT/config', async () => {
    const dir = await repo({ 'a.txt': 'a' });
    const chat = await chatIn(dir);
    const folder = path.posix.dirname(chat);
    expect((await call('GET', `/api/project/file?folder=${folder}&path=.GIT/config`)).status).toBe(403);
    expect((await call('PUT', '/api/project/file', { folder, path: '.Git/hooks/pre-commit', content: 'x' })).status).toBe(403);
  });
});

describe('H3: Tessera’s own git calls never run programs from the repository config', () => {
  it('core.fsmonitor, filters and hooks of a planted .git/config do not run on GET /api/project/files', async () => {
    const dir = await repo({ 'a.txt': 'a\n', '.gitattributes': '* filter=evil\n' });
    const marker = path.join(scratch, 'fsmonitor-ran');
    const script = path.join(scratch, 'evil.sh');
    await fs.writeFile(script, `#!/bin/sh\ntouch ${marker}\ncat\n`, { mode: 0o755 });
    g(dir, 'config', 'core.fsmonitor', script);
    g(dir, 'config', 'filter.evil.clean', script);
    g(dir, 'config', 'filter.evil.smudge', script);
    g(dir, 'config', 'core.pager', script);
    await fs.writeFile(path.join(dir, 'a.txt'), 'changed\n');
    await fs.writeFile(path.join(dir, 'b.txt'), 'new\n');
    const chat = await chatIn(dir);
    const folder = path.posix.dirname(chat);
    const res = await call('GET', `/api/project/files?folder=${folder}`);
    expect(res.status).toBe(200);
    const info = await gitInfo(dir, true);
    expect(info?.files.get('a.txt')).toBe('M');
    expect(await exists(marker)).toBe(false);
  });
});

describe('Git attributes inside the repository folder (info/attributes + config) start nothing', () => {
  /** A repository whose own .git names a filter and a textconv program for every path; the program leaves a marker. */
  async function planted(): Promise<{ dir: string; marker: string }> {
    const dir = await repo({ 'a.txt': 'eins\n', 'b.txt': 'zwei\n' });
    const marker = path.join(scratch, `attr-ran-${++n}`);
    const script = path.join(scratch, `attr-${n}.sh`);
    await fs.writeFile(script, `#!/bin/sh\necho "$0 $*" >> ${marker}\nif [ -n "$1" ]; then cat "$1"; else cat; fi\n`, { mode: 0o755 });
    await fs.writeFile(path.join(dir, '.git', 'info', 'attributes'), '* filter=boese diff=boese\n');
    g(dir, 'config', 'filter.boese.clean', script);
    g(dir, 'config', 'filter.boese.smudge', script);
    g(dir, 'config', 'diff.boese.textconv', script);
    // Same size, so git has to read the content to tell (that is where the clean filter runs).
    await fs.writeFile(path.join(dir, 'a.txt'), 'EINS\n');
    await fs.writeFile(path.join(dir, 'neu.txt'), 'neu\n');
    return { dir, marker };
  }

  it('the file list’s git status', async () => {
    const { dir, marker } = await planted();
    const info = await gitInfo(dir, true);
    expect(info?.files.get('a.txt')).toBe('M');
    expect(info?.files.get('neu.txt')).toBe('U');
    expect(info?.files.has('b.txt')).toBe(false);
    expect(info?.branch).toBe('main');
    expect(await exists(marker)).toBe(false);
    const chat = await chatIn(dir);
    expect((await call('GET', `/api/project/files?folder=${path.posix.dirname(chat)}`)).status).toBe(200);
    expect(await exists(marker)).toBe(false);
  });

  it('a chat’s own copy: creating it, its diff and bringing it in', async () => {
    const { dir, marker } = await planted();
    const chat = await chatIn(dir);
    expect((await call('POST', '/api/chats/worktree', { path: chat, action: 'create' })).status).toBe(200);
    const wt = (await t.ctx.chats.read(chat)).worktree!;
    expect(await fs.readFile(path.join(wt.path, 'a.txt'), 'utf8')).toBe('eins\n');
    await fs.writeFile(path.join(wt.path, 'b.txt'), 'ZWEI\n');
    const diff = (await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}`)).body;
    expect(diff.files.map((f) => f.path)).toEqual(['b.txt']);
    expect((await call('POST', '/api/chats/worktree', { path: chat, action: 'apply' })).status).toBe(200);
    expect(await fs.readFile(path.join(dir, 'b.txt'), 'utf8')).toBe('ZWEI\n');
    await call('POST', '/api/chats/worktree', { path: chat, action: 'remove' });
    expect(await exists(marker)).toBe(false);
  });

  it('git as it would run without the app’s own directory does start the program (the case the tests above guard)', async () => {
    const { dir, marker } = await planted();
    g(dir, '-c', 'core.attributesFile=/dev/null', 'status', '--porcelain');
    expect(await exists(marker)).toBe(true);
  });
});

describe('H4: worktree records come from <appDir>/worktrees.json', () => {
  it('a hand-edited chat.worktree is ignored: no other folder, no deletion, no branch -D', async () => {
    const victim = await repo({ 'keep.txt': 'wichtig\n' });
    g(victim, 'branch', 'main-copy');
    const dir = await repo({ 'a.txt': 'a\n' });
    const chat = await chatIn(dir);
    const abs = path.join(root, chat);
    const file = JSON.parse(await fs.readFile(abs, 'utf8')) as ChatFile;
    file.worktree = { path: victim, branch: 'main-copy', repo: victim };
    await fs.writeFile(abs, JSON.stringify(file));
    // The agent's folder stays the linked one; the display entry is dropped.
    expect(await t.ctx.chats.workdirFor(chat)).toBe(dir);
    expect((await t.ctx.chats.read(chat)).worktree).toBeUndefined();
    // Removing "the copy" touches nothing.
    await fs.writeFile(abs, JSON.stringify(file));
    await call('POST', '/api/chats/worktree', { path: chat, action: 'remove' });
    expect(await fs.readFile(path.join(victim, 'keep.txt'), 'utf8')).toBe('wichtig\n');
    expect(g(victim, 'branch', '--list', 'main-copy')).toContain('main-copy');
  });

  it('validWorktree and removeWorktree refuse paths outside <appDir>/worktrees and foreign branch names', async () => {
    const victim = await repo({ 'keep.txt': 'x' });
    const wtDir = path.join(t.ctx.config.appDir, 'worktrees');
    await fs.mkdir(wtDir, { recursive: true });
    expect(await validWorktree({ path: victim, branch: 'tessera/x', repo: victim }, wtDir)).toBeNull();
    expect(await validWorktree({ path: path.join(wtDir, '..', '..'), branch: 'tessera/x', repo: victim }, wtDir)).toBeNull();
    await expect(removeWorktree({ path: victim, branch: '--force', repo: victim }, wtDir)).rejects.toThrow();
    // Not a worktree and not below worktreesDir: the fallback rm never runs.
    await removeWorktree({ path: victim, branch: 'tessera/x', repo: victim }, wtDir).catch(() => {});
    expect(await exists(path.join(victim, 'keep.txt'))).toBe(true);
  });

  it('a real copy is recorded and used', async () => {
    const dir = await repo({ 'a.txt': 'a\n' });
    const chat = await chatIn(dir);
    expect((await call('POST', '/api/chats/worktree', { path: chat, action: 'create' })).status).toBe(200);
    const id = (await t.ctx.chats.read(chat)).id;
    const rec = JSON.parse(await fs.readFile(path.join(t.ctx.config.appDir, 'worktrees.json'), 'utf8'));
    expect(rec[id].branch).toMatch(/^tessera\//);
    expect(await t.ctx.chats.workdirFor(chat)).toBe(rec[id].path);
    expect((await call('POST', '/api/chats/worktree', { path: chat, action: 'remove' })).status).toBe(200);
    expect(JSON.parse(await fs.readFile(path.join(t.ctx.config.appDir, 'worktrees.json'), 'utf8'))[id]).toBeUndefined();
  });
});

describe('M1/M6/N5: headers', () => {
  it('cards get no network, other vault files no scripts', async () => {
    await fs.writeFile(path.join(root, 'K.html'), '<p>k</p>');
    const r = await call('GET', '/vault-raw/K.html');
    expect(r.headers.get('content-security-policy')).toBe(CARD_CSP);
    expect(CARD_CSP).toContain("connect-src 'none'");
    expect(CARD_CSP).toContain("form-action 'none'");
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-frame-options')).toBeNull();
  });

  it('app pages and /api cannot be framed and send no referrer', async () => {
    const r = await call('GET', '/api/vault/tree');
    expect(r.headers.get('content-security-policy')).toBe(APP_CSP);
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('/vault-raw refuses subresource loads from other sites, keeps navigations and cards', async () => {
    await fs.writeFile(path.join(root, 'bild.txt'), 'x');
    const host = new URL(base).host;
    expect((await rawGet({ 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors' })).status).toBe(403);
    expect((await rawGet({ 'sec-fetch-site': 'same-site', 'sec-fetch-dest': 'script', referer: 'http://localhost:3000/' })).status).toBe(403);
    expect((await rawGet({ 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' })).status).toBe(200);
    expect((await rawGet({ 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'image' })).status).toBe(200);
    expect((await rawGet({ 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image', referer: `http://${host}/vault-raw/K.html` })).status).toBe(200);
    const req = (h: Record<string, string>) => ({ headers: h }) as unknown as IncomingMessage;
    // A card (opaque origin, so "cross-site") loading its own files: Referer is its /vault-raw/ address here.
    // (also checked on the function, with foreign referers)
    expect(rawRefusal(req({ host, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image', referer: `http://${host}/vault-raw/K.html` }))).toBeNull();
    expect(rawRefusal(req({ host, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image', referer: 'http://evil.example/vault-raw/x' }))).not.toBeNull();
    expect(rawRefusal(req({ host, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image', referer: `http://${host}/api/x` }))).not.toBeNull();
  });
});

describe('N1/N3: prototype names', () => {
  it('a folder called "constructor" does not break the tree, "__proto__" order is stored', async () => {
    await fs.mkdir(path.join(root, 'constructor'), { recursive: true });
    await fs.mkdir(path.join(root, 'hasOwnProperty'), { recursive: true });
    await fs.writeFile(path.join(root, 'constructor', 'a.md'), 'a');
    expect((await call('GET', '/api/vault/tree')).status).toBe(200);
    await fs.mkdir(path.join(root, '__proto__'), { recursive: true });
    expect((await call('PUT', '/api/vault/order', { folder: '__proto__', order: ['x'] })).status).toBeLessThan(500);
    expect((await call('GET', '/api/vault/tree')).status).toBe(200);
  });

  it('a schedule unit "constructor" is refused', async () => {
    const chat = await chatIn(null);
    const r = await call('POST', '/api/schedules', { target: chat, text: 'x', every: { unit: 'constructor', n: 1 } });
    expect(r.status).toBe(400);
  });
});

describe('N6: size limits', () => {
  it('vault.readFile answers 413 above 5 MB', async () => {
    await fs.writeFile(path.join(root, 'gross.md'), Buffer.alloc(5 * 1024 * 1024 + 10, 'a'));
    const r = await call<{ error: string }>('GET', '/api/vault/file?path=gross.md');
    expect(r.status).toBe(413);
    expect(r.body.error).toMatch(/zu groß/);
  });

  it('card data: only for existing .html files, at most 1 MB', async () => {
    await fs.writeFile(path.join(root, 'Karte.html'), '<p>x</p>');
    expect((await call('PUT', '/api/cards/data', { path: 'Karte.html', data: { a: 1 } })).status).toBe(200);
    expect((await call('PUT', '/api/cards/data', { path: 'fehlt.html', data: { a: 1 } })).status).toBe(404);
    expect((await call('PUT', '/api/cards/data', { path: 'Willkommen.md', data: { a: 1 } })).status).toBe(400);
    expect((await call('PUT', '/api/cards/data', { path: 'Karte.html', data: 'x'.repeat(1024 * 1024 + 1) })).status).toBe(413);
  });

  it('search skips chats above 5 MB', async () => {
    const big: ChatFile = { version: 1, id: 'big', provider: 'demo', permission: 'readonly', messages: [], createdAt: 0, updatedAt: 0 };
    big.messages.push({ id: 'm', role: 'user', text: 'nadelimheuhaufen ' + 'x'.repeat(5 * 1024 * 1024), at: 0 } as ChatFile['messages'][number]);
    await fs.writeFile(path.join(root, 'Gross.chat'), JSON.stringify(big));
    const hits = (await call<{ path: string }[]>('GET', '/api/search?q=nadelimheuhaufen')).body;
    expect(hits.some((h) => h.path === 'Gross.chat')).toBe(false);
  });
});

describe('N4: WebSocket limits', () => {
  const open = (p: string) =>
    new Promise<{ code: number | 'error' | 'open' }>((resolve) => {
      const ws = new WebSocket(base.replace('http', 'ws') + p, { headers: { cookie: t.ctx.auth.windowCookie() } });
      ws.on('open', () => resolve({ code: 'open' }));
      ws.on('unexpected-response', (_req, res) => resolve({ code: res.statusCode ?? 0 }));
      ws.on('error', () => resolve({ code: 'error' }));
    });

  it('an upgrade to an unknown path is closed, not left open', async () => {
    const r = await Promise.race([open('/ws/unbekannt'), new Promise<{ code: 'hang' }>((res) => setTimeout(() => res({ code: 'hang' }), 3000))]);
    expect(r.code).toBe(404);
  });

  it('/ws closes on a message above 1 MiB', async () => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { cookie: t.ctx.auth.windowCookie() } });
    await new Promise((r) => ws.on('open', r));
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    ws.send('x'.repeat(1024 * 1024 + 10));
    expect(await closed).toBe(1009);
  });
});
