/**
 * Review "stille Fehler", group A (data loss): findings 1–7.
 * Each test reproduces the finding; see docs/reviews/stille-fehler.md.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CanvasFile, ChatFile } from '@shared/types';
import { cardDataFile } from '../server/cards';
import { flowEngineOf } from '../server/flows';
import { flowKey } from '../server/flows/engine';
import { Scheduler } from '../server/schedules';
import { sleep, startServer, until, writeBoard, type TestServer } from './harness';
import { appDirOf, tmpDir } from './helpers';

process.env.TESSERA_DEMO_SPEED = '50';

let s: TestServer;
beforeAll(async () => {
  s = await startServer();
});
afterAll(async () => {
  await s.close();
});

const canvasOf = async (p: string) => JSON.parse(await fs.readFile(path.join(s.root, p), 'utf8')) as CanvasFile;

describe('#1 read-modify-write of vault files is serialized per path', () => {
  it('8 parallel canvas/place calls give 8 nodes', async () => {
    await fs.writeFile(path.join(s.root, 'Acht.canvas'), JSON.stringify({ nodes: [], edges: [] }));
    for (let i = 0; i < 8; i++) await fs.writeFile(path.join(s.root, `n${i}.md`), `# ${i}`);
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => s.call('POST', '/api/canvas/place', { canvas: 'Acht.canvas', file: `n${i}.md` })));
    expect(res.every((r) => r.status === 200)).toBe(true);
    const c = await canvasOf('Acht.canvas');
    expect(c.nodes.map((n) => (n as { file: string }).file).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `n${i}.md`));
  });

  it('a move (rewriteRefs) running next to place calls loses neither the nodes nor the new path', async () => {
    await fs.writeFile(path.join(s.root, 'Alt.md'), '# alt');
    await fs.writeFile(path.join(s.root, 'Zug.canvas'), JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Alt.md', x: 0, y: 0, width: 10, height: 10 }], edges: [] }));
    for (let i = 0; i < 6; i++) await fs.writeFile(path.join(s.root, `z${i}.md`), `# ${i}`);
    await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => s.call('POST', '/api/canvas/place', { canvas: 'Zug.canvas', file: `z${i}.md` })),
      s.call('POST', '/api/vault/move', { from: 'Alt.md', to: 'Neu.md' }),
    ]);
    const c = await canvasOf('Zug.canvas');
    expect(c.nodes).toHaveLength(7);
    expect(c.nodes.find((n) => n.id === 'a')).toMatchObject({ file: 'Neu.md' });
  });

  it('vault.updateJson runs mutations one after another', async () => {
    await fs.writeFile(path.join(s.root, 'Zahl.canvas'), JSON.stringify({ nodes: [], edges: [], n: 0 }));
    await Promise.all(
      Array.from({ length: 20 }, () =>
        s.ctx.vault.updateJson<{ n: number }>('Zahl.canvas', async (d) => {
          const v = d.n;
          await sleep(1);
          d.n = v + 1;
        }),
      ),
    );
    expect(((await canvasOf('Zahl.canvas')) as unknown as { n: number }).n).toBe(20);
  });
});

describe('#2 broken JSON files are kept and reported, not silently emptied', () => {
  it('projects.json, schedules.json, settings.json, order.json and a flow state: backup + notice', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const app = appDirOf(root);
    const local = path.join(root, '.tessera');
    await fs.mkdir(path.join(app, 'flows'), { recursive: true });
    await fs.mkdir(local, { recursive: true });
    await fs.writeFile(path.join(app, 'projects.json'), '[{"folder": "A", "workdir": "/x"');
    await fs.writeFile(path.join(app, 'schedules.json'), '[{"id": "s1"');
    await fs.writeFile(path.join(app, 'settings.json'), '{"theme": ');
    await fs.writeFile(path.join(local, 'order.json'), '{"": [');
    await fs.writeFile(path.join(app, 'flows', flowKey('B.canvas', 'g') + '.json'), '{"version": 1,');
    await fs.writeFile(path.join(root, 'Leer.md'), '');
    const w = await startServer(root);
    try {
      await flowEngineOf(w.ctx)!.ready;
      await w.call('GET', '/api/vault/tree');
      const names = [...(await fs.readdir(app)), ...(await fs.readdir(local))];
      for (const f of ['projects.json', 'schedules.json', 'settings.json', 'order.json']) {
        expect(names.some((n) => n.startsWith(`${f}.corrupt-`)), f).toBe(true);
      }
      expect((await fs.readdir(path.join(app, 'flows'))).some((n) => n.includes('.corrupt-'))).toBe(true);
      const h = await w.call<{ ok: boolean; notices: { id: string; level: string; text: string; at: number }[] }>('GET', '/api/health');
      expect(h.status).toBe(200);
      expect(h.body.ok).toBe(false);
      const texts = h.body.notices.map((n) => n.text).join('\n');
      expect(texts).toContain('projects.json');
      expect(texts).toContain('schedules.json');
      expect(texts).toMatch(/Flow/);
      expect(h.body.notices.every((n) => n.id && n.at && (n.level === 'warn' || n.level === 'error'))).toBe(true);
      // Settings go on with the defaults.
      expect((await w.call('GET', '/api/settings')).status).toBe(200);
    } finally {
      await w.close();
      await fs.rm(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('card data: a broken record is backed up and reported', async () => {
    const f = cardDataFile(s.ctx.config.vaultDir, 'Karte.html');
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, '{"path": "Karte.html", "data": {');
    const r = await s.call('GET', '/api/cards/data?path=Karte.html');
    expect(r.body).toEqual({ data: null });
    expect((await fs.readdir(path.dirname(f))).some((n) => n.includes('.corrupt-'))).toBe(true);
    const h = await s.call<{ notices: { text: string }[] }>('GET', '/api/health');
    expect(h.body.notices.some((n) => n.text.includes('Karte.html'))).toBe(true);
  });

  it('schedules.json: entries that cannot be read are not dropped silently', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const app = appDirOf(root);
    await fs.mkdir(app, { recursive: true });
    const good = { id: 'gut', target: { kind: 'chat', path: 'A.chat' }, text: 'x', nextAt: Date.now() + 3600_000 };
    await fs.writeFile(path.join(app, 'schedules.json'), JSON.stringify([good, { id: 'kaputt' }]));
    const w = await startServer(root);
    try {
      const list = await until(async () => (await w.call<any[]>('GET', '/api/schedules')).body);
      expect(list.map((x) => x.id)).toEqual(['gut']);
      const names = await fs.readdir(app);
      const backup = names.find((n) => n.startsWith('schedules.json.corrupt-'));
      expect(backup).toBeTruthy();
      expect(await fs.readFile(path.join(app, backup!), 'utf8')).toContain('kaputt');
      const h = await w.call<{ notices: { text: string }[] }>('GET', '/api/health');
      expect(h.body.notices.some((n) => n.text.includes('Zeitpl'))).toBe(true);
    } finally {
      await w.close();
      await fs.rm(path.dirname(root), { recursive: true, force: true });
    }
  });
});

describe('#3 a flow never replaces a note it could not read', () => {
  it('read error → note untouched, "failed" item in the flow', async () => {
    await fs.mkdir(path.join(s.root, 'F3'), { recursive: true });
    const a = await s.newChat('Notizschreiber', 'script', 'F3');
    const note = (await s.ctx.vault.create('F3', 'note', 'Ziel')).path;
    await fs.writeFile(path.join(s.root, note), '# Wichtig\n\nalter Inhalt\n');
    const c = await writeBoard(s, 'F3', { a, n: note }, [{ fromNode: 'a', toNode: 'n' }]);
    s.script.scripts.set(a, 'neuer Eintrag');
    const orig = s.ctx.vault.readFile.bind(s.ctx.vault);
    s.ctx.vault.readFile = async (p: string) => {
      if (p === note) throw Object.assign(new Error('EIO: Lesefehler'), { code: 'EIO' });
      return orig(p);
    };
    try {
      expect((await s.call('POST', '/api/flows/start', { canvas: c, groupId: 'g', text: 'los' })).status).toBe(200);
      const items = await until(async () => {
        const r = await s.call<any[]>('GET', `/api/flows/waiting?canvas=${encodeURIComponent(c)}&groupId=g`);
        return r.body.length ? r.body : undefined;
      });
      expect(items[0]).toMatchObject({ kind: 'failed' });
      expect(await fs.readFile(path.join(s.root, note), 'utf8')).toBe('# Wichtig\n\nalter Inhalt\n');
    } finally {
      s.ctx.vault.readFile = orig;
    }
  });
});

describe('#4 server side: ifMtime is checked under the write lock; card inbox survives a client save', () => {
  it('a client save with an old mtime never overwrites a node placed in between', async () => {
    await fs.writeFile(path.join(s.root, 'Konflikt.canvas'), JSON.stringify({ nodes: [], edges: [] }));
    await fs.writeFile(path.join(s.root, 'k.md'), 'k');
    for (let i = 0; i < 10; i++) {
      const before = (await s.call<{ content: string; mtime: number }>('GET', '/api/vault/file?path=Konflikt.canvas')).body;
      const [placed, put] = await Promise.all([
        s.call('POST', '/api/canvas/place', { canvas: 'Konflikt.canvas', file: 'k.md' }),
        s.call('PUT', '/api/vault/file', { path: 'Konflikt.canvas', content: before.content, ifMtime: before.mtime }),
      ]);
      expect(placed.status).toBe(200);
      expect([200, 409]).toContain(put.status);
      const c = await canvasOf('Konflikt.canvas');
      expect(c.nodes.some((n) => n.id === (placed.body as { nodeId: string }).nodeId)).toBe(true);
    }
  });

  it('PUT /cards/data keeps the inbox the flow appended', async () => {
    await fs.writeFile(path.join(s.root, 'Box.html'), '<p>Box</p>'); // card data only exists for existing cards
    const f = cardDataFile(s.ctx.config.vaultDir, 'Box.html');
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, JSON.stringify({ path: 'Box.html', data: { count: 1, inbox: [{ from: 'A', text: 'neu', at: 1 }] } }));
    // The card saves its own state with what it loaded before the flow appended.
    expect((await s.call('PUT', '/api/cards/data', { path: 'Box.html', data: { count: 2, inbox: [] } })).status).toBe(200);
    const { data } = (await s.call<{ data: any }>('GET', '/api/cards/data?path=Box.html')).body;
    expect(data).toEqual({ count: 2, inbox: [{ from: 'A', text: 'neu', at: 1 }] });
  });
});

describe('#5 a failed scheduled send is kept, retried and visible', () => {
  it('keeps the one-time entry with lastError and tries again', async () => {
    let clock = 1_800_000_000_000;
    let fail = true;
    const calls: string[] = [];
    const sched = new Scheduler(s.ctx, {
      now: () => clock,
      tickMs: 0,
      flowStart: async (c) => {
        calls.push(c);
        if (fail) throw new Error('Flow-Start: HTTP 500');
      },
    });
    sched.start();
    try {
      await fs.writeFile(path.join(s.root, 'Plan5.canvas'), JSON.stringify({ nodes: [], edges: [] }));
      await sched.create({ target: { kind: 'flow', canvas: 'Plan5.canvas', groupId: 'g' }, text: 'los', at: clock + 60_000 });
      clock += 61_000;
      await sched.tick();
      expect(calls).toHaveLength(1);
      const list = (await sched.list()) as (import('@shared/types').Schedule & { lastError?: string })[];
      expect(list).toHaveLength(1);
      expect(list[0].lastError).toContain('HTTP 500');
      expect(s.hub.some((e) => e.type === 'schedules.changed' && e.schedules.some((x: any) => x.lastError))).toBe(true);
      // A retry later succeeds; the one-time entry is then gone.
      fail = false;
      clock += 5 * 60_000;
      await sched.tick();
      expect(calls).toHaveLength(2);
      expect(await sched.list()).toEqual([]);
    } finally {
      sched.stop();
    }
  });

  it('gives up after a few tries but keeps the entry with its error', async () => {
    let clock = 1_900_000_000_000;
    const sched = new Scheduler(s.ctx, { now: () => clock, tickMs: 0, flowStart: async () => Promise.reject(new Error('kaputt')) });
    try {
      await fs.writeFile(path.join(s.root, 'Plan5b.canvas'), JSON.stringify({ nodes: [], edges: [] }));
      await sched.create({ target: { kind: 'flow', canvas: 'Plan5b.canvas', groupId: 'g' }, text: 'los', at: clock + 60_000 });
      for (let i = 0; i < 8; i++) {
        clock += 10 * 60_000;
        await sched.tick();
      }
      const list = (await sched.list()) as (import('@shared/types').Schedule & { lastError?: string })[];
      expect(list).toHaveLength(1);
      expect(list[0].lastError).toContain('kaputt');
    } finally {
      sched.stop();
    }
  });
});

describe('#6 queued messages go on after a restart', () => {
  it('a chat with three queued messages continues by itself', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const s1 = await startServer(root);
    let s2: TestServer | undefined;
    try {
      const p = await s1.newChat('Nacht');
      s1.script.scripts.set(p, { hang: true });
      await s1.call('POST', '/api/chats/send', { path: p, text: 'eins' });
      for (const text of ['zwei', 'drei', 'vier']) expect((await s1.call('POST', '/api/chats/send', { path: p, text })).status).toBe(409);
      await s1.t.close();
      expect((await s1.readChat(p)).queue).toHaveLength(3);

      s2 = await startServer(root);
      const chat = await until(async () => {
        const c = await s2!.readChat(p);
        const done = c.messages.filter((m) => m.role === 'assistant' && m.status === 'done');
        return done.length === 3 && !s2!.rt.isBusy(p) ? c : undefined;
      }, 15000);
      expect(chat.messages.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['eins', 'zwei', 'drei', 'vier']);
      expect(chat.queue ?? []).toEqual([]);
    } finally {
      await s2?.t.close();
      await fs.rm(path.dirname(root), { recursive: true, force: true });
    }
  }, 25000);

  it('items of a sender that resends its own (with tag) are left alone', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const s1 = await startServer(root);
    let s2: TestServer | undefined;
    try {
      const p = await s1.newChat('Markiert');
      s1.script.scripts.set(p, { hang: true });
      await s1.rt.send(p, 'eins');
      await s1.rt.send(p, 'vom Flow', { via: { kind: 'flow', from: 'X' }, tag: 'fremd' });
      await s1.t.close();
      s2 = await startServer(root);
      await sleep(2500);
      const c = await s2.readChat(p);
      expect(c.queue?.map((q) => q.text)).toEqual(['vom Flow']);
      expect(s2.rt.isBusy(p)).toBe(false);
    } finally {
      await s2?.t.close();
      await fs.rm(path.dirname(root), { recursive: true, force: true });
    }
  });
});

describe('#7 a queued message is not lost when starting it fails', () => {
  it('stays queued and the chat shows the error', async () => {
    const p = await s.newChat('Sieben');
    s.script.scripts.set(p, (_t, sink) => setTimeout(() => (sink.text('fertig'), sink.done()), 150));
    await s.rt.send(p, 'eins');
    await s.rt.send(p, 'zwei');
    const orig = s.ctx.vault.writeFile.bind(s.ctx.vault);
    let failed = 0;
    s.ctx.vault.writeFile = async (vp: string, content: string, ifMtime?: number) => {
      if (vp === p) {
        const c = JSON.parse(content) as ChatFile;
        if (c.messages.some((m) => m.role === 'user' && m.text === 'zwei')) {
          failed++;
          throw new Error('ENOSPC: kein Platz');
        }
      }
      return orig(vp, content, ifMtime);
    };
    try {
      await until(() => failed > 0 && !s.rt.isBusy(p));
      await sleep(100);
      const c = await s.readChat(p);
      expect(c.queue?.map((q) => q.text)).toEqual(['zwei']);
      expect(s.hub.some((e) => e.type === 'chat.status' && e.path === p && e.status === 'error' && /kein Platz/.test(e.error ?? ''))).toBe(true);
    } finally {
      s.ctx.vault.writeFile = orig;
    }
  });
});
