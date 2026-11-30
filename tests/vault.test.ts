import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CanvasFile, ChatFile, FocusFile, VaultEntry } from '@shared/types';
import type { Bus } from '../server/bus';
import type { Vault } from '../server/vault/vault';
import { TRASH_MAX_AGE_MS } from '../server/vault/vault';
import { makeVault, readJsonFile, write } from './helpers';

let vault: Vault;
let root: string;
let bus: Bus;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ vault, root, bus, cleanup } = await makeVault());
});
afterEach(() => cleanup());

const names = (e: VaultEntry) => (e.children ?? []).map((c) => c.name);

describe('create', () => {
  it('makes names unique: Chat, Chat 2, Chat 3', async () => {
    const a = await vault.create('', 'chat');
    const b = await vault.create('', 'chat');
    const c = await vault.create('', 'chat');
    expect([a.path, b.path, c.path]).toEqual(['Chat.chat', 'Chat 2.chat', 'Chat 3.chat']);
    expect(a).toMatchObject({ kind: 'chat', name: 'Chat' });
  });

  it('uniqueness is case-insensitive and strips a typed extension', async () => {
    await write(root, 'Ideen.md', '');
    const e = await vault.create('', 'note', 'ideen.md');
    expect(e.path).toBe('ideen 2.md');
  });

  it('writes valid default contents per kind', async () => {
    const chat = await vault.create('', 'chat');
    const chatFile = await readJsonFile<ChatFile>(root, chat.path);
    expect(chatFile).toMatchObject({ version: 1, provider: 'claude', model: 'sonnet', permission: 'edits', messages: [] });
    expect(typeof chatFile.id).toBe('string');

    const canvas = await vault.create('', 'canvas');
    expect(await readJsonFile(root, canvas.path)).toEqual({ nodes: [], edges: [] });
    const focus = await vault.create('', 'focus');
    expect(await readJsonFile<FocusFile>(root, focus.path)).toMatchObject({ version: 1, items: [], layout: 'tiles' });
    const web = await vault.create('', 'web');
    expect(await readJsonFile(root, web.path)).toHaveProperty('url');
    const note = await vault.create('', 'note');
    expect(await fs.readFile(path.join(root, note.path), 'utf8')).toBe('');
    const card = await vault.create('', 'card', 'Zähler');
    expect(card.path).toBe('Zähler.html');
    expect(await fs.readFile(path.join(root, card.path), 'utf8')).toContain('<!doctype html>');
  });

  it('creates folders and files inside folders', async () => {
    const f = await vault.create('', 'folder', 'Projekt');
    expect(f).toMatchObject({ path: 'Projekt', kind: 'folder' });
    const n = await vault.create('Projekt', 'note');
    expect(n.path).toBe('Projekt/Notiz.md');
  });

  it('rejects unknown kinds and missing folders', async () => {
    await expect(vault.create('', 'image')).rejects.toMatchObject({ status: 400 });
    await expect(vault.create('gibtsnicht', 'note')).rejects.toMatchObject({ status: 400 });
    await expect(vault.create('../x', 'note')).rejects.toMatchObject({ status: 400 });
  });
});

describe('tree', () => {
  it('hides dotfiles, .tessera and node_modules; folders first, then A–Z', async () => {
    await write(root, 'b.md', '');
    await write(root, 'A.md', '');
    await write(root, '.hidden', '');
    await write(root, 'node_modules/x.js', '');
    await write(root, 'zeta/x.md', '');
    const tree = await vault.tree();
    expect(names(tree)).toEqual(['zeta', 'A', 'b']);
    expect(tree.path).toBe('');
  });
});

describe('move', () => {
  it('renames a file and rewrites canvas and focus references', async () => {
    await write(root, 'Chats/A.chat', '{}');
    const canvas: CanvasFile = {
      nodes: [
        { id: '1', type: 'file', file: 'Chats/A.chat', x: 0, y: 0, width: 1, height: 1 },
        { id: '2', type: 'file', file: 'Chats/A.chatty', x: 0, y: 0, width: 1, height: 1 },
        { id: '3', type: 'text', text: 'Chats/A.chat', x: 0, y: 0, width: 1, height: 1 },
      ],
      edges: [],
    };
    await write(root, 'Board.canvas', JSON.stringify(canvas));
    await write(root, 'sub/V.focus', JSON.stringify({ version: 1, items: ['Chats/A.chat', 'x.chat'], layout: 'tiles', canvas: 'Board.canvas' }));

    const moved: unknown[] = [];
    bus.on('vault.moved', (e) => void moved.push(e));
    expect(await vault.move('Chats/A.chat', 'Chats/B.chat')).toEqual({ path: 'Chats/B.chat' });

    const c = await readJsonFile<CanvasFile>(root, 'Board.canvas');
    expect(c.nodes.map((n) => (n.type === 'file' ? n.file : n.type === 'text' ? n.text : ''))).toEqual(['Chats/B.chat', 'Chats/A.chatty', 'Chats/A.chat']);
    const f = await readJsonFile<FocusFile>(root, 'sub/V.focus');
    expect(f.items).toEqual(['Chats/B.chat', 'x.chat']);
    await new Promise((r) => setTimeout(r, 0));
    expect(moved).toEqual([{ from: 'Chats/A.chat', to: 'Chats/B.chat' }]);
  });

  it('rewrites references by prefix when a folder moves', async () => {
    await write(root, 'Alt/Tief/A.chat', '{}');
    await write(root, 'Alt/N.md', '');
    await write(root, 'Board.canvas', JSON.stringify({
      nodes: [
        { id: '1', type: 'file', file: 'Alt/Tief/A.chat', x: 0, y: 0, width: 1, height: 1 },
        { id: '2', type: 'file', file: 'Alt/N.md', x: 0, y: 0, width: 1, height: 1 },
        { id: '3', type: 'file', file: 'Altbau/N.md', x: 0, y: 0, width: 1, height: 1 },
      ],
      edges: [],
    }));
    await write(root, 'F.focus', JSON.stringify({ version: 1, items: ['Alt/Tief/A.chat'], layout: 'tiles', canvas: 'Alt/X.canvas' }));
    await vault.move('Alt', 'Neu/Ordner');
    const c = await readJsonFile<CanvasFile>(root, 'Board.canvas');
    expect(c.nodes.map((n) => (n.type === 'file' ? n.file : ''))).toEqual(['Neu/Ordner/Tief/A.chat', 'Neu/Ordner/N.md', 'Altbau/N.md']);
    const f = await readJsonFile<FocusFile>(root, 'F.focus');
    expect(f).toMatchObject({ items: ['Neu/Ordner/Tief/A.chat'], canvas: 'Neu/Ordner/X.canvas' });
    await expect(fs.stat(path.join(root, 'Neu/Ordner/Tief/A.chat'))).resolves.toBeTruthy();
  });

  it('refuses existing targets, moving into itself and escapes', async () => {
    await write(root, 'a.md', '');
    await write(root, 'b.md', '');
    await write(root, 'dir/x.md', '');
    await expect(vault.move('a.md', 'b.md')).rejects.toMatchObject({ status: 409 });
    await expect(vault.move('dir', 'dir/sub')).rejects.toMatchObject({ status: 400 });
    await expect(vault.move('a.md', '../a.md')).rejects.toMatchObject({ status: 400 });
    await expect(vault.move('fehlt.md', 'c.md')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps the saved order position on rename', async () => {
    await write(root, 'a.md', '');
    await write(root, 'b.md', '');
    await write(root, 'c.md', '');
    await vault.setOrder('', ['c.md', 'a.md', 'b.md']);
    await vault.move('a.md', 'x.md');
    expect(names(await vault.tree())).toEqual(['c', 'x', 'b']);
  });
});

describe('trash', () => {
  it('moves to trash, lists and restores', async () => {
    await write(root, 'dir/n.md', 'hallo');
    const { trashId } = await vault.remove('dir/n.md');
    await expect(fs.stat(path.join(root, 'dir/n.md'))).rejects.toThrow();
    const items = await vault.listTrash();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ trashId, path: 'dir/n.md', kind: 'note' });
    expect(await vault.restore(trashId)).toEqual({ path: 'dir/n.md' });
    expect(await fs.readFile(path.join(root, 'dir/n.md'), 'utf8')).toBe('hallo');
    expect(await vault.listTrash()).toEqual([]);
  });

  it('restores under a unique name when the original path is taken, recreating folders', async () => {
    await write(root, 'gone/n.md', '1');
    const { trashId } = await vault.remove('gone');
    await write(root, 'gone', 'now a file');
    const { path: restored } = await vault.restore(trashId);
    expect(restored).toBe('gone 2');
    expect(await fs.readFile(path.join(root, 'gone 2/n.md'), 'utf8')).toBe('1');
  });

  it('cleans up items older than 3 days', async () => {
    await write(root, 'old.md', '');
    await write(root, 'new.md', '');
    await vault.remove('old.md');
    const { trashId: keep } = await vault.remove('new.md');
    const removed = await vault.cleanupTrash(TRASH_MAX_AGE_MS, Date.now() + TRASH_MAX_AGE_MS - 1000);
    expect(removed).toBe(0);
    const meta = path.join(root, '.tessera/trash', (await vault.listTrash()).find((t) => t.path === 'old.md')!.trashId + '.json');
    const m = JSON.parse(await fs.readFile(meta, 'utf8'));
    await fs.writeFile(meta, JSON.stringify({ ...m, deletedAt: Date.now() - TRASH_MAX_AGE_MS - 1 }));
    expect(await vault.cleanupTrash()).toBe(1);
    expect((await vault.listTrash()).map((t) => t.trashId)).toEqual([keep]);
  });

  it('refuses the root and bogus ids', async () => {
    await expect(vault.remove('')).rejects.toMatchObject({ status: 400 });
    await expect(vault.restore('../../x')).rejects.toMatchObject({ status: 400 });
    await expect(vault.restore('nope')).rejects.toMatchObject({ status: 404 });
  });
});

describe('order', () => {
  it('respects the saved order and appends new entries at the end', async () => {
    await write(root, 'a.md', '');
    await write(root, 'b.md', '');
    await write(root, 'Z/x.md', '');
    await vault.setOrder('', ['b.md', 'a.md', 'Z']);
    expect(names(await vault.tree())).toEqual(['b', 'a', 'Z']);
    await write(root, '0-neu.md', '');
    expect(names(await vault.tree())).toEqual(['b', 'a', 'Z', '0-neu']);
    await vault.remove('a.md');
    expect(await vault.readOrder()).toEqual({ '': ['b.md', 'Z'] });
  });

  it('works per folder and validates input', async () => {
    await write(root, 'F/a.md', '');
    await write(root, 'F/b.md', '');
    await vault.setOrder('F', ['b.md']);
    const tree = await vault.tree();
    expect(names(tree.children![0])).toEqual(['b', 'a']);
    await expect(vault.setOrder('F', 'nope')).rejects.toMatchObject({ status: 400 });
    await expect(vault.setOrder('F', ['x/y'])).rejects.toMatchObject({ status: 400 });
    await expect(vault.setOrder('missing', [])).rejects.toMatchObject({ status: 400 });
  });
});

describe('writeFile', () => {
  it('writes atomically and detects conflicts via ifMtime', async () => {
    const { mtime } = await vault.writeFile('n/x.md', 'eins');
    expect((await vault.readFile('n/x.md')).content).toBe('eins');
    await vault.writeFile('n/x.md', 'zwei', mtime);
    await expect(vault.writeFile('n/x.md', 'drei', mtime - 10_000)).rejects.toMatchObject({ status: 409 });
    const leftovers = (await fs.readdir(path.join(root, 'n'))).filter((n) => n.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
  });
});
