import { describe, expect, it } from 'vitest';
import type { CanvasFile } from '@shared/types';
import { readCanvas, sameJson, shareStructure, writeCanvas } from '../web/src/canvas/doc';
import { Lru, renderCached } from '../web/src/views/chat/blockCache';
import { saneChat } from '../web/src/views/chat/sane';

const node = (id: string, x = 0) => ({ id, type: 'text' as const, text: id, x, y: 0, width: 100, height: 80 });

describe('canvas document: structural sharing', () => {
  it('keeps unchanged nodes and edges as the same objects', () => {
    const prev: CanvasFile = { nodes: [node('a'), node('b'), node('c')], edges: [{ id: 'e', fromNode: 'a', toNode: 'b' }] };
    const draft = structuredClone(prev);
    draft.nodes[1]!.x = 1;
    const next = shareStructure(prev, draft);
    expect(next).not.toBe(prev);
    expect(next.nodes[0]).toBe(prev.nodes[0]);
    expect(next.nodes[1]).not.toBe(prev.nodes[1]);
    expect(next.nodes[1]!.x).toBe(1);
    expect(next.nodes[2]).toBe(prev.nodes[2]);
    expect(next.edges).toBe(prev.edges);
  });

  it('returns the previous document when nothing changed', () => {
    const prev: CanvasFile = { nodes: [node('a')], edges: [] };
    expect(shareStructure(prev, structuredClone(prev))).toBe(prev);
  });

  it('notices changes of top-level fields, order and removed nodes', () => {
    const prev = { nodes: [node('a'), node('b')], edges: [], extra: 1 } as CanvasFile;
    expect(shareStructure(prev, { ...structuredClone(prev), extra: 2 } as CanvasFile)).not.toBe(prev);
    const swapped = shareStructure(prev, { ...prev, nodes: [structuredClone(prev.nodes[1]!), structuredClone(prev.nodes[0]!)] });
    expect(swapped.nodes).not.toBe(prev.nodes);
    expect(swapped.nodes[0]).toBe(prev.nodes[1]);
    const removed = shareStructure(prev, { ...prev, nodes: [structuredClone(prev.nodes[0]!)] });
    expect(removed.nodes).toHaveLength(1);
    expect(removed.nodes[0]).toBe(prev.nodes[0]);
  });

  it('compares JSON deeply', () => {
    expect(sameJson({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(sameJson({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false);
    expect(sameJson({ a: undefined }, {})).toBe(false);
    expect(sameJson([1], { 0: 1 })).toBe(false);
  });
});

describe('canvas document: tolerant reading', () => {
  const file = {
    nodes: [
      node('a'),
      null,
      { id: 'nofile', type: 'file', x: 0, y: 0, width: 10, height: 10 },
      { id: 'nopos', type: 'text', text: 'x' },
      node('a', 5), // duplicate id
      { id: 'alien', type: 'sticker', x: 1, y: 2, width: 3, height: 4, mood: 'happy' },
      { ...node('b'), custom: { keep: true } },
    ],
    edges: [{ id: 'e1', fromNode: 'a', toNode: 'b', note: 'own field' }, { id: 'e2', fromNode: 'a', toNode: 'gone' }, 7],
    meta: { owner: 'someone' },
  };

  it('skips broken nodes and edges but shows unknown node types and fields', () => {
    const { doc, rejected } = readCanvas(JSON.stringify(file));
    expect(doc.nodes.map((n) => n.id)).toEqual(['a', 'alien', 'b']);
    expect(doc.edges.map((e) => e.id)).toEqual(['e1']);
    expect(rejected.nodes).toHaveLength(4);
    expect(rejected.edges).toHaveLength(2);
    expect((doc as unknown as { meta: unknown }).meta).toEqual({ owner: 'someone' });
  });

  it('writes everything back: nothing unknown or broken is silently dropped', () => {
    const { doc, rejected } = readCanvas(JSON.stringify(file));
    const back = JSON.parse(writeCanvas(doc, rejected));
    expect(back.nodes).toHaveLength(file.nodes.length);
    expect(back.edges).toHaveLength(file.edges.length);
    expect(back.nodes).toContainEqual(file.nodes[5]);
    expect(back.nodes).toContainEqual(file.nodes[6]);
    expect(back.edges).toContainEqual(file.edges[0]);
    expect(back.meta).toEqual(file.meta);
  });

  it('reads an empty file as an empty board and refuses what is not a canvas object', () => {
    expect(readCanvas('  ').doc).toEqual({ nodes: [], edges: [] });
    expect(() => readCanvas('{nope')).toThrow(SyntaxError);
    expect(() => readCanvas('null')).toThrow();
    expect(() => readCanvas('[]')).toThrow();
    expect(readCanvas('{"nodes": 5}').doc.nodes).toEqual([]);
  });
});

describe('markdown block cache', () => {
  it('renders only blocks it has not seen', () => {
    const cache = new Lru<string>(10);
    let calls = 0;
    const render = (b: { raw: string }) => (calls++, `<p>${b.raw}</p>`);
    const one = renderCached([{ raw: 'a' }, { raw: 'b' }], {}, cache, render);
    expect(one).toEqual(['<p>a</p>', '<p>b</p>']);
    expect(calls).toBe(2);
    // Streaming: the last block grows, the first one is reused.
    renderCached([{ raw: 'a' }, { raw: 'bc' }], {}, cache, render);
    expect(calls).toBe(3);
    // Link definitions change how blocks render: different key.
    renderCached([{ raw: 'a' }], { x: { href: 'h' } }, cache, render);
    expect(calls).toBe(4);
  });

  it('keeps at most `limit` entries, dropping the least recently used', () => {
    const cache = new Lru<string>(2);
    cache.set('a', '1');
    cache.set('b', '2');
    cache.get('a');
    cache.set('c', '3');
    expect(cache.size).toBe(2);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('c')).toBe('3');
  });
});

describe('chat file in the client', () => {
  const base = { version: 1, id: 'c', provider: 'demo', permission: 'ask', createdAt: 0, updatedAt: 0 } as const;

  it('drops messages and requests that are not usable, keeps the rest', () => {
    const chat = {
      ...base,
      messages: [null, { id: 'm1', role: 'user', text: 'hi' }, { id: 'm2', role: 'assistant', text: 5 }, { role: 'user', text: 'no id' }],
      pending: [null, { id: 'p', kind: 'permission', tool: 'Bash', summary: 'ls' }],
    } as never;
    const out = saneChat(chat);
    expect(out.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(out.messages[1]!.text).toBe('5');
    expect(out.pending).toHaveLength(1);
  });

  it('returns the same object when everything is fine', () => {
    const chat = { ...base, messages: [{ id: 'm1', role: 'user', text: 'hi' }] } as never;
    expect(saneChat(chat)).toBe(chat);
  });

  it('survives a missing message list', () => {
    expect(saneChat({ ...base } as never).messages).toEqual([]);
  });
});
