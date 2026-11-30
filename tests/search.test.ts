import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatFile, SearchHit } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import { isSecretName, isSkippedDir, search } from '../server/search';
import { tmpDir, write } from './helpers';

const chatFile = (texts: string[]): string =>
  JSON.stringify({
    version: 1, id: 'c', provider: 'demo', permission: 'edits', createdAt: 0, updatedAt: 0,
    messages: texts.map((text, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', text })),
  } satisfies ChatFile);

describe('full-text search', () => {
  let t: Tessera;
  let root: string;
  let work: string;
  const find = (q: string, limit?: number): Promise<SearchHit[]> => search(t.ctx, q, limit);

  beforeEach(async () => {
    root = await tmpDir();
    work = await tmpDir('tessera-work-');
    t = await createTessera({ root, port: 0, watch: false });
    await write(root, 'Plan/Chat.chat', chatFile([
      'Wir bauen den Wurmloch-Generator',
      'Der Generator läuft', 'noch ein Generator', 'viertes Generator-Ding', 'fünftes Generator-Wort',
    ]));
    await write(root, 'Notiz.md', '# Titel\n\nEin Absatz über Käsekuchen und Rezepte.\nZweite Zeile ohne Treffer.\n');
    await write(root, 'Projekt/leer.md', 'nichts');
    await write(work, 'src/app.ts', 'const a = 1;\n// Quokka lebt hier\nconst b = 2; // Quokka noch einmal\n// Quokka zum dritten\n');
    await t.ctx.projects.set({ folder: 'Projekt', workdir: work });
  });
  afterEach(async () => {
    await t.close();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(work, { recursive: true, force: true });
  });

  it('needs at least two characters', async () => {
    expect(await find('')).toEqual([]);
    expect(await find('a')).toEqual([]);
    expect(await find('  b ')).toEqual([]);
  });

  it('requires all words, ignores case, and orders chats, notes, project files', async () => {
    await write(work, 'README.md', 'Wurmloch und Käsekuchen und Quokka');
    await write(root, 'Alles.md', 'Wurmloch Käsekuchen Quokka');
    await write(root, 'Chat2.chat', chatFile(['Wurmloch Käsekuchen Quokka']));
    const hits = await find('QUOKKA wurmloch KÄSEKUCHEN');
    expect(hits.map((h) => h.kind)).toEqual(['chat', 'note', 'project-file']);
    expect(await find('Wurmloch Käsekuchen Zebra')).toEqual([]);
  });

  it('chats: at most 3 per chat, newest first, with messageId', async () => {
    const hits = await find('Generator');
    expect(hits).toHaveLength(3);
    expect(hits.every((h) => h.kind === 'chat' && h.path === 'Plan/Chat.chat')).toBe(true);
    expect(hits.map((h) => h.messageId)).toEqual(['m4', 'm3', 'm2']);
  });

  it('notes carry the line; snippets are one line of about 60 characters around the match', async () => {
    const hits = await find('käsekuchen');
    expect(hits).toEqual([{ path: 'Notiz.md', kind: 'note', line: 3, snippet: 'Ein Absatz über Käsekuchen und Rezepte.' }]);
    await write(root, 'Lang.md', `${'a '.repeat(100)}Zielwort${' b'.repeat(100)}`);
    const [long] = await find('zielwort');
    expect(long!.snippet.includes('\n')).toBe(false);
    expect(long!.snippet.startsWith('…') && long!.snippet.endsWith('…')).toBe(true);
    expect(long!.snippet.length).toBeLessThan(60 + 60 + 8 + 4);
  });

  it('project files: folder, relative path, line, at most 2 lines per file', async () => {
    const hits = await find('quokka');
    expect(hits).toEqual([
      { path: 'src/app.ts', kind: 'project-file', folder: 'Projekt', line: 2, snippet: '// Quokka lebt hier' },
      { path: 'src/app.ts', kind: 'project-file', folder: 'Projekt', line: 3, snippet: 'const b = 2; // Quokka noch einmal' },
    ]);
  });

  it('respects the limit', async () => {
    expect(await find('generator', 2)).toHaveLength(2);
  });

  it('never searches or names secret files and skipped folders', async () => {
    const MARK = 'Zaunkoenig4711';
    await write(work, '.env', `TOKEN=${MARK}`);
    await write(work, '.env.local', MARK);
    await write(work, 'key.pem', MARK);
    await write(work, 'server.key', MARK);
    await write(work, 'store.p12', MARK);
    await write(work, 'a.pfx', MARK);
    await write(work, 'a.jks', MARK);
    await write(work, 'a.keystore', MARK);
    await write(work, 'a.kdbx', MARK);
    await write(work, 'id_rsa', MARK);
    await write(work, 'id_rsa.pub', MARK);
    await write(work, 'id_ed25519', MARK);
    await write(work, 'credentials.json', MARK);
    await write(work, 'auth.json', MARK);
    await write(work, '.npmrc', MARK);
    await write(work, '.pypirc', MARK);
    await write(work, '.netrc', MARK);
    await write(work, '.pgpass', MARK);
    await write(work, '.htpasswd', MARK);
    await write(work, 'secrets.yml', MARK);
    for (const d of ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.git', 'node_modules', '.next', '.venv', 'venv', 'target', 'dist', 'build', '__pycache__', '.tessera'])
      await write(work, `${d}/x.txt`, MARK);
    await write(root, 'secrets.md', MARK);
    expect(await find(MARK)).toEqual([]);

    await write(work, 'src/ok.ts', `// ${MARK}`);
    const hits = await find(MARK);
    expect(hits.map((h) => h.path)).toEqual(['src/ok.ts']);
    expect(JSON.stringify(hits)).not.toMatch(/\.env|\.pem|id_rsa|credentials|secrets/);
  });

  it('skips big files, binary files and symlinks', async () => {
    await write(work, 'big.txt', `Brockenwort ${'x'.repeat(1024 * 1024 + 10)}`);
    await write(work, 'bin.dat', 'Brockenwort\0binary');
    await write(root, 'outside/geheim.txt', 'Brockenwort');
    await fs.symlink(path.join(root, 'outside'), path.join(work, 'link'));
    await fs.symlink(path.join(root, 'outside', 'geheim.txt'), path.join(work, 'linkfile.txt'));
    expect(await find('brockenwort')).toEqual([]);
  });

  it('is served by the route', async () => {
    const base = `http://127.0.0.1:${await t.listen()}`;
    const hits = (await (await fetch(`${base}/api/search?q=${encodeURIComponent('käsekuchen')}&limit=5`, { headers: { cookie: t.ctx.auth.windowCookie() } })).json()) as SearchHit[];
    expect(hits[0]).toMatchObject({ kind: 'note', path: 'Notiz.md' });
    expect(await (await fetch(`${base}/api/search?q=x`, { headers: { cookie: t.ctx.auth.windowCookie() } })).json()).toEqual([]);
  });

  it('name rules', () => {
    for (const n of ['.env', '.ENV.production', 'a.PEM', 'id_rsa', 'id_rsa.pub', 'credentials', 'credentials.json', 'secrets.toml', '.npmrc'])
      expect(isSecretName(n), n).toBe(true);
    for (const n of ['environment.ts', 'keys.md', 'monkey.ts', 'secret-santa.md', 'index.ts']) expect(isSecretName(n), n).toBe(false);
    expect(isSkippedDir('Node_Modules')).toBe(true);
    expect(isSkippedDir('src')).toBe(false);
  });
});
