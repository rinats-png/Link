/**
 * Closing round: broken chat entries (kept, not dropped on the next write), schedules with a fixed first date
 * ("täglich um 9:00"), a card sending along its flow arrows.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextInGrid, Scheduler } from '../server/schedules/index';
import { startServer, until, writeBoard, type TestServer } from './harness';

let s: TestServer;
beforeAll(async () => {
  s = await startServer();
});
afterAll(async () => {
  await s.close();
});

describe('a chat file with broken entries', () => {
  it('is read with the broken entries skipped, set aside before the next write, and reported', async () => {
    const p = await s.newChat('Kaputt');
    const chat = await s.readChat(p);
    const good = { id: 'u1', role: 'user', text: 'Hallo', at: 1 };
    await fs.writeFile(path.join(s.root, p), JSON.stringify({ ...chat, messages: [null, good, 42, { role: 'user' }], pending: [null] }));
    const res = await s.call('GET', `/api/chats/get?path=${encodeURIComponent(p)}`);
    expect(res.status).toBe(200);
    expect(res.body.messages.map((m: { id: string }) => m.id)).toEqual(['u1']);
    expect(res.body.pending).toEqual([]);

    const backups = (await fs.readdir(s.root)).filter((n) => n.startsWith('Kaputt.chat.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(JSON.parse(await fs.readFile(path.join(s.root, backups[0]!), 'utf8')).messages[0]).toBeNull();
    const h = await s.call<{ notices: { text: string }[] }>('GET', '/api/health');
    expect(h.body.notices.some((n) => n.text.includes('Kaputt') && n.text.includes(backups[0]!))).toBe(true);

    // Reading again does not copy again; a turn writes the clean file.
    await s.call('GET', `/api/chats/get?path=${encodeURIComponent(p)}`);
    expect((await fs.readdir(s.root)).filter((n) => n.startsWith('Kaputt.chat.corrupt-'))).toHaveLength(1);
    await s.call('POST', '/api/chats/send', { path: p, text: 'weiter' });
    const after = await s.finished(p);
    expect(after.messages[0]).toMatchObject({ id: 'u1' });
  });

  it('the activity list is rebuilt even when a chat holds `null` messages', async () => {
    const p = await s.newChat('Null');
    const chat = await s.readChat(p);
    await fs.writeFile(path.join(s.root, p), JSON.stringify({ ...chat, messages: [null] }));
    await fs.rm(path.join(s.root, '.tessera', 'activity.json'), { force: true });
    (s.rt as unknown as { recentLoaded?: unknown }).recentLoaded = undefined;
    expect((await s.call('GET', '/api/activity')).status).toBe(200);
  });
});

describe('schedules with a first date', () => {
  const H = 3_600_000;
  it('nextInGrid: the start if ahead, else the next step of its grid; days keep the clock time', () => {
    const every = { unit: 'hours' as const, n: 1 };
    expect(nextInGrid(10 * H, every, 5 * H)).toBe(10 * H);
    expect(nextInGrid(10 * H, every, 12.5 * H)).toBe(13 * H);
    expect(nextInGrid(10 * H, every, 13 * H)).toBe(14 * H);
    const nine = new Date(2026, 2, 20, 9, 0).getTime(); // before the clock change in Europe
    const later = new Date(2026, 3, 2, 12, 0).getTime();
    const next = new Date(nextInGrid(nine, { unit: 'days', n: 1 }, later));
    expect([next.getDate(), next.getHours(), next.getMinutes()]).toEqual([3, 9, 0]);
  });

  it('POST /api/schedules with startAt: "täglich um 9:00"', async () => {
    const p = await s.newChat('Morgens');
    const clock = new Date(2026, 10, 30, 14, 0).getTime();
    const sched = new Scheduler(s.ctx, { now: () => clock, tickMs: 0 });
    const startAt = new Date(2026, 11, 1, 9, 0).getTime();
    const made = await sched.create({ target: { kind: 'chat', path: p }, text: 'Bericht', every: { unit: 'days', n: 1 }, startAt });
    expect(made).toMatchObject({ startAt, nextAt: startAt });
    // A first date in the past: the next 9:00 after now.
    const past = await sched.create({ target: { kind: 'chat', path: p }, text: 'Bericht', every: { unit: 'days', n: 1 }, startAt: new Date(2026, 10, 1, 9, 0).getTime() });
    expect(past.nextAt).toBe(startAt);
    await expect(sched.create({ target: { kind: 'chat', path: p }, text: 'x', every: { unit: 'days', n: 1 }, startAt: 'morgen' })).rejects.toThrow('erster Termin');
    sched.stop();
  });
});

describe('a card sends along its flow arrows', () => {
  it('card-routes lists the flow, emit passes the text on like an answer', async () => {
    await fs.writeFile(path.join(s.root, 'Knopf.html'), '<button>x</button>');
    await fs.writeFile(path.join(s.root, 'Eingang.md'), '');
    const canvas = await writeBoard(s.root, '', { k: 'Knopf.html', n: 'Eingang.md' }, [{ fromNode: 'k', toNode: 'n' }], 'Karten');
    const routes = await s.call('GET', '/api/flows/card-routes?path=Knopf.html');
    expect(routes.body).toEqual([{ canvas, groupId: 'g', nodeId: 'k', flow: 'Testflow' }]);
    expect((await s.call('GET', '/api/flows/card-routes?path=Eingang.md')).body).toEqual([]);

    const r = await s.call('POST', '/api/flows/emit', { canvas, groupId: 'g', nodeId: 'k', text: 'Bestellung: 3 Kaffee' });
    expect(r.status).toBe(200);
    expect(r.body.runId).toBeTruthy();
    await until(async () => (await fs.readFile(path.join(s.root, 'Eingang.md'), 'utf8')).includes('3 Kaffee'));
    // Only a card with outgoing arrows may send, and only with text.
    expect((await s.call('POST', '/api/flows/emit', { canvas, groupId: 'g', nodeId: 'n', text: 'x' })).status).toBe(400);
    expect((await s.call('POST', '/api/flows/emit', { canvas, groupId: 'g', nodeId: 'k', text: ' ' })).status).toBe(400);
  });
});
