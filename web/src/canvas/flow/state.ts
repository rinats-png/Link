import { useMemo } from 'react';
import { create } from 'zustand';
import type { CanvasEdge, CanvasFile, CanvasGroupNode, CanvasNode, FlowLogEntry, FlowWaitingItem, ServerEvent } from '@shared/types';
import { ApiError, api } from '../../lib/api';
import { subscribe } from '../../lib/ws';
import { useChats } from '../../store/chats';
import { useTabs } from '../../store/tabs';
import { useVault } from '../../store/vault';
import { displayName } from '../../lib/paths';
import { toast } from '../../ui/overlays';
import { getCanvasStore, revealInCanvas, useFlowVisuals } from '../api';
import { groupMembers, rectOf } from '../geometry';

/**
 * Live state of the flows on open canvases. Fed by `flow.*` server events (and by `window.__tesseraFlow.emit`
 * in dev/test builds) plus one load per flow when its frame mounts. Of canvases nobody shows only what waits for
 * the user is kept (for "Braucht dich"); their other events are ignored.
 */

export type RunState = 'running' | 'waiting' | 'paused' | 'done' | 'stopped';
export type WaitingItem = FlowWaitingItem;

export interface FlowLive {
  runId?: string;
  state?: RunState;
  paused: boolean;
  waiting: WaitingItem[];
  /** When the last run finished (for "fertig · vor 3 min"). */
  doneAt?: number;
  /** Hand-overs per arrow in this run and the arrow of the latest one (for "Runde 2 von 3"). */
  hops?: Record<string, number>;
  lastEdge?: string;
  /** Bumped on every event of this flow (log panel reloads on it). */
  tick: number;
}

const EMPTY: FlowLive = { paused: false, waiting: [], tick: 0 };
export const flowKey = (canvas: string, groupId: string) => `${canvas}#${groupId}`;

export const useFlowLive = create<{ flows: Record<string, FlowLive> }>(() => ({ flows: {} }));

export function useFlow(canvas: string, groupId: string): FlowLive {
  return useFlowLive((s) => s.flows[flowKey(canvas, groupId)] ?? EMPTY);
}

function patch(canvas: string, groupId: string, fn: (f: FlowLive) => Partial<FlowLive>): void {
  const key = flowKey(canvas, groupId);
  useFlowLive.setState((s) => {
    const cur = s.flows[key] ?? EMPTY;
    return { flows: { ...s.flows, [key]: { ...cur, ...fn(cur), tick: cur.tick + 1 } } };
  });
}

// ───────────── which flows are on screen ─────────────

const mounted = new Map<string, number>();
const isShown = (canvas: string, groupId: string) => (mounted.get(flowKey(canvas, groupId)) ?? 0) > 0;

/** Called by the name bar of a flow while it is mounted; loads the flow's state fresh. */
export function retainFlow(canvas: string, groupId: string): () => void {
  const key = flowKey(canvas, groupId);
  mounted.set(key, (mounted.get(key) ?? 0) + 1);
  void loadFlow(canvas, groupId);
  return () => {
    const n = (mounted.get(key) ?? 1) - 1;
    if (n <= 0) mounted.delete(key);
    else mounted.set(key, n);
  };
}

let loadErrorShown = false;
/** Server errors: quiet toast. A missing engine (404/501) is said once per session. */
export function reportError(err: unknown, what: string): void {
  const status = err instanceof ApiError ? err.status : 0;
  if (status === 404 || status === 501) {
    if (status === 404 && err instanceof ApiError && /wartet nicht mehr|nicht gefunden/.test(err.message)) {
      toast(err.message);
      return;
    }
    if (loadErrorShown) return;
    loadErrorShown = true;
    toast('Flows antworten gerade nicht');
    return;
  }
  toast(`${what}: ${(err as Error).message}`);
}

/** Counts `flow.waiting` events per flow: an answer to a load that started before one is older than the event. */
const waitingEvents = new Map<string, number>();

async function loadFlow(canvas: string, groupId: string): Promise<void> {
  const key = flowKey(canvas, groupId);
  const seen = waitingEvents.get(key) ?? 0;
  const [waiting, log, state] = await Promise.all([
    api.flows.waiting(canvas, groupId).catch((err) => (reportError(err, 'Flow'), null)),
    api.flows.log(canvas, groupId).catch(() => null),
    api.flows.state(canvas, groupId).catch(() => null),
  ]);
  const doneAt = lastDone(log);
  patch(canvas, groupId, (f) => ({
    waiting: Array.isArray(waiting) && (waitingEvents.get(key) ?? 0) === seen ? waiting : f.waiting,
    runId: state?.runId ?? f.runId,
    state: state ? (state.state === 'idle' ? undefined : state.state) : f.state,
    paused: state?.paused ?? f.paused,
    doneAt: doneAt ?? f.doneAt,
  }));
  syncWaitingEdges(canvas, groupId);
}

function lastDone(log: FlowLogEntry[] | null): number | undefined {
  if (!Array.isArray(log) || !log.length) return undefined;
  const run = log[0]!.runId;
  return log.find((e) => e.runId === run && e.kind === 'done')?.at;
}

/** Reloads a flow after the user changed something (start, stop, decide). */
export const refreshFlow = (canvas: string, groupId: string) => void loadFlow(canvas, groupId);

// ───────────── arrows: running and waiting ─────────────

/** canvas → edge ids currently shown as waiting, per flow (so one flow's update does not clear another's). */
const waitingByFlow = new Map<string, string[]>();

function syncWaitingEdges(canvas: string, groupId: string): void {
  const key = flowKey(canvas, groupId);
  const f = useFlowLive.getState().flows[key];
  const next = [...new Set((f?.waiting ?? []).filter((w) => w.kind === 'ask-first' && w.edgeId).map((w) => w.edgeId!))];
  const prev = waitingByFlow.get(key) ?? [];
  const vis = useFlowVisuals.getState();
  for (const id of prev) if (!next.includes(id)) vis.setEdge(canvas, id, null);
  for (const id of next) vis.setEdge(canvas, id, 'waiting');
  waitingByFlow.set(key, next);
}

const HOP_MS = 2000;
/** canvas#edge → watcher that keeps the arrow lit while its target chat works on what came over it. */
const lit = new Map<string, { timer: ReturnType<typeof setTimeout>; unsub?: () => void }>();

function targetChat(canvas: string, edgeId: string): string | null {
  const doc = getCanvasStore(canvas).state.doc;
  const edge = doc?.edges.find((e) => e.id === edgeId);
  const node = edge && doc?.nodes.find((n) => n.id === edge.toNode);
  return node?.type === 'file' && node.file.endsWith('.chat') ? node.file : null;
}

const chatWorking = (path: string) => {
  const s = useChats.getState();
  const st = s.byPath[path]?.status ?? s.activity.find((a) => a.path === path)?.status;
  return st === 'working';
};

function unlight(canvas: string, edgeId: string): void {
  const key = `${canvas}#${edgeId}`;
  const cur = lit.get(key);
  if (!cur) return;
  clearTimeout(cur.timer);
  cur.unsub?.();
  lit.delete(key);
  if (useFlowVisuals.getState().activeEdges[canvas]?.includes(edgeId)) useFlowVisuals.getState().setEdge(canvas, edgeId, null);
}

function lightEdge(canvas: string, edgeId: string): void {
  unlight(canvas, edgeId);
  const key = `${canvas}#${edgeId}`;
  const vis = useFlowVisuals.getState();
  if (!vis.waitingEdges[canvas]?.includes(edgeId)) vis.setEdge(canvas, edgeId, 'active');
  const entry: { timer: ReturnType<typeof setTimeout>; unsub?: () => void } = {
    timer: setTimeout(() => {
      const chat = targetChat(canvas, edgeId);
      if (!chat || !chatWorking(chat)) return unlight(canvas, edgeId);
      // Stay lit while the target chat works on what the arrow brought.
      entry.unsub = useChats.subscribe(() => {
        if (!chatWorking(chat)) unlight(canvas, edgeId);
      });
    }, HOP_MS),
  };
  lit.set(key, entry);
}

function unlightFlow(canvas: string, groupId: string): void {
  const edges = flowEdges(canvas, groupId).map((e) => e.id);
  for (const id of edges) unlight(canvas, id);
}

// ───────────── events ─────────────

export function applyFlowEvent(event: ServerEvent): void {
  switch (event.type) {
    case 'flow.state':
      if (!isShown(event.canvas, event.groupId)) return;
      patch(event.canvas, event.groupId, (f) => ({
        runId: event.runId,
        state: event.state,
        paused: event.state === 'paused' ? true : event.state === 'running' ? false : f.paused,
        doneAt: event.state === 'done' ? Date.now() : f.doneAt,
      }));
      if (event.state === 'done' || event.state === 'stopped') unlightFlow(event.canvas, event.groupId);
      break;
    case 'flow.waiting':
      // Kept for every flow, shown or not: "Braucht dich" lists them.
      waitingEvents.set(flowKey(event.canvas, event.groupId), (waitingEvents.get(flowKey(event.canvas, event.groupId)) ?? 0) + 1);
      patch(event.canvas, event.groupId, () => ({ waiting: event.items }));
      if (event.items.length) void nameFlows(event.canvas);
      if (isShown(event.canvas, event.groupId)) syncWaitingEdges(event.canvas, event.groupId);
      break;
    case 'flow.hop':
      if (!isShown(event.canvas, event.groupId)) return;
      patch(event.canvas, event.groupId, (f) => ({
        runId: event.runId,
        state: f.state === 'paused' ? f.state : 'running',
        hops: { ...(f.runId === event.runId ? f.hops : undefined), [event.edgeId]: ((f.runId === event.runId ? f.hops?.[event.edgeId] : 0) ?? 0) + 1 },
        lastEdge: event.edgeId,
      }));
      lightEdge(event.canvas, event.edgeId);
      break;
    case 'hello':
      for (const key of mounted.keys()) {
        const i = key.lastIndexOf('#');
        void loadFlow(key.slice(0, i), key.slice(i + 1));
      }
      void scanWaiting();
      break;
  }
}

subscribe(applyFlowEvent);

// ───────────── flows that wait, on any canvas ─────────────

/** Names of flows by key, read from their canvas files (a waiting flow is listed by name, also while its canvas is closed). */
const useFlowNames = create<Record<string, string>>(() => ({}));

/** Remembers the names of the flow frames of a canvas file. */
async function nameFlows(canvas: string): Promise<void> {
  try {
    const doc = JSON.parse((await api.vault.read(canvas)).content) as CanvasFile;
    const flows = (doc.nodes ?? []).filter((n): n is CanvasGroupNode => n?.type === 'group' && !!n.flow);
    useFlowNames.setState(Object.fromEntries(flows.map((g) => [flowKey(canvas, g.id), g.label?.trim() || displayName(canvas)])));
  } catch {
    /* the list falls back to the canvas name */
  }
}

/**
 * After (re)connecting: asks once what waits in any flow of the vault. `flow.waiting` events only tell about
 * changes from now on. Flows on screen are loaded by their name bar.
 */
async function scanWaiting(): Promise<void> {
  const list = await api.flows.waitingAll().catch(() => null);
  if (!Array.isArray(list)) return;
  const waits = new Map(list.map((f) => [flowKey(f.canvas, f.groupId), f]));
  useFlowNames.setState(Object.fromEntries(list.map((f) => [flowKey(f.canvas, f.groupId), f.name])));
  // Also what waited before the connection dropped and no longer does.
  for (const key of new Set([...waits.keys(), ...Object.keys(useFlowLive.getState().flows)])) {
    const i = key.lastIndexOf('#');
    const [canvas, groupId] = [key.slice(0, i), key.slice(i + 1)];
    const items = waits.get(key)?.items ?? [];
    if (isShown(canvas, groupId) || (!items.length && !useFlowLive.getState().flows[key]?.waiting.length)) continue;
    patch(canvas, groupId, () => ({ waiting: items }));
  }
}

export interface WaitingFlow {
  canvas: string;
  groupId: string;
  name: string;
  items: WaitingItem[];
  since: number;
}

/** Flows with something that waits for the user, oldest first; flows of canvases that are gone are left out. */
export function useWaitingFlows(): WaitingFlow[] {
  const flows = useFlowLive((s) => s.flows);
  const names = useFlowNames();
  const index = useVault((s) => s.index);
  const loaded = useVault((s) => s.tree !== null);
  return useMemo(() => {
    const out: WaitingFlow[] = [];
    for (const [key, f] of Object.entries(flows)) {
      if (!f.waiting.length) continue;
      const i = key.lastIndexOf('#');
      const canvas = key.slice(0, i);
      if (loaded && !index[canvas]) continue;
      out.push({ canvas, groupId: key.slice(i + 1), name: names[key] ?? displayName(canvas), items: f.waiting, since: Math.min(...f.waiting.map((w) => w.at)) });
    }
    return out.sort((a, b) => a.since - b.since);
  }, [flows, names, index, loaded]);
}

/** One line saying what a waiting flow wants from the user. */
export function waitingFlowLine(flow: WaitingFlow): string {
  const first = flow.items[0]!;
  const words = first.options?.length ? first.options : null;
  const line = {
    'ask-first': 'Eine Antwort wartet auf deine Freigabe',
    'no-route': words ? `Weder ${[...words].sort((a, b) => Number(b === 'PASS') - Number(a === 'PASS')).join(' noch ')} – du entscheidest` : 'Unklar, wohin die Antwort geht – du entscheidest',
    limit: 'Grenze erreicht – weiter oder Stopp?',
    failed: 'Ein Schritt ist fehlgeschlagen',
    incomplete: 'Nicht alle Antworten sind da',
  }[first.kind];
  return flow.items.length > 1 ? `${line} (+${flow.items.length - 1})` : line;
}

/** Which flow should open its "wartet auf dich" popover once its name bar is on screen. */
export const useFlowAsk = create<{ want: { canvas: string; groupId: string } | null }>(() => ({ want: null }));

/** Shows a waiting flow: its canvas, the frame in view, the popover open. */
export function openWaitingFlow(canvas: string, groupId: string): void {
  useTabs.getState().open(canvas);
  revealInCanvas(canvas, groupId);
  useFlowAsk.setState({ want: { canvas, groupId } });
}

// Dev/test hook: feed simulated flow events (same switch as the WebSocket).
try {
  if (import.meta.env.DEV || localStorage.getItem('tessera.debug')) {
    (window as unknown as Record<string, unknown>).__tesseraFlow = { emit: applyFlowEvent, store: useFlowLive };
  }
} catch {
  /* storage blocked */
}

// ───────────── reading a flow from its canvas ─────────────

export function flowMembers(canvas: string, groupId: string): CanvasNode[] {
  const doc = getCanvasStore(canvas).state.doc;
  const g = doc?.nodes.find((n) => n.id === groupId);
  if (!doc || !g) return [];
  const ids = new Set(groupMembers({ ...rectOf(g), id: g.id }, doc.nodes.map((n) => ({ ...rectOf(n), id: n.id }))));
  return doc.nodes.filter((n) => ids.has(n.id) && n.type !== 'group');
}

export function flowEdges(canvas: string, groupId: string): CanvasEdge[] {
  const doc = getCanvasStore(canvas).state.doc;
  const ids = new Set(flowMembers(canvas, groupId).map((n) => n.id));
  return (doc?.edges ?? []).filter((e) => ids.has(e.fromNode) && ids.has(e.toNode));
}

/** Member chats without an incoming arrow from another member: where a start goes. */
/** Same rule as the engine (server/flows/model.ts startNodes): chats without an incoming arrow; in a loop, arrows
 *  with a word do not count; failing that, the leftmost chat. */
export function startChats(nodes: CanvasNode[], edges: CanvasEdge[], named?: string[]): CanvasNode[] {
  const chats = nodes.filter((n) => n.type === 'file' && n.file.endsWith('.chat'));
  // Named explicitly in the flow's config (`start`): these, whatever the arrows say.
  const marked = chats.filter((n) => named?.includes(n.id));
  if (marked.length) return marked;
  const free = (list: CanvasEdge[]) => {
    const fed = new Set(list.filter((e) => e.fromNode !== e.toNode).map((e) => e.toNode));
    return chats.filter((n) => !fed.has(n.id));
  };
  let starts = free(edges);
  if (!starts.length) starts = free(edges.filter((e) => !e.when?.trim()));
  if (!starts.length && chats.length) starts = [chats.reduce((a, b) => (b.x < a.x ? b : a))];
  return starts;
}

export const isFlow = (n: CanvasNode | undefined): n is CanvasGroupNode & { flow: object } => n?.type === 'group' && !!n.flow;
