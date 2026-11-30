import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CanvasEdge, CanvasFile, CanvasNode, ChatFile, FlowLogEntry, ProviderInfo } from '@shared/types';
import type { ChatRuntime } from '../server/agents/runtime';
import type { Provider, TurnInput, TurnSink } from '../server/agents/providers/types';
import type { WaitingItem } from '../server/flows/engine';
import { tmpDir } from './helpers';

// The Claude adapter runs against a stand-in SDK that records every query and answers by role.
const queries: { prompt: string; options: Record<string, any> }[] = [];
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (args: { prompt: string; options: Record<string, any> }) => {
    queries.push(args);
    const reply = String(args.options.systemPrompt?.append ?? '').includes('Du bist der Prüfer') ? 'Sieht gut aus.\nPASS' : 'Erledigt.';
    return (async function* () {
      yield { type: 'assistant', session_id: 's1', parent_tool_use_id: null, message: { id: `m${queries.length}`, model: 'haiku', content: [{ type: 'text', text: reply }] } };
      yield { type: 'result', subtype: 'success', is_error: false, result: reply, session_id: 's1', usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0 };
    })();
  },
}));
process.env.AETHER_CLAUDE_PATH = '/bin/true';
// Whatever is installed on this machine: here Gemini and Grok are "not installed".
process.env.AETHER_GEMINI_PATH = '/nicht/da/gemini';
process.env.AETHER_GROK_PATH = '/nicht/da/grok';
process.env.AETHER_DEMO_SPEED = '50';
const { createAether } = await import('../server/index');
const { castRoles, mapEffort, TEMPLATES } = await import('../server/flows/templates');
const { codexArgs, CODEX_LOGIN_HINT } = await import('../server/agents/providers/codex');
const { DemoProvider } = await import('../server/agents/providers/demo');
const { GEMINI_LOGIN_HINT } = await import('../server/agents/providers/gemini');
const { startTurn } = await import('./fake-cli');

// ───────────── scripted provider ─────────────

const scripts = new Map<string, (turn: TurnInput, n: number) => string>();
const counts = new Map<string, number>();
const inputs: TurnInput[] = [];

class ScriptProvider implements Provider {
  readonly id: string = 'script';
  readonly systemPrompt = true;
  /** Like Claude's gate: another agent's folder is given to read only. */
  readOnlyDirs(): boolean {
    return true;
  }
  async info() {
    return { id: this.id, name: 'Skript', available: true, models: [] };
  }
  run(turn: TurnInput, sink: TurnSink) {
    inputs.push(turn);
    const n = (counts.get(turn.chatPath) ?? 0) + 1;
    counts.set(turn.chatPath, n);
    const reply = scripts.get(turn.chatPath)?.(turn, n) ?? `Antwort ${n}`;
    const timer = setTimeout(() => {
      sink.session('s');
      sink.text(reply);
      sink.usage({ inputTokens: 1, outputTokens: 1, costUsd: 0.01 });
      sink.done();
    }, 5);
    return { stop: () => (clearTimeout(timer), sink.done()) };
  }
}

/** A provider that cannot keep an extra folder read-only (like Codex and Gemini): it gets none. */
class BlindProvider extends ScriptProvider {
  readonly id = 'blind';
  override readOnlyDirs(): boolean {
    return false;
  }
}

const offlineCodex: Provider = {
  id: 'codex',
  systemPrompt: false,
  info: async () => ({ id: 'codex', name: 'Codex', available: false, hint: CODEX_LOGIN_HINT, models: [], efforts: ['low', 'medium', 'high'] }),
  run: (_t, sink) => (queueMicrotask(() => sink.error('darf nie laufen')), { stop() {} }),
};

// ───────────── server ─────────────

let t: Awaited<ReturnType<typeof createAether>>;
let base: string;
let root: string;

async function call<T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(base + url, { method, headers: { cookie: t.ctx.auth.windowCookie(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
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
  const name = `M${++folderN}`;
  await fs.mkdir(path.join(root, name), { recursive: true });
  return name;
}
async function chat(dir: string, name: string, permission = 'edits'): Promise<string> {
  const { body } = await call('POST', '/api/vault/create', { folder: dir, kind: 'chat', name });
  await call('PATCH', '/api/chats/meta', { path: body.path, provider: 'script', permission });
  return body.path;
}
async function board(dir: string, files: Record<string, string>, edges: Partial<CanvasEdge>[], flow: Record<string, unknown> = {}): Promise<string> {
  const nodes: CanvasNode[] = [];
  let x = 20;
  for (const [id, file] of Object.entries(files)) {
    nodes.push({ id, type: 'file', file, x, y: 20, width: 200, height: 100 });
    x += 240;
  }
  nodes.unshift({ id: 'g', type: 'group', label: 'Testflow', x: 0, y: 0, width: x, height: 200, flow });
  const canvas: CanvasFile = { nodes, edges: edges.map((e, i) => ({ id: e.id ?? `e${i}`, ...e }) as CanvasEdge) };
  const p = `${dir}/Board.canvas`;
  // Like the user drawing it in the window: written through the vault, which takes the flow as confirmed.
  await t.ctx.vault.writeFile(p, JSON.stringify(canvas, null, 2));
  return p;
}
const q = (c: string) => `canvas=${encodeURIComponent(c)}&groupId=g`;
const state = async (c: string) => (await call('GET', `/api/flows/state?${q(c)}`)).body;
const waiting = async (c: string) => (await call<WaitingItem[]>('GET', `/api/flows/waiting?${q(c)}`)).body;
const flowLog = async (c: string) => (await call<FlowLogEntry[]>('GET', `/api/flows/log?${q(c)}`)).body;
const settled = (c: string, states = ['done', 'waiting']) =>
  until(async () => {
    const s = await state(c);
    return !s.running && states.includes(s.state) ? s : undefined;
  });

beforeAll(async () => {
  root = path.join(await tmpDir(), 'Vault');
  t = await createAether({ root, port: 0, dev: true, watch: false });
  base = `http://127.0.0.1:${await t.listen()}`;
  const rt = t.ctx.chats as ChatRuntime;
  rt.registerProvider(new ScriptProvider());
  rt.registerProvider(offlineCodex);
});

afterAll(async () => {
  await t.close();
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

// ───────────── casting ─────────────

const routing = { planner: 'fable', heavy: 'opus', medium: 'sonnet', light: 'haiku' };
const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', grok: 'Grok', demo: 'Demo' };
const HINTS: Record<string, string> = { codex: CODEX_LOGIN_HINT, gemini: GEMINI_LOGIN_HINT, grok: 'CLI `grok` nicht gefunden' };
const info = (id: string, available = true): ProviderInfo => ({
  id,
  name: NAMES[id],
  available,
  hint: available ? undefined : (HINTS[id] ?? 'CLI `claude` nicht gefunden'),
  models: id === 'codex' ? [{ id: 'default', label: 'Standard' }, { id: 'gpt-5-codex', label: 'GPT-5 Codex' }, { id: 'gpt-5', label: 'GPT-5' }] : id === 'gemini' ? [{ id: 'default', label: 'Standard' }, { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro' }] : [],
  efforts: id === 'claude' || id === 'grok' ? ['low', 'medium', 'high', 'xhigh', 'max'] : id === 'codex' ? ['low', 'medium', 'high'] : undefined,
});
const tpl = (id: string) => TEMPLATES.find((x) => x.id === id)!.chats;
const cast = (id: string, infos: ProviderInfo[], def = 'claude') => Object.fromEntries(castRoles(tpl(id), infos, def, routing));

describe('casting roles with a fallback chain', () => {
  it('both KIs ready: Claude builds, Codex reviews', () => {
    const c = cast('ping-pong', [info('claude'), info('codex'), info('demo')]);
    expect(c.bau).toEqual({ provider: 'claude', model: 'sonnet' });
    expect(c.pruef).toEqual({ provider: 'codex', effort: 'high' });
    const two = cast('two-drafts', [info('claude'), info('codex'), info('demo')]);
    expect([two.a.provider, two.b.provider]).toEqual(['claude', 'codex']);
    const rat = cast('council', [info('claude'), info('codex'), info('demo')]);
    expect([rat.b1, rat.b2, rat.b3].map((r) => r.provider)).toEqual(['claude', 'codex', 'claude']);
    expect(rat.b3.model).not.toBe(rat.b1.model);
  });

  it('only Claude: the reviewer moves to Claude with a stronger model and says why', () => {
    const c = cast('ping-pong', [info('claude'), info('codex', false), info('demo')]);
    expect(c.pruef).toEqual({ provider: 'claude', model: 'opus', effort: 'high', note: `Claude Code statt Codex – ${CODEX_LOGIN_HINT}` });
    const two = cast('two-drafts', [info('claude'), info('codex', false), info('demo')]);
    expect(two.b.provider).toBe('claude');
    expect(two.b.model).not.toBe(two.a.model);
  });

  it('only Codex: the builder moves to Codex; two builders get two Codex models; max maps to high', () => {
    const c = cast('ping-pong', [info('claude', false), info('codex'), info('demo')]);
    expect(c.bau).toEqual({ provider: 'codex', note: 'Codex statt Claude Code – CLI `claude` nicht gefunden' });
    expect(c.pruef.provider).toBe('codex');
    const two = cast('two-drafts', [info('claude', false), info('codex'), info('demo')]);
    expect([two.a.model, two.b.model]).toEqual([undefined, 'gpt-5-codex']);
    expect(two.b.note).toBe('Codex mit Modell gpt-5-codex – keine zweite KI bereit');
  });

  it('only the demo agent: it takes over and says so; as default KI it stays silent', () => {
    const c = cast('ping-pong', [info('claude', false), info('codex', false), info('demo')]);
    expect(c.bau.provider).toBe('demo');
    expect(c.bau.note).toBe(`Demo statt Claude Code – CLI \`claude\` nicht gefunden · ${CODEX_LOGIN_HINT} (keine echte KI bereit)`);
    expect(c.pruef.effort).toBeUndefined();
    const d = cast('ping-pong', [info('claude'), info('codex'), info('demo')], 'demo');
    expect(Object.values(d).every((r: any) => r.provider === 'demo' && !r.note)).toBe(true);
  });

  it('maps an effort a KI does not know to the nearest it knows', () => {
    expect(mapEffort('max', info('claude').efforts)).toBe('max');
    expect(mapEffort('max', info('codex').efforts)).toBe('high');
    expect(mapEffort('xhigh', info('claude').efforts)).toBe('xhigh');
    expect(mapEffort('xhigh', info('codex').efforts)).toBe('high');
    expect(mapEffort('xhigh', ['low', 'max'])).toBe('max');
    expect(mapEffort('low', info('codex').efforts)).toBe('low');
    expect(mapEffort('high', info('demo').efforts)).toBeUndefined();
    expect(mapEffort('medium', ['low', 'max'])).toBe('low');
    expect(codexArgs({ cwd: '/w', prompt: 'p', effort: 'max', permission: 'readonly' })).toEqual(expect.arrayContaining(['--config=model_reasoning_effort="high"', '--sandbox', 'read-only']));
    expect(codexArgs({ cwd: '/w', prompt: 'p', effort: 'xhigh', permission: 'readonly' })).toContain('--config=model_reasoning_effort="high"');
  });

  it('"another KI" may be Gemini or Grok: Codex → Gemini → Grok → Claude on another model', () => {
    const all = [info('claude'), info('codex'), info('gemini'), info('grok'), info('demo')];
    expect(cast('ping-pong', all).pruef).toEqual({ provider: 'codex', effort: 'high' });
    // No Codex: the reviewer is Gemini (no effort levels there), the second builder too.
    const noCodex = [info('claude'), info('codex', false), info('gemini'), info('grok'), info('demo')];
    expect(cast('ping-pong', noCodex).pruef).toEqual({ provider: 'gemini', note: `Gemini statt Codex – ${CODEX_LOGIN_HINT}` });
    expect(cast('two-drafts', noCodex).b.provider).toBe('gemini');
    expect(cast('direction', noCodex)).toMatchObject({ richtung: { provider: 'gemini' }, bau: { provider: 'claude' } });
    // Neither Codex nor Gemini: Grok, with the effort it knows; the note names both that were passed over.
    const onlyGrok = [info('claude'), info('codex', false), info('gemini', false), info('grok'), info('demo')];
    expect(cast('ping-pong', onlyGrok).pruef).toEqual({ provider: 'grok', effort: 'high', note: `Grok statt Codex – ${CODEX_LOGIN_HINT} · ${GEMINI_LOGIN_HINT}` });
  });

  it('a Claude builder with a Gemini reviewer that is not logged in: back to Claude on another model, and it says why', () => {
    const c = cast('ping-pong', [info('claude'), info('codex', false), info('gemini', false), info('grok', false), info('demo')]);
    expect(c.bau).toEqual({ provider: 'claude', model: 'sonnet' });
    expect(c.pruef).toEqual({ provider: 'claude', model: 'opus', effort: 'high', note: `Claude Code statt Codex – ${CODEX_LOGIN_HINT} · ${GEMINI_LOGIN_HINT} · CLI \`grok\` nicht gefunden` });
  });

  it('the council takes up to three different KIs that are ready', () => {
    const three = (infos: ProviderInfo[]) => {
      const rat = cast('council', infos);
      return [rat.b1, rat.b2, rat.b3].map((r) => r.provider);
    };
    expect(three([info('claude'), info('codex'), info('gemini'), info('grok'), info('demo')])).toEqual(['claude', 'codex', 'gemini']);
    expect(three([info('claude'), info('codex', false), info('gemini'), info('grok'), info('demo')])).toEqual(['claude', 'gemini', 'grok']);
    expect(three([info('claude'), info('codex'), info('gemini', false), info('grok'), info('demo')])).toEqual(['claude', 'codex', 'grok']);
    expect(three([info('claude', false), info('codex'), info('gemini'), info('grok'), info('demo')])).toEqual(['codex', 'gemini', 'grok']);
    // Two ready: the third advisor is Claude again, on its light model.
    const two = cast('council', [info('claude'), info('codex', false), info('gemini'), info('grok', false), info('demo')]);
    expect([two.b1, two.b2, two.b3].map((r) => [r.provider, r.model])).toEqual([['claude', 'opus'], ['gemini', undefined], ['claude', 'haiku']]);
  });
});

// ───────────── demo agent as a judge ─────────────

describe('what the dialog of the ways of working knows by itself', () => {
  it('draws every template with the columns and arrows the server lays out', async () => {
    const { SHAPES } = await import('../web/src/canvas/flow/shapes');
    expect(Object.keys(SHAPES).sort()).toEqual(TEMPLATES.map((t) => t.id).sort());
    for (const t of TEMPLATES) {
      const items = [...t.chats, ...t.notes];
      const cols = [...new Set(items.map((i) => i.col))].sort((a, b) => a - b).map((c) => items.filter((i) => i.col === c).map((i) => i.key));
      const edges = t.edges.map(({ from, to, when, mode }) => ({ from, to, ...(when ? { when } : {}), ...(mode ? { mode } : {}) }));
      expect(SHAPES[t.id], t.id).toEqual({ cols, edges });
    }
  });

  it('adapts the effort to another KI the way the server does', async () => {
    const { nearestEffort } = await import('../web/src/lib/providers');
    const levels = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
    for (const known of [undefined, [], ['low', 'medium', 'high'], [...levels], ['medium', 'max']] as const)
      for (const e of levels) expect(nearestEffort(e, known as never), `${e} of ${known}`).toBe(mapEffort(e, known as never) ?? '');
    expect(nearestEffort('', ['low', 'high'])).toBe('');
  });
});

describe('demo agent asked for a verdict', () => {
  const demo = new DemoProvider({ placeCard: async () => ({ path: '', canvases: [] }) });
  const VERDICT = 'Du bist der Prüfer. Die letzte Zeile ist nur PASS (alles erfüllt) oder FAIL.';
  const lastLine = async (input: Partial<TurnInput>) => {
    const cwd = await tmpDir('demo-urteil-');
    const r = await startTurn(demo, { cwd, text: 'Erledigt.', prompt: 'Erledigt.', ...input }).ended;
    await fs.rm(cwd, { recursive: true, force: true });
    expect(r.error).toBeUndefined();
    return r.text.trim().split('\n').at(-1);
  };

  it('ends with FAIL and a reason the first time, with PASS from then on', async () => {
    const cwd = await tmpDir('demo-urteil-');
    const first = await startTurn(demo, { cwd, systemAppend: VERDICT }).ended;
    expect(first.text).toMatch(/bemängle ich einen Punkt: bitte einmal nachbessern\.\n\nFAIL$/);
    // What the builder reads next must not trip another keyword of the demo agent.
    expect(first.text.toLowerCase()).not.toMatch(/frage|fehler|datei|befehl|karte|lang|pass/);
    expect(await lastLine({ systemAppend: VERDICT, sessionId: first.sessions[0] })).toBe('PASS');
    await fs.rm(cwd, { recursive: true, force: true });
  });

  it('`pass` and `fail` in the message force the verdict; the flow context counts like the role', async () => {
    expect(await lastLine({ systemAppend: VERDICT, text: 'Bitte pass', prompt: 'Bitte pass' })).toBe('PASS');
    expect(await lastLine({ systemAppend: VERDICT, sessionId: 'demo-1', text: 'Nochmal: fail', prompt: 'Nochmal: fail' })).toBe('FAIL');
    const flow = '<kontext>\nBeende deine Antwort mit einer letzten Zeile, die nur eines dieser Wörter enthält: FAIL, PASS\n</kontext>\n\nErledigt.';
    expect(await lastLine({ prompt: flow })).toBe('FAIL');
  });

  it('gives no verdict when none is asked for: a builder that gets "FAIL" back, a plain chat that reads "fail"', async () => {
    const builder = '<kontext>\nKommt FAIL vom Prüfer zurück, behebe genau die genannten Punkte.\n</kontext>\n\nZu ungenau.\nFAIL';
    expect(await lastLine({ prompt: builder, text: 'Zu ungenau.\nFAIL' })).toBe('Hallo, ich bin der Demo-Agent. Ich habe mich kurz umgesehen. Alles in Ordnung.');
    expect(await lastLine({ prompt: 'PASS oder FAIL? pass', text: 'PASS oder FAIL? pass' })).toMatch(/Alles in Ordnung\.$/);
  });
});

// ───────────── templates over REST ─────────────

describe('working modes over REST', () => {
  // The test's script provider would count as a third ready KI; these cases are about Claude and Codex.
  let script: Provider;
  beforeAll(() => {
    const rt = t.ctx.chats as ChatRuntime;
    script = rt.providers.get('script')!;
    rt.providers.delete('script');
  });
  afterAll(() => (t.ctx.chats as ChatRuntime).registerProvider(script));

  it('lists every mode with purpose, steps, cast roles and allowed values', async () => {
    const { body } = await call('GET', '/api/flows/templates');
    const pp = body.find((x: any) => x.id === 'ping-pong');
    expect(pp.name).toBe('Bauen und prüfen');
    const pruef = pp.setup.find((r: any) => r.key === 'pruef');
    expect(pruef).toMatchObject({ name: 'Prüfer', prefer: ['codex', 'gemini', 'grok', 'claude'], provider: 'claude', permission: 'readonly', effort: 'high' });
    // The whole chain was passed over; each KI says what is missing.
    expect(pruef.note.startsWith(`Claude Code statt Codex – ${CODEX_LOGIN_HINT} · CLI \`gemini\` nicht gefunden`)).toBe(true);
    expect(pruef.note).toContain(' · CLI `grok` nicht gefunden');
    expect(pruef.allowed.map((p: any) => p.id)).toEqual(expect.arrayContaining(['claude', 'codex', 'gemini', 'grok', 'demo']));
    expect(pruef.allowed.find((p: any) => p.id === 'gemini')).toMatchObject({ name: 'Gemini', available: false });
    expect(pruef.allowed.find((p: any) => p.id === 'gemini').efforts).toBeUndefined();
    expect(pruef.allowed.find((p: any) => p.id === 'grok')).toMatchObject({ name: 'Grok', available: false, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] });
    expect(pruef.allowed.find((p: any) => p.id === 'claude').efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(pruef.allowed.find((p: any) => p.id === 'codex').efforts).toEqual(['low', 'medium', 'high']);
  });

  it('creates the chats with the cast settings, takes the user\'s choices and refuses bad ones', async () => {
    const d = await folder();
    const c = `${d}/Wahl.canvas`;
    await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [], edges: [] }));
    const bad = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'ping-pong', roles: { pruef: { effort: 'riesig' } } });
    expect(bad.status).toBe(400);
    const { body } = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'ping-pong', x: 0, y: 0, roles: { bau: { model: 'haiku', effort: 'low' } } });
    expect(body.roles).toEqual([
      { key: 'bau', name: 'Erbauer', path: `${d}/Bauen und prüfen/Erbauer.chat`, provider: 'claude', model: 'haiku', effort: 'low', permission: 'edits' },
      expect.objectContaining({ key: 'pruef', provider: 'claude', model: 'opus', effort: 'high', permission: 'readonly', note: expect.stringContaining('Codex ist nicht angemeldet') }),
    ]);
    expect(await readChat(`${d}/Bauen und prüfen/Prüfer.chat`)).toMatchObject({ provider: 'claude', model: 'opus', effort: 'high', permission: 'readonly' });
  });

  it('takes the effort level "xhigh" for a role and for a chat', async () => {
    const d = await folder();
    const c = `${d}/Stufe.canvas`;
    await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [], edges: [] }));
    const { body } = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'ping-pong', x: 0, y: 0, roles: { pruef: { effort: 'xhigh' } } });
    expect(body.roles[1]).toMatchObject({ key: 'pruef', provider: 'claude', effort: 'xhigh' });
    const p = `${d}/Bauen und prüfen/Erbauer.chat`;
    expect((await call('PATCH', '/api/chats/meta', { path: p, effort: 'xhigh' })).status).toBe(200);
    expect((await readChat(p)).effort).toBe('xhigh');
  });

  it('the demo agent runs a review loop by itself: FAIL, one round of rework, PASS, result', async () => {
    const before = (await call('GET', '/api/settings')).body.defaultProvider;
    await call('PUT', '/api/settings', { defaultProvider: 'demo' });
    try {
      const d = await folder();
      const c = `${d}/Demo.canvas`;
      await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [], edges: [] }));
      const { body } = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'ping-pong', x: 0, y: 0 });
      expect(body.roles.map((r: any) => r.provider)).toEqual(['demo', 'demo']);
      expect((await call('POST', '/api/flows/start', { canvas: c, groupId: body.groupId, text: 'Kleine Aufgabe' })).status).toBe(200);
      const erg = `${d}/Bauen und prüfen/Ergebnis.md`;
      await until(async () => (await readText(erg).catch(() => '')).includes('**Prüfer**'));
      const verdicts = (await readChat(`${d}/Bauen und prüfen/Prüfer.chat`)).messages.filter((m) => m.role === 'assistant').map((m) => m.text.trim().split('\n').at(-1));
      expect(verdicts).toEqual(['FAIL', 'PASS']);
      expect((await userMsgs(`${d}/Bauen und prüfen/Erbauer.chat`)).length).toBe(2);
      // Nothing waits for a choice of the user.
      expect((await call('GET', `/api/flows/waiting?canvas=${encodeURIComponent(c)}&groupId=${body.groupId}`)).body).toEqual([]);
      expect(await readText(erg)).toContain('Die Aufgabe ist erfüllt.');
    } finally {
      await call('PUT', '/api/settings', { defaultProvider: before });
    }
  });

  it('"Bauen und prüfen" on Claude: the reviewer runs read-only down to the SDK call', async () => {
    const d = await folder();
    const c = `${d}/Echt.canvas`;
    await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [], edges: [] }));
    const { body } = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'ping-pong', x: 0, y: 0 });
    const before = queries.length;
    expect((await call('POST', '/api/flows/start', { canvas: c, groupId: body.groupId, text: 'Kleine Aufgabe' })).status).toBe(200);
    const erg = `${d}/Bauen und prüfen/Ergebnis.md`;
    await until(async () => (await readText(erg).catch(() => '')).includes('**Prüfer**'));
    const mine = queries.slice(before);
    const reviewer = mine.find((x) => String(x.options.systemPrompt?.append).includes('Du bist der Prüfer'))!;
    expect(reviewer.options.model).toBe('opus');
    expect(reviewer.options.effort).toBe('high');
    expect(reviewer.options.permissionMode).toBe('default');
    const gate = reviewer.options.hooks.PreToolUse[0].hooks[0];
    const signal = new AbortController().signal;
    for (const [tool, input] of [
      ['Write', { file_path: path.join(root, d, 'x.txt'), content: 'x' }],
      ['Bash', { command: 'touch x' }],
    ] as const) {
      const r = await gate({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input }, 'id', { signal });
      expect(r.hookSpecificOutput.permissionDecision).toBe('deny');
    }
    // Codex gets its read-only sandbox for the same role.
    expect(codexArgs({ cwd: '/w', prompt: 'p', permission: 'readonly' })).toEqual(expect.arrayContaining(['--sandbox', 'read-only']));
  });
});

// ───────────── handoff with facts ─────────────

describe('handoff with facts', () => {
  it('a turn that changed files hands over a machine-made overview; a reviewer is told to read for itself', async () => {
    const d = await folder();
    const work = await tmpDir('aether-modes-work-');
    await call('PUT', '/api/projects', { folder: d, workdir: work });
    const a = await chat(d, 'A');
    const b = await chat(d, 'B', 'readonly');
    scripts.set(a, (turn, n) => {
      if (n === 1) for (let i = 0; i < 18; i++) fsSync.writeFileSync(path.join(turn.cwd, `f${String(i).padStart(2, '0')}.txt`), 'eins\nzwei\n');
      return n === 1 ? 'Habe 18 Stück angelegt.' : 'Nichts geändert.';
    });
    const c = await board(d, { a, b }, [{ fromNode: 'a', toNode: 'b' }]);
    await call('POST', '/api/flows/start', { canvas: c, groupId: 'g', text: 'los' });
    await settled(c, ['done']);
    const [first] = await userMsgs(b);
    expect(first.text).toContain('Habe 18 Stück angelegt.');
    expect(first.text).toContain('Änderungen in diesem Zug (vom System ermittelt, nicht vom Agenten berichtet):');
    expect(first.text).toContain('- neu: f00.txt (+2 −0)');
    expect(first.text).toContain('- … und 3 weitere (insgesamt +36 −0)');
    expect(first.text).toContain('Selbst ansehen: die oben genannten Dateien direkt lesen. In einem Git-Repository zeigen `git diff --cached`');
    expect(first.text).not.toContain(work);
    expect(first.text).toContain('verlass dich nicht auf die Zusammenfassung');

    // Second run: nothing changed, nothing appended.
    await call('POST', '/api/flows/start', { canvas: c, groupId: 'g', text: 'nochmal' });
    await until(async () => (await userMsgs(b)).length === 2);
    await settled(c, ['done']);
    expect((await userMsgs(b))[1].text).toBe('Nichts geändert.');
    scripts.delete(a);
    await fs.rm(work, { recursive: true, force: true });
  });
  it('two drafts: each builder gets its own copy; the referee gets both overviews and may read both copies', async () => {
    const d = await folder();
    const repo = await tmpDir('aether-modes-repo-');
    const { execFileSync } = await import('node:child_process');
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo });
    git('init', '-q');
    await fs.writeFile(path.join(repo, 'a.txt'), 'x\n');
    git('add', '.');
    git('commit', '-qm', 'init');
    await call('PUT', '/api/projects', { folder: d, workdir: repo });
    const c = `${d}/Zwei.canvas`;
    await fs.writeFile(path.join(root, c), JSON.stringify({ nodes: [], edges: [] }));
    const roles = { a: { provider: 'script' }, b: { provider: 'script' }, schied: { provider: 'script' } };
    const { body } = await call('POST', '/api/flows/from-template', { canvas: c, templateId: 'two-drafts', x: 0, y: 0, roles });
    expect(body.roles.map((r: any) => [r.key, r.worktree ?? false, r.note])).toEqual([
      ['a', true, undefined],
      ['b', true, undefined],
      ['schied', false, undefined],
    ]);
    const dir = `${d}/Zwei Entwürfe, ein Schiedsrichter`;
    const [ca, cb] = [await readChat(`${dir}/Erbauer A.chat`), await readChat(`${dir}/Erbauer B.chat`)];
    expect(ca.worktree!.path).not.toBe(cb.worktree!.path);
    for (const k of ['A', 'B']) scripts.set(`${dir}/Erbauer ${k}.chat`, (turn) => (fsSync.writeFileSync(path.join(turn.cwd, `${k}.txt`), 'neu\n'), `Entwurf ${k}`));
    await call('POST', '/api/flows/start', { canvas: c, groupId: body.groupId, text: 'Baue es' });
    const ref = `${dir}/Schiedsrichter.chat`;
    const [msg] = await until(async () => ((await userMsgs(ref)).length ? userMsgs(ref) : undefined), 15000);
    expect(msg.text).toContain('## Erbauer A');
    expect(msg.text).toContain('- neu: A.txt (+1 −0)');
    expect(msg.text).toContain('- neu: B.txt (+1 −0)');
    expect(msg.text).toContain(`im Arbeitsordner des Absenders: ${ca.worktree!.path}`);
    expect(msg.text).toContain('verlass dich nicht auf die Zusammenfassung');
    expect(msg.attachments?.map((a) => a.path).sort()).toEqual([ca.worktree!.path, cb.worktree!.path].sort());
    const input = await until(() => inputs.findLast((i) => i.chatPath === ref));
    // The builders' copies are someone else's work: to read, not to change.
    expect(input.readDirs?.sort()).toEqual([ca.worktree!.path, cb.worktree!.path].sort());
    expect(input.addDirs).toEqual([]);
    for (const k of ['A', 'B']) scripts.delete(`${dir}/Erbauer ${k}.chat`);
    await fs.rm(repo, { recursive: true, force: true });
  });
  it('a provider that cannot keep a folder read-only gets no sender folder, and is told so', async () => {
    const d = await folder();
    const other = await tmpDir('aether-modes-sender-');
    const d2 = await folder();
    await call('PUT', '/api/projects', { folder: d2, workdir: other });
    const rt = t.ctx.chats as ChatRuntime;
    rt.registerProvider(new BlindProvider());
    const p = await chat(d, 'Blind');
    await call('PATCH', '/api/chats/meta', { path: p, provider: 'blind' });
    await t.ctx.chats.send(p, 'Prüfe das', { attachments: [{ path: other, name: 'sender', kind: 'folder' }] });
    const input = await until(() => inputs.findLast((i) => i.chatPath === p));
    expect(input.readDirs).toBeUndefined();
    expect(input.addDirs ?? []).not.toContain(other);
    expect(input.prompt).toContain(`Der vorherige Agent hat in ${other} gearbeitet; du kannst es nicht direkt öffnen.`);
    expect(input.prompt).not.toContain(`(folder): ${other}`);
    // Out of the way of the casting in later tests.
    rt.registerProvider({ ...offlineCodex, id: 'blind' });
    await fs.rm(other, { recursive: true, force: true });
  });
});

// ───────────── disagreement ends with a human ─────────────

describe('round limit between two roles', () => {
  it('builder starts: the item shows both positions and offers "accept as it is"', async () => {
    const d = await folder();
    const bau = await chat(d, 'Bau');
    const pruef = await chat(d, 'Pruef', 'readonly');
    const { body: n } = await call('POST', '/api/vault/create', { folder: d, kind: 'note', name: 'Ergebnis' });
    scripts.set(bau, (_t, k) => `Fassung ${k} fertig.`);
    scripts.set(pruef, (_t, k) => `Mangel ${k} bleibt.\nFAIL`);
    const c = await board(d, { bau, pruef, erg: n.path }, [
      { fromNode: 'bau', toNode: 'pruef' },
      { id: 'back', fromNode: 'pruef', toNode: 'bau', when: 'FAIL', tries: 1 },
      { fromNode: 'pruef', toNode: 'erg', when: 'PASS' },
    ]);
    await call('POST', '/api/flows/start', { canvas: c, groupId: 'g', text: 'los' });
    await settled(c, ['waiting']);
    const [item] = await waiting(c);
    expect(item).toMatchObject({ kind: 'limit', text: '1 Runde zwischen Bau und Pruef', accept: 'PASS' });
    expect(item.positions).toEqual([
      { name: 'Bau', text: 'Fassung 2 fertig.' },
      { name: 'Pruef', text: 'Mangel 2 bleibt.\nFAIL' },
    ]);
    expect((await call('POST', '/api/flows/decide', { canvas: c, groupId: 'g', itemId: item.id, decision: 'accept' })).status).toBe(200);
    await until(async () => (await readText(n.path)).includes('Mangel 2 bleibt.'));
    expect((await userMsgs(bau)).length).toBe(2);
    expect((await flowLog(c)).some((l) => l.text.startsWith('Angenommen wie es ist'))).toBe(true);
    scripts.delete(bau);
    scripts.delete(pruef);
  });

  it('reviewer starts (direction first): the limit holds before the next fix, not before a review', async () => {
    const d = await folder();
    const richtung = await chat(d, 'Richtung', 'readonly');
    const bau = await chat(d, 'Bau');
    scripts.set(richtung, (_t, k) => (k === 1 ? 'Plan: 1. tun\nFAIL' : `Kriterium offen (${k}).\nFAIL`));
    scripts.set(bau, (_t, k) => `Umsetzung ${k}.`);
    const c = await board(d, { richtung, bau }, [
      { fromNode: 'richtung', toNode: 'bau', when: 'FAIL', tries: 1 },
      { fromNode: 'bau', toNode: 'richtung' },
    ], { start: ['richtung'] });
    await call('POST', '/api/flows/start', { canvas: c, groupId: 'g', text: 'los' });
    await settled(c, ['waiting']);
    const [item] = await waiting(c);
    expect(item.kind).toBe('limit');
    expect((await userMsgs(bau)).length).toBe(1);
    expect((await userMsgs(richtung)).length).toBe(2);
    expect(item.positions?.map((p) => p.name)).toEqual(['Bau', 'Richtung']);
    expect(item.accept).toBeUndefined();
    expect((await call('POST', '/api/flows/decide', { canvas: c, groupId: 'g', itemId: item.id, decision: 'accept' })).status).toBe(400);
    scripts.delete(richtung);
    scripts.delete(bau);
  });
});

// ───────────── Claude CLI as a .js file (npm install, Windows shim) ─────────────

describe('Claude adapter with a .js CLI', () => {
  it('runs it with this process\'s runtime instead of `node` from PATH', async () => {
    const { ClaudeProvider } = await import('../server/agents/providers/claude');
    const dir = await tmpDir('aether-modes-cli-');
    const cli = path.join(dir, 'cli.js');
    await fs.writeFile(cli, '');
    const saved = process.env.AETHER_CLAUDE_PATH;
    process.env.AETHER_CLAUDE_PATH = cli;
    try {
      const before = queries.length;
      const done = new Promise<void>((resolve) => {
        const sink = { text() {}, step() {}, stepUpdate() {}, session() {}, usage() {}, ask: async () => ({ kind: 'permission' as const, decision: 'deny' as const }), done: resolve, error: () => resolve() };
        new ClaudeProvider({ stateDir: dir }).run({ cwd: dir, prompt: 'hi', text: 'hi', permission: 'readonly', env: {}, chatPath: 'X.chat' }, sink);
      });
      await done;
      const { options } = queries[before]!;
      expect(options.pathToClaudeCodeExecutable).toBe(cli);
      expect(options.executable).toBe(process.execPath);
      expect(options.executableArgs).toEqual([]);
      expect(options.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    } finally {
      process.env.AETHER_CLAUDE_PATH = saved;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
