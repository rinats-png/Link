import { create } from 'zustand';
import { CalendarClock, FileText, Gauge, LayoutPanelLeft, RotateCcw, ScrollText, Unlink, Users, Workflow, type LucideIcon } from 'lucide-react';
import type { CanvasEdge, CanvasGroupNode, CanvasNode, EdgeMode } from '@shared/types';
import { promptDialog, toast, type MenuItem } from '../../ui/overlays';
import { getCanvasStore, registerEdgeMenu, registerGroupMenu } from '../api';
import { openBrief, openBudget, openRoles, openSchedule, scheduleLabel, setFlow } from './dialogs';
import { flowEdges, flowMembers } from './state';
import { reverseOf, roundsOf, roundsText } from './connect';
import { kindOfPath } from '../../lib/paths';

const icon = (C: LucideIcon) => <C size={14} strokeWidth={1.75} />;

type FlowRef = { canvas: string; groupId: string };
/** Which flow shows its log panel (one at a time); `start`: a flow whose start field should open once it is on screen. */
export const useFlowUi = create<{ log: FlowRef | null; start?: FlowRef | null }>(() => ({ log: null }));

// ───────────── frame menu ─────────────

export function flowMenuItems(canvas: string, group: CanvasGroupNode): MenuItem[] {
  const id = group.id;
  const flow = group.flow ?? {};
  return [
    { label: 'Auftrag …', icon: icon(FileText), onSelect: () => openBrief(canvas, id) },
    { label: 'Rollen …', icon: icon(Users), onSelect: () => openRoles(canvas, id) },
    { label: 'Zeitplan …', icon: icon(CalendarClock), hint: scheduleLabel(flow.schedule) ?? undefined, onSelect: () => openSchedule(canvas, id) },
    { label: 'Obergrenzen …', icon: icon(Gauge), onSelect: () => openBudget(canvas, id) },
    {
      label: 'Jeder Lauf beginnt frisch',
      icon: icon(RotateCcw),
      checked: flow.freshRuns !== false,
      onSelect: () => setFlow(canvas, id, { freshRuns: flow.freshRuns === false }),
    },
    'sep',
    { label: 'Protokoll', icon: icon(ScrollText), onSelect: () => useFlowUi.setState({ log: { canvas, groupId: id } }) },
    { label: 'Aufräumen', icon: icon(LayoutPanelLeft), onSelect: () => tidyFlow(canvas, id) },
    { label: 'Flow auflösen', icon: icon(Unlink), hint: 'Rahmen bleibt', onSelect: () => dissolve(canvas, group) },
  ];
}

function dissolve(canvas: string, group: CanvasGroupNode): void {
  const before = group.flow;
  const store = getCanvasStore(canvas);
  store.updateNode(group.id, { flow: undefined } as Partial<CanvasNode>);
  toast('Flow aufgelöst, der Rahmen bleibt', {
    action: { label: 'Rückgängig', onSelect: () => store.updateNode(group.id, { flow: before } as Partial<CanvasNode>) },
  });
}

registerGroupMenu(({ canvas, group, update }) =>
  group.flow
    ? flowMenuItems(canvas, group)
    : [{ label: 'Zu einem Flow machen', icon: icon(Workflow), onSelect: () => update({ flow: { freshRuns: true } }) }],
);

// ───────────── arrow menu ─────────────

const MODES: [EdgeMode, string][] = [
  ['always', 'Jede Antwort'],
  ['one-free', 'Ein freier Chat'],
  ['wait-all', 'Auf alle warten'],
  ['ask-first', 'Erst mich fragen'],
];

const ROUNDS = [1, 2, 3, 5, 10];

/** "Runden: 3" for a pair of chats: the number goes on this arrow, the other one loses its own. */
function roundsItem(canvas: string, edge: CanvasEdge, reverse: CanvasEdge): MenuItem {
  const n = roundsOf(edge, reverse);
  const set = (tries: number) =>
    getCanvasStore(canvas).mutate((d) => {
      for (const e of d.edges) {
        if (e.id === edge.id) e.tries = tries;
        if (e.id === reverse.id) delete e.tries;
      }
    });
  return {
    label: `Runden: ${n === 0 ? 'ohne Grenze' : n}`,
    hint: 'hin und zurück',
    submenu: [
      ...ROUNDS.map((r): MenuItem => ({ label: roundsText(r), checked: n === r, onSelect: () => set(r) })),
      'sep',
      { label: 'Ohne Grenze', checked: n === 0, onSelect: () => set(0) },
    ],
  };
}

registerEdgeMenu(({ canvas, edge, group, update }) => {
  if (!group?.flow) return [];
  const doc = getCanvasStore(canvas).state.doc;
  const isChatNode = (id: string) => {
    const n = doc?.nodes.find((x) => x.id === id);
    return n?.type === 'file' && kindOfPath(n.file) === 'chat';
  };
  const reverse = doc ? reverseOf(doc.edges, edge, isChatNode) : undefined;
  const mode = edge.mode ?? 'always';
  const when = edge.when?.trim();
  const items: MenuItem[] = [{ label: 'Trägt', kind: 'label' }];
  for (const [m, label] of MODES)
    items.push({ label, checked: mode === m, onSelect: () => update({ mode: m === 'always' ? undefined : m }) });
  items.push('sep', { label: 'Nur wenn die Antwort endet mit', kind: 'label' });
  const custom = when && !/^(pass|fail)$/i.test(when) ? when : null;
  items.push(
    { label: 'Immer', checked: !when, onSelect: () => update(reverse ? { when: undefined } : { when: undefined, tries: undefined }) },
    { label: 'PASS', checked: when?.toUpperCase() === 'PASS', onSelect: () => update({ when: 'PASS' }) },
    { label: 'FAIL', checked: when?.toUpperCase() === 'FAIL', onSelect: () => update({ when: 'FAIL' }) },
    {
      label: custom ? `„${custom}“ …` : 'Eigenes Wort …',
      checked: !!custom,
      onSelect: () =>
        void promptDialog({ title: 'Nur wenn die letzte Zeile lautet', value: custom ?? '', placeholder: 'z. B. FERTIG' }).then((w) => {
          const word = w?.trim().split(/\s+/)[0];
          if (word) update({ when: word });
        }),
    },
  );
  if (reverse) items.unshift(roundsItem(canvas, edge, reverse), 'sep');
  else if (when) {
    const tries = edge.tries ?? 3;
    items.push({
      label: tries === 0 ? 'Versuche: ohne Grenze' : `Höchstens ${tries} ${tries === 1 ? 'Versuch' : 'Versuche'}`,
      submenu: [
        ...[1, 2, 3, 4, 5].map((n): MenuItem => ({ label: `${n} ${n === 1 ? 'Versuch' : 'Versuche'}`, checked: tries === n, onSelect: () => update({ tries: n === 3 ? undefined : n }) })),
        'sep',
        { label: 'Ohne Grenze', checked: tries === 0, onSelect: () => update({ tries: 0 }) },
      ],
    });
  }
  return items;
});

// ───────────── tidy up ─────────────

/** Lays the members out by their arrows, left to right: a column per step, parallel ones stacked; fits the frame. */
export function tidyFlow(canvas: string, groupId: string): void {
  const store = getCanvasStore(canvas);
  const group = store.state.index[groupId];
  const nodes = flowMembers(canvas, groupId);
  if (!group || nodes.length === 0) return;
  const edges = flowEdges(canvas, groupId);
  const depth = stepOf(nodes, edges);
  const cols: CanvasNode[][] = [];
  for (const n of nodes) (cols[depth.get(n.id) ?? 0] ??= []).push(n);
  const columns = cols.filter(Boolean).map((c) => c.sort((a, b) => a.y - b.y));
  const PAD = 48;
  const GAP_X = 96;
  const GAP_Y = 40;
  const heights = columns.map((c) => c.reduce((h, n) => h + n.height, 0) + GAP_Y * (c.length - 1));
  const maxH = Math.max(...heights);
  const pos = new Map<string, { x: number; y: number }>();
  let x = group.x + PAD;
  columns.forEach((col, i) => {
    const w = Math.max(...col.map((n) => n.width));
    let y = group.y + PAD + (maxH - heights[i]!) / 2;
    for (const n of col) {
      pos.set(n.id, { x: Math.round(x + (w - n.width) / 2), y: Math.round(y) });
      y += n.height + GAP_Y;
    }
    x += w + GAP_X;
  });
  const width = Math.round(x - GAP_X + PAD - group.x);
  const height = Math.round(maxH + PAD * 2);
  store.mutate((d) => {
    for (const n of d.nodes) {
      const p = pos.get(n.id);
      if (p) Object.assign(n, p);
      if (n.id === groupId) Object.assign(n, { width, height });
    }
  });
}

/** Step of each node: longest path from a start, ignoring arrows that lead back (loops). */
function stepOf(nodes: CanvasNode[], edges: CanvasEdge[]): Map<string, number> {
  const out = new Map<string, string[]>();
  for (const e of edges) if (e.fromNode !== e.toNode) out.set(e.fromNode, [...(out.get(e.fromNode) ?? []), e.toNode]);
  const fed = new Set(edges.map((e) => e.toNode));
  const byX = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);
  const roots = byX.filter((n) => !fed.has(n.id));
  const forward: [string, string][] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const t of out.get(id) ?? []) {
      if (state.get(t) === 1) continue; // back edge
      forward.push([id, t]);
      if (!state.has(t)) visit(t);
    }
    state.set(id, 2);
  };
  for (const r of [...roots, ...byX]) if (!state.has(r.id)) visit(r.id);
  const depth = new Map(nodes.map((n) => [n.id, 0]));
  // Longest path on the acyclic forward edges (relax |V| times; flows are small).
  for (let i = 0; i < nodes.length; i++)
    for (const [a, b] of forward) if ((depth.get(b) ?? 0) < (depth.get(a) ?? 0) + 1) depth.set(b, (depth.get(a) ?? 0) + 1);
  return depth;
}
