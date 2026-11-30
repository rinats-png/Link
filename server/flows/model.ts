import type { CanvasEdge, CanvasFile, CanvasGroupNode, CanvasNode, EdgeMode, FlowConfig, FlowSchedule } from '@shared/types';
import { displayName, kindOfPath } from '../vault/paths';

export const DEFAULT_TRIES = 3;
export const DEFAULT_MAX_HOPS = 24;
export const START_TEXT = 'Beginne mit deinem Auftrag.';
export const DONE_MARK = '[flow done]';

export type MemberKind = 'chat' | 'note' | 'card' | 'other';

export interface Member {
  id: string;
  kind: MemberKind;
  /** Vault path for file nodes. */
  file?: string;
  name: string;
  inside: boolean;
}

/** A flow as read from its canvas file at one moment. */
export interface Flow {
  canvas: string;
  groupId: string;
  label: string;
  config: FlowConfig;
  members: Map<string, Member>;
  /** Edges that leave a member and end at a member. */
  edges: CanvasEdge[];
  /** x position per member node. */
  x: Map<string, number>;
}

export const edgeMode = (e: CanvasEdge): EdgeMode => e.mode ?? 'always';

export function parseCanvas(content: string): CanvasFile {
  const data = content.trim() ? (JSON.parse(content) as CanvasFile) : { nodes: [], edges: [] };
  if (!Array.isArray(data.nodes)) data.nodes = [];
  if (!Array.isArray(data.edges)) data.edges = [];
  return data;
}

function memberOf(node: CanvasNode, inside: boolean): Member {
  if (node.type === 'file') {
    const k = kindOfPath(node.file);
    const kind: MemberKind = k === 'chat' ? 'chat' : k === 'note' ? 'note' : k === 'card' ? 'card' : 'other';
    return { id: node.id, kind, file: node.file, name: displayName(node.file, false), inside };
  }
  const name = node.type === 'text' ? node.text.split('\n')[0].slice(0, 40) : node.type === 'link' ? node.url : node.id;
  return { id: node.id, kind: 'other', name, inside };
}

/** Members: nodes whose centre lies in the frame, plus nodes an edge of such a node leads to. */
export function flowFromCanvas(canvasPath: string, canvas: CanvasFile, groupId: string): Flow | null {
  const group = canvas.nodes.find((n): n is CanvasGroupNode => n.id === groupId && n.type === 'group');
  if (!group?.flow) return null;
  const members = new Map<string, Member>();
  for (const n of canvas.nodes) {
    if (n.type === 'group') continue;
    const cx = n.x + n.width / 2;
    const cy = n.y + n.height / 2;
    if (cx >= group.x && cx <= group.x + group.width && cy >= group.y && cy <= group.y + group.height) members.set(n.id, memberOf(n, true));
  }
  const byId = new Map(canvas.nodes.map((n) => [n.id, n]));
  for (const e of canvas.edges) {
    if (!members.get(e.fromNode)?.inside || members.has(e.toNode)) continue;
    const target = byId.get(e.toNode);
    if (target && target.type !== 'group') members.set(target.id, memberOf(target, false));
  }
  const edges = canvas.edges.filter((e) => members.has(e.fromNode) && members.has(e.toNode));
  const x = new Map([...members.keys()].map((id) => [id, byId.get(id)!.x]));
  return { canvas: canvasPath, groupId, label: group.label?.trim() || 'Flow', config: group.flow, members, edges, x };
}

/** All flow frames of a canvas. */
export function flowsOfCanvas(canvasPath: string, canvas: CanvasFile): Flow[] {
  const out: Flow[] = [];
  for (const n of canvas.nodes) {
    if (n.type !== 'group' || !n.flow) continue;
    const f = flowFromCanvas(canvasPath, canvas, n.id);
    if (f) out.push(f);
  }
  return out;
}

/**
 * Member chats without an incoming edge from another member. When every chat has one (a loop such as
 * Bauer ⇄ Tester), conditional edges (`when`) do not count; failing that, the leftmost chat starts.
 */
export function startNodes(flow: Flow): Member[] {
  const chats = [...flow.members.values()].filter((m) => m.kind === 'chat' && m.inside);
  const free = (edges: CanvasEdge[]) => {
    const fed = new Set(edges.filter((e) => e.fromNode !== e.toNode).map((e) => e.toNode));
    return chats.filter((m) => !fed.has(m.id));
  };
  let starts = free(flow.edges);
  if (!starts.length) starts = free(flow.edges.filter((e) => !e.when?.trim()));
  if (!starts.length && chats.length) starts = [chats.reduce((a, b) => (flow.x.get(b.id)! < flow.x.get(a.id)! ? b : a))];
  return starts;
}

export const outgoing = (flow: Flow, nodeId: string) => flow.edges.filter((e) => e.fromNode === nodeId);

/** True if `nodeId` can reach itself again — work can come back to it. */
export function inLoop(flow: Flow, nodeId: string): boolean {
  const seen = new Set<string>();
  const stack = outgoing(flow, nodeId).map((e) => e.toNode);
  while (stack.length) {
    const n = stack.pop()!;
    if (n === nodeId) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const e of outgoing(flow, n)) stack.push(e.toNode);
  }
  return false;
}

const lastLine = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .pop() ?? '';

/**
 * The verdict word of an answer: its last non-empty line without markdown, punctuation and a leading
 * "Verdict:"/"Urteil:". "**Pass**" → "pass", "Urteil: FAIL." → "fail", "PASS (3 Tests scheitern)" → "pass (3 tests scheitern".
 */
export function verdictOf(text: string): string {
  let s = lastLine(text).replace(/[*_`~#>]/g, '').trim();
  s = s.replace(/^[\s\p{P}]+/u, '');
  s = s.replace(/^(verdict|urteil)\s*:\s*/i, '');
  s = s.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
  return s.toLowerCase();
}

export const wordMatches = (text: string, word: string) => verdictOf(text) === word.trim().toLowerCase();

/** Splits off a final "[flow done]" line. */
export function splitDone(text: string): { done: boolean; text: string } {
  const lines = text.replace(/\s+$/, '').split('\n');
  const last = lines[lines.length - 1]?.trim().replace(/[*_`]/g, '').toLowerCase();
  if (last !== DONE_MARK) return { done: false, text };
  return { done: true, text: lines.slice(0, -1).join('\n').trim() };
}

/** What goes with every message into a flow chat (not shown in the chat). */
export function hiddenContextFor(flow: Flow, nodeId: string): string {
  const parts: string[] = [`Du arbeitest als Teil des Flows „${flow.label}“. Deine Antwort wird automatisch weitergereicht.`];
  const brief = flow.config.brief?.trim();
  if (brief) parts.push(`Auftrag des Flows:\n${brief}`);
  const job = flow.config.jobs?.[nodeId]?.trim();
  if (job) parts.push(`Deine Rolle in diesem Flow:\n${job}`);
  const out = outgoing(flow, nodeId);
  const names = [...new Set(out.map((e) => flow.members.get(e.toNode)?.name).filter(Boolean))];
  parts.push(names.length ? `Deine Antwort geht weiter an: ${names.join(', ')}.` : 'Deine Antwort geht an niemanden weiter; sie bleibt in diesem Chat.');
  const words = [...new Set(out.map((e) => e.when?.trim()).filter((w): w is string => !!w))];
  if (words.length) parts.push(`Beende deine Antwort mit einer letzten Zeile, die nur eines dieser Wörter enthält: ${words.join(', ')}`);
  if (inLoop(flow, nodeId)) {
    parts.push(`Wenn du Arbeit zurückbekommst und alles erledigt ist, beende deine Antwort mit der letzten Zeile ${DONE_MARK} – dann endet der Lauf.`);
  }
  return parts.join('\n\n');
}

// ───────────── schedule ─────────────

function parseAt(at: string | undefined): { h: number; m: number } {
  const nums = (at ?? '').match(/\d+/g)?.map(Number) ?? [];
  if (nums.length >= 2) return { h: Math.min(23, nums[0]), m: Math.min(59, nums[1]) };
  if (nums.length === 1) return { h: 0, m: Math.min(59, nums[0]) };
  return { h: 0, m: 0 };
}

/** Most recent due time at or before `now` (local time). */
export function prevDue(s: FlowSchedule, now: number): number {
  const { h, m } = parseAt(s.at);
  const d = new Date(now);
  if (s.every === 'hour') {
    d.setMinutes(m, 0, 0);
    if (d.getTime() > now) d.setHours(d.getHours() - 1);
    return d.getTime();
  }
  d.setHours(h, m, 0, 0);
  if (s.every === 'day') {
    if (d.getTime() > now) d.setDate(d.getDate() - 1);
    return d.getTime();
  }
  const wd = Number.isInteger(s.weekday) ? ((s.weekday! % 7) + 7) % 7 : 1;
  d.setDate(d.getDate() - ((d.getDay() - wd + 7) % 7));
  if (d.getTime() > now) d.setDate(d.getDate() - 7);
  return d.getTime();
}

/** Next due time strictly after `now`. */
export function nextDue(s: FlowSchedule, now: number): number {
  const p = prevDue(s, now);
  const d = new Date(p);
  if (s.every === 'hour') d.setHours(d.getHours() + 1);
  else if (s.every === 'day') d.setDate(d.getDate() + 1);
  else d.setDate(d.getDate() + 7);
  return d.getTime();
}

export const scheduleKey = (s: FlowSchedule) => JSON.stringify([s.every, s.at ?? '', s.weekday ?? null]);
