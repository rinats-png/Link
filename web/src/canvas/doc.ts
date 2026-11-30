import type { CanvasEdge, CanvasFile, CanvasNode } from '@shared/types';

/**
 * Pure helpers for the canvas document: tolerant reading, structural sharing between versions, writing back.
 * No imports from the app so they can be unit-tested in Node.
 */

/** Entries that could not be shown (not an object, no id, no position …). Written back unchanged, never dropped. */
export interface Rejected {
  nodes: unknown[];
  edges: unknown[];
}

export interface ParsedCanvas {
  doc: CanvasFile;
  rejected: Rejected;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** A node the board can draw. Unknown node types pass (they are shown as a placeholder and kept as they are). */
export function isValidNode(n: unknown): n is CanvasNode {
  if (!isObj(n) || typeof n.id !== 'string' || !n.id || typeof n.type !== 'string') return false;
  if (!num(n.x) || !num(n.y) || !num(n.width) || !num(n.height)) return false;
  if (n.type === 'file') return typeof n.file === 'string' && n.file !== '';
  if (n.type === 'text') return typeof n.text === 'string';
  if (n.type === 'link') return typeof n.url === 'string';
  return true;
}

function isValidEdge(e: unknown, ids: Set<string>): e is CanvasEdge {
  return (
    isObj(e) &&
    typeof e.id === 'string' &&
    !!e.id &&
    typeof e.fromNode === 'string' &&
    typeof e.toNode === 'string' &&
    ids.has(e.fromNode) &&
    ids.has(e.toNode)
  );
}

/**
 * Splits a document into what can be shown and what cannot. Throws on text that is not JSON or not a canvas
 * object, so a broken file is reported instead of being overwritten with an empty board.
 */
export function readCanvas(content: string): ParsedCanvas {
  if (!content.trim()) return { doc: { nodes: [], edges: [] }, rejected: { nodes: [], edges: [] } };
  const raw = JSON.parse(content) as unknown;
  if (!isObj(raw)) throw new Error('Die Canvas-Datei ist kein JSON-Canvas-Objekt');
  const rejected: Rejected = { nodes: [], edges: [] };
  const nodes: CanvasNode[] = [];
  const ids = new Set<string>();
  for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (isValidNode(n) && !ids.has(n.id)) {
      ids.add(n.id);
      nodes.push(n);
    } else rejected.nodes.push(n);
  }
  const edges: CanvasEdge[] = [];
  const edgeIds = new Set<string>();
  for (const e of Array.isArray(raw.edges) ? raw.edges : []) {
    if (isValidEdge(e, ids) && !edgeIds.has(e.id)) {
      edgeIds.add(e.id);
      edges.push(e);
    } else rejected.edges.push(e);
  }
  return { doc: { ...(raw as object), nodes, edges } as CanvasFile, rejected };
}

/** The document as it goes back to disk: everything shown plus everything that was set aside on reading. */
export function writeCanvas(doc: CanvasFile, rejected: Rejected): string {
  const out = rejected.nodes.length || rejected.edges.length ? { ...doc, nodes: [...doc.nodes, ...rejected.nodes], edges: [...doc.edges, ...rejected.edges] } : doc;
  return JSON.stringify(out, null, 2) + '\n';
}

/** Deep equality for JSON values. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => sameJson(v, bb[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const ob = b as Record<string, unknown>;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(ob, k) && sameJson((a as Record<string, unknown>)[k], ob[k]));
}

function shareList<T extends { id: string }>(prev: T[], next: T[]): T[] {
  const byId = new Map(prev.map((x) => [x.id, x]));
  let same = prev.length === next.length;
  const out = next.map((x, i) => {
    const p = byId.get(x.id);
    const keep = p && sameJson(p, x) ? p : x;
    if (keep !== prev[i]) same = false;
    return keep;
  });
  return same ? prev : out;
}

/**
 * `next` with every node and edge that did not change taken over from `prev` (same object), so memoized
 * elements of the board skip rendering. Returns `prev` itself when nothing changed at all.
 */
export function shareStructure(prev: CanvasFile | null, next: CanvasFile): CanvasFile {
  if (!prev || prev === next) return next;
  const nodes = shareList(prev.nodes, next.nodes);
  const edges = shareList(prev.edges, next.edges);
  const { nodes: _pn, edges: _pe, ...prevRest } = prev;
  const { nodes: _nn, edges: _ne, ...nextRest } = next;
  if (nodes === prev.nodes && edges === prev.edges && sameJson(prevRest, nextRest)) return prev;
  return { ...next, nodes, edges };
}
