import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CanvasEdge, CanvasFile, CanvasNode, ChatFile, FlowConfig, FlowLogEntry, ServerEvent, VaultEntry, WaitingFlow } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import type { ChatRuntime } from '../server/agents/runtime';
import type { Provider, TurnInput, TurnSink } from '../server/agents/providers/types';
import { cardDataFile } from '../server/cards';
import { flowEngineOf } from '../server/flows';
import { verdictOf, splitDone } from '../server/flows/model';
import type { WaitingItem } from '../server/flows/engine';
import { tmpDir } from './helpers';

process.env.TESSERA_DEMO_SPEED = '50';

// ───────────── scripted provider ─────────────

type Reply = string | { error: string } | { hang: true } | { text: string; delay: number };
const scripts = new Map<string, (turn: TurnInput, n: number) => Reply>();
const counts = new Map<string, number>();
const inputs: TurnInput[] = [];

class ScriptProvider implements Provider {
  readonly id = 'script';
  readonly systemPrompt = true;
  async info() {
    return { id: 'script', name: 'Skript', available: true, models: [] };
  }
  run(turn: TurnInput, sink: TurnSink) {
    inputs.push(turn);
    const n = (counts.get(turn.chatPath) ?? 0) + 1;
    counts.set(turn.chatPath, n);
    const fn = scripts.get(turn.chatPath);
    const reply: Reply = fn ? fn(turn, n) : `Antwort ${n} von ${path.basename(turn.chatPath, '.chat')}`;
    let timer: NodeJS.Timeout | undefined;
    const handle = { stop: () => (clearTimeout(timer), sink.done()) };
    if (typeof reply === 'object' && 'hang' in reply) return handle;
    const delay = typeof reply === 'object' && 'delay' in reply ? reply.delay : 5;
    timer = setTimeout(() => {
      sink.session(turn.sessionId ?? `s-${Math.random().toString(36).slice(2)}`);
      if (typeof reply === 'object' && 'error' in reply) return sink.error(reply.error);
      sink.text(typeof reply === 'string' ? reply : reply.text);
      sink.usage({ inputTokens: 10, outputTokens: 5, costUsd: 0.01 });
      sink.done();
    }, delay);
    return handle;
  }
}

// ───────────── server and helpers ─────────────

let t: Tessera;
let base: string;
let root: string;
let events: ServerEvent[] = [];
let ws: WebSocket;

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
const readText = (p: string) => fs.readFile(path.join(root, p), 'utf8');
const userMsgs = async (p: string) => (await readChat(p)).messages.filter((m) => m.role === 'user');

let folderN = 0;
async function folder(): Promise<string> {
  const name = `F${++folderN}`;
  await fs.mkdir(path.join(root, name), { recursive: true });
  return name;
}

async function chat(dir: string, name: string): Promise<string> {
  const { body } = await call<VaultEntry>('POST', '/api/vault/create', { folder: dir, kind: 'chat', name });
  await call('PATCH', '/api/chats/meta', { path: body.path, provider: 'script', permission: 'edits' });
  return body.path;
}

async function note(dir: string, name: string): Promise<string> {
  const { body } = await call<VaultEntry>('POST', '/api/vault/create', { folder: dir, kind: 'note', name });
  return body.path;
}

/** Nodes in a row inside one frame `g`; returns the canvas path. */
async function board(dir: string, files: Record<string, string>, edges: Partial<CanvasEdge>[], flow: FlowConfig = {}, outside: Record<string, string> = {}): Promise<string> {
  const nodes: CanvasNode[] = [];
  let x = 20;
  for (const [id, file] of Object.entries(files)) {
    nodes.push({ id, type: 'file', file, x, y: 20, width: 200, height: 100 });
    x += 240;
  }
  const width = x;
  for (const [id, file] of Object.entries(outside)) {
    nodes.push({ id, type: 'file', file, x: x + 400, y: 600, width: 200, height: 100 });
    x += 240;
  }
  nodes.unshift({ id: 'g', type: 'group', label: 'Testflow', x: 0, y: 0, width, height: 200, flow });
  const canvas: CanvasFile = { nodes, edges: edges.map((e, i) => ({ id: e.id ?? `e${i}`, ...e }) as CanvasEdge) };
  const p = `${dir}/Board.canvas`;
  // Like the user drawing it in the window: written through the vault, which takes the flow as confirmed.
  await t.ctx.vault.writeFile(p, JSON.stringify(canvas, null, 2));
  return p;
}

const start = (canvas: string, text = '', extra: Record<string, unknown> = {}) => call('POST', '/api/flows/start', { canvas, groupId: 'g', text, ...extra });
const state = async (canvas: string) => (await call('GET', `/api/flows/state?canvas=${encodeURIComponent(canvas)}&groupId=g`)).body;
const waiting = async (canvas: string) => (await call<WaitingItem[]>('GET', `/api/flows/waiting?canvas=${encodeURIComponent(canvas)}&groupId=g`)).body;
const flowLog = async (canvas: string) => (await call<FlowLogEntry[]>('GET', `/api/flows/log?canvas=${encodeURIComponent(canvas)}&groupId=g`)).body;
const decide = (canvas: string, itemId: string, decision: string, text?: string) => call('POST', '/api/flows/decide', { canvas, groupId: 'g', itemId, decision, text });

/** Waits until the run rests (nothing working) in one of the given states. */
const settled = (canvas: string, states = ['done', 'waiting']) =>
  until(async () => {
    const s = await state(canvas);
    return !s.running && states.includes(s.state) ? s : undefined;
  });

beforeAll(async () => {
  root = path.join(await tmpDir(), 'Vault');
  t = await createTessera({ root, port: 0, dev: true, watch: false });
  base = `http://127.0.0.1:${await t.listen()}`;
  (t.ctx.chats as ChatRuntime).registerProvider(new ScriptProvider());
  ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { cookie: t.ctx.auth.windowCookie() } });
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
});

afterAll(async () => {
  ws.close();
  await t.close();
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

// ───────────── tests ─────────────

describe('flow model', () => {
  it('reads the verdict from the last line', () => {
    expect(verdictOf('Bericht\n\nFAIL')).toBe('fail');
    expect(verdictOf('ok\n**Pass**')).toBe('pass');
    expect(verdictOf('x\nUrteil: FAIL.')).toBe('fail');
    expect(verdictOf('x\n- **Verdict:** PASS\n\n')).toBe('pass');
    expect(verdictOf('PASS (3 Tests scheitern)')).not.toBe('pass');
    expect(verdictOf('FAIL in Zeile 3\nalles gut')).toBe('alles gut');
    expect(splitDone('fertig\n[flow done]\n')).toEqual({ done: true, text: 'fertig' });
    expect(splitDone('[flow done] kommt später').done).toBe(false);
  });
});

describe('flow engine', () => {
  it('reports "idle" before the first run, as the contract says', async () => {
    const d = await folder();
    const c = await board(d, { a: await chat(d, 'A') }, []);
    expect(await state(c)).toEqual({ state: 'idle', paused: false, running: false });
  });

  it('finds start chats and carries answers to a chat, a note and a card', async () => {
    const d = await folder();
    const a = await chat(d, 'A');
    const b = await chat(d, 'B');
    const n = await note(d, 'Notiz');
    const card = `${d}/Karte.html`;
    await fs.writeFile(path.join(root, card), '<p>Karte</p>');
    const c = await board(d, { a, b, n, k: card }, [
      { fromNode: 'a', toNode: 'b' },
      { fromNode: 'b', toNode: 'n' },
      { fromNode: 'b', toNode: 'k' },
    ], { brief: 'Kurz und knapp.', jobs: { b: 'Fasse zusammen.' } });
    events = [];
    const res = await start(c);
    expect(res.status).toBe(200);
    const runId = res.body.runId;
    await settled(c, ['done']);

    // a is the only start chat and begins with its job
    expect((await userMsgs(a)).map((m) => m.text)).toEqual(['Beginne mit deinem Auftrag.']);
    const toB = await userMsgs(b);
    expect(toB).toHaveLength(1);
    expect(toB[0].text).toBe('Antwort 1 von A');
    expect(toB[0].via).toEqual({ kind: 'flow', from: 'A' });

    const promptB = inputs.find((i) => i.chatPath === b)!.prompt;
    expect(promptB).toContain('Kurz und knapp.');
    expect(promptB).toContain('Fasse zusammen.');
    expect(promptB).toContain('Deine Antwort geht weiter an: Notiz, Karte.');
    expect(inputs.find((i) => i.chatPath === b)!.sessionId).toBeUndefined();

    const noteText = await readText(n);
    expect(noteText).toMatch(/\*\*B\*\* · \d\d\.\d\d\.\d{4} \d\d:\d\d\n\nAntwort 1 von B\n$/);
    const data = JSON.parse(await fs.readFile(cardDataFile(t.ctx.config.vaultDir, card), 'utf8')).data;
    expect(data.inbox).toEqual([expect.objectContaining({ from: 'B', text: 'Antwort 1 von B', runId })]);
    expect(events.some((e) => e.type === 'vault.changed' && e.paths.includes(card))).toBe(true);

    const hops = events.filter((e) => e.type === 'flow.hop').map((e) => (e as any).edgeId);
    expect(hops).toEqual(expect.arrayContaining(['e0', 'e1', 'e2']));
    const states = events.filter((e) => e.type === 'flow.state').map((e) => (e as any).state);
    expect(states[0]).toBe('running');
    expect(states.at(-1)).toBe('done');

    const log = await flowLog(c);
    expect(log[0].kind).toBe('done');
    expect(log.map((l) => l.text)).toEqual(expect.arrayContaining(['A → B', 'B → Notiz', 'B → Karte', 'Start → A']));
    expect(log.find((l) => l.text === 'A → B')!.costUsd).toBe(0.01);
  });

  it('routes by the last word and asks when none fits', async () => {
    const d = await folder();
    const p = await chat(d, 'Prüfer');
    const ok = await note(d, 'Gut');
    const bad = await note(d, 'Schlecht');
    const c = await board(d, { p, ok, bad }, [
      { fromNode: 'p', toNode: 'ok', when: 'PASS' },
      { fromNode: 'p', toNode: 'bad', when: 'FAIL' },
    ]);
    const replies = ['Alles prima\n**Pass**', 'Mängel gefunden\nUrteil: FAIL.', 'PASS (3 Tests scheitern)'];
    scripts.set(p, (_t, n) => replies[n - 1]);
    await start(c, 'prüfe');
    await settled(c, ['done']);
    expect(await readText(ok)).toContain('Alles prima');
    expect(await readText(bad)).toBe('');
    expect(inputs.filter((i) => i.chatPath === p).at(-1)!.prompt).toContain('nur eines dieser Wörter enthält: PASS, FAIL');

    await start(c, 'nochmal');
    await settled(c, ['done']);
    expect(await readText(bad)).toContain('Mängel gefunden');

    await start(c, 'und nochmal');
    await settled(c, ['waiting']);
    const [item] = await waiting(c);
    expect(item.kind).toBe('no-route');
    expect(item.options).toEqual(['PASS', 'FAIL']);
    expect((await decide(c, item.id, 'keep', 'vielleicht')).status).toBe(400);
    expect((await decide(c, item.id, 'keep', 'pass')).status).toBe(200);
    await settled(c, ['done']);
    expect(await readText(ok)).toContain('PASS (3 Tests scheitern)');
  });

  it('gives one-free work to the first free chat and distributes task lines', async () => {
    const d = await folder();
    const w1 = await chat(d, 'W1');
    const w2 = await chat(d, 'W2');
    scripts.set(w1, (turn) => ({ text: `erledigt: ${turn.text}`, delay: 120 }));
    scripts.set(w2, (turn) => ({ text: `erledigt: ${turn.text}`, delay: 120 }));
    const c = await board(d, { w1, w2 }, [], { oneTaskPerLine: true });
    await start(c, 'eins\nzwei\ndrei\n');
    await settled(c, ['done']);
    const got = [...(await userMsgs(w1)), ...(await userMsgs(w2))].map((m) => m.text).sort();
    expect(got).toEqual(['drei', 'eins', 'zwei']);
    expect((await userMsgs(w1)).map((m) => m.text)[0]).toBe('eins');
    expect((await userMsgs(w2)).map((m) => m.text)[0]).toBe('zwei');
    const chats = [await readChat(w1), await readChat(w2)];
    expect(chats.every((ch) => !ch.queue?.length)).toBe(true);

    // one-free edge: the busy chat is passed over
    const d2 = await folder();
    const s = await chat(d2, 'S');
    const x1 = await chat(d2, 'X1');
    const x2 = await chat(d2, 'X2');
    scripts.set(x1, () => ({ text: 'x1 fertig', delay: 400 }));
    const c2 = await board(d2, { s, x1, x2 }, [
      { fromNode: 's', toNode: 'x1', mode: 'one-free' },
      { fromNode: 's', toNode: 'x2', mode: 'one-free' },
    ]);
    await call('POST', '/api/chats/send', { path: x1, text: 'beschäftige dich' });
    await start(c2, 'los');
    await until(async () => (await userMsgs(x2)).length === 1);
    expect((await userMsgs(x1)).length).toBe(1);
    await settled(c2, ['done']);
  });

  it('waits for all, and offers what is there when one fails', async () => {
    const d = await folder();
    const a1 = await chat(d, 'A1');
    const a2 = await chat(d, 'A2');
    const a3 = await chat(d, 'A3');
    const w = await chat(d, 'Schreiber');
    const c = await board(d, { a1, a2, a3, w }, ['a1', 'a2', 'a3'].map((id) => ({ fromNode: id, toNode: 'w', mode: 'wait-all' as const })));
    scripts.set(a2, () => ({ text: 'Zwei sagt ja', delay: 60 }));
    await start(c, 'Frage');
    await settled(c, ['done']);
    const msgs = await userMsgs(w);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].text).toContain('## A1');
    expect(msgs[0].text).toContain('## A2\n\nZwei sagt ja');
    expect(msgs[0].text).toContain('## A3');

    scripts.set(a3, () => ({ error: 'kaputt' }));
    await start(c, 'Frage 2');
    await settled(c, ['waiting']);
    const items = await waiting(c);
    expect(items.map((i) => i.kind).sort()).toEqual(['failed', 'incomplete']);
    expect(items.find((i) => i.kind === 'failed')!.text).toBe('A3: Fehler – kaputt');
    const inc = items.find((i) => i.kind === 'incomplete')!;
    expect(inc.text).toBe('Schreiber hat 2 von 3');
    await decide(c, inc.id, 'keep');
    await until(async () => (await userMsgs(w)).length === 2);
    expect((await userMsgs(w))[1].text).toContain('(Keine Antwort von: A3)');
    const failed = (await waiting(c)).find((i) => i.kind === 'failed')!;
    await decide(c, failed.id, 'drop');
    await settled(c, ['done']);
    expect(await waiting(c)).toEqual([]);
    scripts.delete(a3);
  });

  it('lists what waits in any flow of the vault, named by its frame', async () => {
    const d = await folder();
    const a = await chat(d, 'Autor');
    const n = await note(d, 'Abgenommen');
    const c = await board(d, { a, n }, [{ fromNode: 'a', toNode: 'n', mode: 'ask-first' }]);
    const mine = async () => (await call<WaitingFlow[]>('GET', '/api/flows/waiting/all')).body.filter((f) => f.canvas === c);
    expect(await mine()).toEqual([]);
    await start(c, 'Schreib was');
    await settled(c, ['waiting']);
    expect(await mine()).toEqual([{ canvas: c, groupId: 'g', name: 'Testflow', items: await waiting(c) }]);
    // A frame that is no flow any more has nothing to show under "Braucht dich".
    const doc = JSON.parse(await readText(c)) as CanvasFile;
    for (const node of doc.nodes) if (node.type === 'group') delete node.flow;
    await t.ctx.vault.writeFile(c, JSON.stringify(doc));
    expect(await mine()).toEqual([]);
  });

  it('holds ask-first answers: send back, keep, drop', async () => {
    const d = await folder();
    const a = await chat(d, 'Autor');
    const n = await note(d, 'Abgenommen');
    const c = await board(d, { a, n }, [{ fromNode: 'a', toNode: 'n', mode: 'ask-first' }]);
    await start(c, 'Schreib was');
    await settled(c, ['waiting']);
    let [item] = await waiting(c);
    expect(item).toMatchObject({ kind: 'ask-first', text: 'Antwort von Autor wartet auf dich', preview: 'Antwort 1 von Autor', edgeId: 'e0' });
    expect((await decide(c, item.id, 'sendback')).status).toBe(400);
    await decide(c, item.id, 'sendback', 'Bitte kürzer');
    await settled(c, ['waiting']);
    expect((await userMsgs(a)).at(-1)!.text).toBe('Bitte kürzer');
    [item] = await waiting(c);
    expect(item.preview).toBe('Antwort 2 von Autor');
    await decide(c, item.id, 'keep');
    await settled(c, ['done']);
    expect(await readText(n)).toContain('Antwort 2 von Autor');
    expect(await readText(n)).not.toContain('Antwort 1 von Autor');

    await start(c, 'Noch einer');
    await settled(c, ['waiting']);
    [item] = await waiting(c);
    await decide(c, item.id, 'drop');
    await settled(c, ['done']);
    expect(await readText(n)).not.toContain('Antwort 3 von Autor');
    const kinds = (await flowLog(c)).map((l) => l.kind);
    expect(kinds).toEqual(expect.arrayContaining(['held', 'sentback', 'kept', 'dropped']));
  });

  it('stops a loop after its tries and keeps going on request', async () => {
    const d = await folder();
    const b = await chat(d, 'Bauer');
    const p = await chat(d, 'Prüfer');
    const c = await board(d, { b, p }, [
      { fromNode: 'b', toNode: 'p' },
      { fromNode: 'p', toNode: 'b', when: 'FAIL', tries: 2 },
    ]);
    scripts.set(p, () => 'Fehler gefunden\nFAIL');
    await start(c, 'bau');
    await settled(c, ['waiting']);
    expect(await userMsgs(b)).toHaveLength(3);
    let [item] = await waiting(c);
    expect(item).toMatchObject({ kind: 'limit', text: '2 Runden zwischen Bauer und Prüfer' });
    // The judged side of a review loop never ends it itself; the reviewer decides.
    expect(inputs.filter((i) => i.chatPath === b).at(-1)!.prompt).not.toContain('[flow done]');
    expect(inputs.filter((i) => i.chatPath === b).at(-1)!.prompt).toContain('Der Wechsel endet, wenn er deine Arbeit abnimmt');
    expect(inputs.filter((i) => i.chatPath === p).at(-1)!.prompt).toContain('[flow done]');
    await decide(c, item.id, 'keep');
    await settled(c, ['waiting']);
    expect(await userMsgs(b)).toHaveLength(5);
    [item] = await waiting(c);
    expect(item.text).toBe('4 Runden zwischen Bauer und Prüfer');
    await decide(c, item.id, 'drop');
    await settled(c, ['done']);
    expect(await userMsgs(b)).toHaveLength(5);
    // fresh only at the first step of a run
    const turnsB = inputs.filter((i) => i.chatPath === b);
    expect(turnsB[0].sessionId).toBeUndefined();
    expect(turnsB[1].sessionId).toBeDefined();
  });

  it('respects maxHops', async () => {
    const d = await folder();
    const [a, b, cc, dd] = [await chat(d, 'A'), await chat(d, 'B'), await chat(d, 'C'), await chat(d, 'D')];
    const c = await board(d, { a, b, c: cc, d: dd }, [
      { fromNode: 'a', toNode: 'b' },
      { fromNode: 'b', toNode: 'c' },
      { fromNode: 'c', toNode: 'd' },
    ], { budget: { maxHops: 2 } });
    await start(c);
    await settled(c, ['waiting']);
    expect(await userMsgs(dd)).toHaveLength(0);
    const [item] = await waiting(c);
    expect(item.kind).toBe('limit');
    expect(item.text).toContain('2 Weitergaben');
    await decide(c, item.id, 'keep');
    await settled(c, ['done']);
    expect(await userMsgs(dd)).toHaveLength(1);
  });

  it('ends the run on [flow done]: notes still get it, chats do not', async () => {
    const d = await folder();
    const b = await chat(d, 'Bauer');
    const p = await chat(d, 'Prüfer');
    const n = await note(d, 'Ergebnis');
    const c = await board(d, { b, p, n }, [
      { fromNode: 'b', toNode: 'p' },
      { fromNode: 'p', toNode: 'b' },
      { fromNode: 'p', toNode: 'n' },
    ]);
    scripts.set(p, () => 'Alles erledigt\n[flow done]');
    await start(c, 'los');
    await settled(c, ['done']);
    expect(await userMsgs(b)).toHaveLength(1);
    const noteText = await readText(n);
    expect(noteText).toContain('Alles erledigt');
    expect(noteText).not.toContain('[flow done]');
    expect((await flowLog(c)).some((l) => l.text.includes('[flow done]'))).toBe(true);
  });

  it('pauses handoffs and resumes them', async () => {
    const d = await folder();
    const a = await chat(d, 'A');
    const b = await chat(d, 'B');
    scripts.set(a, () => ({ text: 'später', delay: 150 }));
    const c = await board(d, { a, b }, [{ fromNode: 'a', toNode: 'b' }]);
    await start(c, 'los');
    await call('POST', '/api/flows/pause', { canvas: c, groupId: 'g', paused: true });
    await until(async () => !(t.ctx.chats as ChatRuntime).isBusy(a) && (await readChat(a)).messages.at(-1)!.status === 'done');
    await new Promise((r) => setTimeout(r, 100));
    expect(await userMsgs(b)).toHaveLength(0);
    expect((await state(c)).state).toBe('paused');
    await call('POST', '/api/flows/pause', { canvas: c, groupId: 'g', paused: false });
    await settled(c, ['done']);
    expect((await userMsgs(b))[0].text).toBe('später');
  });

  it('stops what the flow started, refuses a second start and restarts on request', async () => {
    const d = await folder();
    const a = await chat(d, 'A');
    scripts.set(a, () => ({ hang: true }));
    const c = await board(d, { a }, []);
    const first = await start(c, 'los');
    await until(() => (t.ctx.chats as ChatRuntime).isBusy(a));
    const again = await start(c, 'nochmal');
    expect(again.status).toBe(409);
    expect(again.body.running).toBe(true);
    const re = await start(c, 'neu', { restart: true });
    expect(re.status).toBe(200);
    expect(re.body.runId).not.toBe(first.body.runId);
    await until(async () => (await userMsgs(a)).length === 2 && (t.ctx.chats as ChatRuntime).isBusy(a));
    expect((await readChat(a)).messages[1].status).toBe('stopped');
    events = [];
    await call('POST', '/api/flows/stop', { canvas: c, groupId: 'g' });
    await until(() => !(t.ctx.chats as ChatRuntime).isBusy(a));
    await until(async () => (await state(c)).state === 'stopped');
    expect(await waiting(c)).toEqual([]);
    expect(events.some((e) => e.type === 'flow.state' && e.state === 'stopped')).toBe(true);
    expect((await flowLog(c))[0].kind).toBe('stopped');
    scripts.delete(a);
  });

  it('skips a missing target and logs it', async () => {
    const d = await folder();
    const a = await chat(d, 'A');
    const b = await chat(d, 'B');
    const c = await board(d, { a, b }, [{ fromNode: 'a', toNode: 'b' }]);
    await fs.rm(path.join(root, b));
    await start(c);
    await settled(c, ['done']);
    expect((await flowLog(c)).some((l) => l.kind === 'skipped' && l.text.includes('Ziel nicht gefunden'))).toBe(true);
  });

  it('passes on what the user types into a flow chat', async () => {
    const d = await folder();
    const a = await chat(d, 'A');
    const n = await note(d, 'N');
    const c = await board(d, { a, n }, [{ fromNode: 'a', toNode: 'n' }]);
    await call('POST', '/api/chats/send', { path: a, text: 'Frage vom Nutzer' });
    await until(async () => (await readText(n)).includes('Antwort'));
    expect((await flowLog(c)).some((l) => l.kind === 'start' && l.text.includes('Nachricht an A'))).toBe(true);
  });

  it('starts scheduled runs when due, catches up once and skips near or busy times', async () => {
    const engine = flowEngineOf(t.ctx)!;
    const d = await folder();
    const a = await chat(d, 'A');
    const c = await board(d, { a }, [], { schedule: { every: 'day', at: '08:00', text: 'Guten Morgen' } });
    const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();
    try {
      engine.now = () => at(10, 7);
      await engine.tick(); // first sight: anchor only
      expect(await userMsgs(a)).toHaveLength(0);
      engine.now = () => at(10, 8, 0);
      await engine.tick();
      await until(async () => (await userMsgs(a)).length === 1);
      expect((await userMsgs(a))[0].text).toBe('Guten Morgen');
      await settled(c, ['done']);
      engine.now = () => at(10, 8, 1);
      await engine.tick();
      expect(await userMsgs(a)).toHaveLength(1);
      // server was off over the next due time: catch up once …
      engine.now = () => at(12, 6);
      await engine.tick();
      await until(async () => (await userMsgs(a)).length === 2);
      await settled(c, ['done']);
      engine.now = () => at(12, 6, 1);
      await engine.tick();
      expect(await userMsgs(a)).toHaveLength(2);
      // … but not when the next one is near
      engine.now = () => at(14, 7, 55);
      await engine.tick();
      expect(await userMsgs(a)).toHaveLength(2);
      expect((await flowLog(c))[0].text).toContain('der nächste ist nah');
      // busy previous run: left out
      scripts.set(a, () => ({ hang: true }));
      engine.now = () => at(15, 8, 0);
      await engine.tick();
      await until(() => (t.ctx.chats as ChatRuntime).isBusy(a));
      engine.now = () => at(16, 8, 0);
      await engine.tick();
      expect((await flowLog(c))[0].text).toContain('läuft noch');
      await call('POST', '/api/flows/stop', { canvas: c, groupId: 'g' });
      await until(() => !(t.ctx.chats as ChatRuntime).isBusy(a));
    } finally {
      engine.now = () => Date.now();
      scripts.delete(a);
    }
  });

  it('creates every template as a valid, non-overlapping canvas', async () => {
    const { body: tpls } = await call('GET', '/api/flows/templates');
    expect(tpls.map((x: any) => x.id)).toEqual(['ping-pong', 'direction', 'two-drafts', 'bug-hunt', 'council', 'frugal', 'expert-review', 'plan-build-review', 'build-test-loop', 'team', 'pipeline']);
    const pbrTpl = tpls.find((x: any) => x.id === 'plan-build-review');
    expect(pbrTpl.roles).toEqual(['Planer (Claude Code, fable)', 'Bauer (Claude Code, sonnet)', 'Prüfer (Claude Code, opus)', 'Ergebnis (Notiz)']);
    for (const tpl of tpls) expect(tpl.purpose && tpl.steps && tpl.setup.length).toBeTruthy();
    const d = await folder();
    const c = `${d}/Vorlagen.canvas`;
    await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [{ id: 'old', type: 'text', text: 'Hier', x: 0, y: 0, width: 300, height: 200 }], edges: [] }));
    const groups: string[] = [];
    for (const tpl of tpls) {
      const res = await call('POST', '/api/flows/from-template', { canvas: c, templateId: tpl.id, x: 0, y: 0 });
      expect(res.status).toBe(200);
      groups.push(res.body.groupId);
    }
    const canvas = JSON.parse(await readText(c)) as CanvasFile;
    const ids = new Set(canvas.nodes.map((n) => n.id));
    expect(ids.size).toBe(canvas.nodes.length);
    for (const e of canvas.edges) expect(ids.has(e.fromNode) && ids.has(e.toNode)).toBe(true);
    const frames = canvas.nodes.filter((n) => n.type === 'group');
    const tops = [...frames, canvas.nodes.find((n) => n.id === 'old')!];
    const hit = (a: CanvasNode, b: CanvasNode) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    for (let i = 0; i < tops.length; i++) for (let j = i + 1; j < tops.length; j++) expect(hit(tops[i], tops[j])).toBe(false);
    for (const g of frames) {
      const inside = canvas.nodes.filter((n) => n.type === 'file' && n.x >= g.x && n.x + n.width <= g.x + g.width && n.y >= g.y && n.y + n.height <= g.y + g.height);
      for (let i = 0; i < inside.length; i++) for (let j = i + 1; j < inside.length; j++) expect(hit(inside[i], inside[j])).toBe(false);
      expect(inside.length).toBeGreaterThanOrEqual(3);
    }
    const pbr = frames.find((g) => g.id === groups[tpls.indexOf(pbrTpl)]) as any;
    expect(pbr.label).toBe('Plan → Bau → Prüfung');
    expect(pbr.flow.freshRuns).toBe(true);
    expect(Object.keys(pbr.flow.jobs)).toHaveLength(3);
    const planer = canvas.nodes.find((n) => n.type === 'file' && n.file.endsWith('Planer.chat')) as any;
    expect(planer.file).toBe(`${d}/Plan → Bau → Prüfung/Planer.chat`);
    const pc = await readChat(planer.file);
    expect(pc).toMatchObject({ provider: 'claude', model: 'fable', permission: 'readonly' });
    expect(pc.instructions).toContain('Planer');
    const fail = canvas.edges.find((e) => e.when === 'FAIL' && e.tries === 3);
    expect(fail).toBeDefined();
    expect((frames.find((g) => g.id === groups[tpls.findIndex((x: any) => x.id === 'team')]) as any).flow.oneTaskPerLine).toBe(true);
    expect(canvas.edges.filter((e) => e.mode === 'wait-all')).toHaveLength(8);
    expect(canvas.edges.filter((e) => e.mode === 'ask-first')).toHaveLength(1);
  });

  it('runs the council template end to end with the demo provider', async () => {
    const d = await folder();
    const c = `${d}/Rat.canvas`;
    await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [], edges: [] }));
    await call('PUT', '/api/settings', { defaultProvider: 'demo' });
    try {
      const { body } = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'council', x: 0, y: 0 });
      const res = await call('POST', '/api/flows/start', { canvas: c, groupId: body.groupId, text: 'Sollen wir umziehen?' });
      expect(res.status).toBe(200);
      const ergebnis = `${d}/Rat/Ergebnis.md`;
      await until(async () => (await readText(ergebnis)).includes('**Zusammenfasser**'), 15000);
      const s = await readChat(`${d}/Rat/Zusammenfasser.chat`);
      const u = s.messages.filter((m) => m.role === 'user');
      expect(u).toHaveLength(1);
      expect(u[0].text).toContain('## Berater 1');
      expect(u[0].text).toContain('## Berater 3');
    } finally {
      await call('PUT', '/api/settings', { defaultProvider: 'claude' });
    }
  });
});

// ───────────── connecting agents (hand-drawn arrows, "Im Wechsel") ─────────────

class OfflineProvider implements Provider {
  readonly id = 'offline';
  readonly systemPrompt = false;
  async info() {
    return { id: 'offline', name: 'Offline', available: false, hint: 'Offline ist nicht angemeldet: im Terminal `offline login` ausführen.', models: [] };
  }
  run(_turn: TurnInput, sink: TurnSink) {
    queueMicrotask(() => sink.error('darf nie laufen'));
    return { stop() {} };
  }
}

describe('connecting agents', () => {
  /** A ⇄ B as the toolbar's "Im Wechsel" draws it: a hand connection that was never started. */
  async function pair(tries?: number) {
    const d = await folder();
    const a = await chat(d, 'A');
    const b = await chat(d, 'B');
    const back: Partial<CanvasEdge> = { id: 'ba', fromNode: 'b', toNode: 'a' };
    if (tries !== undefined) back.tries = tries;
    const c = await board(d, { a, b }, [{ id: 'ab', fromNode: 'a', toNode: 'b' }, back], { freshRuns: false });
    return { d, a, b, c };
  }
  const typeIn = (p: string, text: string) => call('POST', '/api/chats/send', { path: p, text });

  it('a hand connection carries a typed message without a start, and stops after N rounds', async () => {
    const { a, b, c } = await pair(2);
    expect(await state(c)).toMatchObject({ running: false, paused: false });
    expect((await state(c)).runId).toBeUndefined();
    await typeIn(a, 'Schlag einen Katzennamen vor');
    await settled(c, ['waiting']);
    // One round = A → B → A. Two rounds: B answered twice, A got two answers back.
    const toB = await userMsgs(b);
    expect(toB).toHaveLength(2);
    expect(toB[0].via).toEqual({ kind: 'flow', from: 'A' });
    const toA = await userMsgs(a);
    expect(toA.map((m) => m.via?.kind ?? 'typed')).toEqual(['typed', 'flow', 'flow']);
    const [item] = await waiting(c);
    expect(item).toMatchObject({ kind: 'limit', text: '2 Runden zwischen A und B', edgeId: 'ab' });
    // The conversation goes on (freshRuns: false): the follow-ups continue the session.
    expect(inputs.filter((i) => i.chatPath === b).at(-1)!.sessionId).toBeDefined();
    // Both know whom they alternate with, that a peer (not a person) reads it, and how to end.
    const ctxB = inputs.filter((i) => i.chatPath === b).at(-1)!.prompt;
    expect(ctxB).toContain('Du wechselst dich mit „A“ (script) ab');
    expect(ctxB).toContain('nicht an einen Menschen');
    expect(ctxB).toContain('[flow done]');
    expect(ctxB).toContain('kommt über den Flow von „A“ (script)');
    expect(inputs.filter((i) => i.chatPath === a).at(-1)!.prompt).toContain('Du wechselst dich mit „B“ (script) ab');

    await decide(c, item.id, 'keep');
    await settled(c, ['waiting']);
    expect(await userMsgs(b)).toHaveLength(4);
    const [again] = await waiting(c);
    expect(again.text).toBe('4 Runden zwischen A und B');
    await decide(c, again.id, 'drop');
    await settled(c, ['done']);
    expect(await userMsgs(b)).toHaveLength(4);
  });

  it('counts the same rounds when the user begins in B (the other arrow is the one back)', async () => {
    const { a, b, c } = await pair(2);
    await typeIn(b, 'Fang du an');
    await settled(c, ['waiting']);
    expect(await userMsgs(a)).toHaveLength(2);
    expect((await userMsgs(b)).map((m) => m.via?.kind ?? 'typed')).toEqual(['typed', 'flow', 'flow']);
    const [item] = await waiting(c);
    expect(item).toMatchObject({ kind: 'limit', text: '2 Runden zwischen B und A', edgeId: 'ba' });
  });

  it('without a number it stops after 3 rounds; 0 means no round limit (the run budget still holds)', async () => {
    const three = await pair();
    await typeIn(three.a, 'los');
    await settled(three.c, ['waiting']);
    expect(await userMsgs(three.b)).toHaveLength(3);
    expect((await waiting(three.c))[0].text).toBe('3 Runden zwischen A und B');

    const free = await pair(0);
    await typeIn(free.a, 'los');
    await settled(free.c, ['waiting']);
    const [item] = await waiting(free.c);
    expect(item.kind).toBe('limit');
    expect(item.text).toContain('24 Weitergaben');
  });

  it('a new message after a finished alternation starts with fresh rounds', async () => {
    const { a, b, c } = await pair(1);
    await typeIn(a, 'eins');
    await settled(c, ['waiting']);
    await decide(c, (await waiting(c))[0].id, 'drop');
    await settled(c, ['done']);
    expect(await userMsgs(b)).toHaveLength(1);
    await typeIn(a, 'zwei');
    await until(async () => (await userMsgs(b)).length === 2);
    await settled(c, ['waiting']);
    expect(await userMsgs(b)).toHaveLength(2);
  });

  it('[flow done] from either side ends the alternation', async () => {
    const { a, b, c } = await pair(5);
    scripts.set(a, (_t, n) => (n >= 2 ? 'Passt so.\n[flow done]' : `Vorschlag ${n}`));
    try {
      await typeIn(a, 'los');
      await settled(c, ['done']);
      expect(await userMsgs(b)).toHaveLength(1);
      expect(await waiting(c)).toEqual([]);
      expect((await flowLog(c)).some((l) => l.text.includes('A beendet den Lauf'))).toBe(true);
    } finally {
      scripts.delete(a);
    }
  });

  it('a partner whose KI is not available fails visibly with what to do; the sender is not stuck', async () => {
    (t.ctx.chats as ChatRuntime).registerProvider(new OfflineProvider());
    const { a, b, c } = await pair();
    await call('PATCH', '/api/chats/meta', { path: b, provider: 'offline' });
    await typeIn(a, 'Hallo');
    await settled(c, ['waiting']);
    const [item] = await waiting(c);
    expect(item.kind).toBe('failed');
    expect(item.text).toContain('B: Fehler – Offline ist nicht angemeldet: im Terminal `offline login` ausführen.');
    expect((await readChat(a)).messages.at(-1)!.status).toBe('done');
    expect((t.ctx.chats as ChatRuntime).isBusy(a)).toBe(false);
    expect((await readChat(b)).messages.at(-1)).toMatchObject({ status: 'error' });
  });

  it('the template "Bauen und prüfen" puts the reviewer on a second KI when there is one', async () => {
    const rt = t.ctx.chats as ChatRuntime;
    const real = rt.providers.get('codex')!;
    rt.registerProvider({ id: 'codex', systemPrompt: false, info: async () => ({ id: 'codex', name: 'Codex', available: true, models: [], efforts: ['low', 'medium', 'high'] }), run: real.run.bind(real) });
    try {
      const { body: tpls } = await call('GET', '/api/flows/templates');
      expect(tpls.find((x: any) => x.id === 'ping-pong').roles).toEqual(['Erbauer (Claude Code, sonnet)', 'Prüfer (Codex)', 'Ergebnis (Notiz)']);
      const d = await folder();
      const c = `${d}/Wechsel.canvas`;
      await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [], edges: [] }));
      const { body } = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'ping-pong', x: 0, y: 0 });
      const canvas = JSON.parse(await readText(c)) as CanvasFile;
      expect(canvas.nodes.find((n) => n.id === body.groupId)).toMatchObject({ label: 'Bauen und prüfen' });
      expect(await readChat(`${d}/Bauen und prüfen/Erbauer.chat`)).toMatchObject({ provider: 'claude', model: 'sonnet', permission: 'edits' });
      const leser = await readChat(`${d}/Bauen und prüfen/Prüfer.chat`);
      expect(leser).toMatchObject({ provider: 'codex', permission: 'readonly', effort: 'high' });
      expect(leser.model).toBeUndefined();
      expect(leser.instructions).toContain('PASS');
      expect(body.roles.map((r: any) => [r.name, r.provider, r.note])).toEqual([
        ['Erbauer', 'claude', undefined],
        ['Prüfer', 'codex', undefined],
      ]);
      const back = canvas.edges.find((e) => e.when === 'FAIL')!;
      expect(back).toMatchObject({ tries: 3 });
      expect(canvas.edges.filter((e) => e.when === 'PASS')).toHaveLength(1);
    } finally {
      rt.registerProvider(real);
    }
  });
});

describe('flow engine restart', () => {
  it('offers a cut-off turn again and resends nothing twice', async () => {
    const d = await folder();
    const a = await chat(d, 'A');
    const b = await chat(d, 'B');
    scripts.set(a, () => ({ hang: true }));
    const c = await board(d, { a, b }, [{ fromNode: 'a', toNode: 'b' }]);
    await start(c, 'los');
    await until(async () => (await readChat(a)).messages.at(-1)?.status === 'working');

    // A second server on the same vault plays the restarted one.
    const t2 = await createTessera({ root, port: 0, dev: true, watch: false });
    const base2 = `http://127.0.0.1:${await t2.listen()}`;
    (t2.ctx.chats as ChatRuntime).registerProvider(new ScriptProvider());
    try {
      await flowEngineOf(t2.ctx)!.ready;
      const q = `canvas=${encodeURIComponent(c)}&groupId=g`;
      const items = (await (await fetch(`${base2}/api/flows/waiting?${q}`, { headers: { cookie: t2.ctx.auth.windowCookie() } })).json()) as WaitingItem[];
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ kind: 'failed', text: 'A: beim Neustart unterbrochen' });
      expect((await readChat(a)).messages.at(-1)!.status).toBe('stopped');
      scripts.set(a, () => 'jetzt klappt es');
      await fetch(`${base2}/api/flows/decide`, {
        method: 'POST',
        headers: { cookie: t2.ctx.auth.windowCookie(), 'content-type': 'application/json' },
        body: JSON.stringify({ canvas: c, groupId: 'g', itemId: items[0].id, decision: 'keep' }),
      });
      await until(async () => (await userMsgs(b)).length === 1);
      expect((await userMsgs(b))[0].text).toBe('jetzt klappt es');
      expect((await userMsgs(a)).map((m) => m.text)).toEqual(['los', 'los']);
    } finally {
      await t2.close();
      scripts.delete(a);
    }
  });
});
