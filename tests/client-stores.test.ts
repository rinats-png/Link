/**
 * Review "stille Fehler", client side: findings 4 (ifMtime, conflict), 15 (save errors, keepalive), 21 (live chat state).
 * The web stores run here in node with a stubbed fetch.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sleep, until } from './harness';

vi.mock('../web/src/ui/overlays', () => ({ toast: vi.fn() }));

// Loaded at run time through a variable path: the server's tsc program (which covers tests/) has no DOM types.
const web = (p: string): Promise<any> => import(/* @vite-ignore */ p);
let useVault: any;
let flushOnPageHide: () => void;
let useChats: any;
let CanvasStore: any;
let toast: any;
beforeAll(async () => {
  ({ useVault, flushOnPageHide } = await web('../web/src/store/vault'));
  ({ useChats } = await web('../web/src/store/chats'));
  ({ CanvasStore } = await web('../web/src/canvas/store'));
  ({ toast } = await web('../web/src/ui/overlays'));
});

interface Req {
  method: string;
  url: string;
  body?: any;
  keepalive?: boolean;
}
type Handler = (r: Req) => { status?: number; body?: unknown } | undefined;

let requests: Req[] = [];
let handler: Handler = () => undefined;
const realFetch = globalThis.fetch;

beforeEach(() => {
  requests = [];
  useVault.setState({ files: {} });
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const r: Req = { method: init.method ?? 'GET', url: String(input), body: init.body ? JSON.parse(String(init.body)) : undefined, keepalive: init.keepalive };
    requests.push(r);
    const out = handler(r) ?? { status: 404, body: { error: 'Unbekannte Route' } };
    return new Response(JSON.stringify(out.body ?? {}), { status: out.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A tiny server: one file per path with an mtime; PUT honours ifMtime like the real one. */
function disk(files: Record<string, { content: string; mtime: number }>, opts: { failPut?: () => boolean } = {}): Handler {
  return (r) => {
    if (r.url.startsWith('/api/vault/file?')) {
      const p = new URLSearchParams(r.url.split('?')[1]).get('path')!;
      const f = files[p];
      return f ? { body: { path: p, ...f } } : { status: 404, body: { error: 'Nicht gefunden' } };
    }
    if (r.url === '/api/vault/file' && r.method === 'PUT') {
      if (opts.failPut?.()) return { status: 500, body: { error: 'Platte voll' } };
      const f = files[r.body.path];
      if (f && typeof r.body.ifMtime === 'number' && r.body.ifMtime !== f.mtime) return { status: 409, body: { error: 'Datei wurde inzwischen geändert', mtime: f.mtime } };
      files[r.body.path] = { content: r.body.content, mtime: (f?.mtime ?? 0) + 1 };
      return { body: { mtime: files[r.body.path].mtime } };
    }
    return undefined;
  };
}

describe('#4 saves carry ifMtime; a conflict is marked, not overwritten', () => {
  it('sends the mtime it loaded and marks a 409 as conflict with the disk text', async () => {
    const files = { 'N.md': { content: 'A', mtime: 10 } };
    handler = disk(files);
    await useVault.getState().loadFile('N.md');
    files['N.md'] = { content: 'vom Agenten', mtime: 11 }; // someone else writes in the debounce window
    await useVault.getState().saveFile('N.md', 'meins');
    expect(requests.find((r) => r.method === 'PUT')!.body).toMatchObject({ path: 'N.md', content: 'meins', ifMtime: 10 });
    expect(files['N.md'].content).toBe('vom Agenten');
    expect(useVault.getState().files['N.md']).toMatchObject({ content: 'vom Agenten', mtime: 11, dirty: false, conflict: true, mine: 'meins' });
    useVault.getState().clearConflict('N.md');
    await useVault.getState().saveFile('N.md', 'meins');
    expect(files['N.md'].content).toBe('meins');
  });

  it('keeps the new mtime when the user typed on during a save', async () => {
    const files = { 'T.md': { content: 'A', mtime: 1 } };
    const h = disk(files);
    handler = (r) => {
      if (r.method === 'PUT' && r.body.content === 'AB') useVault.getState().saveFileDebounced('T.md', 'ABC', 30);
      return h(r);
    };
    await useVault.getState().loadFile('T.md');
    await useVault.getState().saveFile('T.md', 'AB');
    await until(() => files['T.md'].content === 'ABC');
    expect(useVault.getState().files['T.md']).toMatchObject({ content: 'ABC', dirty: false });
    expect(useVault.getState().files['T.md'].conflict).toBeFalsy();
  });
});

describe('#15 save errors reach the user', () => {
  it('a failed debounced save sets saveError; retry clears it', async () => {
    let fail = true;
    const files = { 'E.md': { content: 'A', mtime: 1 } };
    handler = disk(files, { failPut: () => fail });
    await useVault.getState().loadFile('E.md');
    useVault.getState().saveFileDebounced('E.md', 'B', 10);
    await until(() => useVault.getState().files['E.md'].saveError);
    expect(useVault.getState().files['E.md']).toMatchObject({ content: 'B', dirty: true, saveError: 'Platte voll' });
    fail = false;
    await useVault.getState().retrySave('E.md');
    expect(useVault.getState().files['E.md']).toMatchObject({ content: 'B', dirty: false });
    expect(useVault.getState().files['E.md'].saveError).toBeUndefined();
    expect(files['E.md'].content).toBe('B');
  });

  it('pending saves leave with keepalive when the page goes away', async () => {
    const files = { 'K.md': { content: 'A', mtime: 3 } };
    handler = disk(files);
    await useVault.getState().loadFile('K.md');
    useVault.getState().saveFileDebounced('K.md', 'zuletzt getippt', 10_000);
    flushOnPageHide();
    const put = requests.find((r) => r.method === 'PUT')!;
    expect(put).toMatchObject({ keepalive: true, body: { path: 'K.md', content: 'zuletzt getippt', ifMtime: 3 } });
  });
});

describe('#21 chats load the live state', () => {
  it('uses /api/chats/get and falls back to the file', async () => {
    const live = { version: 1, id: 'c', provider: 'demo', messages: [{ id: 'm', role: 'assistant', text: 'live', status: 'working' }], createdAt: 1, updatedAt: 1 };
    handler = (r) => (r.url.startsWith('/api/chats/get?') ? { body: live } : undefined);
    await useChats.getState().load('A.chat', true);
    expect(requests[0].url).toBe('/api/chats/get?path=A.chat');
    expect(useChats.getState().byPath['A.chat'].chat?.messages[0].text).toBe('live');

    const fileChat = { ...live, messages: [{ id: 'm', role: 'assistant', text: 'aus der Datei', status: 'done' }] };
    handler = (r) => (r.url.startsWith('/api/vault/file?') ? { body: { path: 'B.chat', content: JSON.stringify(fileChat), mtime: 1 } } : undefined);
    await useChats.getState().load('B.chat', true);
    expect(useChats.getState().byPath['B.chat'].chat?.messages[0].text).toBe('aus der Datei');
  });
});

describe('#4 canvas: a conflict keeps the disk version and re-applies safe moves', () => {
  const node = (id: string, x: number) => ({ id, type: 'text', text: id, x, y: 0, width: 100, height: 50 });

  it('a moved node is moved again on top of what an agent placed meanwhile', async () => {
    const files = { 'C.canvas': { content: JSON.stringify({ nodes: [node('a', 0)], edges: [] }), mtime: 5 } };
    handler = disk(files);
    const cs = new CanvasStore('C.canvas');
    cs.load();
    await until(() => cs.state.doc);
    cs.mutate((d: any) => void (d.nodes[0].x = 300));
    files['C.canvas'] = { content: JSON.stringify({ nodes: [node('a', 0), node('b', 500)], edges: [] }), mtime: 6 };
    await until(() => JSON.parse(files['C.canvas'].content).nodes.find((n: { id: string }) => n.id === 'a').x === 300, 3000);
    const saved = JSON.parse(files['C.canvas'].content);
    expect(saved.nodes.map((n: { id: string }) => n.id).sort()).toEqual(['a', 'b']);
    expect(cs.state.doc!.nodes.map((n: any) => n.id).sort()).toEqual(['a', 'b']);
  });

  it('any other unsaved change loses against the disk, with a note', async () => {
    const files = { 'D.canvas': { content: JSON.stringify({ nodes: [node('a', 0)], edges: [] }), mtime: 5 } };
    handler = disk(files);
    const cs = new CanvasStore('D.canvas');
    cs.load();
    await until(() => cs.state.doc);
    vi.mocked(toast).mockClear();
    cs.mutate((d: any) => void d.nodes.push(node('neu', 900)));
    files['D.canvas'] = { content: JSON.stringify({ nodes: [node('a', 0), node('b', 500)], edges: [] }), mtime: 6 };
    await until(() => cs.state.doc!.nodes.some((n: any) => n.id === 'b'), 3000);
    await sleep(400);
    expect(JSON.parse(files['D.canvas'].content).nodes.map((n: { id: string }) => n.id)).toEqual(['a', 'b']);
    expect(cs.state.doc!.nodes.map((n: any) => n.id)).toEqual(['a', 'b']);
    expect(vi.mocked(toast).mock.calls.some(([text]: [string]) => text.includes('von außen'))).toBe(true);
  });
});
