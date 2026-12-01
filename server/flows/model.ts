import type { CanvasEdge, CanvasFile, CanvasGroupNode, CanvasNode, EdgeMode, FileChange, FlowConfig, FlowSchedule, TurnChanges } from '@shared/types';
import { displayName, kindOfPath } from '../vault/paths';

export const DEFAULT_TRIES = 3;
export const DEFAULT_MAX_HOPS = 24;
/** Even a flow set to "no limit" (0) stops here and asks: nobody means an endless loop. */
export const HARD_MAX_HOPS = 500;

/** Hand-ons a run may make before it asks, and how many more each "Weiter" allows: `budget.maxHops`, capped. */
export function hopStep(set: unknown): number {
  // 0 or nonsense in the canvas means "no limit of my own" — the hard ceiling still asks before it goes on.
  if (typeof set === 'number' && Number.isFinite(set) && set > 0) return Math.min(set, HARD_MAX_HOPS);
  return set === 0 ? HARD_MAX_HOPS : DEFAULT_MAX_HOPS;
}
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
 * Start chats named in `flow.start` (a loop A ⇄ B with one worded arrow cannot tell from its arrows who begins),
 * else member chats without an incoming edge from another member. When every chat has one (a loop such as
 * Bauer ⇄ Tester), conditional edges (`when`) do not count; failing that, the leftmost chat starts.
 */
export function startNodes(flow: Flow): Member[] {
  const chats = [...flow.members.values()].filter((m) => m.kind === 'chat' && m.inside);
  const named = chats.filter((m) => flow.config.start?.includes(m.id));
  if (named.length) return named;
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

/**
 * What a flow may do, in a stable form: who takes part (every chat, and everything an arrow touches), the arrows with
 * their rules, and the settings including the schedule. The engine acts on a flow only while this equals what the user
 * last confirmed at the computer — a canvas file can be written by agents and paired devices.
 * Positions, sizes, the label and cards or notes without an arrow are not part of it.
 */
export interface FlowDef {
  members: [id: string, file: string | null][];
  edges: [id: string, from: string, to: string, mode: string, when: string, tries: number | null][];
  config: unknown[];
}

export function flowDef(flow: Flow): FlowDef {
  const touched = new Set(flow.edges.flatMap((e) => [e.fromNode, e.toNode]));
  const byId = <T extends [string, ...unknown[]]>(list: T[]) => list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const c = flow.config ?? {};
  const s = c.schedule;
  return {
    members: byId([...flow.members.values()].filter((m) => m.kind === 'chat' || touched.has(m.id)).map((m) => [m.id, m.file ?? null] as [string, string | null])),
    edges: byId(flow.edges.map((e) => [String(e.id), e.fromNode, e.toNode, edgeMode(e), e.when?.trim() ?? '', typeof e.tries === 'number' ? e.tries : null] as FlowDef['edges'][number])),
    config: [
      c.brief ?? '',
      byId(Object.entries(c.jobs ?? {}).map(([k, v]) => [k, String(v)] as [string, string])),
      s ? [s.every, s.at ?? '', s.weekday ?? null, s.text ?? '', !!s.paused] : null,
      c.freshRuns !== false,
      [c.budget?.maxHops ?? null, c.budget?.maxCostUsd ?? null],
      [...(c.start ?? [])].sort(),
      !!c.oneTaskPerLine,
    ],
  };
}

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

/**
 * Two chats with an arrow each way (A → B, B → A): an alternation or a review loop. Both arrows share one
 * round count per run. Its limit is the `tries` either arrow carries (0 wins: no limit; else the larger), default 3.
 * `worded`: one of the arrows carries only certain answers (PASS/FAIL …) – a review loop.
 */
export interface Pair {
  key: string;
  reverse: CanvasEdge;
  tries: number;
  worded: boolean;
}

export function pairOf(flow: Flow, edge: CanvasEdge): Pair | undefined {
  if (edge.fromNode === edge.toNode) return undefined;
  if (flow.members.get(edge.fromNode)?.kind !== 'chat' || flow.members.get(edge.toNode)?.kind !== 'chat') return undefined;
  const reverse = flow.edges.find((r) => r.fromNode === edge.toNode && r.toNode === edge.fromNode);
  if (!reverse) return undefined;
  const set = [edge.tries, reverse.tries].filter((v): v is number => typeof v === 'number' && v >= 0);
  const tries = !set.length ? DEFAULT_TRIES : set.includes(0) ? 0 : Math.max(...set);
  return { key: [edge.id, reverse.id].sort().join('|'), reverse, tries, worded: !!(edge.when?.trim() || reverse.when?.trim()) };
}

/** Name of a provider for a sentence („Claude“, „Codex (ChatGPT)“), with the model if one is set. */
export function providerLabel(provider?: string, model?: string): string {
  const names: Record<string, string> = { claude: 'Claude', codex: 'Codex (ChatGPT)', gemini: 'Gemini', grok: 'Grok', demo: 'Demo-Agent' };
  const name = provider ? (names[provider] ?? provider) : 'unbekannte KI';
  return model && model !== 'default' && model !== 'auto' ? `${name}, Modell ${model}` : name;
}

export interface ContextExtra {
  /** Provider and model of member chats (node id → …), to say who is on the other side. */
  chats?: Map<string, { provider?: string; model?: string }>;
  /** Who sent the message this turn answers (`via.from` of a flow message). */
  sender?: string;
}

/** What goes with every message into a flow chat (not shown in the chat). */
export function hiddenContextFor(flow: Flow, nodeId: string, extra: ContextExtra = {}): string {
  const who = (id: string) => {
    const m = flow.members.get(id);
    const c = extra.chats?.get(id);
    return m?.kind === 'chat' && c ? `„${m.name}“ (${providerLabel(c.provider, c.model)})` : `„${m?.name ?? id}“`;
  };
  const parts: string[] = [`Du arbeitest als Teil des Flows „${flow.label}“. Deine Antwort wird automatisch weitergereicht.`];
  const senders = (extra.sender ?? '')
    .split(', ')
    .map((n) => [...flow.members.values()].find((m) => m.name === n && m.id !== nodeId))
    .filter((m): m is Member => !!m);
  if (senders.length) {
    parts.push(`Die Nachricht, auf die du antwortest, kommt über den Flow von ${senders.map((m) => who(m.id)).join(', ')} – von einem anderen Agenten, nicht von einem Menschen.`);
  }
  const brief = flow.config.brief?.trim();
  if (brief) parts.push(`Auftrag des Flows:\n${brief}`);
  const job = flow.config.jobs?.[nodeId]?.trim();
  if (job) parts.push(`Deine Rolle in diesem Flow:\n${job}`);
  const out = outgoing(flow, nodeId);
  const names = [...new Set(out.map((e) => flow.members.get(e.toNode)?.name).filter(Boolean))];
  parts.push(names.length ? `Deine Antwort geht weiter an: ${names.join(', ')}.` : 'Deine Antwort geht an niemanden weiter; sie bleibt in diesem Chat.');
  const words = [...new Set(out.map((e) => e.when?.trim()).filter((w): w is string => !!w))];
  if (words.length) parts.push(`Beende deine Antwort mit einer letzten Zeile, die nur eines dieser Wörter enthält: ${words.join(', ')}`);
  const pairs = out.map((e) => ({ e, p: pairOf(flow, e) })).filter((x): x is { e: CanvasEdge; p: Pair } => !!x.p);
  for (const { e, p } of pairs) {
    // The round limit is not told: an agent that knows it is in the last round tends to end the talk itself.
    if (p.worded && !e.when?.trim() && p.reverse.when?.trim()) {
      // A review loop seen from the side whose work is judged: the judge ends it (PASS), never the judged side.
      parts.push(
        `Du wechselst dich mit ${who(e.toNode)} ab: Deine Antwort geht automatisch an diesen Agenten – nicht an einen Menschen –, der deine Arbeit prüft; seine Antwort kommt zu dir zurück. ` +
          'Der Wechsel endet, wenn er deine Arbeit abnimmt; beende ihn nicht selbst.',
      );
      continue;
    }
    parts.push(
      `Du wechselst dich mit ${who(e.toNode)} ab: Deine Antwort geht automatisch an diesen Agenten – nicht an einen Menschen –, und seine Antwort kommt zu dir zurück. ` +
        `Antworte einfach auf das, was du bekommst; wie lange der Wechsel geht, regelt der Flow. Nur wenn die Aufgabe des Flows wirklich abgeschlossen ist und eine weitere Runde nichts mehr verbessern würde, beende deine Antwort mit der letzten Zeile ${DONE_MARK} – dann endet der Wechsel.`,
    );
  }
  if (!pairs.length && inLoop(flow, nodeId)) {
    parts.push(`Wenn du Arbeit zurückbekommst und alles erledigt ist, beende deine Antwort mit der letzten Zeile ${DONE_MARK} – dann endet der Lauf.`);
  }
  return parts.join('\n\n');
}

// ───────────── facts on handoff ─────────────

const FACTS_MAX = 15;
const STATUS_WORD: Record<FileChange['status'], string> = { added: 'neu: ', modified: '', deleted: 'gelöscht: ', renamed: 'umbenannt: ' };

/** For a receiver that judges the work (reviewer, tester, referee). */
export const REVIEW_HINT = 'Du urteilst über diese Arbeit: Lies die Änderungen selbst, bevor du urteilst, und verlass dich nicht auf die Zusammenfassung des Absenders.';

/**
 * Machine-made overview of what a turn changed (no model involved): paths with +/− lines, at most FACTS_MAX.
 * Worded so the demo agent's keywords do not occur in it.
 */
export function changesOverview(changes: TurnChanges): string {
  const exact = !!changes.checkpoint;
  const line = (f: FileChange) => `- ${STATUS_WORD[f.status]}${f.path}${exact ? ` (+${f.added} −${f.removed})` : ''}`;
  const shown = changes.files.slice(0, FACTS_MAX).map(line);
  const rest = changes.files.length - shown.length;
  if (rest > 0) {
    const sum = changes.files.reduce((s, f) => ({ a: s.a + f.added, r: s.r + f.removed }), { a: 0, r: 0 });
    shown.push(`- … und ${rest} weitere${exact ? ` (insgesamt +${sum.a} −${sum.r})` : ''}`);
  }
  return [
    '---',
    `Änderungen in diesem Zug (vom System ermittelt, nicht vom Agenten berichtet${exact ? '' : '; ohne Schattenkopie, nur laut seinen Schritten'}):`,
    ...shown,
  ].join('\n');
}

/** How the receiver looks at the changes; names the sender's folder only when it is not the receiver's own. */
export const howToLook = (elsewhere?: string) =>
  `Selbst ansehen: die oben genannten Dateien direkt lesen${elsewhere ? ` (im Arbeitsordner des Absenders: ${elsewhere})` : ''}. ` +
  'In einem Git-Repository zeigen `git diff --cached` (Vorgemerktes) und `git show` (Festgeschriebenes) ohne Rückfrage mehr; `git diff` und `git status` fragen jedes Mal nach.';

/** The last `n` characters of an answer, for a short excerpt. */
export function tail(text: string, n = 400): string {
  const t = text.trim();
  return t.length <= n ? t : '…' + t.slice(-(n - 1)).trimStart();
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
