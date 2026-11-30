import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FileContent, ProjectFileEntry } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import { parseStatus } from '../server/project/git';
import { isSecretName, isSecretPath } from '../server/project/safe';
import { clearTouched, recordTouched, touchedBy } from '../server/project/touched';
import { tmpDir } from './helpers';

let t: Tessera;
let base: string;
let tmp: string;
let work: string;
let outside: string;

async function call<T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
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
  return { status: res.status, body: parsed as T };
}
const q = (o: Record<string, string>) => '?' + new URLSearchParams(o).toString();
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: work, stdio: 'pipe' });

beforeAll(async () => {
  tmp = await tmpDir();
  work = path.join(tmp, 'repo');
  outside = path.join(tmp, 'outside');
  await fs.mkdir(path.join(work, 'src'), { recursive: true });
  await fs.mkdir(path.join(work, '.ssh'), { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, 'secret.txt'), 'top secret');
  await fs.writeFile(path.join(work, 'README.md'), '# Demo\n');
  await fs.writeFile(path.join(work, 'src', 'app.ts'), 'export const a = 1;\n');
  await fs.writeFile(path.join(work, 'src', 'old.ts'), 'old\n');
  await fs.writeFile(path.join(work, '.env'), 'TOKEN=abc\n');
  await fs.writeFile(path.join(work, '.env.local'), 'TOKEN=abc\n');
  await fs.writeFile(path.join(work, 'server.pem'), 'pem');
  await fs.writeFile(path.join(work, '.ssh', 'config'), 'x');
  await fs.writeFile(path.join(work, 'blob.bin'), Buffer.from([1, 2, 0, 3]));
  await fs.symlink(outside, path.join(work, 'escape'));
  await fs.symlink(path.join(outside, 'secret.txt'), path.join(work, 'leak.txt'));
  await fs.symlink(path.join(work, '.env'), path.join(work, 'env-link'));
  await fs.writeFile(path.join(work, '.gitignore'), '.env*\nescape\nleak.txt\nenv-link\n*.pem\n.ssh\nblob.bin\n');
  git('init', '-q', '-b', 'main');
  git('add', 'README.md', 'src', '.gitignore');
  git('commit', '-q', '-m', 'init');
  // changes: modified, untracked file, untracked folder, deleted
  await fs.writeFile(path.join(work, 'src', 'app.ts'), 'export const a = 2;\n');
  await fs.writeFile(path.join(work, 'new.txt'), 'new\n');
  await fs.mkdir(path.join(work, 'fresh'));
  await fs.writeFile(path.join(work, 'fresh', 'a.txt'), 'a\n');
  await fs.rm(path.join(work, 'src', 'old.ts'));

  t = await createTessera({ root: path.join(tmp, 'Vault'), port: 0, dev: true, watch: false });
  base = `http://127.0.0.1:${await t.listen()}`;
  await call('POST', '/api/vault/create', { folder: '', kind: 'folder', name: 'Demo' });
  const link = await call('PUT', '/api/projects', { folder: 'Demo', workdir: work });
  expect(link.status).toBe(200);
});
afterAll(async () => {
  await t.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('project files', () => {
  it('lists one level: folders first, git letters, no secrets, no escapes', async () => {
    const { status, body } = await call<ProjectFileEntry[]>('GET', '/api/project/files' + q({ folder: 'Demo', dir: '' }));
    expect(status).toBe(200);
    const names = body.map((e) => e.name);
    expect(names).toEqual(['fresh', 'src', '.gitignore', 'blob.bin', 'new.txt', 'README.md']);
    for (const hidden of ['.git', '.env', '.env.local', 'server.pem', '.ssh']) expect(names).not.toContain(hidden);
    // symlinks that point out of the folder or at secrets never show up
    for (const hidden of ['escape', 'leak.txt', 'env-link']) expect(names).not.toContain(hidden);
    const by = Object.fromEntries(body.map((e) => [e.name, e]));
    expect(by.fresh).toMatchObject({ dir: true, git: 'U' });
    expect(by.src).toMatchObject({ dir: true, git: 'M' });
    expect(by['new.txt']).toMatchObject({ dir: false, git: 'U' });
    expect(by['README.md']!.git).toBeUndefined();
    expect(by['README.md']!.path).toBe('README.md');
  });

  it('lists nested levels with relative paths and folder-level untracked inheritance', async () => {
    const src = (await call<ProjectFileEntry[]>('GET', '/api/project/files' + q({ folder: 'Demo', dir: 'src' }))).body;
    expect(src.map((e) => [e.path, e.git])).toEqual([['src/app.ts', 'M']]);
    const fresh = (await call<ProjectFileEntry[]>('GET', '/api/project/files' + q({ folder: 'Demo', dir: 'fresh' }))).body;
    expect(fresh[0]).toMatchObject({ path: 'fresh/a.txt', git: 'U' });
  });

  it('reports branch and number of changed files', async () => {
    const { body } = await call('GET', '/api/project/git' + q({ folder: 'Demo' }));
    expect(body).toEqual({ branch: 'main', changed: 4 });
  });

  it('works for a folder below the linked project and refuses unlinked ones', async () => {
    await call('POST', '/api/vault/create', { folder: 'Demo', kind: 'folder', name: 'Sub' });
    expect((await call('GET', '/api/project/files' + q({ folder: 'Demo/Sub' }))).status).toBe(200);
    await call('POST', '/api/vault/create', { folder: '', kind: 'folder', name: 'Lose' });
    expect((await call('GET', '/api/project/files' + q({ folder: 'Lose', dir: '' }))).status).toBe(404);
    expect((await call('GET', '/api/project/file' + q({ folder: 'Lose', path: 'x' }))).status).toBe(404);
    expect((await call('PUT', '/api/project/file', { folder: 'Lose', path: 'x', content: 'y' })).status).toBe(404);
    expect((await call('GET', '/api/project/git' + q({ folder: 'Lose' }))).status).toBe(404);
    expect((await call('GET', '/api/project/files' + q({ folder: '../etc' }))).status).toBe(400);
  });
});

describe('project file access', () => {
  it('reads and writes text atomically', async () => {
    const read = await call<FileContent>('GET', '/api/project/file' + q({ folder: 'Demo', path: 'src/app.ts' }));
    expect(read.body).toMatchObject({ path: 'src/app.ts', content: 'export const a = 2;\n' });
    expect(read.body.mtime).toBeGreaterThan(0);
    const put = await call<{ mtime: number }>('PUT', '/api/project/file', { folder: 'Demo', path: 'src/app.ts', content: 'a\r\nb\r\n' });
    expect(put.status).toBe(200);
    expect(await fs.readFile(path.join(work, 'src', 'app.ts'), 'utf8')).toBe('a\r\nb\r\n'); // line endings kept as sent
    const stat = await call('GET', '/api/project/file' + q({ folder: 'Demo', path: 'src/app.ts', stat: '1' }));
    expect(stat.body).toMatchObject({ mtime: put.body.mtime, size: 6 });
    expect((await fs.readdir(path.join(work, 'src'))).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    await call('PUT', '/api/project/file', { folder: 'Demo', path: 'src/app.ts', content: 'export const a = 2;\n' });
  });

  it('creates new files, also in new folders', async () => {
    expect((await call('PUT', '/api/project/file', { folder: 'Demo', path: 'docs/neu.md', content: 'hi' })).status).toBe(200);
    expect(await fs.readFile(path.join(work, 'docs', 'neu.md'), 'utf8')).toBe('hi');
  });

  it('refuses binary (415) and too large (413) files', async () => {
    await fs.writeFile(path.join(work, 'img.dat'), Buffer.from([0x89, 0x50, 0, 0, 1]));
    expect((await call('GET', '/api/project/file' + q({ folder: 'Demo', path: 'img.dat' }))).status).toBe(415);
    await fs.writeFile(path.join(work, 'big.txt'), 'x'.repeat(2 * 1024 * 1024 + 1));
    const big = await call('GET', '/api/project/file' + q({ folder: 'Demo', path: 'big.txt' }));
    expect(big.status).toBe(413);
    expect(big.body.error).toMatch(/MB/);
    expect((await call('GET', '/api/project/file' + q({ folder: 'Demo', path: 'src' }))).status).toBe(400);
    expect((await call('GET', '/api/project/file' + q({ folder: 'Demo', path: 'nope.txt' }))).status).toBe(404);
  });

  it('stops path escapes: .., absolute paths, symlinks to the outside', async () => {
    const get = (p: string) => call('GET', '/api/project/file' + q({ folder: 'Demo', path: p }));
    expect((await get('../../etc/passwd')).status).toBe(400);
    expect((await get('src/../../outside/secret.txt')).status).toBe(400);
    expect((await get('/etc/passwd')).status).toBe(400);
    expect((await get(path.join(outside, 'secret.txt'))).status).toBe(400);
    expect((await get('C:\\Windows\\win.ini')).status).toBe(400);
    expect((await get('src\\..\\..\\x')).status).toBe(400);
    expect((await get('escape/secret.txt')).status).toBe(403);
    expect((await get('leak.txt')).status).toBe(403);
    const put = (p: string) => call('PUT', '/api/project/file', { folder: 'Demo', path: p, content: 'pwned' });
    expect((await put('../outside/x.txt')).status).toBe(400);
    expect((await put('escape/x.txt')).status).toBe(403);
    expect((await put('leak.txt')).status).toBe(403);
    await expect(fs.readFile(path.join(outside, 'secret.txt'), 'utf8')).resolves.toBe('top secret');
    await expect(fs.stat(path.join(outside, 'x.txt'))).rejects.toThrow();
    expect((await call('GET', '/api/project/files' + q({ folder: 'Demo', dir: 'escape' }))).status).toBe(403);
    expect((await call('GET', '/api/project/files' + q({ folder: 'Demo', dir: '../outside' }))).status).toBe(400);
  });

  it('never serves or writes secrets, .git or secret folders', async () => {
    const get = (p: string) => call('GET', '/api/project/file' + q({ folder: 'Demo', path: p }));
    for (const p of ['.env', '.env.local', 'server.pem', '.ssh/config', 'env-link', '.git/config', 'src/../.env'])
      expect((await get(p)).status, p).toBeOneOf([400, 403]);
    expect((await get('.env')).status).toBe(403);
    expect((await get('.git/config')).status).toBe(403);
    expect((await call('PUT', '/api/project/file', { folder: 'Demo', path: '.env', content: 'x' })).status).toBe(403);
    expect((await call('PUT', '/api/project/file', { folder: 'Demo', path: '.git/hooks/pre-commit', content: 'x' })).status).toBe(403);
    expect((await call('GET', '/api/project/files' + q({ folder: 'Demo', dir: '.ssh' }))).status).toBe(403);
    expect(await fs.readFile(path.join(work, '.env'), 'utf8')).toBe('TOKEN=abc\n');
  });

  it('knows what a secret looks like', () => {
    for (const n of ['.env', '.env.production', 'a.pem', 'K.KEY', 'id_rsa', 'id_rsa.pub', 'x.p12', 'x.pfx', '.npmrc', '.netrc', 'credentials.json', 'secrets.yml', '.ssh', '.aws', '.gnupg'])
      expect(isSecretName(n), n).toBe(true);
    for (const n of ['environment.ts', 'README.md', 'keyboard.ts', 'monkey.txt', 'secret-santa.md']) expect(isSecretName(n), n).toBe(false);
    expect(isSecretPath('a/.aws/config')).toBe(true);
    expect(isSecretPath('a/b/c.ts')).toBe(false);
  });
});

describe('git status mapping', () => {
  it('maps porcelain records', () => {
    const raw = ['## main...origin/main [ahead 1]', ' M a.ts', 'A  b.ts', '?? c.ts', '?? dir/', ' D d.ts', 'R  new.ts', 'old.ts', 'MM e.ts', 'AM f.ts', ''].join('\0');
    const info = parseStatus(raw, '');
    expect(info.branch).toBe('main');
    expect(Object.fromEntries(info.files)).toEqual({ 'a.ts': 'M', 'b.ts': 'A', 'c.ts': 'U', dir: 'U', 'd.ts': 'D', 'new.ts': 'R', 'e.ts': 'M', 'f.ts': 'A' });
    expect(info.changed).toBe(8);
  });
  it('strips the prefix of a sub-folder working directory and marks parents', () => {
    const raw = ['## No commits yet on dev', ' M pkg/src/x.ts', ' M other/y.ts', ''].join('\0');
    const info = parseStatus(raw, 'pkg/');
    expect(info.branch).toBe('dev');
    expect([...info.files.keys()]).toEqual(['src/x.ts']);
    expect(info.dirty.has('src')).toBe(true);
  });
  it('returns null for a folder that is no repository', async () => {
    const dir = path.join(tmp, 'plain');
    await fs.mkdir(dir);
    await call('POST', '/api/vault/create', { folder: '', kind: 'folder', name: 'Plain' });
    await call('PUT', '/api/projects', { folder: 'Plain', workdir: dir });
    await fs.writeFile(path.join(dir, 'a.txt'), 'x');
    expect((await call('GET', '/api/project/git' + q({ folder: 'Plain' }))).body).toBeNull();
    const list = await call<ProjectFileEntry[]>('GET', '/api/project/files' + q({ folder: 'Plain' }));
    expect(list.body.map((e) => [e.name, e.git])).toEqual([['a.txt', undefined]]);
  });
});

describe('touchedBy', () => {
  it('remembers chats that changed a file for three hours', async () => {
    clearTouched();
    const now = Date.now();
    recordTouched(work, 'Demo/Agent.chat', [{ id: '1', kind: 'edit', label: 'x', detail: path.join(work, 'src', 'app.ts'), at: now }], now);
    recordTouched(work, 'Demo/Other.chat', [{ id: '2', kind: 'create', label: 'x', detail: 'src/app.ts', at: now }], now - 1000);
    recordTouched(work, 'Demo/Agent.chat', [{ id: '3', kind: 'read', label: 'x', detail: 'README.md', at: now }], now);
    recordTouched(work, 'Demo/Agent.chat', [{ id: '4', kind: 'edit', label: 'x', detail: '/etc/passwd', at: now }], now);
    expect(touchedBy(work, 'src/app.ts', false, now)).toEqual(['Demo/Agent.chat', 'Demo/Other.chat']);
    expect(touchedBy(work, 'README.md', false, now)).toEqual([]);
    expect(touchedBy(work, 'src', true, now)).toEqual(['Demo/Agent.chat', 'Demo/Other.chat']);
    expect(touchedBy(work, 'src/app.ts', false, now + 3 * 3600_000 + 5)).toEqual([]);
    const list = (await call<ProjectFileEntry[]>('GET', '/api/project/files' + q({ folder: 'Demo', dir: 'src' }))).body;
    expect(list[0]!.touchedBy).toEqual(['Demo/Agent.chat', 'Demo/Other.chat']);
    const recent = (await call<{ path: string; chats: string[] }[]>('GET', '/api/project/touched' + q({ folder: 'Demo' }))).body;
    expect(recent.map((r) => r.path)).toEqual(['src/app.ts']);
    clearTouched();
  });
});

describe('open in editor', () => {
  it('starts the configured editor, refuses unknown ones, 404 when nothing is found', async () => {
    expect((await call('POST', '/api/project/open', { folder: 'Demo', editor: 'rm' })).status).toBe(400);
    expect((await call('POST', '/api/project/open', { folder: 'Demo', path: '../x' })).status).toBe(400);
    expect((await call('POST', '/api/project/open', { folder: 'Demo', path: '.env' })).status).toBe(403);
    const none = await call('POST', '/api/project/open', { folder: 'Demo', editor: 'zed' });
    if (none.status === 404) expect(none.body.error).toMatch(/Editor/);
    await call('PUT', '/api/settings', { editor: 'true' });
    expect((await call('POST', '/api/project/open', { folder: 'Demo', path: 'README.md' })).status).toBe(200);
    await call('PUT', '/api/settings', { editor: 'gibt-es-nicht-xyz' });
    expect((await call('POST', '/api/project/open', { folder: 'Demo' })).status).toBe(404);
    await call('PUT', '/api/settings', { editor: '' });
  });
});

describe('Windows hardening of the project panel', () => {
  it('opens the editor given as one path with spaces, passing the file path as one argument', async () => {
    const dir = path.join(tmp, 'Program Files', 'Ed itor');
    await fs.mkdir(dir, { recursive: true });
    const out = path.join(tmp, 'editor-args.json');
    const bin = path.join(dir, 'my editor.sh');
    await fs.writeFile(bin, `#!/bin/sh\nnode -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))' "${out}" "$@"\n`, { mode: 0o755 });
    await fs.writeFile(path.join(work, 'a b&c%d^e.md'), 'x');
    await call('PUT', '/api/settings', { editor: bin });
    expect((await call('POST', '/api/project/open', { folder: 'Demo', path: 'a b&c%d^e.md' })).status).toBe(200);
    for (let i = 0; i < 50 && !fsSync.existsSync(out); i++) await new Promise((r) => setTimeout(r, 100));
    expect(JSON.parse(await fs.readFile(out, 'utf8'))).toEqual([path.join(work, 'a b&c%d^e.md')]);
    await call('PUT', '/api/settings', { editor: '' });
  });

  it('saves with a retry when another program briefly holds the file (EPERM)', async () => {
    const real = fs.rename;
    let calls = 0;
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (a, b) => {
      if (calls++ === 0) throw Object.assign(new Error('held'), { code: 'EPERM' });
      return real(a, b);
    });
    const res = await call('PUT', '/api/project/file', { folder: 'Demo', path: 'retry.txt', content: 'neu' });
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(calls).toBe(2);
    expect(await fs.readFile(path.join(work, 'retry.txt'), 'utf8')).toBe('neu');
  });
});
