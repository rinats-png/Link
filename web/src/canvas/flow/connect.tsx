import { ArrowLeftRight, ArrowRight, Merge } from 'lucide-react';
import type { CanvasEdge, CanvasFile, CanvasGroupNode, CanvasNode, CanvasSide } from '@shared/types';
import { displayName, kindOfPath } from '../../lib/paths';
import { toast, type MenuItem } from '../../ui/overlays';
import { registerConnectHandler, type CanvasStore } from '../api';
import { bounds, center, contains, edgeEnds, edgePath, rectOf, sideToward, type Rect } from '../geometry';
import { newId } from '../store';
import { markStep } from '../../store/firstSteps';

/**
 * Connecting agents by hand: an arrow from a chat to a chat, note or card is a connection. When one of its ends
 * lies in no flow, a flow ("Verbindung") grows around everything joined by arrows, or the flow of the other end
 * grows to take it in. Two chats with an arrow each way alternate; the arrow back carries the round count.
 */

export const DEFAULT_ROUNDS = 3;
const PAD = 40;

const kindOf = (n: CanvasNode | undefined) => (n?.type === 'file' ? kindOfPath(n.file) : 'other');
const isChat = (n: CanvasNode | undefined) => kindOf(n) === 'chat';
const carries = (doc: CanvasFile, e: CanvasEdge) => {
  const a = doc.nodes.find((n) => n.id === e.fromNode);
  const b = doc.nodes.find((n) => n.id === e.toNode);
  return isChat(a) && ['chat', 'note', 'card'].includes(kindOf(b));
};
const nameOf = (doc: CanvasFile, id: string) => {
  const n = doc.nodes.find((x) => x.id === id);
  return n?.type === 'file' ? displayName(n.file) : 'Element';
};

/** The smallest flow frame around the node's centre. */
function flowOf(doc: CanvasFile, node: CanvasNode): CanvasGroupNode | undefined {
  const c = center(node);
  return doc.nodes
    .filter((g): g is CanvasGroupNode => g.type === 'group' && !!g.flow && g.id !== node.id && contains(g, c))
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];
}

function nextName(doc: CanvasFile): string {
  const used = new Set(doc.nodes.filter((n) => n.type === 'group').map((n) => (n as CanvasGroupNode).label?.trim()));
  if (!used.has('Verbindung')) return 'Verbindung';
  let i = 2;
  while (used.has(`Verbindung ${i}`)) i++;
  return `Verbindung ${i}`;
}

/** Where the round count of a pair's arrow back sits (its curve can dip far below the chats). */
function roundsRect(doc: CanvasFile, e: CanvasEdge): Rect | null {
  const a = doc.nodes.find((n) => n.id === e.fromNode);
  const b = doc.nodes.find((n) => n.id === e.toNode);
  if (e.tries === undefined || !a || !b) return null;
  const ends = edgeEnds(e, rectOf(a), rectOf(b));
  const { mid } = edgePath(ends.a, ends.aSide, ends.b, ends.bSide);
  return { x: mid.x - 50, y: mid.y - 14, width: 100, height: 28 };
}

const pad = (r: Rect): Rect => ({ x: Math.round(r.x - PAD), y: Math.round(r.y - PAD), width: Math.round(r.width + PAD * 2), height: Math.round(r.height + PAD * 2) });

export interface Connected {
  edges: CanvasEdge[];
  /** The flow frame that was made or grown, if any. */
  flow?: { id: string; created: boolean };
}

/**
 * Adds `edges` (duplicates skipped) and, if they connect agents across a flow's border, makes or grows the
 * flow — all in one undo step. Returns null when nothing was new.
 */
export function connectEdges(store: CanvasStore, wanted: CanvasEdge[]): Connected | null {
  const doc = store.state.doc;
  if (!doc) return null;
  const edges = wanted.filter(
    (e, i) => e.fromNode !== e.toNode && !doc.edges.some((x) => x.fromNode === e.fromNode && x.toNode === e.toNode) && wanted.findIndex((w) => w.fromNode === e.fromNode && w.toNode === e.toNode) === i,
  );
  if (!edges.length) return null;
  const all = [...doc.edges, ...edges];
  // The arrow back of a pair of chats carries the round count, so its label shows it.
  for (const e of edges) {
    const reverse = all.find((r) => r.fromNode === e.toNode && r.toNode === e.fromNode);
    const a = doc.nodes.find((n) => n.id === e.fromNode);
    const b = doc.nodes.find((n) => n.id === e.toNode);
    if (reverse && isChat(a) && isChat(b) && e.tries === undefined && reverse.tries === undefined) e.tries = DEFAULT_ROUNDS;
  }

  let flow: { group: CanvasGroupNode; created: boolean; rect: Rect } | undefined;
  const ends = [...new Set(edges.filter((e) => carries(doc, e)).flatMap((e) => [e.fromNode, e.toNode]))]
    .map((id) => doc.nodes.find((n) => n.id === id))
    .filter((n): n is CanvasNode => !!n);
  const loose = ends.filter((n) => !flowOf(doc, n));
  // The flow frame also takes in the round count of a pair, so it is seen as part of it.
  const labels = edges.map((e) => roundsRect(doc, e)).filter((r): r is Rect => !!r);
  if (loose.length) {
    const existing = ends.map((n) => flowOf(doc, n)).find((g): g is CanvasGroupNode => !!g);
    // Everything joined to the ends by arrows that is not in another flow.
    const seen = new Set<string>();
    const stack = ends.map((n) => n.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      const node = doc.nodes.find((n) => n.id === id);
      if (!node || node.type === 'group') continue;
      const own = flowOf(doc, node);
      if (own && own.id !== existing?.id) continue;
      seen.add(id);
      for (const e of all) {
        if (e.fromNode === id) stack.push(e.toNode);
        if (e.toNode === id) stack.push(e.fromNode);
      }
    }
    const rects = [...seen].map((id) => rectOf(doc.nodes.find((n) => n.id === id)!));
    const around = pad(bounds([...rects, ...labels])!);
    if (existing) {
      const grown = bounds([rectOf(existing), around])!;
      flow = { group: existing, created: false, rect: grown };
    } else {
      flow = { group: { id: newId(), type: 'group', label: nextName(doc), ...around, flow: { freshRuns: false } }, created: true, rect: around };
    }
  } else if (labels.length) {
    const own = ends.map((n) => flowOf(doc, n)).find((g): g is CanvasGroupNode => !!g);
    const grown = own && bounds([rectOf(own), pad(bounds(labels)!)])!;
    if (own && grown && (grown.width !== own.width || grown.height !== own.height)) flow = { group: own, created: false, rect: grown };
  }

  store.mutate((d) => {
    d.edges.push(...edges);
    if (!flow) return;
    if (flow.created) d.nodes.unshift(flow.group);
    else {
      const g = d.nodes.find((n) => n.id === flow!.group.id);
      if (g) Object.assign(g, flow.rect);
    }
  });
  return { edges, flow: flow && { id: flow.group.id, created: flow.created } };
}

/** "Rückgängig" of a connection: one undo step if nothing happened since, else exactly what it added. */
function undoAction(store: CanvasStore, done: Connected, before: CanvasFile) {
  const after = store.state.doc;
  return () => {
    if (store.state.doc === after && store.undo()) return;
    const ids = new Set(done.edges.map((e) => e.id));
    const old = done.flow && !done.flow.created ? before.nodes.find((n) => n.id === done.flow!.id) : undefined;
    store.mutate((d) => {
      d.edges = d.edges.filter((e) => !ids.has(e.id));
      if (done.flow?.created) d.nodes = d.nodes.filter((n) => n.id !== done.flow!.id);
      else if (old) {
        const g = d.nodes.find((n) => n.id === old.id);
        if (g) Object.assign(g, rectOf(old));
      }
    });
  };
}

function say(store: CanvasStore, done: Connected, before: CanvasFile, text: string) {
  markStep('connect');
  toast(`${text}. Schreib einem der Chats, dann geht es los.`, { action: { label: 'Rückgängig', onSelect: undoAction(store, done, before) } });
}

// ───────────── an arrow drawn by hand ─────────────

registerConnectHandler((store, edge) => {
  const before = store.state.doc;
  if (!before) return false;
  const a = before.nodes.find((n) => n.id === edge.fromNode);
  const b = before.nodes.find((n) => n.id === edge.toNode);
  // Arrows between notes, texts and the like stay a drawing.
  if (!isChat(a) || !['chat', 'note', 'card'].includes(kindOf(b))) return false;
  const done = connectEdges(store, [edge]);
  if (!done) return true;
  const A = nameOf(before, edge.fromNode);
  const B = nameOf(before, edge.toNode);
  const e = done.edges[0]!;
  if (e.tries !== undefined) say(store, done, before, `Verbunden: ${B} und ${A} antworten einander im Wechsel · ${e.tries} Runden`);
  else if (done.flow) say(store, done, before, `Verbunden: Antworten von ${A} gehen an ${B}`);
  return true;
});

// ───────────── "Verbinden" in the selection toolbar ─────────────

/** Left to right, top to bottom (a row is what overlaps in height). */
export function readingOrder(nodes: CanvasNode[]): CanvasNode[] {
  return [...nodes].sort((a, b) => (Math.abs(a.y - b.y) > Math.min(a.height, b.height) / 2 ? a.y - b.y : a.x - b.x));
}

function arrow(from: CanvasNode, to: CanvasNode, extra: Partial<CanvasEdge> = {}): CanvasEdge {
  return { id: newId(), fromNode: from.id, fromSide: sideToward(from, center(to)), toNode: to.id, toSide: sideToward(to, center(from)), ...extra };
}

/** The arrow back of a pair runs under (or beside) the pair, so the two arrows do not lie on top of each other. */
function arrowBack(from: CanvasNode, to: CanvasNode): CanvasEdge {
  const dx = Math.abs(center(from).x - center(to).x);
  const dy = Math.abs(center(from).y - center(to).y);
  const side: CanvasSide = dx >= dy ? 'bottom' : 'left';
  return { id: newId(), fromNode: from.id, fromSide: side, toNode: to.id, toSide: side, tries: DEFAULT_ROUNDS };
}

export function connectMenuItems(store: CanvasStore, ids: string[]): MenuItem[] {
  const index = store.state.index;
  const chats = ids.map((id) => index[id]).filter((n): n is CanvasNode => isChat(n));
  const ordered = readingOrder(chats);
  const icon = (C: typeof ArrowRight) => <C size={14} strokeWidth={1.75} />;
  const run = (edges: CanvasEdge[], text: () => string) => () => {
    const before = store.state.doc;
    if (!before) return;
    const done = connectEdges(store, edges);
    if (!done) return toast('Diese Chats sind schon so verbunden');
    say(store, done, before, text());
  };
  const names = (ns: CanvasNode[]) => ns.map((n) => nameOf(store.state.doc!, n.id));
  const last = chats[chats.length - 1];
  const others = chats.slice(0, -1);
  return [
    {
      label: 'Im Wechsel',
      icon: icon(ArrowLeftRight),
      hint: chats.length === 2 ? `${DEFAULT_ROUNDS} Runden` : 'genau 2 Chats',
      disabled: chats.length !== 2,
      onSelect: () => {
        const [a, b] = ordered as [CanvasNode, CanvasNode];
        const [A, B] = names([a, b]);
        run([arrow(a, b), arrowBack(b, a)], () => `Verbunden: ${A} und ${B} antworten einander im Wechsel · ${DEFAULT_ROUNDS} Runden`)();
      },
    },
    {
      label: 'Der Reihe nach',
      icon: icon(ArrowRight),
      hint: chats.length >= 2 ? names(ordered).join(' → ') : undefined,
      disabled: chats.length < 2,
      onSelect: run(
        ordered.slice(1).map((n, i) => arrow(ordered[i]!, n)),
        () => `Verbunden: ${names(ordered).join(' → ')}`,
      ),
    },
    {
      label: 'Alle an einen',
      icon: icon(Merge),
      hint: chats.length >= 3 && last ? `an ${names([last])[0]}` : 'ab 3 Chats',
      disabled: chats.length < 3,
      onSelect: () => last && run(others.map((n) => arrow(n, last, { mode: 'wait-all' })), () => `Verbunden: ${names(others).join(', ')} → ${names([last])[0]} (wartet auf alle)`)(),
    },
  ];
}

// ───────────── round count of a pair ─────────────

/** The pair partner of `e` (two chats, an arrow each way), or undefined. */
export function reverseOf(edges: CanvasEdge[], e: CanvasEdge, isChatNode: (id: string) => boolean): CanvasEdge | undefined {
  if (e.fromNode === e.toNode || !isChatNode(e.fromNode) || !isChatNode(e.toNode)) return undefined;
  return edges.find((r) => r.fromNode === e.toNode && r.toNode === e.fromNode);
}

/** Rounds of a pair as the engine counts them: 0 on either arrow = no limit, else the larger number, default 3. */
export function roundsOf(e: CanvasEdge, reverse: CanvasEdge): number {
  const set = [e.tries, reverse.tries].filter((v): v is number => typeof v === 'number' && v >= 0);
  return !set.length ? DEFAULT_ROUNDS : set.includes(0) ? 0 : Math.max(...set);
}

export const roundsText = (n: number) => (n === 0 ? 'ohne Rundengrenze' : n === 1 ? '1 Runde' : `${n} Runden`);

/** "3 Runden" on the arrow back of a pair (the one carrying `tries`, else the later one); null elsewhere. */
export function roundsLabel(edges: CanvasEdge[], e: CanvasEdge, isChatNode: (id: string) => boolean): string | null {
  const r = reverseOf(edges, e, isChatNode);
  if (!r) return null;
  const mine = e.tries !== undefined ? true : r.tries !== undefined ? false : edges.indexOf(e) > edges.indexOf(r);
  return mine ? roundsText(roundsOf(e, r)) : null;
}
