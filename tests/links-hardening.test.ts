import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChatStep } from '@shared/types';
import { DemoProvider } from '../server/agents/providers/demo';
import type { TurnInput, TurnSink } from '../server/agents/providers/types';
import { startServer } from './harness';
import { makeVault, tmpDir } from './helpers';

/** Links inside the vault's `.aether` folder and the demo agent's working folder are never followed to the outside. */

const link = (target: string, at: string) => fs.symlink(target, at, 'dir');

describe('app-state takeover', () => {
  it('takes over nothing with effect and lists project links only in the notice', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const old = path.join(root, '.aether');
    const outside = path.join(path.dirname(root), 'fremd');
    await fs.mkdir(path.join(old, 'trash'), { recursive: true });
    await fs.mkdir(path.join(root, 'Projekt'), { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(old, 'projects.json'), JSON.stringify([{ folder: 'Projekt', workdir: outside }]));
    await fs.writeFile(path.join(old, 'settings.json'), JSON.stringify({ theme: 'light', defaultProvider: 'demo', defaultPermission: 'readonly', routing: { x: 1 } }));
    const s = await startServer(root);
    try {
      expect((await s.call<any[]>('GET', '/api/projects')).body).toEqual([]);
      const settings = (await s.call<any>('GET', '/api/settings')).body;
      expect(settings.theme).toBe('light');
      expect(settings.defaultPermission).not.toBe('readonly');
      expect(settings.routing).not.toEqual({ x: 1 });
      const notice = (await s.call<any>('GET', '/api/health')).body.notices.find((n: any) => n.id === 'appdata-migrated');
      expect(notice.text).toContain(outside);
    } finally {
      await s.close(true);
    }
  });

  it('does nothing for a fresh app folder when the vault has no old files', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    await fs.mkdir(path.join(root, '.aether'), { recursive: true });
    await fs.writeFile(path.join(root, '.aether', 'notiz.txt'), 'x');
    const s = await startServer(root);
    try {
      expect(await fs.readdir(path.join(root, '.aether'))).toContain('notiz.txt');
      expect((await s.call<any>('GET', '/api/health')).body.notices.find((n: any) => n.id === 'appdata-migrated')).toBeUndefined();
    } finally {
      await s.close(true);
    }
  });

  it('sets old files aside only in a new real folder, never through a link of the same name', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const old = path.join(root, '.aether');
    const outside = path.join(path.dirname(root), 'fremd');
    await fs.mkdir(old, { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(old, 'schedules.json'), '[]');
    await link(outside, path.join(old, `alt-${new Date().toISOString().slice(0, 10)}`));
    const s = await startServer(root);
    try {
      expect(await fs.readdir(outside)).toEqual([]);
      const names = await fs.readdir(old);
      const asides = names.filter((n) => n.startsWith('alt-'));
      expect(asides.length).toBe(2);
      for (const a of asides) {
        const st = await fs.lstat(path.join(old, a));
        if (st.isDirectory()) expect(await fs.readdir(path.join(old, a))).toContain('schedules.json');
      }
    } finally {
      await s.close(true);
    }
  });

  it('leaves a linked .aether alone', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const outside = path.join(path.dirname(root), 'fremd');
    await fs.mkdir(root, { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'schedules.json'), '[]');
    await link(outside, path.join(root, '.aether'));
    const s = await startServer(root);
    try {
      expect(await fs.readdir(outside)).toEqual(['schedules.json']);
    } catch {
      // the server may refuse to start on a linked folder; what counts is that nothing outside changed
      expect(await fs.readdir(outside)).toEqual(['schedules.json']);
    } finally {
      await s?.close(true);
    }
  });
});

describe('trash and card data', () => {
  it('does not clean up, fill or read through a linked trash folder', async () => {
    const { vault, root, cleanup } = await makeVault();
    try {
      const outside = path.join(await tmpDir(), 'fremd');
      await fs.mkdir(outside);
      await fs.writeFile(path.join(outside, 'wichtig.txt'), 'x');
      await fs.rm(path.join(root, '.aether', 'trash'), { recursive: true });
      await link(outside, path.join(root, '.aether', 'trash'));
      await fs.writeFile(path.join(root, 'a.md'), 'hi');
      expect(await vault.cleanupTrash()).toBe(0);
      expect(await fs.readdir(outside)).toEqual(['wichtig.txt']);
      await expect(vault.remove('a.md')).rejects.toMatchObject({ status: 409 });
      expect(await fs.readFile(path.join(root, 'a.md'), 'utf8')).toBe('hi');
      expect(await fs.readdir(outside)).toEqual(['wichtig.txt']);
      expect(await vault.listTrash()).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('does not touch a linked card-data folder and reports it', async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const outside = path.join(path.dirname(root), 'fremd');
    await fs.mkdir(path.join(root, '.aether'), { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'x.json'), '{}');
    await link(outside, path.join(root, '.aether', 'card-data'));
    await fs.writeFile(path.join(root, 'k.html'), '<p>k</p>');
    const s = await startServer(root);
    try {
      expect((await s.call('PUT', '/api/cards/data', { path: 'k.html', data: { a: 1 } })).status).toBe(409);
      await s.call('POST', '/api/vault/move', { from: 'k.html', to: 'l.html' });
      expect(await fs.readdir(outside)).toEqual(['x.json']);
      expect(await fs.readFile(path.join(outside, 'x.json'), 'utf8')).toBe('{}');
      expect((await s.call<any>('GET', '/api/health')).body.notices.some((n: any) => n.id === 'card-data-unusable')).toBe(true);
    } finally {
      await s.close(true);
    }
  });

  it('still uses a normal trash', async () => {
    const { vault, root, cleanup } = await makeVault();
    try {
      await fs.writeFile(path.join(root, 'a.md'), 'hi');
      const { trashId } = await vault.remove('a.md');
      expect((await vault.listTrash()).map((i) => i.trashId)).toEqual([trashId]);
      expect((await vault.restore(trashId)).path).toBe('a.md');
    } finally {
      await cleanup();
    }
  });
});

describe('demo agent and links in the working folder', () => {
  const run = (turn: Partial<TurnInput> & { cwd: string; text: string }) =>
    new Promise<{ steps: ChatStep[] }>((resolve) => {
      const steps = new Map<string, ChatStep>();
      const sink: TurnSink = {
        text() {},
        step: (s) => steps.set(s.id, s),
        stepUpdate: (s) => steps.set(s.id, s),
        session() {},
        usage() {},
        ask: async () => ({ kind: 'permission', decision: 'allow' }),
        done: () => resolve({ steps: [...steps.values()] }),
        error: () => resolve({ steps: [...steps.values()] }),
      };
      process.env.AETHER_DEMO_SPEED = '1000';
      new DemoProvider({ placeCard: async () => ({ path: '', canvases: [] }) }).run(
        { prompt: turn.text, permission: 'edits', env: {}, chatPath: 'C.chat', ...turn },
        sink,
      );
    });

  it('neither reads nor overwrites what a link points to outside its folders', async () => {
    const base = await tmpDir();
    const work = path.join(base, 'work');
    const outside = path.join(base, 'fremd');
    await fs.mkdir(work);
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'geheim.md'), 'GEHEIMER INHALT');
    await fs.writeFile(path.join(outside, 'wichtig.txt'), 'ORIGINAL');
    await fs.symlink(path.join(outside, 'geheim.md'), path.join(work, 'README.md'));
    await fs.symlink(path.join(outside, 'wichtig.txt'), path.join(work, 'demo-notiz.md'));
    const { steps } = await run({ cwd: work, text: 'leg eine datei an' });
    expect(JSON.stringify(steps)).not.toContain('GEHEIMER INHALT');
    expect(await fs.readFile(path.join(outside, 'wichtig.txt'), 'utf8')).toBe('ORIGINAL');
    expect(steps.find((s) => s.label === 'legt demo-notiz.md an')?.ok).toBe(false);
  });

  it('still reads inside the folder and writes a new note', async () => {
    const work = await tmpDir();
    await fs.writeFile(path.join(work, 'README.md'), 'HALLO IM ORDNER');
    const { steps } = await run({ cwd: work, text: 'leg eine datei an' });
    expect(steps.find((s) => s.kind === 'read')?.output).toBe('HALLO IM ORDNER');
    expect(await fs.readFile(path.join(work, 'demo-notiz.md'), 'utf8')).toContain('Demo-Notiz');
  });
});
