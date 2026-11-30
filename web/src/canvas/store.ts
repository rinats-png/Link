import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CanvasEdge, CanvasFile, CanvasNode } from '@shared/types';
import { flushSave, useVault } from '../store/vault';
import type { Guide, Point, Rect } from './geometry';

/**
 * One store per open .canvas file. The file is the truth: the store parses it, renders from it and
 * writes every change back (debounced). Changes from outside (agents, tessera-ctl, another tab) replace
 * the document as soon as they arrive; while something is dragged, the dragged rects live in `overrides`
 * and are committed onto whatever the document is by then.
 */

export interface View {
  x: number;
  y: number;
  zoom: number;
}

/** Transient visuals of a running gesture (rendered, never saved). */
export interface Temp {
  marquee?: Rect;
  connect?: { from: string; a: Point; aSide: import('@shared/types').CanvasSide; b: Point; target?: string };
  guides?: Guide[];
  dropGroup?: string | null;
}

export interface CanvasState {
  path: string;
  doc: CanvasFile | null;
  /** id → node of `doc`. */
  index: Record<string, CanvasNode>;
  error: string | null;
  /** Rects that differ from the document while a drag/resize is running. */
  overrides: Record<string, Rect>;
  selection: string[];
  selectedEdge: string | null;
  view: View;
  /** Viewport size in screen pixels. */
  size: { width: number; height: number };
  /** Local stacking order (not saved): higher = in front. */
  front: Record<string, number>;
  temp: Temp;
  /** Node/group id whose name is being edited in place. */
  renaming: string | null;
  canUndo: boolean;
  canRedo: boolean;
  /** True while the user drags/resizes something. */
  busy: boolean;
}

export interface MutateOptions {
  /** Push an undo step (default true). */
  record?: boolean;
  /** Consecutive changes with the same key within 1.5 s share one undo step (typing). */
  coalesce?: string;
}

const UNDO_LIMIT = 40;

export interface CanvasController {
  /** Screen point (client coordinates) → world point. */
  toWorld(p: { clientX: number; clientY: number }): Point;
  /** Center of the visible area, in world coordinates. */
  viewCenter(): Point;
  setView(v: View, animate?: boolean): void;
  zoomAt(factor: number, client?: { clientX: number; clientY: number }): void;
  fitAll(): void;
  reveal(target: string): boolean;
  openSearch(): void;
  /** Pans (keeping the zoom) so the element is on screen. */
  ensureVisible(id: string): void;
  focusRoot(): void;
}

export class CanvasStore {
  readonly store: StoreApi<CanvasState>;
  private undoStack: CanvasFile[] = [];
  private redoStack: CanvasFile[] = [];
  private lastCoalesce: { key: string; at: number } | null = null;
  /** Text of the file as last parsed or written by us; anything else in the vault cache is an outside change. */
  private text = '';
  private unsubVault: () => void;
  private frontCounter = 1;
  controller: CanvasController | null = null;
  mounted = 0;

  constructor(readonly path: string) {
    this.store = createStore<CanvasState>(() => ({
      path,
      doc: null,
      index: {},
      error: null,
      overrides: {},
      selection: [],
      selectedEdge: null,
      view: { x: 0, y: 0, zoom: 1 },
      size: { width: 0, height: 0 },
      front: {},
      temp: {},
      renaming: null,
      canUndo: false,
      canRedo: false,
      busy: false,
    }));
    this.unsubVault = useVault.subscribe((s, prev) => {
      const f = s.files[path];
      if (f && f !== prev.files[path]) this.adopt(f.content);
    });
    const cached = useVault.getState().files[path];
    if (cached) this.adopt(cached.content);
  }

  get state(): CanvasState {
    return this.store.getState();
  }

  load(): void {
    useVault
      .getState()
      .loadFile(this.path)
      .then((f) => this.adopt(f.content))
      .catch((err: Error) => this.store.setState({ error: err.message }));
  }

  /** Takes over file content that did not come from us. */
  private adopt(content: string): void {
    if (content === this.text) return;
    this.text = content;
    let doc: CanvasFile;
    try {
      doc = content.trim() ? (JSON.parse(content) as CanvasFile) : { nodes: [], edges: [] };
    } catch {
      this.store.setState({ error: 'Die Canvas-Datei ist kein gültiges JSON' });
      return;
    }
    this.setDoc(normalize(doc));
  }

  private setDoc(doc: CanvasFile): void {
    const index: Record<string, CanvasNode> = {};
    for (const n of doc.nodes) index[n.id] = n;
    const s = this.state;
    const edgeIds = new Set(doc.edges.map((e) => e.id));
    this.store.setState({
      doc,
      index,
      error: null,
      selection: s.selection.filter((id) => index[id]),
      selectedEdge: s.selectedEdge && edgeIds.has(s.selectedEdge) ? s.selectedEdge : null,
    });
  }

  private write(doc: CanvasFile): void {
    const text = JSON.stringify(doc, null, 2) + '\n';
    this.text = text;
    useVault.getState().saveFileDebounced(this.path, text, 250);
  }

  /** Changes the document. `fn` gets a deep copy it may edit in place (or return a new one). */
  mutate(fn: (doc: CanvasFile) => CanvasFile | void, opts: MutateOptions = {}): void {
    const prev = this.state.doc;
    if (!prev) return;
    const draft = structuredClone(prev);
    const next = normalize(fn(draft) ?? draft);
    const record = opts.record ?? true;
    if (record) {
      const now = Date.now();
      const same = opts.coalesce && this.lastCoalesce?.key === opts.coalesce && now - this.lastCoalesce.at < 1500;
      if (!same) {
        this.undoStack.push(prev);
        if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
      }
      this.lastCoalesce = opts.coalesce ? { key: opts.coalesce, at: now } : null;
      this.redoStack = [];
    }
    this.setDoc(next);
    this.store.setState({ canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0 });
    this.write(next);
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev || !this.state.doc) return false;
    this.redoStack.push(this.state.doc);
    this.lastCoalesce = null;
    this.setDoc(prev);
    this.write(prev);
    this.store.setState({ canUndo: this.undoStack.length > 0, canRedo: true });
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next || !this.state.doc) return false;
    this.undoStack.push(this.state.doc);
    this.setDoc(next);
    this.write(next);
    this.store.setState({ canUndo: true, canRedo: this.redoStack.length > 0 });
    return true;
  }

  // ───── convenience ─────

  rectOf(id: string): Rect | null {
    const o = this.state.overrides[id];
    if (o) return o;
    const n = this.state.index[id];
    return n ? { x: n.x, y: n.y, width: n.width, height: n.height } : null;
  }

  select(ids: string[], opts: { add?: boolean; toggle?: boolean } = {}): void {
    const cur = this.state.selection;
    let next = ids;
    if (opts.toggle) {
      const set = new Set(cur);
      for (const id of ids) set.has(id) ? set.delete(id) : set.add(id);
      next = [...set];
    } else if (opts.add) next = [...new Set([...cur, ...ids])];
    if (!opts.toggle) this.bringToFront(ids);
    this.store.setState({ selection: next, selectedEdge: null });
  }

  bringToFront(ids: string[]): void {
    if (ids.length === 0) return;
    const front = { ...this.state.front };
    for (const id of ids) front[id] = ++this.frontCounter;
    this.store.setState({ front });
  }

  addNode(node: CanvasNode, opts?: MutateOptions): void {
    this.mutate((d) => void d.nodes.push(node), opts);
  }

  updateNode(id: string, patch: Partial<CanvasNode>, opts?: MutateOptions): void {
    this.mutate((d) => {
      const n = d.nodes.find((x) => x.id === id);
      if (n) Object.assign(n, patch);
    }, opts);
  }

  updateEdge(id: string, patch: Partial<CanvasEdge>, opts?: MutateOptions): void {
    this.mutate((d) => {
      const e = d.edges.find((x) => x.id === id);
      if (e) Object.assign(e, patch);
    }, opts);
  }

  /** Removes nodes and their edges; returns what was removed (for "Rückgängig"). */
  removeNodes(ids: string[]): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
    const set = new Set(ids);
    const doc = this.state.doc;
    if (!doc) return { nodes: [], edges: [] };
    const nodes = doc.nodes.filter((n) => set.has(n.id));
    const edges = doc.edges.filter((e) => set.has(e.fromNode) || set.has(e.toNode));
    this.mutate((d) => {
      d.nodes = d.nodes.filter((n) => !set.has(n.id));
      d.edges = d.edges.filter((e) => !set.has(e.fromNode) && !set.has(e.toNode));
    });
    return { nodes, edges };
  }

  dispose(): void {
    this.unsubVault();
    void flushSave(this.path);
  }
}

function normalize(doc: CanvasFile): CanvasFile {
  return { ...doc, nodes: Array.isArray(doc.nodes) ? doc.nodes : [], edges: Array.isArray(doc.edges) ? doc.edges : [] };
}

const stores = new Map<string, CanvasStore>();

/** The store of a canvas (created on first use, kept while the app runs). */
export function getCanvasStore(path: string): CanvasStore {
  let s = stores.get(path);
  if (!s) {
    s = new CanvasStore(path);
    stores.set(path, s);
  }
  return s;
}

export function dropCanvasStore(path: string): void {
  stores.get(path)?.dispose();
  stores.delete(path);
}

export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
