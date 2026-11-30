/**
 * Review "stille Fehler", groups C and D on the server: findings 14, 17–25 and the undo note for the agent.
 */
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatFile } from '@shared/types';
import { ClaudeProvider } from '../server/agents/providers/claude';
import { SettingsStore } from '../server/vault/settings';
import { watchVault } from '../server/vault/watcher';
import { startServer, until, type TestServer } from './harness';
import { tmpDir } from './helpers';

let s: TestServer;
beforeAll(async () => {
  s = await startServer();
});
afterAll(async () => {
  await s.close();
});

const lastAssistant = (c: ChatFile) => [...c.messages].reverse().find((m) => m.role === 'assistant')!;

describe('#14 a move is announced even if the follow-up work fails', () => {
  it('vault.moved is sent, the move succeeds and the failure is reported', async () => {
    await fs.writeFile(path.join(s.root, 'Weg.md'), 'x');
    const orig = s.ctx.vault.rewriteRefs.bind(s.ctx.vault);
    s.ctx.vault.rewriteRefs = async () => {
      throw new Error('Canvas gesperrt');
    };
    try {
      const r = await s.call('POST', '/api/vault/move', { from: 'Weg.md', to: 'Da.md' });
      expect(r.status).toBe(200);
      expect(s.bus.some((e) => e.name === 'vault.moved' && e.payload.from === 'Weg.md' && e.payload.to === 'Da.md')).toBe(true);
      const h = await s.call<{ notices: { text: string }[] }>('GET', '/api/health');
      expect(h.body.notices.some((n) => n.text.includes('Canvas gesperrt'))).toBe(true);
    } finally {
      s.ctx.vault.rewriteRefs = orig;
    }
  });
});

describe('#17 a missing shadow copy says why', () => {
  it('changes.skipped carries a readable reason', async () => {
    const p = await s.newChat('Ohne Kopie'); // works in the vault folder itself: never snapshotted
    s.script.scripts.set(p, (turn, sink) => {
      const step = { id: 'w', kind: 'create' as const, label: 'legt x.md an', detail: path.join(turn.cwd, 'x.md'), at: Date.now() };
      sink.step(step);
      sink.stepUpdate({ ...step, ok: true, endedAt: Date.now() });
      sink.text('angelegt');
      sink.done();
    });
    await s.rt.send(p, 'leg an');
    const m = lastAssistant(await s.finished(p));
    expect(m.changes?.files.map((f) => f.path)).toEqual(['x.md']);
    expect((m.changes as { skipped?: string }).skipped).toBe('Der Vault-Ordner selbst wird nicht gesichert');
  });
});

describe('#18 a failing context/before hook shows up in the chat', () => {
  it('adds a failed step to the assistant message', async () => {
    const p = await s.newChat('Haken');
    s.rt.onTurn({
      context: (info) => {
        if (info.path === p) throw new Error('Flow-Datei unlesbar');
      },
    });
    await s.rt.send(p, 'los');
    const m = lastAssistant(await s.finished(p));
    expect(m.status).toBe('done');
    expect(m.steps?.find((st) => st.label.startsWith('Kontext konnte nicht geladen werden'))).toMatchObject({
      label: 'Kontext konnte nicht geladen werden: Flow-Datei unlesbar',
      ok: false,
    });
  });
});

describe('#19 codex: a transient error event does not fail a completed turn', () => {
  it('ends done when turn.completed follows the error', async () => {
    const dir = await tmpDir('fake-codex-');
    const bin = path.join(dir, 'codex');
    const lines = [
      { type: 'thread.started', thread_id: 't1' },
      // Real form (CLI 0.172.0, see tests/fixtures/codex-401.stdout.jsonl).
      { type: 'error', message: 'Reconnecting... 1/5 (stream disconnected before completion)' },
      { type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'Alles erledigt.' } },
      { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    await fs.writeFile(bin, `#!/usr/bin/env node\nif (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0); }\n${lines.map((l) => `console.log(${JSON.stringify(JSON.stringify(l))});`).join('\n')}\n`, { mode: 0o755 });
    process.env.TESSERA_CODEX_PATH = bin;
    try {
      const p = await s.newChat('Codex', 'codex');
      await s.rt.send(p, 'mach');
      const m = lastAssistant(await s.finished(p));
      expect(m).toMatchObject({ status: 'done', text: 'Alles erledigt.' });
    } finally {
      delete process.env.TESSERA_CODEX_PATH;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('#20 claude costs: a broken cost file never doubles a cost', () => {
  it('unknown earlier total → no cost for this turn; file set aside', async () => {
    const dir = await tmpDir('claude-cost-');
    try {
      const file = path.join(dir, 'claude-session-costs.json');
      await fs.writeFile(file, '{"s1": 0.5,');
      const c = new ClaudeProvider({ stateDir: dir }) as unknown as { turnCost(id: string, total: number): Promise<number | undefined> };
      expect(await c.turnCost('s1', 0.75)).toBeUndefined();
      expect((await fs.readdir(dir)).some((n) => n.includes('.corrupt-'))).toBe(true);
      expect(await c.turnCost('s1', 1)).toBe(0.25);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('#21 the live state of a chat is readable', () => {
  it('GET /api/chats/get returns text not yet written to disk', async () => {
    const p = await s.newChat('Live');
    s.script.scripts.set(p, (_t, sink) => sink.text('schon gestreamt'));
    await s.rt.send(p, 'los');
    const r = await until(async () => {
      const res = await s.call<ChatFile>('GET', `/api/chats/get?path=${encodeURIComponent(p)}`);
      return res.status === 200 && lastAssistant(res.body)?.text ? res : undefined;
    });
    expect(lastAssistant(r.body).text).toBe('schon gestreamt');
    expect(lastAssistant(await s.readChat(p)).text).toBe(''); // not flushed yet
    expect((await s.call('GET', '/api/chats/get?path=Fehlt.chat')).status).toBe(404);
    await s.rt.stop(p);
    await s.finished(p);
  });
});

describe('#22 a dead file watcher is noticed', () => {
  it('watcher errors reach onError', async () => {
    const dir = await tmpDir('watch-');
    const errors: Error[] = [];
    const w = (watchVault as (...a: unknown[]) => EventEmitter & { close(): Promise<void> })(dir, { broadcast: () => {} }, undefined, (e: Error) => errors.push(e));
    try {
      w.emit('error', Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), { code: 'ENOSPC' }));
      expect(errors.map((e) => e.message)).toEqual(['ENOSPC: System limit for number of file watchers reached']);
    } finally {
      await w.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('#23 a provider that ignores stop is stopped again and the turn ends', () => {
  it('the turn ends after the grace period with a note in the chat', async () => {
    const p = await s.newChat('Taub');
    let stops = 0;
    s.script.scripts.set(p, (_t, sink) => sink.text('arbeite'));
    const provider = s.rt.providers.get('script')!;
    const run = provider.run.bind(provider);
    provider.run = (turn, sink) => {
      const h = run(turn, sink);
      return turn.chatPath === p ? { stop: () => void stops++ } : h;
    };
    try {
      await s.rt.send(p, 'los');
      await until(async () => lastAssistant(await s.rt.read(p)).text);
      await s.rt.stop(p);
      const c = await s.finished(p, 1, 9000);
      expect(lastAssistant(c).status).toBe('stopped');
      expect(stops).toBe(2);
      expect(lastAssistant(c).steps?.some((st) => st.label.includes('nicht reagiert'))).toBe(true);
    } finally {
      provider.run = run;
    }
  }, 15000);
});

describe('#25 small write-order issues', () => {
  it('settings stay as they were when writing them fails', async () => {
    const dir = await tmpDir('settings-');
    try {
      await fs.mkdir(path.join(dir, 'settings.json', 'x'), { recursive: true }); // cannot be replaced by a file
      const st = new SettingsStore(dir);
      const before = st.get().theme;
      await expect(st.update({ theme: before === 'dark' ? 'light' : 'dark' })).rejects.toBeTruthy();
      expect(st.get().theme).toBe(before);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('concurrent project links all end up in projects.json', async () => {
    const work = await tmpDir('work-');
    try {
      const folders = Array.from({ length: 12 }, (_, i) => `Proj${i}`);
      for (const f of folders) await fs.mkdir(path.join(s.root, f), { recursive: true });
      await Promise.all(folders.map((folder) => s.call('PUT', '/api/projects', { folder, workdir: work })));
      const stored = JSON.parse(await fs.readFile(path.join(s.ctx.config.appDir, 'projects.json'), 'utf8')) as { folder: string }[];
      expect(stored.map((l) => l.folder).filter((f) => f.startsWith('Proj')).sort()).toEqual([...folders].sort());
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
  });
});

describe('undo note for the agent', () => {
  it('the next turn of the chat learns once what was undone', async () => {
    const repo = await tmpDir('undo-repo-');
    const g = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
    g('init', '-q');
    await fs.writeFile(path.join(repo, 'a.txt'), 'alt\n');
    g('add', '-A');
    g('commit', '-qm', 'init');
    try {
      await fs.mkdir(path.join(s.root, 'Undo'), { recursive: true });
      expect((await s.call('PUT', '/api/projects', { folder: 'Undo', workdir: repo })).status).toBe(200);
      const p = await s.newChat('Rückgängig', 'script', 'Undo');
      s.script.scripts.set(p, (turn, sink) => {
        void fs.writeFile(path.join(turn.cwd, 'a.txt'), 'neu\n').then(() => (sink.text('geändert'), sink.done()));
      });
      const { messageId } = (await s.rt.send(p, 'ändere a.txt')) as { messageId: string };
      const c = await s.finished(p);
      expect(c.messages.find((m) => m.id === messageId)?.changes?.checkpoint).toBeTruthy();
      expect((await s.call('POST', '/api/chats/undo', { path: p, messageId })).status).toBe(200);

      s.script.scripts.set(p, 'ok');
      s.script.inputs.length = 0;
      await s.rt.send(p, 'weiter');
      await s.finished(p, 2);
      await s.rt.send(p, 'und weiter');
      await s.finished(p, 3);
      const [first, second] = s.script.inputs.filter((i) => i.chatPath === p);
      expect(first.prompt).toMatch(/Der Nutzer hat deinen Zug vom \d\d\.\d\d\.\d{4} \d\d:\d\d rückgängig gemacht; betroffene Dateien: a\.txt/);
      expect(second.prompt).not.toContain('rückgängig');
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  }, 20000);
});
