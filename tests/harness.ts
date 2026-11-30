import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChatFile, VaultEntry } from '@shared/types';
import { createTessera } from '../server/index';
import type { ChatRuntime } from '../server/agents/runtime';
import type { Provider, TurnInput, TurnSink } from '../server/agents/providers/types';
import { tmpDir } from './helpers';

/** What a scripted turn does: answer text, or hang until stopped, or call `fn` with the sink. */
export type Script = string | { hang: true } | ((turn: TurnInput, sink: TurnSink) => void);

/** Provider "script": per chat path a script; default answers "ok". Records every input. */
export class ScriptProvider implements Provider {
  readonly id = 'script';
  readonly systemPrompt = true;
  readonly inputs: TurnInput[] = [];
  readonly scripts = new Map<string, Script>();
  async info() {
    return { id: 'script', name: 'Skript', available: true, models: [] };
  }
  run(turn: TurnInput, sink: TurnSink) {
    this.inputs.push(turn);
    const s = this.scripts.get(turn.chatPath) ?? 'ok';
    let stopped = false;
    queueMicrotask(() => {
      if (typeof s === 'string') {
        sink.text(s);
        sink.done();
      } else if (typeof s === 'function') s(turn, sink);
    });
    return {
      stop: () => {
        if (stopped) return;
        stopped = true;
        if (typeof s === 'object') sink.done();
      },
    };
  }
}

export async function until<T>(fn: () => Promise<T | undefined | false | null> | T | undefined | false | null, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeitüberschreitung');
    await new Promise((r) => setTimeout(r, 20));
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startServer(root?: string, opts: { watch?: boolean } = {}) {
  const dir = root ?? path.join(await tmpDir(), 'Vault');
  const t = await createTessera({ root: dir, port: 0, dev: true, watch: opts.watch ?? false });
  const base = `http://127.0.0.1:${await t.listen()}`;
  /** The window cookie of this server (`name=value`): tests are the user at the computer unless they say otherwise. */
  const cookie = t.ctx.auth.windowCookie();
  const rt = t.ctx.chats as ChatRuntime;
  const script = new ScriptProvider();
  rt.registerProvider(script);
  const bus: { name: string; payload: any }[] = [];
  for (const name of ['chat.started', 'chat.finished', 'vault.moved'] as const) t.ctx.bus.on(name, (payload) => void bus.push({ name, payload }));
  const hub: any[] = [];
  const orig = t.ctx.hub.broadcast.bind(t.ctx.hub);
  t.ctx.hub.broadcast = (e) => {
    hub.push(e);
    orig(e);
  };
  const call = async <T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await fetch(base + url, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: res.status, body: parsed as T };
  };
  let n = 0;
  const readChat = async (p: string) => JSON.parse(await fs.readFile(path.join(dir, p), 'utf8')) as ChatFile;
  const newChat = async (name?: string, provider = 'script', folder = ''): Promise<string> => {
    const { body } = await call<VaultEntry>('POST', '/api/vault/create', { folder, kind: 'chat', name: name ?? `Chat ${++n}` });
    await call('PATCH', '/api/chats/meta', { path: body.path, provider, permission: 'edits' });
    return body.path;
  };
  /** Waits until the chat is idle and has `count` finished assistant messages. */
  const finished = (p: string, count = 1, ms?: number) =>
    until(async () => {
      if (rt.isBusy(p)) return undefined;
      const c = await readChat(p);
      const done = c.messages.filter((m) => m.role === 'assistant' && m.status && !['working', 'waiting'].includes(m.status));
      return done.length >= count ? c : undefined;
    }, ms);
  const close = async (keep = false) => {
    await t.close();
    if (!keep && !root) await fs.rm(path.dirname(dir), { recursive: true, force: true });
  };
  return { t, ctx: t.ctx, base, cookie, rt, script, bus, hub, call, root: dir, readChat, newChat, finished, close };
}

export type TestServer = Awaited<ReturnType<typeof startServer>>;

/**
 * Writes `<dir>/<name>.canvas`: the files in a row inside one flow frame `g`. With a test server the board is written
 * through its vault, like the user drawing it in the window (the flow counts as confirmed); with a bare vault path
 * the file just appears on disk, like one an agent wrote (the engine does not act on it until it is started in the window).
 */
export async function writeBoard(
  target: string | { root: string; ctx: { vault: { writeFile(p: string, content: string): Promise<unknown> } } },
  dir: string,
  files: Record<string, string>,
  edges: { id?: string; fromNode: string; toNode: string; [k: string]: unknown }[],
  name = 'Board',
): Promise<string> {
  const nodes: any[] = [];
  let x = 20;
  for (const [id, file] of Object.entries(files)) {
    nodes.push({ id, type: 'file', file, x, y: 20, width: 200, height: 100 });
    x += 240;
  }
  nodes.unshift({ id: 'g', type: 'group', label: 'Testflow', x: 0, y: 0, width: x, height: 200, flow: {} });
  const p = `${dir ? dir + '/' : ''}${name}.canvas`;
  const root = typeof target === 'string' ? target : target.root;
  const content = JSON.stringify({ nodes, edges: edges.map((e, i) => ({ id: e.id ?? `e${i}`, ...e })) }, null, 2);
  await fs.mkdir(path.join(root, dir), { recursive: true });
  if (typeof target === 'string') await fs.writeFile(path.join(root, p), content);
  else await target.ctx.vault.writeFile(p, content);
  return p;
}
