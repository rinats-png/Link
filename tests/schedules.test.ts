import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatFile, Schedule } from '@shared/types';
import { loadConfig, prepareVault } from '../server/config';
import { createContext, type ServerContext } from '../server/context';
import { createTessera, type Tessera } from '../server/index';
import { Scheduler } from '../server/schedules';
import { tmpDir } from './helpers';

process.env.TESSERA_DEMO_SPEED = '50';

const MIN = 60_000;
const until = async <T>(fn: () => Promise<T | undefined | false> | T | undefined | false, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeitüberschreitung');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('schedules: routes', () => {
  let t: Tessera;
  let base: string;
  let root: string;
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(base + url, {
      method,
      headers: { cookie: t.ctx.auth.windowCookie(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };

  beforeEach(async () => {
    root = await tmpDir();
    t = await createTessera({ root, port: 0, watch: false });
    base = `http://127.0.0.1:${await t.listen()}`;
    await call('POST', '/api/vault/create', { folder: '', kind: 'chat', name: 'Ziel' });
  });
  afterEach(async () => {
    await t.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('creates, lists, persists and deletes', async () => {
    const at = Date.now() + 2 * 60 * MIN;
    const made = await call('POST', '/api/schedules', { target: { kind: 'chat', path: 'Ziel.chat' }, text: 'Guten Morgen', at });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ text: 'Guten Morgen', at, nextAt: at });
    expect((await call('GET', '/api/schedules')).body).toHaveLength(1);
    const stored = JSON.parse(await fs.readFile(path.join(t.ctx.config.appDir, 'schedules.json'), 'utf8'));
    expect(stored[0].id).toBe(made.body.id);
    expect((await call('DELETE', `/api/schedules?id=${made.body.id}`)).status).toBe(200);
    expect((await call('GET', '/api/schedules')).body).toEqual([]);
    expect((await call('DELETE', '/api/schedules?id=nope')).status).toBe(404);
  });

  it('rejects invalid input', async () => {
    const target = { kind: 'chat', path: 'Ziel.chat' };
    const future = Date.now() + 60 * MIN;
    expect((await call('POST', '/api/schedules', { target: { kind: 'chat', path: 'Weg.chat' }, text: 'x', at: future })).status).toBe(404);
    expect((await call('POST', '/api/schedules', { target, text: '  ', at: future })).status).toBe(400);
    expect((await call('POST', '/api/schedules', { target, text: 'x', at: Date.now() - 1000 })).status).toBe(400);
    expect((await call('POST', '/api/schedules', { target, text: 'x', every: { unit: 'minutes', n: 4 } })).status).toBe(400);
    expect((await call('POST', '/api/schedules', { target, text: 'x', every: { unit: 'minutes', n: 5 } })).status).toBe(200);
    expect((await call('POST', '/api/schedules', { target, text: 'x' })).status).toBe(400);
    expect((await call('POST', '/api/schedules', { target, text: 'x', at: future, every: { unit: 'hours', n: 1 } })).status).toBe(400);
    expect((await call('POST', '/api/schedules', { target: { kind: 'chat', path: '../x.chat' }, text: 'x', at: future })).status).toBe(400);
    expect((await call('POST', '/api/schedules', { target: { kind: 'flow', canvas: 'Nix.canvas', groupId: 'g' }, text: '', at: future })).status).toBe(404);
  });

  it('allows an empty text for flows and caps the list at 200', async () => {
    await call('POST', '/api/vault/create', { folder: '', kind: 'canvas', name: 'Board' });
    const flow = await call('POST', '/api/schedules', { target: { kind: 'flow', canvas: 'Board.canvas', groupId: 'g1' }, text: '', every: { unit: 'days', n: 1 } });
    expect(flow.status).toBe(200);
    const target = { kind: 'chat', path: 'Ziel.chat' };
    for (let i = 1; i < 200; i++) await call('POST', '/api/schedules', { target, text: `n${i}`, every: { unit: 'hours', n: 1 } });
    expect((await call('GET', '/api/schedules')).body).toHaveLength(200);
    expect((await call('POST', '/api/schedules', { target, text: 'zu viel', every: { unit: 'hours', n: 1 } })).status).toBe(400);
  });
});

describe('schedules: scheduler', () => {
  let root: string;
  let ctx: ServerContext;
  let clock: number;
  let sched: Scheduler;
  let flowCalls: [string, string, string][];

  const make = (): Scheduler => {
    const s = new Scheduler(ctx, { now: () => clock, tickMs: 0, flowStart: async (c, g, x) => void flowCalls.push([c, g, x]) });
    s.start();
    return s;
  };
  const chatOf = async (p: string) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8')) as ChatFile;
  const finished = async (p: string, count: number) =>
    until(async () => {
      if (ctx.chats.isBusy(p)) return undefined;
      const c = await chatOf(p);
      const done = c.messages.filter((m) => m.role === 'assistant' && m.status && !['working', 'waiting'].includes(m.status));
      return done.length >= count ? c : undefined;
    });
  const newChat = async (name: string): Promise<string> => {
    const e = await ctx.vault.create('', 'chat', name);
    await ctx.chats.update(e.path, (c) => void (c.provider = 'demo'));
    return e.path;
  };
  const target = (p: string) => ({ target: { kind: 'chat', path: p }, text: 'Bericht bitte' });

  beforeEach(async () => {
    root = await tmpDir();
    const config = await loadConfig({ root, port: 0 });
    await prepareVault(config);
    ctx = await createContext(config);
    clock = 1_800_000_000_000;
    flowCalls = [];
    sched = make();
  });
  afterEach(async () => {
    sched.stop();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('sends a one-time message when due, marked as schedule, and removes it', async () => {
    const p = await newChat('Einmal');
    const s = await sched.create({ ...target(p), at: clock + 30 * MIN });
    await sched.tick();
    expect(await sched.list()).toHaveLength(1); // not due yet
    expect((await chatOf(p)).messages).toHaveLength(0);

    clock += 31 * MIN;
    await sched.tick();
    expect(await sched.list()).toEqual([]);
    const chat = await finished(p, 1);
    expect(chat.messages[0]).toMatchObject({ role: 'user', text: 'Bericht bitte', via: { kind: 'schedule', from: 'Zeitplan' } });
    expect(s.id).toBeTruthy();
  });

  it('catches up a one-time message after a restart', async () => {
    const p = await newChat('Nachholen');
    await sched.create({ ...target(p), at: clock + 10 * MIN });
    sched.stop();
    clock += 3 * 24 * 60 * MIN; // server was off for days
    sched = make();
    await sched.tick();
    expect(await sched.list()).toEqual([]);
    const chat = await finished(p, 1);
    expect(chat.messages.filter((m) => m.role === 'user')).toHaveLength(1);
  });

  it('repeats on a grid and catches up missed runs only once', async () => {
    const p = await newChat('Wiederholen');
    const start = clock;
    const s = await sched.create({ ...target(p), every: { unit: 'minutes', n: 10 } });
    expect(s.nextAt).toBe(start + 10 * MIN);

    clock = start + 55 * MIN; // five runs missed
    await sched.tick();
    await finished(p, 1);
    expect((await sched.list())[0]!.nextAt).toBe(start + 60 * MIN);
    expect((await chatOf(p)).messages.filter((m) => m.role === 'user')).toHaveLength(1);

    clock = start + 60 * MIN;
    await sched.tick();
    const chat = await finished(p, 2);
    expect(chat.messages.filter((m) => m.role === 'user')).toHaveLength(2);
    expect((await sched.list())[0]!.nextAt).toBe(start + 70 * MIN);
  });

  it('follows a renamed chat and drops schedules of a deleted one', async () => {
    const a = await newChat('Alt');
    const b = await newChat('Weg');
    await sched.create({ ...target(a), at: clock + 20 * MIN });
    await sched.create({ ...target(b), at: clock + 20 * MIN });

    await ctx.vault.move(a, 'Neu.chat');
    await until(async () => (await sched.list()).some((s) => s.target.kind === 'chat' && s.target.path === 'Neu.chat'));
    await ctx.vault.remove(b);
    await until(async () => (await sched.list()).length === 1);

    clock += 21 * MIN;
    await sched.tick();
    const chat = await finished('Neu.chat', 1);
    expect(chat.messages[0]!.via?.kind).toBe('schedule');
  });

  it('starts flows through the flow starter', async () => {
    await ctx.vault.create('', 'canvas', 'Board');
    await sched.create({ target: { kind: 'flow', canvas: 'Board.canvas', groupId: 'g1' }, text: '', at: clock + 5 * MIN });
    clock += 6 * MIN;
    await sched.tick();
    expect(flowCalls).toEqual([['Board.canvas', 'g1', '']]);
  });

  it('survives a restart with its stored list', async () => {
    const p = await newChat('Bleibt');
    const s: Schedule = await sched.create({ ...target(p), every: { unit: 'hours', n: 1 } });
    sched.stop();
    sched = make();
    expect((await sched.list()).map((x) => x.id)).toEqual([s.id]);
  });
});
