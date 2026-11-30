import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatFile, ServerEvent, VaultEntry } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import { QUEUE_OPTIONS_FILE, RESTART_ERROR, type ChatRuntime } from '../server/agents/runtime';
import { commandDecision, isReadOnlyCommand } from '../server/agents/permissions';
import type { Provider, TurnInput, TurnSink } from '../server/agents/providers/types';
import { flowKey } from '../server/flows/engine';
import { appDirOf, tmpDir } from './helpers';

process.env.TESSERA_DEMO_SPEED = '50';

const probeInputs: TurnInput[] = [];

/** Answers at once with "ok". */
class ProbeProvider implements Provider {
  readonly id = 'probe';
  readonly systemPrompt = true;
  async info() {
    return { id: 'probe', name: 'Probe', available: true, models: [] };
  }
  run(turn: TurnInput, sink: TurnSink) {
    probeInputs.push(turn);
    queueMicrotask(() => {
      sink.session('probe-session');
      sink.text('ok');
      sink.done();
    });
    return { stop() {} };
  }
}

/** Runs until stopped. */
class HangProvider implements Provider {
  readonly id = 'hang';
  readonly systemPrompt = true;
  async info() {
    return { id: 'hang', name: 'Hängt', available: true, models: [] };
  }
  run(_turn: TurnInput, sink: TurnSink) {
    sink.text('arbeite …');
    return { stop: () => sink.done() };
  }
}

async function until<T>(fn: () => Promise<T | undefined | false> | T | undefined | false, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeitüberschreitung');
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function server(root: string, watch = false) {
  const t = await createTessera({ root, port: 0, dev: true, watch });
  const base = `http://127.0.0.1:${await t.listen()}`;
  const rt = t.ctx.chats as ChatRuntime;
  rt.registerProvider(new ProbeProvider());
  rt.registerProvider(new HangProvider());
  const bus: { name: string; payload: any }[] = [];
  for (const name of ['chat.started', 'chat.finished', 'vault.changed'] as const) t.ctx.bus.on(name, (payload) => void bus.push({ name, payload }));
  const call = async <T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> => {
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
  };
  return { t, base, rt, bus, call };
}

let s: Awaited<ReturnType<typeof server>>;
let root: string;
let events: ServerEvent[] = [];
let ws: WebSocket;

const readChat = async (p: string, r = root) => JSON.parse(await fs.readFile(path.join(r, p), 'utf8')) as ChatFile;
const lastMsg = (c: ChatFile) => c.messages[c.messages.length - 1];

let n = 0;
async function newChat(over: Record<string, unknown> = {}, srv = s): Promise<string> {
  const { body } = await srv.call<VaultEntry>('POST', '/api/vault/create', { folder: '', kind: 'chat', name: `R2 ${++n}` });
  await srv.call('PATCH', '/api/chats/meta', { path: body.path, provider: 'demo', permission: 'edits', ...over });
  return body.path;
}

async function finished(p: string, count = 1, srv = s, r = root): Promise<ChatFile> {
  return until(async () => {
    if (srv.rt.isBusy(p)) return undefined;
    const c = await readChat(p, r);
    const done = c.messages.filter((m) => m.role === 'assistant' && m.status && !['working', 'waiting'].includes(m.status));
    return done.length >= count ? c : undefined;
  });
}

beforeAll(async () => {
  root = path.join(await tmpDir(), 'Vault');
  s = await server(root);
  ws = new WebSocket(s.base.replace('http', 'ws') + '/ws', { headers: { cookie: s.t.ctx.auth.windowCookie() } });
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
});

afterAll(async () => {
  ws.close();
  await s.t.close();
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

beforeEach(() => {
  process.env.TESSERA_DEMO_SPEED = '50';
});

describe('queue: tag, queueId, stop, dequeue', () => {
  it('carries tag and queueId into chat.started and chat.finished', async () => {
    const p = await newChat();
    const a = await s.rt.send(p, 'eins', { tag: 'A' });
    const b = await s.rt.send(p, 'zwei', { tag: 'B' });
    expect('messageId' in a && 'queued' in b).toBe(true);
    const queueId = (b as { id: string }).id;
    await finished(p, 2);
    const mine = (name: string) => s.bus.filter((e) => e.name === name && e.payload.path === p).map((e) => e.payload);
    const [s1, s2] = mine('chat.started');
    const [f1, f2] = mine('chat.finished');
    expect(s1).toMatchObject({ tag: 'A' });
    expect(s1.queueId).toBeUndefined();
    expect(s2).toMatchObject({ tag: 'B', queueId });
    expect(f1).toMatchObject({ tag: 'A', status: 'done', messageId: (a as { messageId: string }).messageId });
    expect(f2).toMatchObject({ tag: 'B', queueId, status: 'done', messageId: s2.messageId });
  });

  it('stop ends only the running turn; the next queued message starts', async () => {
    const p = await newChat({ provider: 'hang' });
    await s.rt.send(p, 'hängt');
    await s.rt.send(p, 'danach', { tag: 'weiter' });
    await s.call('PATCH', '/api/chats/meta', { path: p, provider: 'demo' });
    await s.rt.stop(p);
    const chat = await finished(p, 2);
    expect(chat.messages.map((m) => m.status ?? m.text)).toEqual(['hängt', 'stopped', 'danach', 'done']);
    expect(s.bus.find((e) => e.name === 'chat.started' && e.payload.tag === 'weiter')).toBeTruthy();
  });

  it('dequeue removes matching queued messages and reports how many', async () => {
    const p = await newChat({ provider: 'hang' });
    await s.rt.send(p, 'hängt');
    await s.rt.send(p, 'x1', { tag: 'x', via: { kind: 'flow', from: 'F' } });
    await s.rt.send(p, 'y', { tag: 'y' });
    await s.rt.send(p, 'x2', { tag: 'x' });
    await s.rt.send(p, 'ohne');
    const seen: unknown[] = [];
    const removed = await s.rt.dequeue(p, (item) => {
      seen.push(item);
      return item.tag === 'x';
    });
    expect(removed).toBe(2);
    expect(seen[0]).toEqual({ id: expect.any(String), text: 'x1', tag: 'x', via: { kind: 'flow', from: 'F' } });
    expect(seen[3]).toEqual({ id: expect.any(String), text: 'ohne' });
    expect((await s.rt.read(p)).queue!.map((q) => q.text)).toEqual(['y', 'ohne']);
    expect(await s.rt.dequeue(p, () => false)).toBe(0);
    await s.rt.stop(p, { clearQueue: true });
    await finished(p);
  });

  it('stop with clearQueue drops the queue as well', async () => {
    const p = await newChat({ provider: 'hang' });
    await s.rt.send(p, 'hängt');
    await s.rt.send(p, 'a');
    await s.rt.send(p, 'b');
    await s.rt.stop(p, { clearQueue: true });
    const chat = await finished(p);
    await new Promise((r) => setTimeout(r, 100));
    const again = await readChat(p);
    expect(again.messages).toHaveLength(2);
    expect(chat.queue).toEqual([]);
    expect(s.rt.isBusy(p)).toBe(false);
  });
});

describe('events, context hook, decisions', () => {
  it('chat.finished carries the error text', async () => {
    const p = await newChat();
    await s.rt.send(p, 'provoziere einen fehler', { tag: 'f' });
    await finished(p);
    const fin = s.bus.find((e) => e.name === 'chat.finished' && e.payload.path === p)!;
    expect(fin.payload).toMatchObject({ status: 'error', tag: 'f', error: expect.stringContaining('Demo-Fehler') });
    const ok = await newChat();
    await s.rt.send(ok, 'hallo');
    await finished(ok);
    expect(s.bus.find((e) => e.name === 'chat.finished' && e.payload.path === ok)!.payload.error).toBeUndefined();
  });

  it('context hooks precede every turn, also typed messages, and never show in the chat', async () => {
    const p = await newChat({ provider: 'probe' });
    const infos: string[] = [];
    s.t.ctx.chats.onTurn({ context: (info) => (info.path === p ? (infos.push(info.prompt), 'ROLLE: Prüfer') : undefined) });
    s.t.ctx.chats.onTurn({
      context: async (info) => {
        if (info.path === p) throw new Error('kaputt');
      },
    });
    probeInputs.length = 0;
    expect((await s.call('POST', '/api/chats/send', { path: p, text: 'getippt' })).status).toBe(200);
    await finished(p);
    await s.rt.send(p, 'mit Kontext', { hiddenContext: 'VERSTECKT' });
    const chat = await finished(p, 2);
    expect(infos).toEqual(['getippt', 'mit Kontext']);
    const [first, second] = probeInputs.filter((i) => i.chatPath === p);
    expect(first.prompt).toMatch(/^<kontext>\nROLLE: Prüfer\n<\/kontext>\n\ngetippt$/);
    expect(second.prompt).toContain('ROLLE: Prüfer');
    expect(second.prompt).toContain('VERSTECKT');
    expect(second.prompt.indexOf('ROLLE')).toBeLessThan(second.prompt.indexOf('VERSTECKT'));
    expect(JSON.stringify(chat)).not.toContain('ROLLE');
    expect(JSON.stringify(chat)).not.toContain('VERSTECKT');
  });

  it('flow chats get brief and role from the engine once, also for typed messages', async () => {
    await fs.mkdir(path.join(root, 'Fl'), { recursive: true });
    const { body } = await s.call<VaultEntry>('POST', '/api/vault/create', { folder: 'Fl', kind: 'chat', name: 'A' });
    const a = body.path;
    await s.call('PATCH', '/api/chats/meta', { path: a, provider: 'probe' });
    const canvas = {
      nodes: [
        { id: 'g', type: 'group', label: 'Mini', x: 0, y: 0, width: 400, height: 200, flow: { brief: 'AUFTRAG-XYZ', jobs: { a: 'ROLLE-ABC' } } },
        { id: 'a', type: 'file', file: a, x: 20, y: 20, width: 200, height: 100 },
      ],
      edges: [],
    };
    // Saved from the window: a flow the user made (one written into the file by an agent would add nothing to a prompt).
    await s.call('PUT', '/api/vault/file', { path: 'Fl/Board.canvas', content: JSON.stringify(canvas) });
    probeInputs.length = 0;
    await s.call('POST', '/api/chats/send', { path: a, text: 'selbst getippt' });
    await finished(a);
    expect((await s.call('POST', '/api/flows/start', { canvas: 'Fl/Board.canvas', groupId: 'g', text: 'vom Flow' })).status).toBe(200);
    await finished(a, 2);
    const [typed, sent] = probeInputs.filter((i) => i.chatPath === a);
    for (const input of [typed, sent]) {
      expect(input.prompt.split('AUFTRAG-XYZ')).toHaveLength(2);
      expect(input.prompt).toContain('ROLLE-ABC');
    }
    expect(sent.prompt.endsWith('vom Flow')).toBe(true);
  });

  it('records decisions as steps in the running message', async () => {
    const p = await newChat({ permission: 'ask' });
    const decide = async (text: string, answer: object) => {
      await s.rt.send(p, text);
      const req = await until(async () => (await s.rt.read(p)).pending?.[0]);
      await s.call('POST', '/api/chats/answer', { path: p, requestId: req.id, answer });
      const chat = await finished(p, (await readChat(p)).messages.filter((m) => m.role === 'user').length);
      return lastMsg(chat).steps!.filter((x) => x.kind === 'other');
    };
    events = [];
    expect(await decide('befehl bitte', { kind: 'permission', decision: 'allow' })).toEqual([expect.objectContaining({ label: 'Erlaubt: npm test', ok: true, endedAt: expect.any(Number) })]);
    expect(events.some((e) => e.type === 'chat.step' && e.path === p && e.step.label === 'Erlaubt: npm test')).toBe(true);
    expect(await decide('befehl bitte', { kind: 'permission', decision: 'always' })).toEqual([expect.objectContaining({ label: 'Immer erlaubt: npm test' })]);
    const denied = await decide('befehl bitte', { kind: 'permission', decision: 'deny', note: 'nicht jetzt' });
    expect(denied).toEqual([expect.objectContaining({ label: 'Abgelehnt: npm test', detail: 'nicht jetzt', ok: false })]);
    const file = await decide('datei', { kind: 'permission', decision: 'allow' });
    expect(file[0].label).toBe('Erlaubt: Datei anlegen demo-notiz.md');
    const q = await decide('eine frage', { kind: 'question', answers: [['Verspielt']] });
    expect(q).toEqual([expect.objectContaining({ label: 'Beantwortet: Welche Variante soll ich nehmen? → Verspielt' })]);
  });
});

describe('readonly and the read-only command list', () => {
  const allowed = [
    'ls',
    'ls -la src',
    'cat package.json',
    'head -n 20 README.md',
    'tail -f log.txt',
    'wc -l *.ts',
    'grep -rn TODO src',
    'rg -n "foo bar" server',
    'find . -name "*.md"',
    'git log --oneline -5',
    'git diff --cached HEAD~1',
    'git show HEAD:package.json',
    'grep -rn x src | head -5',
    'cat a.txt | wc -l',
    'cat "mein text.txt"',
    "grep -n 'a && b; c | d' x.ts",
    "grep -n '^import$' src/a.ts",
    'rg "foo\\.bar" server',
    "find . -name '*.ts' -not -path './node_modules/*'",
    'head -n 3 docs/*.md',
    'git log --oneline --stat -3',
    'git diff --cached --stat HEAD~2 -- src',
    'ls | sort -r | uniq -c',
    'echo "exit=$?"',
  ];
  const refused = [
    'printf hallo > hallo.txt',
    'echo x >> a.txt',
    'cat a > b',
    'ls; rm -rf build',
    'ls && touch x',
    'ls || touch x',
    'cat `which node`',
    'cat $(echo a)',
    'ls &',
    'cat a.txt | tee b.txt',
    'grep x a | sh',
    'find . -delete',
    'find . -name x -exec rm {} ;',
    'find . -execdir rm {} +',
    'find . -fprint out.txt',
    'git push origin main',
    'git checkout -- .',
    'git -c core.pager=x log',
    'git diff --output=x.patch',
    'rg --pre ./run.sh x',
    'rm -rf build',
    'npm test',
    'touch x',
    'mkdir y',
    'sed -i s/a/b/ f',
    'X=1 ls',
    'ls\nrm x',
    'cat < /etc/passwd',
    '',
    // F1: what the shell makes of quotes, backslashes, braces and patterns
    'find . "-delete"',
    "find . -name x '-delete'",
    'find . -de\\lete',
    'find . -maxdepth 0 "-exec" touch m \\;',
    "find . -maxdepth 0 '-exec' touch m ';'",
    'rg "--pre" ./run.sh x',
    "rg '--pre=./run.sh' x",
    'git diff "--output=x.patch"',
    'git show --ext-d HEAD',
    'git log --textc -p',
    'git status --help',
    'ls | sort "-o" out.txt',
    'ls | sort "--output=out.txt"',
    'ls | sort --compress-program=./x.sh',
    'cat {a,b}',
    "find . $'-delete'",
    '$X status',
    'find . -name *',
    'rg x *',
  ];
  it.each(allowed)('allows %j', (cmd) => {
    expect(isReadOnlyCommand(cmd)).toBe(true);
    expect(commandDecision('readonly', cmd)).toBe('allow');
    expect(commandDecision('edits', cmd)).toBe('allow');
  });
  it.each(refused)('refuses %j', (cmd) => {
    expect(isReadOnlyCommand(cmd)).toBe(false);
    expect(commandDecision('readonly', cmd)).toBe('deny');
    expect(commandDecision('edits', cmd)).toBe('ask');
    expect(commandDecision('ask', cmd)).toBe('ask');
    expect(commandDecision('full', cmd)).toBe('allow');
  });

  it('demo: readonly refuses a redirecting command without asking, edits asks, reads pass', async () => {
    const ro = await newChat({ permission: 'readonly' });
    await s.rt.send(ro, 'shell: printf hallo > hallo.txt');
    let chat = await finished(ro);
    expect(chat.pending ?? []).toEqual([]);
    expect(lastMsg(chat).steps!.find((x) => x.kind === 'run')).toMatchObject({ label: 'führt printf hallo > hallo.txt aus', ok: false });
    await s.rt.send(ro, 'shell: git log --oneline -3');
    chat = await finished(ro, 2);
    expect(lastMsg(chat).steps!.find((x) => x.kind === 'run')).toMatchObject({ ok: true });

    const ed = await newChat({ permission: 'edits' });
    await s.rt.send(ed, 'shell: printf hallo > hallo.txt');
    const req = await until(async () => (await s.rt.read(ed)).pending?.[0]);
    expect(req).toMatchObject({ kind: 'permission', tool: 'Bash', detail: 'printf hallo > hallo.txt' });
    await s.call('POST', '/api/chats/answer', { path: ed, requestId: req.id, answer: { kind: 'permission', decision: 'deny' } });
    chat = await finished(ed);
    expect(lastMsg(chat).steps!.map((x) => x.label)).toContain('Abgelehnt: printf hallo > hallo.txt');
    await s.rt.send(ed, 'shell: ls -la');
    chat = await finished(ed, 2);
    expect(chat.pending ?? []).toEqual([]);
    expect(lastMsg(chat).steps!.find((x) => x.kind === 'run')).toMatchObject({ ok: true });
  });
});

describe('restart, shutdown and the watcher on the bus', () => {
  it('queued options survive a restart; close() stops turns like a restart would', async () => {
    const r = path.join(await tmpDir(), 'Vault');
    const s1 = await server(r);
    let s2: Awaited<ReturnType<typeof server>> | undefined;
    try {
      const p = await newChat({ provider: 'hang' }, s1);
      await s1.rt.send(p, 'hängt');
      const q = await s1.rt.send(p, 'aus der Warteschlange', {
        via: { kind: 'flow', from: 'Planer' },
        hiddenContext: 'GEHEIMER-KONTEXT',
        tag: 'turn-7',
        model: 'probe-modell',
        attachments: [{ path: 'Notiz.md', name: 'Notiz.md', kind: 'file', vault: true }],
      });
      const queueId = (q as { id: string }).id;
      const stored = JSON.parse(await fs.readFile(path.join(appDirOf(r), QUEUE_OPTIONS_FILE), 'utf8'));
      expect(stored[queueId]).toMatchObject({ path: p, opts: { tag: 'turn-7' } });

      const order: string[] = [];
      s1.t.ctx.onClose(async () => {
        order.push(`eins:${s1.rt.isBusy(p)}`);
      });
      s1.t.ctx.onClose(() => void order.push('zwei'));
      await s1.t.close();
      expect(order).toEqual(['eins:false', 'zwei']);
      const cut = await readChat(p, r);
      expect(cut.messages[1]).toMatchObject({ status: 'stopped', error: RESTART_ERROR });
      expect(cut.queue!.map((x) => x.id)).toEqual([queueId]);
      const fin = s1.bus.find((e) => e.name === 'chat.finished' && e.payload.path === p)!;
      expect(fin.payload).toMatchObject({ status: 'stopped', error: RESTART_ERROR });
      expect(await s1.rt.send(p, 'zu spät').catch((e) => e.status)).toBe(503);

      // The restarted server: the queued message keeps its options.
      s2 = await server(r);
      await s2.call('PATCH', '/api/chats/meta', { path: p, provider: 'probe' });
      probeInputs.length = 0;
      await s2.rt.send(p, 'weiter');
      const chat = await finished(p, 3, s2, r);
      const users = chat.messages.filter((m) => m.role === 'user');
      expect(users.at(-1)).toMatchObject({ text: 'aus der Warteschlange', via: { kind: 'flow', from: 'Planer' }, attachments: [{ path: 'Notiz.md' }] });
      const input = probeInputs.find((i) => i.text === 'aus der Warteschlange')!;
      expect(input.prompt).toContain('GEHEIMER-KONTEXT');
      expect(input.model).toBe('probe-modell');
      expect(s2.bus.find((e) => e.name === 'chat.started' && e.payload.tag === 'turn-7')!.payload.queueId).toBe(queueId);
      await until(async () => !(await fs.stat(path.join(appDirOf(r), QUEUE_OPTIONS_FILE)).catch(() => null)));
    } finally {
      await s2?.t.close();
      await fs.rm(path.dirname(r), { recursive: true, force: true });
    }
  });

  it('the watcher puts vault.changed on the bus; a changed canvas reloads schedules', async () => {
    const r = path.join(await tmpDir(), 'Vault');
    const w = await server(r, true);
    try {
      await new Promise((res) => setTimeout(res, 300));
      await fs.writeFile(path.join(r, 'Neu.md'), 'hallo');
      const ev = await until(() => w.bus.find((e) => e.name === 'vault.changed' && e.payload.paths.includes('Neu.md')));
      expect(ev.payload.paths).toEqual(['Neu.md']);

      const canvas = {
        nodes: [{ id: 'g', type: 'group', label: 'Plan', x: 0, y: 0, width: 300, height: 200, flow: { schedule: { every: 'day', at: '08:00' } } }],
        edges: [],
      };
      // A canvas that appears on disk (an agent, a sync tool) brings no schedule with it …
      await fs.writeFile(path.join(r, 'Plan.canvas'), JSON.stringify(canvas));
      const state = path.join(appDirOf(r), 'flows', flowKey('Plan.canvas', 'g') + '.json');
      await until(() => w.bus.find((e) => e.name === 'vault.changed' && e.payload.paths.includes('Plan.canvas')));
      await until(async () => (await w.call<any>('GET', '/api/health')).body.notices.some((n: any) => n.text.includes('außerhalb der App')));
      expect(await fs.readFile(state, 'utf8').catch(() => null)).toBeNull();
      // … the same canvas saved in the window does, and the watcher's event makes the engine read it at once.
      canvas.nodes[0]!.label = 'Plan 2';
      (canvas.nodes as any[]).push({ id: 'g2', type: 'group', label: 'Neu', x: 400, y: 0, width: 300, height: 200, flow: { schedule: { every: 'day', at: '09:00' } } });
      await w.call('PUT', '/api/vault/file', { path: 'Plan.canvas', content: JSON.stringify(canvas) });
      const state2 = path.join(appDirOf(r), 'flows', flowKey('Plan.canvas', 'g2') + '.json');
      const st = await until(async () => JSON.parse((await fs.readFile(state2, 'utf8').catch(() => 'null')) as string));
      expect(st.schedule).toMatchObject({ key: expect.any(String), lastCheck: expect.any(Number) });
      expect(await fs.readFile(state, 'utf8').catch(() => null)).toBeNull();
    } finally {
      await w.t.close();
      await fs.rm(path.dirname(r), { recursive: true, force: true });
    }
  });
});
