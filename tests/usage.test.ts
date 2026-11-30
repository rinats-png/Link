import fs from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatFile, ChatMessage } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import { buildUsageReport } from '../server/usage';
import { tmpDir, write } from './helpers';

const NOW = new Date(2026, 5, 15, 12, 0, 0).getTime(); // local noon, 15 June 2026
const DAY = 86_400_000;

const turn = (ago: number, usage: ChatMessage['usage']): ChatMessage => ({
  id: `m${Math.random()}`,
  role: 'assistant',
  text: 'ok',
  status: 'done',
  startedAt: NOW - ago - 1000,
  endedAt: NOW - ago,
  usage,
});
const chat = (messages: ChatMessage[]): string =>
  JSON.stringify({ version: 1, id: 'c', provider: 'demo', permission: 'edits', messages, createdAt: 0, updatedAt: 0 } satisfies ChatFile);

describe('usage report', () => {
  let t: Tessera;
  let root: string;
  beforeEach(async () => {
    root = await tmpDir();
    t = await createTessera({ root, port: 0, watch: false });
    await write(root, 'Web/Seite.chat', chat([
      turn(0, { inputTokens: 1000, outputTokens: 500, costUsd: 0.05, model: 'sonnet' }),
      turn(2 * DAY, { inputTokens: 200, outputTokens: 100, costUsd: 0.01, model: 'sonnet' }),
      turn(40 * DAY, { inputTokens: 9999, outputTokens: 9999, costUsd: 9, model: 'opus' }), // outside 30 days
    ]));
    await write(root, 'Lose.chat', chat([turn(DAY, { inputTokens: 300, outputTokens: 50, model: 'codex-x' })])); // no costUsd
    await write(root, 'Leer.chat', chat([{ id: 'u', role: 'user', text: 'hi' }]));
  });
  afterEach(async () => {
    await t.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('sums by day, model, chat and folder', async () => {
    const r = await buildUsageReport(t.ctx.vault, 30, NOW);
    expect(r.total).toMatchObject({ turns: 3, inputTokens: 1500, outputTokens: 650 });
    expect(r.total.costUsd).toBeCloseTo(0.06);
    expect(r.byModel.map((b) => [b.key, b.turns])).toEqual([['sonnet', 2], ['codex-x', 1]]);
    expect(r.byChat.map((b) => b.label)).toEqual(['Seite', 'Lose']);
    expect(r.byChat[0]!.key).toBe('Web/Seite.chat');
    expect(r.byFolder.map((b) => b.key)).toEqual(['Web', '']);
    expect(r.byFolder[1]!.label).toBe('Vault');
  });

  it('missing costUsd counts as 0 but keeps the tokens', async () => {
    const r = await buildUsageReport(t.ctx.vault, 30, NOW);
    const lose = r.byChat.find((b) => b.label === 'Lose')!;
    expect(lose).toMatchObject({ costUsd: 0, inputTokens: 300, outputTokens: 50, turns: 1 });
  });

  it('has one bucket per day without gaps, ending today', async () => {
    const r = await buildUsageReport(t.ctx.vault, 7, NOW);
    expect(r.byDay).toHaveLength(7);
    expect(r.byDay[0]!.key).toBe('2026-06-09');
    expect(r.byDay[6]!.key).toBe('2026-06-15');
    expect(r.byDay.map((d) => d.turns)).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(r.byDay[6]!.costUsd).toBeCloseTo(0.05);
    expect(r.byDay.filter((d) => d.turns === 0)).toHaveLength(4);
  });

  it('serves the route with clamped days and refreshes changed files', async () => {
    const base = `http://127.0.0.1:${await t.listen()}`;
    const first = (await (await fetch(`${base}/api/usage?days=30`, { headers: { cookie: t.ctx.auth.windowCookie() } })).json()) as any;
    expect(first.byDay).toHaveLength(30);
    expect((await (await fetch(`${base}/api/usage?days=9999`, { headers: { cookie: t.ctx.auth.windowCookie() } })).json() as any).byDay).toHaveLength(365);
    expect((await (await fetch(`${base}/api/usage?days=abc`, { headers: { cookie: t.ctx.auth.windowCookie() } })).json() as any).byDay).toHaveLength(30);

    const now = Date.now();
    await write(root, 'Neu.chat', chat([
      { id: 'a', role: 'assistant', text: 'x', status: 'done', endedAt: now, usage: { inputTokens: 7, outputTokens: 3, costUsd: 1 } },
    ]));
    const after = (await (await fetch(`${base}/api/usage?days=30`, { headers: { cookie: t.ctx.auth.windowCookie() } })).json()) as any;
    expect(after.total.turns).toBe(first.total.turns + 1);
    expect(after.byModel.some((b: any) => b.key === 'unbekannt')).toBe(true);
  });

  it('limits the chat list to the top 50', async () => {
    for (let i = 0; i < 55; i++) await write(root, `Viele/c${i}.chat`, chat([turn(0, { inputTokens: 1, outputTokens: 1, costUsd: i / 100, model: 'm' })]));
    const r = await buildUsageReport(t.ctx.vault, 7, NOW);
    expect(r.byChat).toHaveLength(50);
    expect(r.byChat[0]!.costUsd).toBeCloseTo(0.54);
  });
});
