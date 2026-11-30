/**
 * Review "stille Fehler", group B (hanging states): findings 8–13 (and 24, which rides on 11).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatFile } from '@shared/types';
import { flowEngineOf } from '../server/flows';
import { flowKey } from '../server/flows/engine';
import { sleep, startServer, until, writeBoard, type TestServer } from './harness';
import { tmpDir } from './helpers';

let s: TestServer;
beforeAll(async () => {
  s = await startServer();
});
afterAll(async () => {
  await s.close();
});

/** Lets `writeFile` fail for chat `p` while `when(chat)` holds, `times` times (Infinity = always). */
function failChatWrites(p: string, when: (c: ChatFile) => boolean, times = 1) {
  const orig = s.ctx.vault.writeFile.bind(s.ctx.vault);
  let left = times;
  s.ctx.vault.writeFile = async (vp: string, content: string, ifMtime?: number) => {
    if (vp === p && left > 0 && when(JSON.parse(content) as ChatFile)) {
      left--;
      throw new Error('EIO: Schreibfehler');
    }
    return orig(vp, content, ifMtime);
  };
  return () => void (s.ctx.vault.writeFile = orig);
}

const lastAssistant = (c: ChatFile) => [...c.messages].reverse().find((m) => m.role === 'assistant')!;

describe('#8 the end of a turn is written for sure', () => {
  it('a failed final write is retried: the disk ends up with the whole answer', async () => {
    const p = await s.newChat('Acht A');
    s.script.scripts.set(p, 'die ganze Antwort');
    const restore = failChatWrites(p, (c) => lastAssistant(c)?.status === 'done');
    try {
      await s.rt.send(p, 'los');
      const c = await s.finished(p);
      expect(lastAssistant(c)).toMatchObject({ status: 'done', text: 'die ganze Antwort' });
    } finally {
      restore();
    }
  });

  it('if it keeps failing: status error, the answer stays readable and is written later', async () => {
    const p = await s.newChat('Acht B');
    s.script.scripts.set(p, 'bleibt erhalten');
    const restore = failChatWrites(p, (c) => !!lastAssistant(c)?.endedAt, Infinity);
    let fin: any;
    try {
      await s.rt.send(p, 'los');
      fin = await until(() => s.bus.find((e) => e.name === 'chat.finished' && e.payload.path === p));
    } finally {
      restore();
    }
    expect(fin.payload.status).toBe('error');
    expect(fin.payload.error).toMatch(/nicht gespeichert/);
    expect(s.rt.isBusy(p)).toBe(false);
    const live = await s.rt.read(p);
    expect(lastAssistant(live)).toMatchObject({ status: 'error', text: 'bleibt erhalten' });
    // The next write of the chat (here: a meta change) persists it.
    await s.call('PATCH', '/api/chats/meta', { path: p, icon: '★' });
    expect(lastAssistant(await s.readChat(p))).toMatchObject({ status: 'error', text: 'bleibt erhalten' });
  });
});

describe('#9 a failed handoff in a flow keeps the answer', () => {
  it('note write fails → failed item; the other edge is still served; keep writes it later', async () => {
    await fs.mkdir(path.join(s.root, 'F9'), { recursive: true });
    const a = await s.newChat('A9', 'script', 'F9');
    const b = await s.newChat('B9', 'script', 'F9');
    const note = (await s.ctx.vault.create('F9', 'note', 'Protokoll')).path;
    const c = await writeBoard(s.root, 'F9', { a, n: note, b }, [
      { fromNode: 'a', toNode: 'n' },
      { fromNode: 'a', toNode: 'b' },
    ]);
    s.script.scripts.set(a, 'Ergebnis von A');
    const orig = s.ctx.vault.writeUnlocked.bind(s.ctx.vault);
    s.ctx.vault.writeUnlocked = async (vp: string, content: string, ifMtime?: number) => {
      if (vp === note) throw new Error('EROFS: schreibgeschützt');
      return orig(vp, content, ifMtime);
    };
    const origW = s.ctx.vault.writeFile.bind(s.ctx.vault);
    s.ctx.vault.writeFile = async (vp: string, content: string, ifMtime?: number) => {
      if (vp === note) throw new Error('EROFS: schreibgeschützt');
      return origW(vp, content, ifMtime);
    };
    const q = `canvas=${encodeURIComponent(c)}&groupId=g`;
    let items: any[];
    try {
      expect((await s.call('POST', '/api/flows/start', { canvas: c, groupId: 'g', text: 'los' })).status).toBe(200);
      items = await until(async () => {
        const r = (await s.call<any[]>('GET', `/api/flows/waiting?${q}`)).body;
        return r.length ? r : undefined;
      });
      await until(async () => (await s.readChat(b)).messages.some((m) => m.role === 'user' && m.text === 'Ergebnis von A'));
    } finally {
      s.ctx.vault.writeUnlocked = orig;
      s.ctx.vault.writeFile = origW;
    }
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'failed' });
    expect(items[0].text).toContain('EROFS');
    const log = (await s.call<any[]>('GET', `/api/flows/log?${q}`)).body;
    expect(log.some((e) => e.kind === 'failed')).toBe(true);

    expect((await s.call('POST', '/api/flows/decide', { canvas: c, groupId: 'g', itemId: items[0].id, decision: 'keep' })).status).toBe(200);
    await until(async () => (await fs.readFile(path.join(s.root, note), 'utf8')).includes('Ergebnis von A'));
  });
});

describe('#10 watchdog: a silent provider does not stay "working" forever', () => {
  beforeAll(() => void (process.env.TESSERA_TURN_IDLE_MS = '300'));
  afterAll(() => void delete process.env.TESSERA_TURN_IDLE_MS);

  it('no sign of life → stopped with an error', async () => {
    const p = await s.newChat('Still');
    s.script.scripts.set(p, (_t, sink) => sink.text('fange an'));
    await s.rt.send(p, 'los');
    const c = await s.finished(p, 1, 5000);
    expect(lastAssistant(c).status).toBe('error');
    expect(lastAssistant(c).error).toMatch(/^Keine Aktivität seit .* – gestoppt\.$/);
  });

  it('pauses while the user is asked; an open step gets the longer limit', async () => {
    const p = await s.newChat('Fragt');
    s.script.scripts.set(p, (_t, sink) => {
      void (async () => {
        await sink.ask({ kind: 'permission', tool: 'Bash', summary: 'Befehl ausführen: ls', detail: 'ls' });
        const step = { id: 'lang', kind: 'run' as const, label: 'führt make aus', at: Date.now() };
        sink.step(step);
        await sleep(700); // > idle limit, < open-step limit
        sink.stepUpdate({ ...step, ok: true, endedAt: Date.now() });
        sink.text('fertig');
        sink.done();
      })();
    });
    await s.rt.send(p, 'los');
    const req = await until(async () => (await s.rt.read(p)).pending?.[0]);
    await sleep(800); // waiting for the user: no timeout
    expect(s.rt.isBusy(p)).toBe(true);
    await s.rt.answer(p, req.id, { kind: 'permission', decision: 'allow' });
    const c = await s.finished(p, 1, 5000);
    expect(lastAssistant(c)).toMatchObject({ status: 'done', text: 'fertig' });
  });
});

describe('#11/#24 finishing a turn never leaves the chat busy', () => {
  it('a broken activity index (unreadable) does not block the chat', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    await fs.mkdir(path.join(root, '.tessera', 'activity.json'), { recursive: true });
    const w = await startServer(root);
    try {
      const p = await w.newChat('Elf');
      await w.rt.send(p, 'eins');
      await w.finished(p, 1, 4000);
      await w.rt.send(p, 'zwei');
      const c = await w.finished(p, 2, 4000);
      expect(c.messages.filter((m) => m.status === 'done')).toHaveLength(2);
    } finally {
      await w.close();
    }
  });

  it('a turn stopped while it waits for a slot finishes exactly once, even if bookkeeping throws', async () => {
    const x = await s.newChat('Platz X');
    const y = await s.newChat('Platz Y');
    s.script.scripts.set(x, { hang: true });
    await s.call('PUT', '/api/settings', { maxConcurrentAgents: 1 });
    const rt = s.rt as any;
    const remember = rt.remember;
    try {
      await s.rt.send(x, 'belegt');
      const { messageId } = (await s.rt.send(y, 'wartet')) as { messageId: string };
      await until(async () => lastAssistant(await s.rt.read(y)).steps?.length);
      rt.remember = async () => {
        throw new Error('Index kaputt');
      };
      await s.rt.stop(y);
      await until(() => !s.rt.isBusy(y), 3000);
      await sleep(100);
      expect(s.bus.filter((e) => e.name === 'chat.finished' && e.payload.messageId === messageId)).toHaveLength(1);
    } finally {
      rt.remember = remember;
      await s.call('PUT', '/api/settings', { maxConcurrentAgents: 0 });
      await s.rt.stop(x);
      await s.finished(x);
    }
  });
});

describe('#12 one broken flow state does not keep the others from booting', () => {
  it('an unreadable state file is reported, the others load', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const flows = path.join(root, '.tessera', 'flows');
    await fs.mkdir(flows, { recursive: true });
    for (const n of ['0000.json', 'ffff.json']) await fs.mkdir(path.join(flows, n)); // EISDIR on read
    const state = { version: 1, canvas: 'P.canvas', groupId: 'g', paused: true, runs: [], turns: [], waiting: [], free: [], held: [], log: [] };
    await fs.writeFile(path.join(flows, flowKey('P.canvas', 'g') + '.json'), JSON.stringify(state));
    const w = await startServer(root);
    try {
      await flowEngineOf(w.ctx)!.ready.catch(() => undefined);
      const r = await w.call('GET', '/api/flows/state?canvas=P.canvas&groupId=g');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ paused: true });
      const h = await w.call<{ notices: { text: string }[] }>('GET', '/api/health');
      expect(h.body.notices.some((n) => n.text.includes('0000.json'))).toBe(true);
    } finally {
      await w.close();
    }
  });
});

describe('#13 a state file that could not be written is written later', () => {
  it('keeps it dirty and retries', async () => {
    await fs.mkdir(path.join(s.root, 'F13'), { recursive: true });
    const a = await s.newChat('A13', 'script', 'F13');
    const c = await writeBoard(s.root, 'F13', { a }, []);
    await flowEngineOf(s.ctx)!.ready;
    const file = path.join(s.ctx.config.appDir, 'flows', flowKey(c, 'g') + '.json');
    await fs.mkdir(path.join(file, 'blockiert'), { recursive: true }); // rename onto a non-empty dir fails
    expect((await s.call('POST', '/api/flows/pause', { canvas: c, groupId: 'g', paused: true })).status).toBe(200);
    await sleep(100);
    await fs.rm(file, { recursive: true, force: true });
    const st = await until(async () => JSON.parse((await fs.readFile(file, 'utf8').catch(() => 'null')) as string), 4000);
    expect(st.paused).toBe(true);
  });
});
