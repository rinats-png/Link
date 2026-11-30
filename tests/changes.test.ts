import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatFile, TurnChanges, VaultEntry, WorktreeApplyResult } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import type { ChatRuntime } from '../server/agents/runtime';
import type { Provider, TurnInput, TurnSink } from '../server/agents/providers/types';
import { Checkpoints } from '../server/changes/checkpoints';
import { formatReview } from '../server/changes/review';
import type { TurnDiffX, UndoResult } from '../server/changes';
import { tmpDir } from './helpers';

/** A provider that runs a test-supplied script in the working folder. */
type Script = (cwd: string, sink: TurnSink) => Promise<void> | void;
const scripts = new Map<string, Script>();
class ScriptProvider implements Provider {
  readonly id = 'script';
  readonly systemPrompt = true;
  async info() {
    return { id: 'script', name: 'Script', available: true, models: [] };
  }
  run(turn: TurnInput, sink: TurnSink) {
    const fn = scripts.get(turn.text.trim());
    void (async () => {
      try {
        await fn?.(turn.cwd, sink);
        sink.text('ok');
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
const temp: string[] = [];

const g = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' });

async function repo(files: Record<string, string | Buffer>, commit = true): Promise<string> {
  const dir = await tmpDir('tessera-repo-');
  temp.push(dir);
  g(dir, 'init', '-q');
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), content);
  }
  if (commit) {
    g(dir, 'add', '-A');
    g(dir, 'commit', '-qm', 'init');
  }
  return dir;
}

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

async function until<T>(fn: () => Promise<T | undefined | false>, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeitüberschreitung');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const readChat = async (p: string) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8')) as ChatFile;

let n = 0;
/** A chat in a vault folder linked to `workdir` (or unlinked when workdir is null). */
async function chatIn(workdir: string | null, provider = 'script'): Promise<string> {
  const folder = `P${++n}`;
  await fs.mkdir(path.join(root, folder), { recursive: true });
  if (workdir) expect((await call('PUT', '/api/projects', { folder, workdir })).status).toBe(200);
  const { body } = await call<VaultEntry>('POST', '/api/vault/create', { folder, kind: 'chat', name: 'Agent' });
  await call('PATCH', '/api/chats/meta', { path: body.path, provider, permission: 'full' });
  return body.path;
}

/** Sends `script` as one turn and returns the finished assistant message's changes. */
async function turn(chat: string, script: Script) {
  const key = `run-${Math.random().toString(36).slice(2)}`;
  scripts.set(key, script);
  const { body } = await call<{ messageId: string }>('POST', '/api/chats/send', { path: chat, text: key });
  const c = await until(async () => {
    if ((t.ctx.chats as ChatRuntime).isBusy(chat)) return undefined;
    const c = await readChat(chat);
    const m = c.messages.find((x) => x.id === body.messageId);
    return m && m.status !== 'working' && m.status !== 'waiting' ? c : undefined;
  });
  const m = c.messages.find((x) => x.id === body.messageId)!;
  return { messageId: m.id, changes: m.changes, message: m };
}

const read = (dir: string, rel: string) => fs.readFile(path.join(dir, rel), 'utf8');
const exists = (dir: string, rel: string) =>
  fs.lstat(path.join(dir, rel)).then(
    () => true,
    () => false,
  );
const byPath = (c: TurnChanges | undefined) => Object.fromEntries((c?.files ?? []).map((f) => [f.path, f]));

beforeAll(async () => {
  root = await tmpDir('tessera-vault-');
  t = await createTessera({ root, port: 0, watch: false });
  (t.ctx.chats as ChatRuntime).registerProvider(new ScriptProvider());
  base = `http://127.0.0.1:${await t.listen()}`;
});

afterAll(async () => {
  await t.close();
  for (const d of [root, ...temp]) await fs.rm(d, { recursive: true, force: true });
});

describe('Schattenkopien je Zug', () => {
  it('erfasst geändert, neu, gelöscht, umbenannt und binär', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `zeile ${i} mit genug inhalt für die erkennung`).join('\n') + '\n';
    const dir = await repo({ 'a.txt': 'eins\nzwei\ndrei\n', 'weg.txt': 'tschüss\n', 'alt.md': long, 'bild.bin': Buffer.from([0, 1, 2, 3]) });
    const chat = await chatIn(dir);
    const { messageId, changes } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'a.txt'), 'eins\nZWEI\ndrei\nvier\n');
      await fs.writeFile(path.join(cwd, 'neu.ts'), 'export const x = 1;\n');
      await fs.rm(path.join(cwd, 'weg.txt'));
      await fs.rename(path.join(cwd, 'alt.md'), path.join(cwd, 'neu.md'));
      await fs.writeFile(path.join(cwd, 'bild.bin'), Buffer.from([0, 9, 9, 9, 9]));
    });
    expect(changes?.checkpoint).toBeTruthy();
    const f = byPath(changes);
    expect(f['a.txt']).toMatchObject({ status: 'modified', added: 2, removed: 1 });
    expect(f['neu.ts']).toMatchObject({ status: 'added', added: 1, removed: 0 });
    expect(f['weg.txt']).toMatchObject({ status: 'deleted', removed: 1 });
    expect(f['neu.md']).toMatchObject({ status: 'renamed' });
    expect(f['bild.bin']).toMatchObject({ status: 'modified' });
    // biggest first
    const sizes = changes!.files.map((x) => x.added + x.removed);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);

    const { body: diff } = await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}&messageId=${messageId}`);
    expect(diff.exact).toBe(true);
    const p = Object.fromEntries(diff.patches.map((x) => [x.path, x]));
    expect(p['a.txt'].patch).toContain('-zwei');
    expect(p['a.txt'].patch).toContain('+ZWEI');
    expect(p['bild.bin'].binary).toBe(true);
    expect(p['neu.md'].patch).toContain('rename from alt.md');
    // The user's repository stays untouched: nothing staged, no new refs.
    expect(g(dir, 'diff', '--cached', '--name-only')).toBe('');
    expect(g(dir, 'for-each-ref', '--format=%(refname)').trim()).toBe('refs/heads/main');
  });

  it('ein Zug ohne Änderungen bekommt kein changes-Feld', async () => {
    const dir = await repo({ 'a.txt': 'x\n' });
    const chat = await chatIn(dir);
    const { changes } = await turn(chat, () => {});
    expect(changes).toBeUndefined();
  });

  it('Undo stellt wieder her, Redo bringt zurück', async () => {
    const dir = await repo({ 'a.txt': 'alt\n', 'weg.txt': 'bleib\n' });
    const chat = await chatIn(dir);
    const { messageId } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'a.txt'), 'neu\n');
      await fs.mkdir(path.join(cwd, 'sub/tief'), { recursive: true });
      await fs.writeFile(path.join(cwd, 'sub/tief/n.txt'), 'n\n');
      await fs.rm(path.join(cwd, 'weg.txt'));
    });
    const u = await call<UndoResult>('POST', '/api/chats/undo', { path: chat, messageId });
    expect(u.status).toBe(200);
    expect(u.body.undone).toBe(true);
    expect(u.body.kept).toEqual([]);
    expect(await read(dir, 'a.txt')).toBe('alt\n');
    expect(await read(dir, 'weg.txt')).toBe('bleib\n');
    expect(await exists(dir, 'sub/tief/n.txt')).toBe(false);
    expect((await readChat(chat)).messages.find((m) => m.id === messageId)!.changes!.undone).toBe(true);

    const r = await call<UndoResult>('POST', '/api/chats/redo', { path: chat, messageId });
    expect(r.status).toBe(200);
    expect(r.body.undone).toBeUndefined();
    expect(await read(dir, 'a.txt')).toBe('neu\n');
    expect(await read(dir, 'sub/tief/n.txt')).toBe('n\n');
    expect(await exists(dir, 'weg.txt')).toBe(false);
  });

  it('eine ignorierte .env überlebt Undo, auch wenn der Zug .gitignore änderte', async () => {
    const dir = await repo({ '.gitignore': '.env\n*.db\n', 'app.js': 'a\n' });
    await fs.writeFile(path.join(dir, '.env'), 'SECRET=1\n');
    await fs.writeFile(path.join(dir, 'data.db'), 'rows');
    const chat = await chatIn(dir);
    const { messageId, changes } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, '.gitignore'), '# nichts mehr ignoriert\n');
      await fs.writeFile(path.join(cwd, 'app.js'), 'b\n');
    });
    const f = byPath(changes);
    expect(Object.keys(f).sort()).toEqual(['.gitignore', 'app.js']);
    const u = await call<UndoResult>('POST', '/api/chats/undo', { path: chat, messageId });
    expect(u.status).toBe(200);
    expect(await read(dir, '.env')).toBe('SECRET=1\n');
    expect(await read(dir, 'data.db')).toBe('rows');
    expect(await read(dir, '.gitignore')).toBe('.env\n*.db\n');
    await call('POST', '/api/chats/redo', { path: chat, messageId });
    expect(await read(dir, '.env')).toBe('SECRET=1\n');
  });

  it('Undo lässt seitdem veränderte Dateien in Ruhe und nennt sie', async () => {
    const dir = await repo({ 'x.txt': 'x0\n', 'y.txt': 'y0\n' });
    const chat = await chatIn(dir);
    const { messageId } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'x.txt'), 'x1\n');
      await fs.writeFile(path.join(cwd, 'y.txt'), 'y1\n');
      await fs.writeFile(path.join(cwd, 'z.txt'), 'z1\n');
    });
    await fs.writeFile(path.join(dir, 'y.txt'), 'vom nutzer\n');
    await fs.writeFile(path.join(dir, 'z.txt'), 'auch vom nutzer\n');
    const u = await call<UndoResult>('POST', '/api/chats/undo', { path: chat, messageId });
    expect(u.body.kept.sort()).toEqual(['y.txt', 'z.txt']);
    expect(await read(dir, 'x.txt')).toBe('x0\n');
    expect(await read(dir, 'y.txt')).toBe('vom nutzer\n');
    expect(await read(dir, 'z.txt')).toBe('auch vom nutzer\n');
  });

  it('Undo einer einzelnen Datei, dann Redo', async () => {
    const dir = await repo({ 'a.txt': 'a0\n', 'b.txt': 'b0\n' });
    const chat = await chatIn(dir);
    const { messageId } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'a.txt'), 'a1\n');
      await fs.writeFile(path.join(cwd, 'b.txt'), 'b1\n');
    });
    const u = await call<UndoResult>('POST', '/api/chats/undo', { path: chat, messageId, file: 'a.txt' });
    expect(u.status).toBe(200);
    expect(u.body.undone).toBeUndefined();
    expect(u.body.undoneFiles).toEqual(['a.txt']);
    expect(await read(dir, 'a.txt')).toBe('a0\n');
    expect(await read(dir, 'b.txt')).toBe('b1\n');
    // Path escapes and foreign files are refused.
    expect((await call('POST', '/api/chats/undo', { path: chat, messageId, file: '../a.txt' })).status).toBe(400);
    expect((await call('POST', '/api/chats/undo', { path: chat, messageId, file: '/etc/passwd' })).status).toBe(400);
    expect((await call('POST', '/api/chats/undo', { path: chat, messageId, file: 'c.txt' })).status).toBe(400);
    const r = await call<UndoResult>('POST', '/api/chats/redo', { path: chat, messageId });
    expect(r.status).toBe(200);
    expect(await read(dir, 'a.txt')).toBe('a1\n');
    expect(r.body.undoneFiles).toEqual([]);
  });

  it('funktioniert in Ordnern ohne Git', async () => {
    const dir = await tmpDir('tessera-plain-');
    temp.push(dir);
    await fs.writeFile(path.join(dir, 'notiz.txt'), 'vorher\n');
    await fs.mkdir(path.join(dir, 'node_modules/pkg'), { recursive: true });
    const chat = await chatIn(dir);
    const { messageId, changes } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'notiz.txt'), 'nachher\n');
      await fs.writeFile(path.join(cwd, 'node_modules/pkg/index.js'), 'ignoriert');
    });
    expect(Object.keys(byPath(changes))).toEqual(['notiz.txt']);
    await call('POST', '/api/chats/undo', { path: chat, messageId });
    expect(await read(dir, 'notiz.txt')).toBe('vorher\n');
    expect(await read(dir, 'node_modules/pkg/index.js')).toBe('ignoriert');
  });

  it('keine Schattenkopie in der Vault und im Home-Verzeichnis: Liste aus den Schritten', async () => {
    const chat = await chatIn(null, 'demo');
    const key = 'bitte eine datei anlegen';
    const { body } = await call<{ messageId: string }>('POST', '/api/chats/send', { path: chat, text: key });
    const c = await until(async () => {
      const c = await readChat(chat);
      const m = c.messages.find((x) => x.id === body.messageId);
      return m && !['working', 'waiting'].includes(m.status ?? '') && !(t.ctx.chats as ChatRuntime).isBusy(chat) ? c : undefined;
    });
    const m = c.messages.find((x) => x.id === body.messageId)!;
    expect(m.changes?.checkpoint).toBeUndefined();
    expect(m.changes?.files.map((f) => f.path)).toEqual(['demo-notiz.md']);
    const diff = await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}&messageId=${m.id}`);
    expect(diff.body.exact).toBe(false);
    expect((await call('POST', '/api/chats/undo', { path: chat, messageId: m.id })).status).toBe(409);

    const home = await chatIn(os.homedir());
    const before = await fs.readdir(path.join(t.ctx.config.appDir, 'checkpoints')).catch(() => []);
    const r = await turn(home, (cwd, sink) => {
      sink.step({ id: 's1', kind: 'edit', label: 'ändert x', detail: path.join(cwd, 'x.txt'), at: Date.now(), ok: true });
    });
    // Since the silent-failure round the turn also says why it has no shadow copy (changes.skipped).
    expect(r.changes).toEqual({ files: [{ path: 'x.txt', status: 'modified', added: 0, removed: 0 }], skipped: 'Arbeitsordner ist das Home-Verzeichnis' });
    expect(await fs.readdir(path.join(t.ctx.config.appDir, 'checkpoints')).catch(() => [])).toEqual(before);
  });

  it('zwei Züge nacheinander; Chat-weite Sicht; ältere Züge schützen neuere', async () => {
    const dir = await repo({ 'a.txt': '1\n' });
    const chat = await chatIn(dir);
    const one = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'a.txt'), '1\n2\n');
      await fs.writeFile(path.join(cwd, 'b.txt'), 'b\n');
    });
    const two = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'a.txt'), '1\n2\n3\n');
    });
    expect(byPath(one.changes)['a.txt']).toMatchObject({ added: 1, removed: 0 });
    expect(Object.keys(byPath(two.changes))).toEqual(['a.txt']);
    expect(byPath(two.changes)['a.txt']).toMatchObject({ added: 1, removed: 0 });

    const all = await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}`);
    expect(all.body.exact).toBe(true);
    expect(byPath(all.body as unknown as TurnChanges)['a.txt']).toMatchObject({ added: 2, removed: 0 });
    expect(byPath(all.body as unknown as TurnChanges)['b.txt']).toMatchObject({ status: 'added' });

    const u = await call<UndoResult>('POST', '/api/chats/undo', { path: chat, messageId: one.messageId });
    expect(u.body.kept).toEqual(['a.txt']);
    expect(await read(dir, 'a.txt')).toBe('1\n2\n3\n');
    expect(await exists(dir, 'b.txt')).toBe(false);
  });

  it('Zeilenenden bleiben (CRLF), auch mit text=auto in .gitattributes', async () => {
    const crlf = 'eins\r\nzwei\r\ndrei\r\n';
    const dir = await repo({ '.gitattributes': '* text=auto eol=lf\n', 'win.txt': crlf });
    const chat = await chatIn(dir);
    const { messageId, changes } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'win.txt'), 'eins\r\nZWEI\r\ndrei\r\n');
    });
    expect(byPath(changes)['win.txt']).toMatchObject({ added: 1, removed: 1 });
    await call('POST', '/api/chats/undo', { path: chat, messageId });
    expect(await fs.readFile(path.join(dir, 'win.txt'), 'utf8')).toBe(crlf);
    await call('POST', '/api/chats/redo', { path: chat, messageId });
    expect(await fs.readFile(path.join(dir, 'win.txt'), 'utf8')).toBe('eins\r\nZWEI\r\ndrei\r\n');
  });

  it('lässt Dateien über 50 MB aus', async () => {
    const dir = await repo({ 'k.txt': 'k\n' });
    const chat = await chatIn(dir);
    const { changes } = await turn(chat, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'k.txt'), 'k2\n');
      const fh = await fs.open(path.join(cwd, 'riesig.bin'), 'w');
      await fh.truncate(51 * 1024 * 1024);
      await fh.close();
    });
    expect(Object.keys(byPath(changes))).toEqual(['k.txt']);
  });

  it('zwei Chats gleichzeitig im selben Ordner werden gekennzeichnet; 409 während der Chat arbeitet', async () => {
    const dir = await repo({ 'a.txt': 'a\n' });
    const c1 = await chatIn(dir);
    const c2 = await chatIn(dir);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const k1 = 'slow-' + Math.random();
    scripts.set(k1, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'eins.txt'), '1\n');
      await gate;
    });
    const s1 = await call<{ messageId: string }>('POST', '/api/chats/send', { path: c1, text: k1 });
    await until(async () => (await exists(dir, 'eins.txt')) || undefined);
    expect((await call('POST', '/api/chats/undo', { path: c1, messageId: s1.body.messageId })).status).toBe(409);
    const second = await turn(c2, async (cwd) => {
      await fs.writeFile(path.join(cwd, 'zwei.txt'), '2\n');
    });
    release();
    const first = await until(async () => {
      if ((t.ctx.chats as ChatRuntime).isBusy(c1)) return undefined;
      return (await readChat(c1)).messages.find((m) => m.id === s1.body.messageId && m.status === 'done');
    });
    const d1 = await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(c1)}&messageId=${first.id}`);
    expect(d1.body.concurrent).toEqual([c2]);
    // c2's own turn started later and overlapped c1 as well.
    const d2 = await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(c2)}&messageId=${second.messageId}`);
    expect(d2.body.concurrent).toEqual([c1]);
  });
});

describe('Review', () => {
  it('baut eine lesbare Nachricht', () => {
    const text = formatReview(
      [
        { file: 'src/b.ts', line: 7, side: 'new', text: 'Name passt nicht', quote: 'const x = `a`;' },
        { file: 'src/a.ts', line: 30, side: 'new', text: 'Hier fehlt die Prüfung\nauf leere Listen', quote: '  return items[0];' },
        { file: 'src/a.ts', line: 12, side: 'old', text: 'Das brauchen wir noch', quote: 'log(x)' },
      ],
      'Sonst gut.',
    );
    expect(text).toBe(
      [
        'Anmerkungen zu deinen Änderungen:',
        '**src/b.ts**\n- Zeile 7: ``const x = `a`;``\n  Name passt nicht',
        '**src/a.ts**\n- Zeile 12 (entfernte Zeile): `log(x)`\n  Das brauchen wir noch\n- Zeile 30: `return items[0];`\n  Hier fehlt die Prüfung\n  auf leere Listen',
        'Außerdem:\nSonst gut.',
        'Bitte arbeite diese Anmerkungen in den genannten Dateien ein. Ändere nur, was dafür nötig ist, und sag danach kurz je Anmerkung, was du gemacht hast.',
      ].join('\n\n'),
    );
  });

  it('sendet die Anmerkungen als eine Nachricht mit via review', async () => {
    const dir = await repo({ 'a.txt': 'a\n' });
    const chat = await chatIn(dir);
    const { messageId } = await turn(chat, async (cwd) => fs.writeFile(path.join(cwd, 'a.txt'), 'b\n'));
    await call('POST', '/api/chats/undo', { path: chat, messageId });
    scripts.set(formatReview([{ file: 'a.txt', line: 1, side: 'new', text: 'lieber c' }]).trim(), () => {});
    const r = await call<{ messageId: string }>('POST', '/api/chats/review', {
      path: chat,
      messageId,
      comments: [{ file: 'a.txt', line: 1, side: 'new', text: 'lieber c' }],
    });
    expect(r.status).toBe(200);
    const c = await until(async () => {
      const c = await readChat(chat);
      return c.messages.some((m) => m.role === 'user' && m.via?.kind === 'review') ? c : undefined;
    });
    const um = c.messages.find((m) => m.role === 'user' && m.via?.kind === 'review')!;
    expect(um.via).toEqual({ kind: 'review', from: 'Review' });
    expect(um.text.startsWith('Anmerkungen zu deinen Änderungen:')).toBe(true);
    expect(um.text).toContain('**a.txt**\n- Zeile 1\n  lieber c');
    expect((await call('POST', '/api/chats/review', { path: chat, messageId, comments: [] })).status).toBe(400);
    expect((await call('POST', '/api/chats/review', { path: chat, messageId, comments: [{ file: 'a', line: -1, text: 'x' }] })).status).toBe(400);
  });
});

describe('Eigene Kopie (Worktree)', () => {
  it('create → arbeitet in der Kopie → apply ohne Konflikt → remove', async () => {
    const dir = await repo({ 'app.js': 'eins\nzwei\ndrei\n', '.gitignore': '.env\n' });
    await fs.writeFile(path.join(dir, '.env'), 'KEY=1\n');
    const chat = await chatIn(dir);
    await turn(chat, () => {}); // a turn before, to see that the conversation starts fresh

    const c = await call<ChatFile>('POST', '/api/chats/worktree', { path: chat, action: 'create' });
    expect(c.status).toBe(200);
    const wt = c.body.worktree!;
    expect(wt.branch).toBe('tessera/agent');
    expect(wt.repo).toBe(dir);
    expect(wt.path.startsWith(path.join(t.ctx.config.appDir, 'worktrees'))).toBe(true);
    expect(c.body.sessionId).toBeUndefined();
    expect(c.body.clearedAt).toBe(c.body.messages.length);
    expect(await read(wt.path, '.env')).toBe('KEY=1\n');
    expect((await call('POST', '/api/chats/worktree', { path: chat, action: 'create' })).status).toBe(409);

    // The agent now works in the copy; the checkpoint covers the copy.
    const { changes } = await turn(chat, async (cwd) => {
      expect(cwd).toBe(wt.path);
      await fs.writeFile(path.join(cwd, 'app.js'), 'eins\nZWEI\ndrei\n');
      await fs.writeFile(path.join(cwd, 'neu.js'), 'neu\n');
    });
    expect(changes?.checkpoint).toBeTruthy();
    expect(await read(dir, 'app.js')).toBe('eins\nzwei\ndrei\n');

    const view = await call<TurnDiffX>('GET', `/api/chats/changes?path=${encodeURIComponent(chat)}`);
    expect(view.body.worktree).toBe(true);
    expect(view.body.files.map((f) => f.path).sort()).toEqual(['app.js', 'neu.js']);

    const a = await call<WorktreeApplyResult>('POST', '/api/chats/worktree', { path: chat, action: 'apply' });
    expect(a.status).toBe(200);
    expect(a.body).toEqual({ applied: ['app.js', 'neu.js'], conflicts: [] });
    expect(await read(dir, 'app.js')).toBe('eins\nZWEI\ndrei\n');
    expect(await read(dir, 'neu.js')).toBe('neu\n');
    expect(g(dir, 'diff', '--cached', '--name-only')).toBe(''); // not staged
    expect(g(dir, 'status', '--porcelain')).toContain(' M app.js');

    // Second apply brings only what changed since.
    const again = await call<WorktreeApplyResult>('POST', '/api/chats/worktree', { path: chat, action: 'apply' });
    expect(again.body).toEqual({ applied: [], conflicts: [] });

    const r = await call<ChatFile & { keptBranch?: string }>('POST', '/api/chats/worktree', { path: chat, action: 'remove' });
    expect(r.status).toBe(200);
    expect(r.body.worktree).toBeUndefined();
    expect(r.body.keptBranch).toBeUndefined();
    expect(await exists(wt.path, '')).toBe(false);
    expect(g(dir, 'branch', '--list', 'tessera/*').trim()).toBe('');
  });

  it('apply mit Konflikt setzt Markierungen und meldet ihn; Zweig mit Commits bleibt', async () => {
    const dir = await repo({ 'f.txt': 'a\nb\nc\n', 'g.txt': 'g\n' });
    const chat = await chatIn(dir);
    const c = await call<ChatFile>('POST', '/api/chats/worktree', { path: chat, action: 'create' });
    const wt = c.body.worktree!;
    await fs.writeFile(path.join(wt.path, 'f.txt'), 'a\nKOPIE\nc\n');
    await fs.writeFile(path.join(wt.path, 'g.txt'), 'g2\n');
    g(wt.path, 'commit', '-qam', 'in der Kopie');
    await fs.writeFile(path.join(dir, 'f.txt'), 'a\nORIGINAL\nc\n');

    const a = await call<WorktreeApplyResult>('POST', '/api/chats/worktree', { path: chat, action: 'apply' });
    expect(a.body.conflicts).toEqual(['f.txt']);
    expect(a.body.applied).toEqual(['g.txt']);
    const merged = await read(dir, 'f.txt');
    expect(merged).toContain('<<<<<<< dein Ordner');
    expect(merged).toContain('ORIGINAL');
    expect(merged).toContain('KOPIE');
    expect(merged).toContain('>>>>>>> eigene Kopie');

    // A new commit that was never brought in keeps the branch alive.
    await fs.writeFile(path.join(wt.path, 'h.txt'), 'h\n');
    g(wt.path, 'add', 'h.txt');
    g(wt.path, 'commit', '-qm', 'noch was');
    const r = await call<ChatFile & { keptBranch?: string }>('POST', '/api/chats/worktree', { path: chat, action: 'remove' });
    expect(r.body.keptBranch).toBe(wt.branch);
    expect(g(dir, 'branch', '--list', wt.branch).trim()).toContain(wt.branch);
  });

  it('verlangt ein Repository mit Commit', async () => {
    const plain = await tmpDir('tessera-nogit-');
    temp.push(plain);
    const chat = await chatIn(plain);
    const r = await call<{ error: string }>('POST', '/api/chats/worktree', { path: chat, action: 'create' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Git-Repository/);
    const empty = await repo({ 'x.txt': 'x' }, false);
    const chat2 = await chatIn(empty);
    const r2 = await call<{ error: string }>('POST', '/api/chats/worktree', { path: chat2, action: 'create' });
    expect(r2.status).toBe(400);
    expect(r2.body.error).toMatch(/Commit/);
  });
});

describe('Aufräumen', () => {
  it('entfernt alte Schattenkopien und hält die Größe ein', async () => {
    const store = await tmpDir('tessera-cp-');
    const dir = await repo({ 'a.txt': 'a\n' });
    temp.push(store);
    const cp = new Checkpoints(store);
    const s = await cp.locate(dir);
    const mk = async (id: string, at: number) => {
      await fs.writeFile(path.join(dir, 'a.txt'), id + '\n'.repeat(3));
      const snap = await cp.snapshot(s);
      if ('skip' in snap) throw new Error(snap.skip);
      await cp.save(s, { id, workdir: s.workdir, chat: 'c.chat', messageId: id, before: snap.tree, after: snap.tree, at, end: at, ignored: [] });
    };
    const now = Date.now();
    await mk('alt', now - 8 * 24 * 3600_000);
    await mk('neu1', now - 3600_000);
    await mk('neu2', now);
    await cp.cleanup(now);
    expect((await cp.metas(s.key)).map((m) => m.id)).toEqual(['neu1', 'neu2']);
    expect(await cp.load(s.key, 'alt')).toBeNull();
    expect(await cp.load(s.key, 'neu1')).not.toBeNull();
    await cp.cleanup(now, { maxAgeMs: 8 * 24 * 3600_000, maxStoreBytes: 1 });
    expect(await cp.metas(s.key)).toEqual([]);

    // A store whose folder is gone disappears entirely.
    await fs.rm(dir, { recursive: true, force: true });
    await cp.cleanup(now);
    expect(await fs.readdir(store)).toEqual([]);
  });
});
