import type { CanvasEdge, CanvasFile, CanvasGroupNode, CanvasNode, ChatFile, EntryKind, FocusFile } from '@shared/types';
import { api } from '../lib/api';
import { basename, dirname, displayName, kindOfPath } from '../lib/paths';
import { useVault } from '../store/vault';
import { useTabs } from '../store/tabs';
import { toast } from '../ui/overlays';
import { bounds, center, contains, groupMembers, rectOf, type Point, type Rect } from './geometry';
import { newId, type CanvasStore } from './store';
import { handleConnect } from './api';
import { safeHttpUrl } from '../lib/urls';

/** Default node sizes per kind (world px). */
export const NODE_SIZE: Partial<Record<EntryKind, [number, number]>> = {
  chat: [460, 560],
  note: [380, 320],
  card: [480, 380],
  image: [360, 280],
  web: [520, 400],
  canvas: [400, 300],
  focus: [400, 300],
};
const FALLBACK: [number, number] = [320, 220];
export const sizeFor = (kind: EntryKind): [number, number] => NODE_SIZE[kind] ?? FALLBACK;

const folderOf = (canvasPath: string) => dirname(canvasPath);

/** Creates a vault file of `kind` next to the canvas and puts it at `at` (top-center anchor). */
export async function createAt(store: CanvasStore, kind: 'chat' | 'note' | 'card', at: Point): Promise<CanvasNode | null> {
  try {
    const entry = await useVault.getState().create(folderOf(store.path), kind);
    const [w, h] = sizeFor(kind);
    const node: CanvasNode = { id: newId(), type: 'file', file: entry.path, x: Math.round(at.x - w / 2), y: Math.round(at.y - 20), width: w, height: h };
    store.addNode(node);
    store.select([node.id]);
    return node;
  } catch (err) {
    toast(`Anlegen ging nicht: ${(err as Error).message}`);
    return null;
  }
}

export function addFrame(store: CanvasStore, rect: Rect, label = 'Rahmen', extra: Partial<CanvasGroupNode> = {}): CanvasGroupNode {
  const node: CanvasGroupNode = { id: newId(), type: 'group', label, ...roundRect(rect), ...extra };
  store.addNode(node);
  store.select([node.id]);
  store.store.setState({ renaming: node.id });
  return node;
}

export function addLink(store: CanvasStore, url: string, at: Point): void {
  const [w, h] = sizeFor('web');
  const node: CanvasNode = { id: newId(), type: 'link', url: normalizeUrl(url), x: Math.round(at.x - w / 2), y: Math.round(at.y - 20), width: w, height: h };
  store.addNode(node);
  store.select([node.id]);
}

export const isUrl = (s: string) => /^(https?:\/\/|www\.)[^\s]+$/i.test(s.trim());
/** http(s) form of a pasted/typed address; anything else is kept as typed (and never loaded, see lib/urls.ts). */
export const normalizeUrl = (s: string) => safeHttpUrl(s) ?? s.trim();

const roundRect = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });

/** Nodes that move with the given ones: selected frames take what is inside them along. */
export function withMembers(store: CanvasStore, ids: string[]): string[] {
  const doc = store.state.doc;
  if (!doc) return ids;
  const all = new Set(ids);
  const nodes = doc.nodes.map((n) => ({ ...rectOf(n), id: n.id }));
  for (const id of ids) {
    const n = store.state.index[id];
    if (n?.type === 'group') for (const m of groupMembers({ ...rectOf(n), id }, nodes)) all.add(m);
  }
  return [...all];
}

// ───────────── remove ─────────────

export function removeFromCanvas(store: CanvasStore, ids: string[]): void {
  if (ids.length === 0) return;
  const removed = store.removeNodes(ids);
  store.store.setState({ selection: [] });
  const label = removed.nodes.length === 1 ? nodeLabel(removed.nodes[0]!) : `${removed.nodes.length} Elemente`;
  toast(`${label} vom Canvas genommen`, {
    action: {
      label: 'Rückgängig',
      onSelect: () =>
        store.mutate((d) => {
          const have = new Set(d.nodes.map((n) => n.id));
          d.nodes.push(...removed.nodes.filter((n) => !have.has(n.id)));
          const haveE = new Set(d.edges.map((e) => e.id));
          d.edges.push(...removed.edges.filter((e) => !haveE.has(e.id)));
        }),
    },
  });
}

export function nodeLabel(n: CanvasNode): string {
  switch (n.type) {
    case 'file':
      return displayName(n.file);
    case 'group':
      return n.label || 'Rahmen';
    case 'link':
      return hostOf(n.url);
    case 'text':
      return firstLine(n.text) || 'Text';
  }
}
export const hostOf = (url: string) => {
  try {
    return new URL(normalizeUrl(url)).host || url;
  } catch {
    return url;
  }
};
const firstLine = (s: string) => s.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').slice(0, 60) ?? '';

// ───────────── arrange ─────────────

/** Selection → frame around it (Strg+G). */
export function groupSelection(store: CanvasStore): void {
  const ids = store.state.selection;
  const rects = ids.map((id) => store.rectOf(id)).filter((r): r is Rect => !!r);
  const b = bounds(rects);
  if (!b) return;
  const pad = 32;
  addFrame(store, { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 });
}

/** Lines the selected items up in a tidy grid with one size. */
export function arrangeGrid(store: CanvasStore): void {
  const items = store.state.selection.map((id) => store.state.index[id]).filter((n): n is CanvasNode => !!n && n.type !== 'group');
  if (items.length < 2) return;
  const b = bounds(items.map(rectOf))!;
  const median = (xs: number[]) => [...xs].sort((a, c) => a - c)[Math.floor(xs.length / 2)]!;
  const w = median(items.map((n) => n.width));
  const h = median(items.map((n) => n.height));
  const cols = Math.ceil(Math.sqrt(items.length * (h / w) * 1.6));
  const gap = 40;
  const sorted = [...items].sort((a, c) => (Math.abs(a.y - c.y) > h / 2 ? a.y - c.y : a.x - c.x));
  const pos = new Map(sorted.map((n, i) => [n.id, { x: b.x + (i % cols) * (w + gap), y: b.y + Math.floor(i / cols) * (h + gap) }]));
  store.mutate((d) => {
    for (const n of d.nodes) {
      const p = pos.get(n.id);
      if (!p) continue;
      n.x = Math.round(p.x);
      n.y = Math.round(p.y);
      if (kindOfNode(n) === 'image') {
        const ratio = n.height / n.width;
        n.width = Math.round(w);
        n.height = Math.round(w * ratio);
      } else {
        n.width = Math.round(w);
        n.height = Math.round(h);
      }
    }
  });
}

export const kindOfNode = (n: CanvasNode): EntryKind | 'text' | 'link' | 'group' =>
  n.type === 'file' ? kindOfPath(n.file) : n.type;

/** Grows the smallest frame around `ids`' centers to fit them, if they stick out. */
export function growFrames(store: CanvasStore, ids: string[]): void {
  const doc = store.state.doc;
  if (!doc) return;
  const groups = doc.nodes.filter((n): n is CanvasGroupNode => n.type === 'group' && !ids.includes(n.id));
  const patches = new Map<string, Rect>();
  for (const id of ids) {
    const n = store.state.index[id];
    if (!n || n.type === 'group') continue;
    const c = center(n);
    const g = groups.filter((gr) => contains(patches.get(gr.id) ?? gr, c)).sort((a, b2) => a.width * a.height - b2.width * b2.height)[0];
    if (!g) continue;
    const cur = patches.get(g.id) ?? rectOf(g);
    const pad = 24;
    const x0 = Math.min(cur.x, n.x - pad);
    const y0 = Math.min(cur.y, n.y - pad);
    const x1 = Math.max(cur.x + cur.width, n.x + n.width + pad);
    const y1 = Math.max(cur.y + cur.height, n.y + n.height + pad);
    if (x0 !== cur.x || y0 !== cur.y || x1 !== cur.x + cur.width || y1 !== cur.y + cur.height)
      patches.set(g.id, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  if (patches.size === 0) return;
  store.mutate(
    (d) => {
      for (const n of d.nodes) {
        const p = patches.get(n.id);
        if (p) Object.assign(n, roundRect(p));
      }
    },
    { record: false },
  );
}

/** Frame shrinks/grows to what is inside it. */
export function fitFrame(store: CanvasStore, groupId: string): void {
  const g = store.state.index[groupId];
  const doc = store.state.doc;
  if (!g || !doc) return;
  const members = groupMembers({ ...rectOf(g), id: g.id }, doc.nodes.map((n) => ({ ...rectOf(n), id: n.id })));
  const b = bounds(members.map((id) => rectOf(store.state.index[id]!)));
  if (!b) return;
  const pad = 32;
  store.updateNode(groupId, roundRect({ x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 }));
}

// ───────────── focus ─────────────

export async function openFocus(store: CanvasStore, ids: string[]): Promise<void> {
  const items = ids
    .map((id) => store.state.index[id])
    .filter((n): n is Extract<CanvasNode, { type: 'file' }> => n?.type === 'file')
    .map((n) => n.file);
  if (items.length === 0) {
    toast('Wähle Chats, Notizen oder Karten für einen Fokus');
    return;
  }
  const folder = folderOf(store.path);
  const vault = useVault.getState();
  const siblings = Object.values(vault.index).filter((e) => e.kind === 'focus' && dirname(e.path) === folder);
  const key = [...items].sort().join('\n');
  for (const e of siblings) {
    try {
      const f = JSON.parse((await vault.loadFile(e.path)).content) as FocusFile;
      if ([...(f.items ?? [])].sort().join('\n') === key) {
        useTabs.getState().open(e.path);
        return;
      }
    } catch {
      /* unreadable focus file: ignore */
    }
  }
  const taken = new Set(siblings.map((e) => e.name));
  let n = 1;
  while (taken.has(`Fokus ${n}`)) n++;
  try {
    const entry = await vault.create(folder, 'focus', `Fokus ${n}`);
    const file: FocusFile = { version: 1, items, layout: 'tiles', canvas: store.path };
    await vault.saveFile(entry.path, JSON.stringify(file, null, 2) + '\n');
    useTabs.getState().open(entry.path);
  } catch (err) {
    toast(`Fokus ging nicht: ${(err as Error).message}`);
  }
}

// ───────────── copy / paste ─────────────

interface Clip {
  canvas: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  at: number;
}
let clip: Clip | null = null;
export const CLIP_MARKER = 'tessera-canvas-clip:';

export function copySelection(store: CanvasStore): string | null {
  const doc = store.state.doc;
  const ids = withMembers(store, store.state.selection);
  if (!doc || ids.length === 0) return null;
  const set = new Set(ids);
  clip = {
    canvas: store.path,
    nodes: structuredClone(doc.nodes.filter((n) => set.has(n.id))),
    edges: structuredClone(doc.edges.filter((e) => set.has(e.fromNode) && set.has(e.toNode))),
    at: Date.now(),
  };
  return CLIP_MARKER + clip.at;
}

export const hasClip = () => clip !== null;

/** Pastes the internal clipboard; files are duplicated (chats start fresh with the same settings). */
export async function pasteClip(store: CanvasStore, at?: Point): Promise<void> {
  if (!clip) return;
  const src = clip;
  const b = bounds(src.nodes.map(rectOf))!;
  const dx = at ? at.x - b.x : 40;
  const dy = at ? at.y - b.y : 40;
  const folder = folderOf(store.path);
  const idMap = new Map<string, string>();
  const nodes: CanvasNode[] = [];
  for (const n of src.nodes) {
    const copy = { ...structuredClone(n), id: newId(), x: Math.round(n.x + dx), y: Math.round(n.y + dy) } as CanvasNode;
    if (copy.type === 'file') {
      const file = await duplicateFile(copy.file, folder).catch((err: Error) => {
        toast(`Kopie von „${displayName(copy.file)}“ ging nicht: ${err.message}`);
        return null;
      });
      if (!file) continue;
      copy.file = file;
    }
    idMap.set(n.id, copy.id);
    nodes.push(copy);
  }
  const edges = src.edges
    .filter((e) => idMap.has(e.fromNode) && idMap.has(e.toNode))
    .map((e) => ({ ...e, id: newId(), fromNode: idMap.get(e.fromNode)!, toNode: idMap.get(e.toNode)! }));
  if (nodes.length === 0) return;
  store.mutate((d) => {
    d.nodes.push(...nodes);
    d.edges.push(...edges);
  });
  store.select(nodes.map((n) => n.id));
}

const copyName = (path: string) => `${displayName(path)} Kopie`;

async function duplicateFile(path: string, folder: string): Promise<string> {
  const kind = kindOfPath(path);
  const vault = useVault.getState();
  if (kind === 'chat') {
    const src = JSON.parse((await api.vault.read(path)).content) as ChatFile;
    const entry = await vault.create(folder, 'chat', copyName(path));
    await api.chats
      .setMeta(entry.path, {
        provider: src.provider,
        model: src.model,
        permission: src.permission,
        icon: src.icon,
        instructions: src.instructions,
        effort: src.effort,
      })
      .catch(() => undefined);
    return entry.path;
  }
  if (kind === 'image' || kind === 'other') {
    const blob = await (await fetch(api.vault.rawUrl(path))).blob();
    const ext = basename(path).slice(displayName(path).length);
    const entry = await api.upload(folder, blob, copyName(path) + ext);
    await vault.refresh();
    return entry.path;
  }
  if (kind === 'folder') throw new Error('Ordner lassen sich nicht kopieren');
  const { content } = await api.vault.read(path);
  const entry = await vault.create(folder, kind, copyName(path));
  await vault.saveFile(entry.path, content);
  return entry.path;
}

// ───────────── drop / paste from outside ─────────────

const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp|svg\+xml|avif)$/;

export async function placeImages(store: CanvasStore, files: File[], at: Point): Promise<void> {
  const images = files.filter((f) => IMAGE_TYPES.test(f.type));
  if (images.length === 0) {
    if (files.length) toast('Nur Bilder lassen sich auf die Canvas legen');
    return;
  }
  const { width: vw, height: vh, zoom } = { ...store.state.size, zoom: store.state.view.zoom };
  const maxW = vw / 2 / zoom;
  const maxH = vh / 2 / zoom;
  let x = at.x;
  const ids: string[] = [];
  const nodes: CanvasNode[] = [];
  for (const f of images) {
    try {
      const name = f.name && f.name !== 'image.png' ? f.name : `Bild ${new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-')}.${f.type.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png'}`;
      const [entry, dim] = await Promise.all([api.upload(folderOf(store.path), f, name), imageSize(f)]);
      const s = Math.min(1, maxW / dim.width, maxH / dim.height);
      const w = Math.max(80, Math.round(dim.width * s));
      const h = Math.max(60, Math.round(dim.height * s));
      const node: CanvasNode = { id: newId(), type: 'file', file: entry.path, x: Math.round(x), y: Math.round(at.y), width: w, height: h };
      x += w + 24;
      nodes.push(node);
      ids.push(node.id);
    } catch (err) {
      toast(`Bild ging nicht: ${(err as Error).message}`);
    }
  }
  if (nodes.length === 0) return;
  void useVault.getState().refresh();
  store.mutate((d) => void d.nodes.push(...nodes));
  store.select(ids);
}

function imageSize(f: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth || 360, height: img.naturalHeight || 280 });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve({ width: 360, height: 280 });
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

/** A vault path dragged from the sidebar. A folder becomes a frame with its files in a grid. */
export function placeVaultPath(store: CanvasStore, path: string, at: Point): void {
  const vault = useVault.getState();
  const entry = vault.index[path];
  const doc = store.state.doc;
  if (!doc || path === store.path) return;
  if (entry?.kind === 'folder') {
    const files = (entry.children ?? []).filter((c) => c.kind !== 'folder' && c.path !== store.path);
    const gap = 40;
    const cols = Math.max(1, Math.ceil(Math.sqrt(files.length)));
    const cell = files.map((f) => sizeFor(f.kind));
    const cw = Math.max(320, ...cell.map((c) => c[0]));
    const ch = Math.max(220, ...cell.map((c) => c[1]));
    const pad = 32;
    const nodes: CanvasNode[] = files.map((f, i) => {
      const [w, h] = sizeFor(f.kind);
      return { id: newId(), type: 'file', file: f.path, x: Math.round(at.x + pad + (i % cols) * (cw + gap)), y: Math.round(at.y + pad + Math.floor(i / cols) * (ch + gap)), width: w, height: h };
    });
    const rows = Math.max(1, Math.ceil(files.length / cols));
    const group: CanvasGroupNode = {
      id: newId(),
      type: 'group',
      label: entry.name,
      x: Math.round(at.x),
      y: Math.round(at.y),
      width: Math.max(360, Math.min(files.length, cols) * (cw + gap) - gap + pad * 2),
      height: Math.max(240, rows * (ch + gap) - gap + pad * 2),
    };
    store.mutate((d) => {
      const present = new Set(files.map((f) => f.path));
      d.nodes = d.nodes.filter((n) => !(n.type === 'file' && present.has(n.file)));
      d.nodes.push(group, ...nodes);
    });
    store.select([group.id]);
    return;
  }
  const kind = entry?.kind ?? kindOfPath(path);
  const existing = doc.nodes.find((n) => n.type === 'file' && n.file === path);
  if (existing) {
    store.updateNode(existing.id, { x: Math.round(at.x - existing.width / 2), y: Math.round(at.y - 20) });
    store.select([existing.id]);
    return;
  }
  const [w, h] = sizeFor(kind);
  const node: CanvasNode = { id: newId(), type: 'file', file: path, x: Math.round(at.x - w / 2), y: Math.round(at.y - 20), width: w, height: h };
  store.addNode(node);
  store.select([node.id]);
}

// ───────────── edges ─────────────

export function connect(store: CanvasStore, from: string, fromSide: CanvasEdge['fromSide'], to: string, toSide: CanvasEdge['toSide']): void {
  if (from === to) return;
  const doc = store.state.doc;
  if (doc?.edges.some((e) => e.fromNode === from && e.toNode === to)) return;
  const edge: CanvasEdge = { id: newId(), fromNode: from, fromSide, toNode: to, toSide };
  if (handleConnect(store, edge)) return;
  store.mutate((d) => void d.edges.push(edge));
}

/** Smallest frame containing both ends of an edge (for the edge menu context). */
export function groupOfEdge(doc: CanvasFile, edge: CanvasEdge): CanvasGroupNode | undefined {
  const a = doc.nodes.find((n) => n.id === edge.fromNode);
  const b = doc.nodes.find((n) => n.id === edge.toNode);
  if (!a || !b) return undefined;
  return doc.nodes
    .filter((n): n is CanvasGroupNode => n.type === 'group' && contains(n, center(a)) && contains(n, center(b)))
    .sort((x, y) => x.width * x.height - y.width * y.height)[0];
}

export const EDGE_MODE_LABEL: Record<string, string> = {
  'one-free': 'ein freier Chat',
  'wait-all': 'auf alle warten',
  'ask-first': 'erst fragen',
};

