import { useEffect, useState, type ComponentType } from 'react';
import { create } from 'zustand';
import { useStore } from 'zustand';
import type { CanvasEdge, CanvasFile, CanvasGroupNode, CanvasNode } from '@shared/types';
import type { MenuItem } from '../ui/overlays';
import { getCanvasStore, type CanvasStore } from './store';

/**
 * Public surface of the canvas engine for other modules (flow UI, chat, shell).
 * See README.md in this folder.
 */

export { getCanvasStore, type CanvasStore } from './store';

// ───────────── reveal ─────────────

const pendingReveal = new Map<string, string>();

/**
 * Centers and selects an element (by file path or node id). Works before the canvas is mounted:
 * the request waits until the canvas view appears (it does not open a tab by itself).
 */
export function revealInCanvas(canvasPath: string, target: string): void {
  const store = getCanvasStore(canvasPath);
  if (store.controller && store.state.doc && store.controller.reveal(target)) return;
  pendingReveal.set(canvasPath, target);
}

/** Called by the view once it is mounted and loaded. */
export function takePendingReveal(canvasPath: string): string | undefined {
  const t = pendingReveal.get(canvasPath);
  pendingReveal.delete(canvasPath);
  return t;
}

// ───────────── edge menu ─────────────

export interface EdgeMenuContext {
  canvas: string;
  edge: CanvasEdge;
  /** The flow/frame both ends sit in, if any. */
  group?: CanvasGroupNode;
  update(patch: Partial<CanvasEdge>): void;
}
type EdgeMenuProvider = (ctx: EdgeMenuContext) => MenuItem[];
const edgeMenus: EdgeMenuProvider[] = [];

/** Adds entries to the arrow menu (right-click or "⋯" on a selected arrow). */
export function registerEdgeMenu(fn: EdgeMenuProvider): () => void {
  edgeMenus.push(fn);
  return () => void edgeMenus.splice(edgeMenus.indexOf(fn), 1);
}
export const getEdgeMenuItems = (ctx: EdgeMenuContext) => edgeMenus.flatMap((fn) => fn(ctx));

// ───────────── frame menu ─────────────

export interface GroupMenuContext {
  canvas: string;
  group: CanvasGroupNode;
  update(patch: Partial<CanvasGroupNode>): void;
}
type GroupMenuProvider = (ctx: GroupMenuContext) => MenuItem[];
const groupMenus: GroupMenuProvider[] = [];

/** Adds entries at the top of a frame's menu (right-click on its name bar or its "⋯"). */
export function registerGroupMenu(fn: GroupMenuProvider): () => void {
  groupMenus.push(fn);
  return () => void groupMenus.splice(groupMenus.indexOf(fn), 1);
}
export const getGroupMenuItems = (ctx: GroupMenuContext) => groupMenus.flatMap((fn) => fn(ctx));

// ───────────── drawing an arrow ─────────────

type ConnectHandler = (canvas: CanvasStore, edge: CanvasEdge) => boolean;
let connectHandler: ConnectHandler | null = null;

/** Takes over a freshly drawn arrow (the flow UI turns a hand connection into a flow). Returns true when it added it. */
export function registerConnectHandler(fn: ConnectHandler): void {
  connectHandler = fn;
}
export const handleConnect = (canvas: CanvasStore, edge: CanvasEdge): boolean => connectHandler?.(canvas, edge) ?? false;

// ───────────── group bar ─────────────

export interface GroupBarProps {
  canvas: string;
  group: CanvasGroupNode;
  /** Nodes inside the frame (center inside), not including the frame itself. */
  nodes: CanvasNode[];
  /** Edges between nodes of the frame. */
  edges: CanvasEdge[];
  update(patch: Partial<CanvasGroupNode>): void;
}
let groupBar: ComponentType<GroupBarProps> | null = null;
const groupBarListeners = new Set<() => void>();

/** Renders inside the name bar of every frame that has `flow` set. */
export function registerGroupBar(component: ComponentType<GroupBarProps>): void {
  groupBar = component;
  groupBarListeners.forEach((fn) => fn());
}
export function useGroupBar(): ComponentType<GroupBarProps> | null {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    groupBarListeners.add(fn);
    return () => void groupBarListeners.delete(fn);
  }, []);
  return groupBar;
}

// ───────────── flow visuals ─────────────

export type EdgeVisual = 'active' | 'waiting';

interface FlowVisuals {
  /** canvas path → edge ids with lights running along them (`--accent-2`). */
  activeEdges: Record<string, string[]>;
  /** canvas path → edge ids waiting for the user (`--accent`). */
  waitingEdges: Record<string, string[]>;
  setEdge(canvas: string, edgeId: string, state: EdgeVisual | null): void;
  clear(canvas: string): void;
}

const toggle = (list: string[] | undefined, id: string, on: boolean) => {
  const rest = (list ?? []).filter((x) => x !== id);
  return on ? [...rest, id] : rest;
};

/** Which arrows show as running / waiting. Flow UI writes, the canvas reads. */
export const useFlowVisuals = create<FlowVisuals>((set) => ({
  activeEdges: {},
  waitingEdges: {},
  setEdge: (canvas, edgeId, state) =>
    set((s) => ({
      activeEdges: { ...s.activeEdges, [canvas]: toggle(s.activeEdges[canvas], edgeId, state === 'active') },
      waitingEdges: { ...s.waitingEdges, [canvas]: toggle(s.waitingEdges[canvas], edgeId, state === 'waiting') },
    })),
  clear: (canvas) =>
    set((s) => ({ activeEdges: { ...s.activeEdges, [canvas]: [] }, waitingEdges: { ...s.waitingEdges, [canvas]: [] } })),
}));

type EdgeDecoration = (ctx: { canvas: string; edge: CanvasEdge }) => EdgeVisual | null;
const decorations: EdgeDecoration[] = [];
/** Alternative to the store: derive an arrow's look from anything (called on every render of the arrow layer). */
export function registerEdgeDecoration(fn: EdgeDecoration): () => void {
  decorations.push(fn);
  return () => void decorations.splice(decorations.indexOf(fn), 1);
}
export function edgeVisual(canvas: string, edge: CanvasEdge, s: FlowVisuals): EdgeVisual | null {
  if (s.waitingEdges[canvas]?.includes(edge.id)) return 'waiting';
  if (s.activeEdges[canvas]?.includes(edge.id)) return 'active';
  for (const d of decorations) {
    const v = d({ canvas, edge });
    if (v) return v;
  }
  return null;
}

// ───────────── reading ─────────────

/** Selected node ids of a canvas (live). */
export function useCanvasSelection(canvasPath: string): string[] {
  return useStore(getCanvasStore(canvasPath).store, (s) => s.selection);
}

/** The parsed document of a canvas (live; null while loading). */
export function useCanvasDoc(canvasPath: string): CanvasFile | null {
  return useStore(getCanvasStore(canvasPath).store, (s) => s.doc);
}

