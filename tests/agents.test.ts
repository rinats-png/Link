import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ActivityItem, ChatFile, ServerEvent, VaultEntry } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import { RESTART_ERROR, SLOT_WAIT_LABEL, type ChatRuntime } from '../server/agents/runtime';
import type { Provider, TurnInput } from '../server/agents/providers/types';
import { tmpDir } from './helpers';

process.env.TESSERA_DEMO_SPEED = '50';

let t: Tessera;
let base: string;
let root: string;
let events: ServerEvent[] = [];
let ws: WebSocket;
const bus: { name: string; payload: any }[] = [];
const probeInputs: TurnInput[] = [];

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

async function until<T>(fn: () => Promise<T | undefined | false> | T | undefined | false, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeitüberschreitung');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const readChat = async (p: string) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8')) as ChatFile;
const lastMsg = (c: ChatFile) => c.messages[c.messages.length - 1];

let n = 0;
async function newChat(over: Record<string, unknown> = {}, folder = ''): Promise<string> {
  const { body } = await call<VaultEntry>('POST', '/api/vault/create', { folder, kind: 'chat', name: `Test ${++n}` });
  await call('PATCH', '/api/chats/meta', { path: body.path, provider: 'demo', permission: 'edits', ...over });
  return body.path;
}

async function finished(p: string, count = 1): Promise<ChatFile> {
  return until(async () => {
    if ((t.ctx.chats as ChatRuntime).isBusy(p)) return undefined;
    const c = await readChat(p);
    const done = c.messages.filter((m) => m.role === 'assistant' && m.status && !['working', 'waiting'].includes(m.status));
    return done.length >= count ? c : undefined;
  });
}

class ProbeProvider implements Provider {
  readonly id = 'probe';
  readonly systemPrompt = true;
  async info() {
    return { id: 'probe', name: 'Probe', available: true, models: [] };
  }
  run(turn: TurnInput, sink: Parameters<Provider['run']>[1]) {
    probeInputs.push(turn);
    queueMicrotask(() => {
      sink.session('probe-session');
      sink.text('ok');
      sink.done();
    });
    return { stop() {} };
  }
}

beforeAll(async () => {
  root = path.join(await tmpDir(), 'Vault');
  t = await createTessera({ root, port: 0, dev: true, watch: false });
  base = `http://127.0.0.1:${await t.listen()}`;
  (t.ctx.chats as ChatRuntime).registerProvider(new ProbeProvider());
  t.ctx.bus.on('chat.started', (payload) => void bus.push({ name: 'chat.started', payload }));
  t.ctx.bus.on('chat.finished', (payload) => void bus.push({ name: 'chat.finished', payload }));
  ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { cookie: t.ctx.auth.windowCookie() } });
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
});

afterAll(async () => {
  ws.close();
  await t.close();
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

beforeEach(() => {
  process.env.TESSERA_DEMO_SPEED = '50';
});

describe('agent runtime (demo provider)', () => {
  it('lists providers', async () => {
    const { body } = await call<{ id: string; available: boolean }[]>('GET', '/api/providers');
    expect(body.map((p) => p.id)).toEqual(expect.arrayContaining(['claude', 'codex', 'demo']));
    expect(body.find((p) => p.id === 'demo')!.available).toBe(true);
  });

  it('streams a turn in order and writes the file', async () => {
    const p = await newChat();
    events = [];
    const res = await call('POST', '/api/chats/send', { path: p, text: 'Hallo, sieh dich um' });
    expect(res.status).toBe(200);
    const messageId = res.body.messageId as string;
    const chat = await finished(p);
    await until(() => events.some((e) => e.type === 'chat.status' && e.status === 'done'));

    const mine = events.filter((e) => 'path' in e && e.path === p).map((e) => e.type);
    const first = (type: string) => mine.indexOf(type as ServerEvent['type']);
    expect(first('chat.updated')).toBe(0);
    expect(first('chat.status')).toBeLessThan(first('chat.step'));
    expect(first('chat.step')).toBeLessThan(first('chat.step.update'));
    expect(first('chat.step.update')).toBeLessThan(first('chat.delta'));
    const statuses = events.filter((e) => e.type === 'chat.status' && e.path === p).map((e) => (e as { status: string }).status);
    expect(statuses).toEqual(['working', 'done']);
    const deltas = events.filter((e) => e.type === 'chat.delta' && e.path === p).map((e) => (e as { text: string }).text).join('');

    const m = lastMsg(chat);
    expect(m).toMatchObject({ id: messageId, role: 'assistant', status: 'done' });
    expect(m.text).toBe(deltas);
    expect(m.text).toContain('Demo-Agent');
    expect(m.steps!.length).toBeGreaterThanOrEqual(2);
    expect(m.steps!.every((s) => s.endedAt)).toBe(true);
    expect(m.usage).toMatchObject({ model: 'demo-schnell' });
    expect(m.usage!.costUsd).toBeGreaterThan(0);
    expect(chat.messages[chat.messages.length - 2]).toMatchObject({ role: 'user', text: 'Hallo, sieh dich um' });
    expect(chat.sessionId).toMatch(/^demo-/);

    const started = bus.find((b) => b.name === 'chat.started' && b.payload.path === p)!;
    const fin = bus.find((b) => b.name === 'chat.finished' && b.payload.path === p)!;
    expect(bus.indexOf(started)).toBeLessThan(bus.indexOf(fin));
    expect(fin.payload).toMatchObject({ messageId, status: 'done', text: m.text, workdir: root });
    expect(fin.payload.usage.model).toBe('demo-schnell');

    const act = await call<ActivityItem[]>('GET', '/api/activity');
    expect(act.body.find((a) => a.path === p)).toMatchObject({ status: 'done', line: expect.stringContaining('Demo-Agent') });
    await until(() => events.some((e) => e.type === 'activity'));
  });

  it('queues messages while working and sends them afterwards', async () => {
    const p = await newChat();
    const a = await call('POST', '/api/chats/send', { path: p, text: 'eins' });
    const b = await call('POST', '/api/chats/send', { path: p, text: 'zwei' });
    const c = await call('POST', '/api/chats/send', { path: p, text: 'drei' });
    expect(a.status).toBe(200);
    expect(b).toMatchObject({ status: 409, body: { queued: true } });
    expect(c.status).toBe(409);
    // remove "drei" from the queue
    expect((await call('POST', '/api/chats/queue/remove', { path: p, id: c.body.id })).status).toBe(200);
    const chat = await finished(p, 2);
    expect(chat.messages.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['eins', 'zwei']);
    expect(chat.queue ?? []).toEqual([]);
    expect(lastMsg(chat).text).toContain('Weiter im selben Gespräch');
  });

  it('stops a turn and keeps the partial answer; the queue goes on', async () => {
    process.env.TESSERA_DEMO_SPEED = '1';
    const p = await newChat();
    await call('POST', '/api/chats/send', { path: p, text: 'Erzähl etwas' });
    await call('POST', '/api/chats/send', { path: p, text: 'später' });
    await until(async () => (await t.ctx.chats.read(p)).messages.at(-1)!.text.length > 5);
    expect((await call('POST', '/api/chats/stop', { path: p })).status).toBe(200);
    process.env.TESSERA_DEMO_SPEED = '50';
    const chat = await finished(p, 2);
    const m = chat.messages[1];
    expect(m.status).toBe('stopped');
    expect(m.text.length).toBeGreaterThan(5);
    expect(m.text).not.toContain('Alles in Ordnung');
    expect(m.error).toBeUndefined();
    expect(chat.messages.filter((x) => x.role === 'user').map((x) => x.text)).toEqual(['Erzähl etwas', 'später']);
    expect(lastMsg(chat).status).toBe('done');
    expect(chat.queue ?? []).toEqual([]);
  });

  it('asks for permission: allow writes the file, deny does not', async () => {
    await fs.mkdir(path.join(root, 'Erlaubt'));
    await fs.mkdir(path.join(root, 'Verboten'));
    for (const [folder, decision] of [['Erlaubt', 'allow'], ['Verboten', 'deny']] as const) {
      const p = await newChat({ permission: 'ask' }, folder);
      await call('POST', '/api/chats/send', { path: p, text: 'Leg eine datei an' });
      const waiting = await until(async () => {
        const c = await t.ctx.chats.read(p);
        return lastMsg(c).status === 'waiting' && c.pending?.length ? c : undefined;
      });
      const req = waiting.pending![0];
      expect(req).toMatchObject({ kind: 'permission', tool: 'Write' });
      const act = await call<ActivityItem[]>('GET', '/api/activity');
      expect(act.body.find((a) => a.path === p)).toMatchObject({ status: 'waiting', request: { id: req.id } });
      expect((await call('POST', '/api/chats/answer', { path: p, requestId: 'falsch', answer: { kind: 'permission', decision } })).status).toBe(404);
      expect((await call('POST', '/api/chats/answer', { path: p, requestId: req.id, answer: { kind: 'permission', decision } })).status).toBe(200);
      const chat = await finished(p);
      expect(chat.pending ?? []).toEqual([]);
      const exists = await fs.stat(path.join(root, folder, 'demo-notiz.md')).then(() => true, () => false);
      expect(exists).toBe(decision === 'allow');
      const step = lastMsg(chat).steps!.find((s) => s.label === 'legt demo-notiz.md an')!;
      expect(step.ok).toBe(decision === 'allow');
    }
  });

  it('readonly never writes and edits mode asks before commands only', async () => {
    const ro = await newChat({ permission: 'readonly' }, 'Erlaubt');
    await fs.rm(path.join(root, 'Erlaubt', 'demo-notiz.md'), { force: true });
    await call('POST', '/api/chats/send', { path: ro, text: 'datei bitte' });
    await finished(ro);
    expect(await fs.stat(path.join(root, 'Erlaubt', 'demo-notiz.md')).then(() => true, () => false)).toBe(false);

    const ed = await newChat({ permission: 'edits' });
    await call('POST', '/api/chats/send', { path: ed, text: 'datei und befehl' });
    const w = await until(async () => (await t.ctx.chats.read(ed)).pending?.[0]);
    expect(w).toMatchObject({ kind: 'permission', tool: 'Bash' });
    await call('POST', '/api/chats/answer', { path: ed, requestId: w.id, answer: { kind: 'permission', decision: 'allow' } });
    const chat = await finished(ed);
    expect(lastMsg(chat).steps!.map((s) => s.label)).toEqual(expect.arrayContaining(['führt npm test aus', 'legt demo-notiz.md an']));
  });

  it('answers a question of the agent', async () => {
    const p = await newChat();
    await call('POST', '/api/chats/send', { path: p, text: 'Ich habe eine frage an dich' });
    const req = await until(async () => (await t.ctx.chats.read(p)).pending?.[0]);
    expect(req.kind).toBe('question');
    expect((await call('POST', '/api/chats/answer', { path: p, requestId: req.id, answer: { kind: 'permission', decision: 'allow' } })).status).toBe(400);
    await call('POST', '/api/chats/answer', { path: p, requestId: req.id, answer: { kind: 'question', answers: [['Verspielt']] } });
    const chat = await finished(p);
    expect(lastMsg(chat).text).toContain('„Verspielt“');
  });

  it('ends with an error status on failure', async () => {
    const p = await newChat();
    events = [];
    await call('POST', '/api/chats/send', { path: p, text: 'provoziere einen fehler' });
    const chat = await finished(p);
    expect(lastMsg(chat)).toMatchObject({ status: 'error', error: expect.stringContaining('Demo-Fehler') });
    expect(events.find((e) => e.type === 'chat.status' && e.path === p && e.status === 'error')).toMatchObject({ error: expect.stringContaining('Demo-Fehler') });
  });

  it('broadcasts to several chats', async () => {
    const a = await newChat();
    const b = await newChat();
    const busy = await newChat();
    await call('POST', '/api/chats/send', { path: busy, text: 'beschäftigt' });
    const res = await call('POST', '/api/chats/broadcast', { paths: [a, b, busy], text: 'An alle' });
    expect(res.body).toEqual({ sent: [a, b], queued: [busy] });
    const ca = await finished(a);
    expect(ca.messages[ca.messages.length - 2]).toMatchObject({ text: 'An alle', via: { kind: 'broadcast' } });
    await finished(b);
    await finished(busy, 2);
  });

  it('clears the conversation', async () => {
    const p = await newChat();
    await call('POST', '/api/chats/send', { path: p, text: 'eins' });
    await finished(p);
    const { body } = await call<ChatFile>('POST', '/api/chats/clear', { path: p });
    expect(body.clearedAt).toBe(2);
    expect(body.sessionId).toBeUndefined();
    await call('POST', '/api/chats/send', { path: p, text: 'neu' });
    const chat = await finished(p, 2);
    expect(lastMsg(chat).text).toContain('Hallo, ich bin der Demo-Agent');
  });

  it('branches a chat and gives the first turn the history', async () => {
    const p = await newChat({ instructions: 'Du bist der Prüfer.' });
    await call('POST', '/api/chats/send', { path: p, text: 'erster Punkt' });
    await finished(p);
    await call('POST', '/api/chats/send', { path: p, text: 'zweiter Punkt' });
    const chat = await finished(p, 2);
    const cut = chat.messages[1].id;
    const { body } = await call<{ path: string }>('POST', '/api/chats/branch', { path: p, messageId: cut });
    expect(body.path).toBe(p.replace('.chat', ' · Zweig.chat'));
    const branch = await readChat(body.path);
    expect(branch.messages.map((m) => m.text)).toEqual(chat.messages.slice(0, 2).map((m) => m.text));
    expect(branch.sessionId).toBeUndefined();
    expect(branch.instructions).toBe('Du bist der Prüfer.');

    await call('PATCH', '/api/chats/meta', { path: body.path, provider: 'probe' });
    probeInputs.length = 0;
    await call('POST', '/api/chats/send', { path: body.path, text: 'weiter im Zweig' });
    await finished(body.path, 2);
    const input = probeInputs[0];
    expect(input.prompt).toContain('Bisheriger Verlauf');
    expect(input.prompt).toContain('Nutzer: erster Punkt');
    expect(input.prompt).not.toContain('zweiter Punkt');
    expect(input.prompt.endsWith('weiter im Zweig')).toBe(true);
    expect(input.systemAppend).toContain('Du bist der Prüfer.');
    expect(input.systemAppend).toContain('tessera-ctl');
    expect(input.env.TESSERA_URL).toBe(base);
  });

  it('switching provider drops the session and carries the history once', async () => {
    const p = await newChat();
    await call('POST', '/api/chats/send', { path: p, text: 'Merk dir: Blau' });
    await finished(p);
    const { body } = await call<ChatFile>('PATCH', '/api/chats/meta', { path: p, provider: 'probe', icon: '🧪', effort: 'high' });
    expect(body).toMatchObject({ provider: 'probe', icon: '🧪', effort: 'high' });
    expect(body.sessionId).toBeUndefined();
    probeInputs.length = 0;
    await call('POST', '/api/chats/send', { path: p, text: 'Welche Farbe?' });
    await finished(p, 2);
    await call('POST', '/api/chats/send', { path: p, text: 'Und jetzt?' });
    await finished(p, 3);
    expect(probeInputs[0].prompt).toContain('Nutzer: Merk dir: Blau');
    expect(probeInputs[0].effort).toBe('high');
    expect(probeInputs[1].sessionId).toBe('probe-session');
    expect(probeInputs[1].prompt).toBe('Und jetzt?');
    expect((await call('PATCH', '/api/chats/meta', { path: p, provider: 'gibtsnicht' })).status).toBe(400);
    expect((await call('PATCH', '/api/chats/meta', { path: p, permission: 'alles' })).status).toBe(400);
  });

  it('routes model "auto" per message', async () => {
    const p = await newChat({ model: 'auto' });
    await call('POST', '/api/chats/send', { path: p, text: 'Was ist ein Canvas?' });
    let chat = await finished(p);
    expect(lastMsg(chat).steps![0].label).toBe('Modell: haiku · automatisch gewählt');
    expect(lastMsg(chat).usage!.model).toBe('haiku');
    await call('POST', '/api/chats/send', { path: p, text: 'Plane die Architektur und den Umbau des gesamten Projekts, dann Fehlersuche.' });
    chat = await finished(p, 2);
    expect(lastMsg(chat).steps![0].label).toBe('Modell: opus · automatisch gewählt');
  });

  it('runs onTurn hooks and survives failing ones', async () => {
    const seen: string[] = [];
    t.ctx.chats.onTurn({
      before: async () => {
        throw new Error('kaputt');
      },
    });
    t.ctx.chats.onTurn({
      before: async (info) => void seen.push(`before:${info.prompt}:${info.workdir === root}`),
      after: async (info) => {
        seen.push(`after:${info.status}`);
        return { changes: { files: [{ path: 'a.txt', status: 'added', added: 1, removed: 0 }] } };
      },
    });
    const p = await newChat();
    await call('POST', '/api/chats/send', { path: p, text: 'Haken' });
    const chat = await finished(p);
    expect(seen).toEqual(['before:Haken:true', 'after:done']);
    expect(lastMsg(chat)).toMatchObject({ status: 'done', changes: { files: [{ path: 'a.txt' }] } });
  });

  it('limits concurrent agents', async () => {
    await call('PUT', '/api/settings', { maxConcurrentAgents: 1 });
    try {
      const a = await newChat();
      const b = await newChat();
      await call('POST', '/api/chats/send', { path: a, text: 'lang bitte' });
      await call('POST', '/api/chats/send', { path: b, text: 'kurz' });
      const waiting = await until(async () => lastMsg(await t.ctx.chats.read(b)).steps?.find((s) => s.label === SLOT_WAIT_LABEL));
      expect(waiting.endedAt).toBeUndefined();
      const ca = await finished(a);
      const cb = await finished(b);
      expect(lastMsg(cb).status).toBe('done');
      expect(lastMsg(cb).steps!.find((s) => s.label === SLOT_WAIT_LABEL)!.endedAt).toBeGreaterThanOrEqual(lastMsg(ca).endedAt! - 5);
    } finally {
      await call('PUT', '/api/settings', { maxConcurrentAgents: 0 });
    }
  });

  it('demo card: writes the html and places it next to the chat', async () => {
    await fs.mkdir(path.join(root, 'Karten'));
    const p = await newChat({}, 'Karten');
    await fs.writeFile(
      path.join(root, 'Karten/Board.canvas'),
      JSON.stringify({ nodes: [{ id: 'c', type: 'file', file: p, x: 0, y: 0, width: 400, height: 500 }], edges: [] }),
    );
    await call('POST', '/api/chats/send', { path: p, text: 'Bau mir eine karte' });
    await finished(p);
    const html = await fs.readFile(path.join(root, 'Karten/Zähler.html'), 'utf8');
    expect(html).toContain('tessera.data.get');
    const canvas = JSON.parse(await fs.readFile(path.join(root, 'Karten/Board.canvas'), 'utf8'));
    expect(canvas.nodes[1]).toMatchObject({ file: 'Karten/Zähler.html', x: 440, y: 0 });
  });

  it('repairs turns interrupted by a restart and rebuilds activity from the files', async () => {
    const stale: ChatFile = {
      version: 1,
      id: 'x',
      provider: 'demo',
      permission: 'edits',
      pending: [{ id: 'r', kind: 'permission', tool: 'Bash', summary: 'x', at: 1 }],
      messages: [
        { id: 'u', role: 'user', text: 'hi' },
        { id: 'a', role: 'assistant', text: 'halb', status: 'working', startedAt: 1, steps: [{ id: 's', kind: 'read', label: 'liest a', at: 1 }] },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    await fs.writeFile(path.join(root, 'Abgebrochen.chat'), JSON.stringify(stale));
    const chat = await t.ctx.chats.read('Abgebrochen.chat');
    expect(lastMsg(chat)).toMatchObject({ status: 'stopped', error: RESTART_ERROR, text: 'halb' });
    expect(lastMsg(chat).steps![0].endedAt).toBeDefined();
    expect(chat.pending).toEqual([]);
    expect((await readChat('Abgebrochen.chat')).messages[1].status).toBe('stopped');

    // A second instance on the same vault without the activity index rebuilds it from the chat files.
    await fs.rm(path.join(t.ctx.config.appDir, 'activity.json'), { force: true });
    const t2 = await createTessera({ root, port: 0, dev: true, watch: false });
    const base2 = `http://127.0.0.1:${await t2.listen()}`;
    try {
      const items = (await (await fetch(base2 + '/api/activity', { headers: { cookie: t2.ctx.auth.windowCookie() } })).json()) as ActivityItem[];
      expect(items.length).toBeGreaterThan(5);
      expect(items.length).toBeLessThanOrEqual(20);
      expect(items.every((i) => !['working', 'waiting'].includes(i.status))).toBe(true);
      expect(items[0].since).toBeGreaterThanOrEqual(items[items.length - 1].since);
    } finally {
      await t2.close();
    }
  });

  it('rejects bad input', async () => {
    expect((await call('POST', '/api/chats/send', { path: 'Willkommen.md', text: 'x' })).status).toBe(400);
    expect((await call('POST', '/api/chats/send', { path: '../x.chat', text: 'x' })).status).toBe(400);
    expect((await call('POST', '/api/chats/send', { path: 'fehlt.chat', text: 'x' })).status).toBe(404);
    const p = await newChat();
    expect((await call('POST', '/api/chats/send', { path: p, text: '   ' })).status).toBe(400);
    expect((await call('POST', '/api/chats/branch', { path: p, messageId: 'nix' })).status).toBe(404);
  });
});
