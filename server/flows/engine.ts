import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { nanoid } from 'nanoid';
import type { RequestHandler } from 'express';
import type { Attachment, CanvasEdge, FlowLogEntry, FlowStateInfo, FlowWaitingItem, PermissionMode, RunStatus, TurnUsage } from '@shared/types';
import { PERMISSION_RANK, callerOf } from '../security';
import { normalizeVaultPath } from '../vault/paths';
import { RESTART_ERROR } from '../agents/runtime';
import { updateCardData } from '../cards';
import type { ServerContext, TurnInfo } from '../context';
import { HttpError } from '../errors';
import { corruptText } from '../health';
import { exists, readJson, withLock, writeJson } from '../vault/fsutil';
import { remapPath } from '../vault/refs';
import {
  DEFAULT_MAX_HOPS,
  DEFAULT_TRIES,
  REVIEW_HINT,
  START_TEXT,
  changesOverview,
  howToLook,
  edgeMode,
  flowDef,
  flowFromCanvas,
  flowsOfCanvas,
  hiddenContextFor,
  nextDue,
  outgoing,
  pairOf,
  parseCanvas,
  prevDue,
  scheduleKey,
  splitDone,
  startNodes,
  tail,
  verdictOf,
  type Flow,
  type FlowDef,
  type Member,
} from './model';

export type RunState = 'running' | 'waiting' | 'paused' | 'done' | 'stopped';

const LOG_MAX = 1000;
const LOG_PAGE = 200;
const ASK_MAX = 100;
const INBOX_MAX = 50;
const RUNS_MAX = 20;
const PREVIEW_MAX = 600;
const MISSED_GRACE_MS = 2 * 60_000;
const NEAR_NEXT_MS = 10 * 60_000;
const START_FROM = 'Start';
/** A state file that could not be written is tried again after this. */
const FLUSH_RETRY_MS = 1000;
const USER_FROM = 'Rückmeldung';
/** Even a flow set to "no limit" (0) stops here and asks: nobody means an endless loop. */
const HARD_MAX_HOPS = 500;
const UNCONFIRMED = 'Dieser Flow wurde außerhalb der App angelegt oder geändert. Starte ihn einmal am Rechner selbst, dann gilt er wieder.';

/** A flow as the user last confirmed it at the computer (`<appDir>/flows-confirmed.json`). */
interface Confirmed {
  canvas: string;
  groupId: string;
  def: FlowDef;
}

const byCtx = new WeakMap<ServerContext, FlowEngine>();

/** A turn the engine asked a chat for. `msgId` once the runtime started it, `queueId` while it waits in chat.queue. */
interface TurnRec {
  id: string;
  runId: string;
  nodeId: string;
  path: string;
  text: string;
  from: string;
  fresh?: boolean;
  /** The answer goes only along this edge (send back from an ask-first edge). */
  onlyEdge?: string;
  /** Working folders of the senders that the target reads too (their own copies). */
  dirs?: string[];
  msgId?: string;
  queueId?: string;
  at: number;
}

interface RunRec {
  id: string;
  startedAt: number;
  state: RunState;
  hops: number;
  hopLimit?: number;
  cost: number;
  costLimit?: number;
  /** Uses of edges that lead back to a chat that already worked in this run. */
  edgeUses: Record<string, number>;
  edgeLimit: Record<string, number>;
  /** Node ids of chats that worked (or were asked to work) in this run. */
  worked: string[];
  /** wait-all: target node → edge id → delivered answer. */
  buckets: Record<string, Record<string, { from: string; text: string; facts?: Facts }>>;
  /** A chat ended the run with [flow done]: answers still land on notes/cards, never on chats. */
  ended?: boolean;
  stopped?: boolean;
}

/** What a turn changed, as text for the next agent, and the folder it worked in. */
interface Facts {
  text: string;
  dir: string;
}

type Payload =
  /** ask-first, limit: deliver `text` along `edgeIds` to `targetId`. */
  | { t: 'deliver'; edgeIds: string[]; targetId: string; from: string; text: string; facts?: Facts[]; limit?: 'tries' | 'rounds' | 'hops' | 'cost' }
  /** no-route: route the answer of `nodeId` as one of its words. */
  | { t: 'route'; nodeId: string; text: string; facts?: Facts }
  /** failed: send the same input again. */
  | { t: 'resend'; nodeId: string; path: string; text: string; from: string; onlyEdge?: string; dirs?: string[] }
  /** incomplete: wait-all bucket of `targetId`. */
  | { t: 'bucket'; targetId: string };

export type WaitingItem = FlowWaitingItem & { runId: string; options?: string[] };
export type Decision = 'keep' | 'drop' | 'sendback' | 'accept';
interface Waiting {
  item: WaitingItem;
  p: Payload;
}

/** Answers that wait for one of several chats to become free (one-free edges and line-per-task starts). */
interface FreeItem {
  id: string;
  runId: string;
  sourceId: string;
  targets: { nodeId: string; edgeId?: string }[];
  text: string;
  from: string;
  facts?: Facts;
  start?: boolean;
  at: number;
}

/** Answers that came in while the flow was paused. */
interface HeldItem {
  runId: string;
  nodeId: string;
  text: string;
  onlyEdge?: string;
  facts?: Facts;
}

interface FlowState {
  version: 1;
  canvas: string;
  groupId: string;
  paused: boolean;
  currentRunId?: string;
  runs: RunRec[];
  turns: TurnRec[];
  waiting: Waiting[];
  free: FreeItem[];
  held: HeldItem[];
  log: FlowLogEntry[];
  schedule?: { key: string; lastCheck: number };
}

/** Cost of one answer; the first log line written for that answer carries it. */
type CostNote = { v?: number };

export const flowKey = (canvas: string, groupId: string) => createHash('sha1').update(`${canvas}\n${groupId}`).digest('hex').slice(0, 24);
const isOpen = (s?: RunStatus) => s === 'working' || s === 'waiting';
const cut = (s: string, n = PREVIEW_MAX) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Passes answers along the arrows of flow frames. The canvas file is read fresh for every step;
 * run state (runs, waiting items, log) lives in `.aether/flows/<key>.json`.
 * Every mutation runs in one serialized chain, so events never interleave.
 */
export class FlowEngine {
  /** Clock for schedules (tests replace it). */
  now: () => number = () => Date.now();
  readonly ready: Promise<void>;
  private states = new Map<string, FlowState>();
  private dirty = new Set<string>();
  private published = new Map<string, string>();
  private ignored = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private dir: string;
  private confirmed = new Map<string, Confirmed>();
  private confirmedFile: string;
  private confirmedLoaded: Promise<void>;
  /** Definitions the user was already told about (key → definition), so a notice appears once per change. */
  private noticed = new Map<string, string>();
  private timer?: NodeJS.Timeout;
  private retryTimer?: NodeJS.Timeout;
  private closed = false;

  constructor(private ctx: ServerContext) {
    this.dir = path.join(ctx.config.appDir, 'flows');
    this.confirmedFile = path.join(ctx.config.appDir, 'flows-confirmed.json');
    this.confirmedLoaded = readJson<Record<string, Confirmed>>(this.confirmedFile, {})
      .then((raw) => {
        for (const [k, v] of Object.entries(raw ?? {})) if (v && typeof v.canvas === 'string' && typeof v.groupId === 'string' && v.def) this.confirmed.set(k, v);
      })
      .catch((err) => console.error('[flows] reading confirmed flows failed:', err));
    byCtx.set(ctx, this);
    ctx.vault.onCanvasWrite = (p, before, after, trusted) => this.onCanvasWrite(p, before, after, trusted);
    // Schedules start flows through this; it never confirms anything.
    ctx.startFlow = (canvas, groupId, text) => this.ready.then(() => this.start(canvas, groupId, text));
    ctx.bus.on('chat.started', (e) => this.exclusive(() => this.matchQueued(e.path, e.messageId, e.tag)));
    ctx.bus.on('chat.finished', (e) => this.exclusive(() => this.onFinished(e)));
    ctx.bus.on('vault.moved', ({ from, to }) => this.exclusive(async () => this.onMoved(from, to)));
    // A changed canvas may carry a new or changed schedule: read the schedules again right away.
    ctx.bus.on('vault.changed', ({ paths }) => {
      if (paths.some((p) => p.endsWith('.canvas'))) return this.tick();
    });
    // Brief and role for every turn of a flow chat, also for messages the user types there.
    ctx.chats.onTurn({ context: (info) => this.contextFor(info) });
    ctx.onClose?.(async () => {
      this.closed = true;
      if (this.timer) clearInterval(this.timer);
      clearTimeout(this.retryTimer);
      await this.chain;
    });
    this.ready = this.exclusive(() => this.boot());
    this.ready.then(() => this.tick()).catch((err) => console.error('[flows] boot failed:', err));
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
  }

  // ───────────── plumbing ─────────────

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      try {
        return await fn();
      } finally {
        await this.flush().catch((err) => console.error('[flows] saving failed:', err));
      }
    });
    this.chain = next.catch((err) => {
      if (!(err instanceof HttpError)) console.error('[flows]', err);
    });
    return next;
  }

  private file(key: string) {
    return path.join(this.dir, key + '.json');
  }

  private state(canvas: string, groupId: string): FlowState {
    const key = flowKey(canvas, groupId);
    let st = this.states.get(key);
    if (!st) {
      st = { version: 1, canvas, groupId, paused: false, runs: [], turns: [], waiting: [], free: [], held: [], log: [] };
      this.states.set(key, st);
    }
    return st;
  }

  private touch(st: FlowState) {
    this.dirty.add(flowKey(st.canvas, st.groupId));
  }

  private async flush(): Promise<void> {
    for (const key of [...this.dirty]) {
      this.dirty.delete(key);
      const st = this.states.get(key);
      if (!st) continue;
      try {
        await this.settle(st);
        this.dirty.delete(key);
        st.runs = st.runs.slice(-RUNS_MAX);
        await writeJson(this.file(key), st);
      } catch (err) {
        // Keep it dirty and try again soon; the other flows are written regardless.
        console.error(`[flows] saving ${st.canvas} failed:`, err);
        this.dirty.add(key);
        if (!this.retryTimer && !this.closed) {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = undefined;
            void this.exclusive(async () => {}).catch(() => {});
          }, FLUSH_RETRY_MS);
          this.retryTimer.unref();
        }
        continue;
      }
      const items = this.items(st);
      const sig = JSON.stringify(items);
      if (this.published.get(key) !== sig) {
        this.published.set(key, sig);
        this.ctx.hub.broadcast({ type: 'flow.waiting', canvas: st.canvas, groupId: st.groupId, items });
      }
    }
  }

  private items(st: FlowState): WaitingItem[] {
    return st.waiting.map((w) => w.item);
  }

  private run(st: FlowState, runId: string): RunRec | undefined {
    return st.runs.find((r) => r.id === runId);
  }

  private current(st: FlowState): RunRec | undefined {
    return st.currentRunId ? this.run(st, st.currentRunId) : undefined;
  }

  private active(st: FlowState, runId: string): boolean {
    return st.turns.some((t) => t.runId === runId) || st.free.some((f) => f.runId === runId) || st.held.some((h) => h.runId === runId);
  }

  private log(st: FlowState, runId: string, kind: FlowLogEntry['kind'], text: string, extra: { from?: string; to?: string; cost?: CostNote } = {}) {
    const entry: FlowLogEntry = { at: Date.now(), runId, kind, text };
    if (extra.from) entry.from = extra.from;
    if (extra.to) entry.to = extra.to;
    if (extra.cost?.v !== undefined) {
      entry.costUsd = Math.round(extra.cost.v * 1e6) / 1e6;
      extra.cost.v = undefined;
    }
    st.log.push(entry);
    if (st.log.length > LOG_MAX) st.log.splice(0, st.log.length - LOG_MAX);
    this.touch(st);
  }

  private addWaiting(st: FlowState, runId: string, item: Omit<WaitingItem, 'id' | 'at' | 'runId'>, p: Payload) {
    st.waiting.push({ item: { id: nanoid(10), at: Date.now(), runId, ...item }, p });
    this.touch(st);
  }

  /** Recomputes the run state; creates `incomplete` items once a run has come to rest. */
  private async settle(st: FlowState): Promise<void> {
    const run = this.current(st);
    if (!run) return;
    let next: RunState;
    if (run.stopped) next = 'stopped';
    else if (st.paused) next = 'paused';
    else if (this.active(st, run.id)) next = 'running';
    else {
      await this.markIncomplete(st, run);
      next = st.waiting.length ? 'waiting' : 'done';
    }
    if (next === run.state) return;
    run.state = next;
    if (next === 'done') this.log(st, run.id, 'done', 'Lauf abgeschlossen');
    this.touch(st);
    this.ctx.hub.broadcast({ type: 'flow.state', canvas: st.canvas, groupId: st.groupId, runId: run.id, state: next });
  }

  private async markIncomplete(st: FlowState, run: RunRec): Promise<void> {
    const targets = Object.keys(run.buckets).filter((k) => Object.keys(run.buckets[k]).length);
    if (!targets.length) return;
    const flow = await this.readFlow(st.canvas, st.groupId);
    if (!flow) return;
    for (const targetId of targets) {
      if (st.waiting.some((w) => w.item.kind === 'incomplete' && w.item.runId === run.id && w.item.nodeId === targetId)) continue;
      const target = flow.members.get(targetId);
      const need = (await this.requiredWaitAll(flow, targetId)).length;
      const have = Object.keys(run.buckets[targetId]).length;
      this.addWaiting(st, run.id, { kind: 'incomplete', text: `${target?.name ?? 'Ziel'} hat ${have} von ${need}`, nodeId: targetId }, { t: 'bucket', targetId });
    }
  }

  /** The flow as the canvas file has it right now, confirmed or not. */
  private async readRaw(canvas: string, groupId: string): Promise<Flow | null> {
    try {
      return flowFromCanvas(canvas, parseCanvas((await this.ctx.vault.readFile(canvas)).content), groupId);
    } catch {
      return null;
    }
  }

  /** The flow, if it is still what the user confirmed. Everything the engine does on its own goes through here. */
  private async readFlow(canvas: string, groupId: string): Promise<Flow | null> {
    await this.confirmedLoaded;
    const flow = await this.readRaw(canvas, groupId);
    if (!flow || this.isConfirmed(flow)) return flow;
    this.noteUnconfirmed(flow);
    return null;
  }

  // ───────────── confirmed flows ─────────────

  private isConfirmed(flow: Flow): boolean {
    const c = this.confirmed.get(flowKey(flow.canvas, flow.groupId));
    return !!c && JSON.stringify(c.def) === JSON.stringify(flowDef(flow));
  }

  private noteUnconfirmed(flow: Flow): void {
    const key = flowKey(flow.canvas, flow.groupId);
    const def = JSON.stringify(flowDef(flow));
    if (this.noticed.get(key) === def) return;
    this.noticed.set(key, def);
    this.ctx.health.add(
      'warn',
      `Der Flow „${flow.label}“ auf „${flow.canvas}“ wurde außerhalb der App angelegt oder geändert. Er reicht nichts weiter und läuft nicht nach Zeitplan, bis du ihn am Rechner einmal selbst startest.`,
      `flow-unconfirmed:${key}`,
    );
  }

  private saveConfirmed(): Promise<void> {
    return withLock(this.confirmedFile, () => writeJson(this.confirmedFile, Object.fromEntries(this.confirmed)));
  }

  /**
   * Takes the flow as it is on the canvas now as confirmed. Only for what the user does at the computer
   * (starting the flow in the window); never for a paired device, an agent or a schedule.
   */
  async confirm(canvas: string, groupId: string): Promise<void> {
    await this.confirmedLoaded;
    const flow = await this.readRaw(canvas, groupId);
    if (!flow || this.isConfirmed(flow)) return;
    this.confirmed.set(flowKey(canvas, groupId), { canvas, groupId, def: flowDef(flow) });
    await this.saveConfirmed();
  }

  /**
   * A canvas was written through the server. A write on behalf of the user at this computer confirms the flows that
   * are new in it and those that were confirmed just before; a flow that was changed outside the app stays unconfirmed,
   * whoever saves the canvas afterwards. A write from a device or triggered by an agent confirms nothing.
   */
  private async onCanvasWrite(canvas: string, before: string | null, after: string, trusted: boolean): Promise<void> {
    if (!trusted) return;
    await this.confirmedLoaded;
    const read = (text: string | null): Flow[] => {
      try {
        return text === null ? [] : flowsOfCanvas(canvas, parseCanvas(text));
      } catch {
        return [];
      }
    };
    const prev = read(before);
    const next = read(after);
    let changed = false;
    for (const f of next) {
      const key = flowKey(canvas, f.groupId);
      const was = prev.find((x) => x.groupId === f.groupId);
      if (was && !this.isConfirmed(was)) continue;
      const def = flowDef(f);
      if (JSON.stringify(this.confirmed.get(key)?.def) === JSON.stringify(def)) continue;
      this.confirmed.set(key, { canvas, groupId: f.groupId, def });
      changed = true;
    }
    for (const [key, c] of [...this.confirmed]) {
      if (c.canvas === canvas && !next.some((f) => f.groupId === c.groupId)) changed = this.confirmed.delete(key) || changed;
    }
    if (changed) await this.saveConfirmed();
  }

  /** For a start through an agent's token: only a confirmed flow, and only one whose chats may do no more than the agent's own. */
  async agentMayStart(canvas: string, groupId: string, own: PermissionMode): Promise<void> {
    await this.confirmedLoaded;
    const flow = await this.readRaw(canvas, groupId);
    if (!flow) return; // the route answers 404
    if (!this.isConfirmed(flow)) throw new HttpError(409, UNCONFIRMED);
    for (const m of flow.members.values()) {
      if (m.kind !== 'chat' || !m.file) continue;
      const chat = await this.ctx.chats.read(m.file).catch(() => null);
      if (chat && PERMISSION_RANK[chat.permission] > PERMISSION_RANK[own])
        throw new HttpError(403, `Im Flow arbeitet „${m.name}“ mit mehr Rechten als dein Chat. Ein Agent kann ihn nicht starten; das geht nur am Rechner.`);
    }
  }

  /**
   * For a send through an agent's token: the chat's answer goes on along every confirmed flow it is in
   * (onForeignAnswer), so each of those counts like a start of that flow.
   */
  async agentMaySend(chatPath: string, own: PermissionMode): Promise<void> {
    for (const flow of await this.flowsWithChat(normalizeVaultPath(chatPath))) await this.agentMayStart(flow.canvas, flow.groupId, own);
  }

  private async fileExists(p?: string): Promise<boolean> {
    if (!p) return false;
    try {
      return await exists(await this.ctx.vault.abs(p));
    } catch {
      return false;
    }
  }

  private engineBusy(p: string): boolean {
    for (const st of this.states.values()) if (st.turns.some((t) => t.path === p)) return true;
    return false;
  }

  private isFree(p: string): boolean {
    return !this.ctx.chats.isBusy(p) && !this.engineBusy(p);
  }

  // ───────────── boot / recovery ─────────────

  private async boot(): Promise<void> {
    await this.confirmedLoaded;
    // One broken flow must not keep the others from coming back.
    for (const name of await fs.readdir(this.dir).catch(() => [] as string[])) {
      if (!name.endsWith('.json')) continue;
      try {
        const st = await readJson<FlowState | null>(path.join(this.dir, name), null, {
          onCorrupt: (backup) =>
            this.ctx.health.add('error', corruptText(`Zustand eines Flows (${name})`, backup, 'Der Flow beginnt ohne seine offenen Einträge und sein Protokoll.')),
        });
        if (!st || st.version !== 1 || typeof st.canvas !== 'string') continue;
        for (const k of ['runs', 'turns', 'waiting', 'free', 'held', 'log'] as const) if (!Array.isArray(st[k])) (st as any)[k] = [];
        this.states.set(flowKey(st.canvas, st.groupId), st);
        this.published.set(flowKey(st.canvas, st.groupId), JSON.stringify(this.items(st)));
      } catch (err) {
        console.error(`[flows] loading ${name} failed:`, err);
        this.ctx.health.add('error', `Ein Flow-Zustand (${name}) konnte nicht geladen werden: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    for (const st of this.states.values()) {
      for (const turn of [...st.turns]) {
        try {
          await this.recoverTurn(st, turn);
        } catch (err) {
          console.error(`[flows] recovering a turn of ${st.canvas} failed:`, err);
        }
      }
      if (st.free.length) this.touch(st);
    }
    await this.drain();
  }

  /** After a restart: route answers that finished unseen, offer cut-off turns again, resend what was still queued. */
  private async recoverTurn(st: FlowState, turn: TurnRec): Promise<void> {
    const drop = () => {
      st.turns = st.turns.filter((t) => t !== turn);
      this.touch(st);
    };
    const run = this.run(st, turn.runId);
    if (!run || run.stopped) return drop();
    const chat = await this.ctx.chats.read(turn.path).catch(() => null);
    if (!chat) {
      drop();
      this.log(st, run.id, 'skipped', `${this.nameOf(turn.path)} fehlt – Schritt übersprungen`, { to: this.nameOf(turn.path) });
      return;
    }
    if (turn.msgId) {
      const m = chat.messages.find((x) => x.id === turn.msgId);
      if (m && isOpen(m.status) && this.ctx.chats.isBusy(turn.path)) return;
      drop();
      if (m?.status === 'done' && m.text.trim()) return this.finishTurn(st, turn, 'done', m.text, m.usage);
      return this.failTurn(st, turn, m?.status ?? 'stopped', m?.error ?? RESTART_ERROR);
    }
    if (turn.queueId && chat.queue?.some((q) => q.id === turn.queueId)) {
      // Nothing runs in that chat after a restart, so its queue would not move: take the item back and send it now.
      await this.ctx.chats.dequeue(turn.path, (q) => q.id === turn.queueId);
      drop();
      const flow = await this.readFlow(st.canvas, st.groupId);
      const target = flow?.members.get(turn.nodeId);
      if (flow && target) {
        if (!turn.fresh) run.worked = run.worked.filter((n) => n !== target.id).concat(target.id);
        else run.worked = run.worked.filter((n) => n !== target.id);
        await this.sendToChat(st, flow, run, target, turn.text, turn.from, turn.onlyEdge, turn.dirs);
      }
      return;
    }
    drop();
    await this.failTurn(st, turn, 'stopped', RESTART_ERROR);
  }

  // ───────────── chat events ─────────────

  /** A queued flow message started: learn its assistant message id (by its tag = TurnRec.id). */
  private async matchQueued(p: string, msgId: string, tag?: string): Promise<void> {
    if (tag) {
      for (const st of this.states.values()) {
        const hit = st.turns.find((t) => t.id === tag && t.path === p);
        if (!hit) continue;
        if (!hit.msgId) {
          hit.msgId = msgId;
          delete hit.queueId;
          this.touch(st);
        }
        return;
      }
      return;
    }
    // Turns recorded before messages carried a tag: match by the text of the user message.
    const cands: TurnRec[] = [];
    for (const st of this.states.values()) for (const t of st.turns) if (t.path === p && t.queueId && !t.msgId) cands.push(t);
    if (!cands.length) return;
    const chat = await this.ctx.chats.read(p).catch(() => null);
    if (!chat) return;
    const idx = chat.messages.findIndex((m) => m.id === msgId);
    const user = idx > 0 ? chat.messages[idx - 1] : undefined;
    if (!user || user.role !== 'user' || user.via?.kind !== 'flow') return;
    const queued = new Set((chat.queue ?? []).map((q) => q.id));
    const gone = cands.filter((t) => !queued.has(t.queueId!));
    const hit = gone.find((t) => t.text === user.text) ?? gone[0];
    if (!hit) return;
    hit.msgId = msgId;
    delete hit.queueId;
    for (const st of this.states.values()) if (st.turns.includes(hit)) this.touch(st);
  }

  private findTurn(msgId: string): { st: FlowState; turn: TurnRec } | null {
    for (const st of this.states.values()) {
      const turn = st.turns.find((t) => t.msgId === msgId);
      if (turn) return { st, turn };
    }
    return null;
  }

  private async onFinished(e: { path: string; messageId: string; status: RunStatus; text: string; workdir: string; usage?: TurnUsage; tag?: string; error?: string }): Promise<void> {
    if (this.ignored.delete(e.messageId)) return void (await this.drain());
    const facts = e.status === 'done' ? await this.factsOf(e.path, e.messageId, e.workdir) : undefined;
    let hit = this.findTurn(e.messageId);
    if (!hit) {
      await this.matchQueued(e.path, e.messageId, e.tag);
      hit = this.findTurn(e.messageId);
    }
    if (hit) {
      const { st, turn } = hit;
      st.turns = st.turns.filter((t) => t !== turn);
      this.touch(st);
      try {
        if (e.status === 'done' && e.text.trim()) await this.finishTurn(st, turn, 'done', e.text, e.usage, facts);
        else await this.failTurn(st, turn, e.status, e.error);
      } catch (err) {
        // The turn is no longer tracked: keep its answer as an item the user can pass on again.
        const msg = cut(err instanceof Error ? err.message : String(err), 160);
        const name = this.nameOf(turn.path);
        this.addWaiting(st, turn.runId, { kind: 'failed', text: `${name}: Weitergabe fehlgeschlagen – ${msg}`, preview: cut(e.text), nodeId: turn.nodeId }, { t: 'route', nodeId: turn.nodeId, text: e.text, facts });
        this.log(st, turn.runId, 'failed', `${name}: Weitergabe fehlgeschlagen – ${msg}`, { from: name });
      }
    } else if (e.status === 'done' && e.text.trim()) {
      await this.onForeignAnswer(e.path, e.text, e.usage, facts);
    }
    await this.drain();
  }

  /** What the turn changed in its working folder (from the change module's shadow copies), if anything. */
  private async factsOf(chatPath: string, messageId: string, workdir: string): Promise<Facts | undefined> {
    const chat = await this.ctx.chats.read(chatPath).catch(() => null);
    const changes = chat?.messages.find((m) => m.id === messageId)?.changes;
    if (!changes?.files.length || !workdir) return undefined;
    return { text: changesOverview(changes), dir: workdir };
  }

  private async finishTurn(st: FlowState, turn: TurnRec, _status: 'done', text: string, usage?: TurnUsage, facts?: Facts): Promise<void> {
    const run = this.run(st, turn.runId);
    if (!run || run.stopped) return;
    const cost: CostNote = { v: usage?.costUsd };
    if (usage?.costUsd) run.cost += usage.costUsd;
    await this.answer(st, run, turn.nodeId, text, { cost, onlyEdge: turn.onlyEdge, facts });
  }

  private async failTurn(st: FlowState, turn: TurnRec, status: RunStatus, error?: string): Promise<void> {
    const run = this.run(st, turn.runId);
    if (!run || run.stopped) return;
    const name = this.nameOf(turn.path);
    if (!(await this.fileExists(turn.path))) {
      this.log(st, run.id, 'skipped', `${name} fehlt – Schritt übersprungen`, { to: name });
      return;
    }
    const reason =
      error === RESTART_ERROR
        ? 'beim Neustart unterbrochen'
        : status === 'stopped'
          ? 'gestoppt'
          : status === 'error'
            ? `Fehler – ${cut((error ?? 'unbekannt').split('\n')[0], 160)}`
            : 'keine Antwort';
    this.addWaiting(st, run.id, { kind: 'failed', text: `${name}: ${reason}`, preview: cut(turn.text), nodeId: turn.nodeId }, {
      t: 'resend',
      nodeId: turn.nodeId,
      path: turn.path,
      text: turn.text,
      from: turn.from,
      onlyEdge: turn.onlyEdge,
      dirs: turn.dirs,
    });
    this.log(st, run.id, 'failed', `${name}: ${reason}`, { from: name });
  }

  /** An answer the engine did not ask for (the user typed in a flow chat): it goes on like any answer. */
  private async onForeignAnswer(chatPath: string, text: string, usage?: TurnUsage, facts?: Facts): Promise<void> {
    for (const flow of await this.flowsWithChat(chatPath)) {
      const member = [...flow.members.values()].find((m) => m.kind === 'chat' && m.file === chatPath)!;
      const st = this.state(flow.canvas, flow.groupId);
      let run = this.current(st);
      // A run at rest (done, or only waiting for the user) is not continued: its round and try counts are used up.
      if (!run || run.stopped || run.ended || !this.active(st, run.id)) {
        run = this.newRun(st);
        this.log(st, run.id, 'start', `Lauf gestartet durch eine Nachricht an ${member.name}`, { to: member.name });
      }
      if (!run.worked.includes(member.id)) run.worked.push(member.id);
      if (usage?.costUsd) run.cost += usage.costUsd;
      await this.answer(st, run, member.id, text, { cost: { v: usage?.costUsd }, facts });
    }
  }

  /**
   * Hidden context for a turn of `chatPath`: brief, role, where the answer goes and who sent the message
   * (name and KI), for every flow it is in.
   */
  private async contextFor(info: TurnInfo): Promise<string | undefined> {
    const parts: string[] = [];
    const idx = info.chat.messages.findIndex((m) => m.id === info.messageId);
    const via = idx > 0 ? info.chat.messages[idx - 1].via : undefined;
    for (const flow of await this.flowsWithChat(info.path)) {
      const member = [...flow.members.values()].find((m) => m.kind === 'chat' && m.file === info.path);
      if (!member) continue;
      const chats = new Map<string, { provider?: string; model?: string }>();
      for (const m of flow.members.values()) {
        if (m.kind !== 'chat' || !m.file || m.id === member.id) continue;
        const c = await this.ctx.chats.read(m.file).catch(() => null);
        if (c) chats.set(m.id, { provider: c.provider, model: c.model });
      }
      parts.push(hiddenContextFor(flow, member.id, { chats, sender: via?.kind === 'flow' ? via.from : undefined }));
    }
    return parts.join('\n\n') || undefined;
  }

  /** Confirmed flows `chatPath` takes part in. A flow somebody wrote into a canvas file passes nothing on and adds nothing to a prompt. */
  private async flowsWithChat(chatPath: string): Promise<Flow[]> {
    await this.confirmedLoaded;
    const out: Flow[] = [];
    for (const c of await this.ctx.vault.listFiles((f) => f.endsWith('.canvas'))) {
      try {
        const canvas = parseCanvas((await this.ctx.vault.readFile(c)).content);
        if (!canvas.nodes.some((n) => n.type === 'file' && n.file === chatPath)) continue;
        for (const f of flowsOfCanvas(c, canvas)) {
          if (![...f.members.values()].some((m) => m.kind === 'chat' && m.file === chatPath)) continue;
          if (this.isConfirmed(f)) out.push(f);
          else this.noteUnconfirmed(f);
        }
      } catch {
        // unreadable canvas: not a flow
      }
    }
    return out;
  }

  private nameOf(p: string): string {
    return path.posix.basename(p).replace(/\.[^.]+$/, '');
  }

  private onMoved(from: string, to: string): void {
    // A rename through the app is no change of the flow: the confirmed definition follows the files.
    let moved = false;
    for (const [key, c] of [...this.confirmed]) {
      const canvas = remapPath(c.canvas, from, to) ?? c.canvas;
      const members = c.def.members.map(([id, file]) => [id, file === null ? null : (remapPath(file, from, to) ?? file)] as [string, string | null]);
      if (canvas === c.canvas && JSON.stringify(members) === JSON.stringify(c.def.members)) continue;
      this.confirmed.delete(key);
      this.confirmed.set(flowKey(canvas, c.groupId), { canvas, groupId: c.groupId, def: { ...c.def, members } });
      moved = true;
    }
    if (moved) void this.saveConfirmed().catch((err) => console.error('[flows] saving confirmed flows failed:', err));
    for (const [key, st] of [...this.states]) {
      for (const t of st.turns) t.path = remapPath(t.path, from, to) ?? t.path;
      for (const w of st.waiting) if (w.p.t === 'resend') w.p.path = remapPath(w.p.path, from, to) ?? w.p.path;
      const canvas = remapPath(st.canvas, from, to);
      if (canvas !== null && canvas !== st.canvas) {
        this.states.delete(key);
        void fs.rm(this.file(key), { force: true });
        st.canvas = canvas;
        this.states.set(flowKey(canvas, st.groupId), st);
      }
      this.touch(st);
    }
  }

  // ───────────── routing ─────────────

  private newRun(st: FlowState): RunRec {
    const run: RunRec = { id: nanoid(10), startedAt: Date.now(), state: 'running', hops: 0, cost: 0, edgeUses: {}, edgeLimit: {}, worked: [], buckets: {} };
    st.runs.push(run);
    st.currentRunId = run.id;
    this.touch(st);
    this.ctx.hub.broadcast({ type: 'flow.state', canvas: st.canvas, groupId: st.groupId, runId: run.id, state: 'running' });
    return run;
  }

  /** Entry point for every finished answer of a member chat. */
  private async answer(st: FlowState, run: RunRec, nodeId: string, text: string, opts: { cost?: CostNote; onlyEdge?: string; word?: string; facts?: Facts }): Promise<void> {
    if (st.paused) {
      st.held.push({ runId: run.id, nodeId, text, onlyEdge: opts.onlyEdge, facts: opts.facts });
      this.touch(st);
      return;
    }
    const flow = await this.readFlow(st.canvas, st.groupId);
    const member = flow?.members.get(nodeId);
    if (!flow || !member) {
      this.log(st, run.id, 'skipped', 'Absender gehört nicht mehr zum Flow – Antwort bleibt im Chat', { cost: opts.cost });
      return;
    }
    await this.route(st, flow, run, member, text, opts);
  }

  private async route(st: FlowState, flow: Flow, run: RunRec, member: Member, raw: string, opts: { cost?: CostNote; onlyEdge?: string; word?: string; facts?: Facts }): Promise<void> {
    const cost = opts.cost ?? {};
    const facts = opts.facts;
    const { done, text } = splitDone(raw);
    if (done && !run.ended) {
      run.ended = true;
      this.log(st, run.id, 'done', `${member.name} beendet den Lauf ([flow done])`, { from: member.name, cost });
    }
    let edges = outgoing(flow, member.id);
    if (opts.onlyEdge) edges = edges.filter((e) => e.id === opts.onlyEdge);
    if (!edges.length) {
      if (cost.v !== undefined) this.log(st, run.id, 'done', `${member.name} hat geantwortet`, { from: member.name, cost });
      return;
    }
    const word = (opts.word ?? verdictOf(text)).toLowerCase();
    const worded = edges.filter((e) => e.when?.trim());
    const carrying = edges.filter((e) => !e.when?.trim() || e.when.trim().toLowerCase() === word);
    if (!carrying.length) {
      const words = [...new Set(worded.map((e) => e.when!.trim()))];
      const last = text.trim().split('\n').pop()?.trim() ?? '';
      this.addWaiting(st, run.id, { kind: 'no-route', text: `Antwort von ${member.name} passt zu keinem Pfeil (letzte Zeile: „${cut(last, 80)}“)`, preview: cut(text), nodeId: member.id, options: words }, { t: 'route', nodeId: member.id, text: raw, facts });
      this.log(st, run.id, 'held', `Antwort von ${member.name} passt zu keinem Pfeil – wartet auf dich`, { from: member.name, cost });
      return;
    }

    const freeEdges: CanvasEdge[] = [];
    for (const e of carrying) {
      const target = flow.members.get(e.toNode)!;
      const mode = edgeMode(e);
      if (mode === 'ask-first') this.holdAskFirst(st, run, e, member, target, text, cost, facts);
      else if (mode === 'one-free' && target.kind === 'chat') freeEdges.push(e);
      else if (mode === 'wait-all' && target.kind === 'chat') await this.collect(st, flow, run, e, member, target, text, cost, facts);
      else await this.deliver(st, flow, run, { edges: [e], target, text, from: member.name, cost, facts: facts && [facts] });
    }
    if (freeEdges.length) {
      st.free.push({ id: nanoid(10), runId: run.id, sourceId: member.id, targets: freeEdges.map((e) => ({ nodeId: e.toNode, edgeId: e.id })), text, from: member.name, facts, at: Date.now() });
      this.touch(st);
      await this.drain();
    }
  }

  private holdAskFirst(st: FlowState, run: RunRec, e: CanvasEdge, from: Member, target: Member, text: string, cost: CostNote, facts?: Facts) {
    const asks = st.waiting.filter((w) => w.item.kind === 'ask-first');
    if (asks.length >= ASK_MAX) {
      const oldest = asks[0];
      st.waiting = st.waiting.filter((w) => w !== oldest);
      this.log(st, oldest.item.runId, 'dropped', `Mehr als ${ASK_MAX} Antworten warten – die älteste wurde verworfen (${oldest.item.text})`);
    }
    this.addWaiting(st, run.id, { kind: 'ask-first', text: `Antwort von ${from.name} wartet auf dich`, preview: cut(text), edgeId: e.id, nodeId: from.id }, { t: 'deliver', edgeIds: [e.id], targetId: target.id, from: from.name, text, facts: facts && [facts] });
    this.log(st, run.id, 'held', `Antwort von ${from.name} wartet auf dich (→ ${target.name})`, { from: from.name, to: target.name, cost });
  }

  /** wait-all edges whose source still exists. */
  private async requiredWaitAll(flow: Flow, targetId: string): Promise<CanvasEdge[]> {
    const out: CanvasEdge[] = [];
    for (const e of flow.edges) {
      if (e.toNode !== targetId || edgeMode(e) !== 'wait-all') continue;
      const src = flow.members.get(e.fromNode);
      if (src && (src.kind !== 'chat' || (await this.fileExists(src.file)))) out.push(e);
    }
    return out;
  }

  private async collect(st: FlowState, flow: Flow, run: RunRec, e: CanvasEdge, from: Member, target: Member, text: string, cost: CostNote, facts?: Facts) {
    const bucket = (run.buckets[target.id] ??= {});
    bucket[e.id] = { from: from.name, text, ...(facts ? { facts } : {}) };
    this.touch(st);
    this.ctx.hub.broadcast({ type: 'flow.hop', canvas: st.canvas, groupId: st.groupId, edgeId: e.id, runId: run.id });
    const required = await this.requiredWaitAll(flow, target.id);
    const have = required.filter((r) => bucket[r.id]).length;
    this.log(st, run.id, 'hop', `${from.name} → ${target.name} (wartet auf alle: ${have} von ${required.length})`, { from: from.name, to: target.name, cost });
    if (have < required.length) return;
    await this.releaseBucket(st, flow, run, target, required, false);
  }

  private async releaseBucket(st: FlowState, flow: Flow, run: RunRec, target: Member, required: CanvasEdge[], partial: boolean) {
    const bucket = run.buckets[target.id] ?? {};
    delete run.buckets[target.id];
    st.waiting = st.waiting.filter((w) => !(w.item.kind === 'incomplete' && w.item.runId === run.id && w.item.nodeId === target.id));
    this.touch(st);
    const got = required.filter((e) => bucket[e.id]);
    if (!got.length) return;
    // Each sender's overview stays under its own heading; deliver only adds their folders and the reviewer hint.
    const own = await this.ownDir(target);
    const parts = got.map((e) => {
      const f = bucket[e.id].facts;
      return [`## ${bucket[e.id].from}`, bucket[e.id].text.trim(), f && `${f.text}\n${howToLook(path.resolve(f.dir) === own ? undefined : f.dir)}`].filter(Boolean).join('\n\n');
    });
    const facts = got.flatMap((e) => (bucket[e.id].facts ? [{ text: '', dir: bucket[e.id].facts!.dir }] : []));
    if (partial) {
      const missing = required.filter((e) => !bucket[e.id]).map((e) => flow.members.get(e.fromNode)?.name ?? e.fromNode);
      if (missing.length) parts.push(`(Keine Antwort von: ${missing.join(', ')})`);
    }
    const from = got.map((e) => bucket[e.id].from).join(', ');
    await this.deliver(st, flow, run, { edges: got, target, text: parts.join('\n\n'), from, facts });
  }

  /** Moves queued one-free items to chats that became free. */
  private async drain(): Promise<void> {
    for (const st of this.states.values()) {
      if (!st.free.length || st.paused) continue;
      const flow = await this.readFlow(st.canvas, st.groupId);
      for (const item of [...st.free]) {
        const run = this.run(st, item.runId);
        if (!flow || !run || run.stopped) {
          st.free = st.free.filter((f) => f !== item);
          this.touch(st);
          continue;
        }
        const targets = item.targets.map((t) => ({ ...t, m: flow.members.get(t.nodeId) })).filter((t) => t.m?.kind === 'chat');
        const live: typeof targets = [];
        for (const t of targets) if (await this.fileExists(t.m!.file)) live.push(t);
        if (!live.length) {
          st.free = st.free.filter((f) => f !== item);
          this.log(st, run.id, 'skipped', `Kein Ziel mehr für die Antwort von ${item.from}`, { from: item.from });
          continue;
        }
        const pick = live.find((t) => this.isFree(t.m!.file!));
        if (!pick) continue;
        st.free = st.free.filter((f) => f !== item);
        this.touch(st);
        if (item.start) {
          await this.sendToChat(st, flow, run, pick.m!, item.text, item.from);
          this.log(st, run.id, 'hop', `Start → ${pick.m!.name}`, { to: pick.m!.name });
        } else {
          const edge = flow.edges.find((e) => e.id === pick.edgeId);
          await this.deliver(st, flow, run, { edges: edge ? [edge] : [], target: pick.m!, text: item.text, from: item.from, facts: item.facts && [item.facts] });
        }
      }
    }
  }

  /**
   * One handoff along `edges` into `target`. Notes and cards take every answer; chats are subject to
   * the try limit of backward edges and the run budget.
   */
  private async deliver(
    st: FlowState,
    flow: Flow,
    run: RunRec,
    d: { edges: CanvasEdge[]; target: Member; text: string; from: string; cost?: CostNote; facts?: Facts[] },
  ): Promise<void> {
    const { target, text, from } = d;
    const hop = () => {
      for (const e of d.edges) this.ctx.hub.broadcast({ type: 'flow.hop', canvas: st.canvas, groupId: st.groupId, edgeId: e.id, runId: run.id });
    };
    if (!target.file || !(await this.fileExists(target.file))) {
      this.log(st, run.id, 'skipped', `${from} → ${target.name}: Ziel nicht gefunden (Knoten ${target.id}) – übersprungen`, { from, to: target.name, cost: d.cost });
      return;
    }
    if (target.kind === 'note' || target.kind === 'card') {
      try {
        if (target.kind === 'note') await this.appendNote(target.file, from, text);
        else await this.toCard(target.file, from, text, run.id);
      } catch (err) {
        // Not written: the answer waits as a failed item ("keep" tries the same handoff again).
        const msg = cut(err instanceof Error ? err.message : String(err), 160);
        const payload: Payload = { t: 'deliver', edgeIds: d.edges.map((e) => e.id), targetId: target.id, from, text, facts: d.facts };
        this.addWaiting(st, run.id, { kind: 'failed', text: `${from} → ${target.name}: ${msg}`, preview: cut(text), nodeId: target.id }, payload);
        this.log(st, run.id, 'failed', `${from} → ${target.name}: ${msg}`, { from, to: target.name, cost: d.cost });
        return;
      }
      hop();
      this.log(st, run.id, 'hop', `${from} → ${target.name}`, { from, to: target.name, cost: d.cost });
      return;
    }
    if (target.kind !== 'chat') {
      this.log(st, run.id, 'skipped', `${from} → ${target.name}: kann nichts empfangen`, { from, to: target.name, cost: d.cost });
      return;
    }
    if (run.ended) {
      this.log(st, run.id, 'skipped', `${from} → ${target.name}: Lauf ist beendet`, { from, to: target.name, cost: d.cost });
      return;
    }
    const edge = d.edges.length === 1 ? d.edges[0] : undefined;
    const payload: Payload = { t: 'deliver', edgeIds: d.edges.map((e) => e.id), targetId: target.id, from, text, facts: d.facts };
    // Backward: the target worked before the sender in this run (Prüfer → Bauer, not Bauer → Prüfer).
    const fromIdx = edge ? run.worked.indexOf(edge.fromNode) : -1;
    const toIdx = run.worked.indexOf(target.id);
    const backward = !!edge && toIdx >= 0 && (fromIdx < 0 || toIdx <= fromIdx);
    const tries = edge?.tries ?? DEFAULT_TRIES;
    // Two chats with an arrow each way count rounds (one round = there and back), whichever of them began.
    const pair = edge ? pairOf(flow, edge) : undefined;
    if (pair && pair.tries > 0) {
      const allowed = run.edgeLimit[pair.key] ?? pair.tries;
      // An alternation stops before the next round starts; a review loop (one arrow carries a word such as FAIL)
      // only before sending back along that arrow, so the last fix is still checked – whichever chat began.
      const worded = !!edge!.when?.trim();
      const sendBack = !pair.worded ? !backward : worded && pair.reverse.when?.trim() ? backward : worded;
      if ((run.edgeUses[pair.key] ?? 0) >= allowed && sendBack) {
        const [a, b] = backward ? [target.name, from] : [from, target.name];
        const t = `${allowed} ${allowed === 1 ? 'Runde' : 'Runden'} zwischen ${a} und ${b}`;
        // Where the two stand, so the user can settle it; on a worded arrow also "accept as it is".
        const mine = await this.lastAnswer(target.file);
        const positions = [{ name: target.name, text: tail(mine) }, { name: from, text: tail(text) }].filter((p) => p.text);
        const accept = worded ? this.acceptWord(flow, edge!) : undefined;
        this.addWaiting(
          st,
          run.id,
          { kind: 'limit', text: t, preview: cut(text), edgeId: edge!.id, nodeId: target.id, positions, ...(accept ? { accept } : {}) },
          { ...payload, limit: 'rounds' },
        );
        this.log(st, run.id, 'limit', t, { from, to: target.name, cost: d.cost });
        return;
      }
    } else if (!pair && backward && tries > 0) {
      const allowed = run.edgeLimit[edge!.id] ?? tries;
      if ((run.edgeUses[edge!.id] ?? 0) >= allowed) {
        const t = `${from} → ${target.name}: ${allowed} Versuche`;
        this.addWaiting(st, run.id, { kind: 'limit', text: t, preview: cut(text), edgeId: edge!.id, nodeId: target.id }, { ...payload, limit: 'tries' });
        this.log(st, run.id, 'limit', t, { from, to: target.name, cost: d.cost });
        return;
      }
    }
    const set = flow.config.budget?.maxHops;
    // 0 or nonsense in the canvas means "no limit of my own" — the hard ceiling still asks before it goes on.
    const maxHops = typeof set === 'number' && Number.isFinite(set) && set > 0 ? Math.min(set, HARD_MAX_HOPS) : set === 0 ? HARD_MAX_HOPS : DEFAULT_MAX_HOPS;
    const hopLimit = run.hopLimit ?? maxHops;
    if (run.hops >= hopLimit) {
      const t = `${hopLimit} Weitergaben in diesem Lauf erreicht (${from} → ${target.name})`;
      this.addWaiting(st, run.id, { kind: 'limit', text: t, preview: cut(text), edgeId: edge?.id, nodeId: target.id }, { ...payload, limit: 'hops' });
      this.log(st, run.id, 'limit', t, { from, to: target.name, cost: d.cost });
      return;
    }
    const maxCost = flow.config.budget?.maxCostUsd;
    if (maxCost && maxCost > 0 && run.cost >= (run.costLimit ?? maxCost)) {
      const t = `Kostengrenze von ${(run.costLimit ?? maxCost).toFixed(2)} $ erreicht (${from} → ${target.name})`;
      this.addWaiting(st, run.id, { kind: 'limit', text: t, preview: cut(text), edgeId: edge?.id, nodeId: target.id }, { ...payload, limit: 'cost' });
      this.log(st, run.id, 'limit', t, { from, to: target.name, cost: d.cost });
      return;
    }
    const useKey = pair ? pair.key : edge?.id;
    if (backward && useKey) run.edgeUses[useKey] = (run.edgeUses[useKey] ?? 0) + 1;
    run.hops++;
    // What the sender changed goes along, machine-made; a judging receiver is told to read it itself.
    let body = text;
    let dirs: string[] | undefined;
    if (d.facts?.length) {
      const chat = await this.ctx.chats.read(target.file).catch(() => null);
      const judges = chat?.permission === 'readonly' || outgoing(flow, target.id).some((e) => e.when?.trim());
      const own = await this.ownDir(target);
      const overviews = d.facts.filter((f) => f.text).map((f) => `${f.text}\n${howToLook(path.resolve(f.dir) === own ? undefined : f.dir)}`);
      body = [text.trim(), ...overviews, judges ? REVIEW_HINT : ''].filter(Boolean).join('\n\n');
      // Senders that worked in their own copy: the receiver may read there too.
      dirs = [...new Set(d.facts.map((f) => path.resolve(f.dir)))].filter((x) => x !== own);
    }
    const ok = await this.sendToChat(st, flow, run, target, body, from, undefined, dirs?.length ? dirs : undefined);
    if (!ok) return;
    hop();
    this.log(st, run.id, 'hop', `${from} → ${target.name}`, { from, to: target.name, cost: d.cost });
  }

  private async sendToChat(st: FlowState, flow: Flow, run: RunRec, target: Member, text: string, from: string, onlyEdge?: string, dirs?: string[]): Promise<boolean> {
    const body = text.trim();
    const fresh = flow.config.freshRuns !== false && !run.worked.includes(target.id);
    if (!run.worked.includes(target.id)) run.worked.push(target.id);
    const rec: TurnRec = { id: nanoid(10), runId: run.id, nodeId: target.id, path: target.file!, text: body, from, at: Date.now() };
    if (fresh) rec.fresh = true;
    if (onlyEdge) rec.onlyEdge = onlyEdge;
    if (dirs?.length) rec.dirs = dirs;
    st.turns.push(rec);
    this.touch(st);
    const attachments: Attachment[] | undefined = dirs?.map((d) => ({ path: d, name: path.basename(d), kind: 'folder' }));
    try {
      // Brief and role come from the context hook (contextFor) at the start of the turn.
      const r = await this.ctx.chats.send(target.file!, body, { via: { kind: 'flow', from }, fresh, tag: rec.id, ...(attachments ? { attachments } : {}) });
      if ('messageId' in r) rec.msgId = r.messageId;
      else rec.queueId = r.id;
      return true;
    } catch (err) {
      st.turns = st.turns.filter((t) => t !== rec);
      const msg = err instanceof Error ? err.message : String(err);
      this.addWaiting(st, run.id, { kind: 'failed', text: `${target.name}: ${cut(msg, 160)}`, preview: cut(body), nodeId: target.id }, { t: 'resend', nodeId: target.id, path: target.file!, text: body, from, onlyEdge, dirs });
      this.log(st, run.id, 'failed', `${from} → ${target.name}: ${cut(msg, 160)}`, { from, to: target.name });
      return false;
    }
  }

  private async ownDir(target: Member): Promise<string> {
    return path.resolve(await this.ctx.chats.workdirFor(target.file!));
  }

  /** The last finished answer of a chat ('' when there is none). */
  private async lastAnswer(file?: string): Promise<string> {
    const chat = file ? await this.ctx.chats.read(file).catch(() => null) : null;
    return chat?.messages.findLast((m) => m.role === 'assistant' && m.status === 'done' && m.text.trim())?.text ?? '';
  }

  /** The word under which "accept as it is" passes on an answer held at the worded arrow `edge` (PASS next to FAIL). */
  private acceptWord(flow: Flow, edge: CanvasEdge): string | undefined {
    const blocked = edge.when?.trim().toLowerCase();
    return outgoing(flow, edge.fromNode)
      .map((e) => e.when?.trim())
      .find((w): w is string => !!w && w.toLowerCase() !== blocked);
  }

  /** Appends under the note's lock; a missing note starts empty, any other read error fails the handoff. */
  private appendNote(file: string, from: string, text: string): Promise<void> {
    const { vault } = this.ctx;
    return vault.withLock(file, async () => {
      let cur = '';
      try {
        cur = (await vault.readFile(file)).content;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      const sep = cur.trim() ? (cur.endsWith('\n') ? '\n' : '\n\n') : '';
      await vault.writeUnlocked(file, `${cur}${sep}**${from}** · ${stamp(Date.now())}\n\n${text.trim()}\n`);
    });
  }

  private async toCard(file: string, from: string, text: string, runId: string): Promise<void> {
    await updateCardData(this.ctx, file, (stored) => {
      const data = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
      const inbox = Array.isArray(data.inbox) ? data.inbox : [];
      return { ...data, inbox: [...inbox, { from, text: text.trim(), at: Date.now(), runId }].slice(-INBOX_MAX) };
    });
    this.ctx.hub.broadcast({ type: 'vault.changed', paths: [file] });
  }

  // ───────────── public API ─────────────

  private async mustFlow(canvas: string, groupId: string, opts: { unconfirmed?: boolean } = {}): Promise<Flow> {
    await this.confirmedLoaded;
    let content: string;
    try {
      content = (await this.ctx.vault.readFile(canvas)).content;
    } catch {
      throw new HttpError(404, 'Canvas nicht gefunden');
    }
    let flow: Flow | null;
    try {
      flow = flowFromCanvas(canvas, parseCanvas(content), groupId);
    } catch {
      throw new HttpError(422, 'Canvas-Datei ist kein gültiges JSON');
    }
    if (!flow) throw new HttpError(404, 'Kein Flow mit dieser Kennung auf der Canvas');
    if (!opts.unconfirmed && !this.isConfirmed(flow)) {
      this.noteUnconfirmed(flow);
      throw new HttpError(409, UNCONFIRMED);
    }
    return flow;
  }

  start(canvas: string, groupId: string, text: string, opts: { restart?: boolean } = {}): Promise<{ runId: string }> {
    return this.exclusive(async () => {
      const flow = await this.mustFlow(canvas, groupId);
      const st = this.state(canvas, groupId);
      const cur = this.current(st);
      if (cur && !cur.stopped && this.active(st, cur.id)) {
        if (!opts.restart) throw new HttpError(409, 'Ein Lauf ist noch unterwegs', { running: true, runId: cur.id });
        await this.stopAll(st);
      }
      return { runId: await this.startRun(st, flow, text, 'Lauf gestartet') };
    });
  }

  /** Where the card `file` sends to: every flow on every canvas in which it has outgoing arrows. */
  async cardRoutes(file: string): Promise<{ canvas: string; groupId: string; nodeId: string; flow: string }[]> {
    const out: { canvas: string; groupId: string; nodeId: string; flow: string }[] = [];
    for (const c of await this.ctx.vault.listFiles((f) => f.endsWith('.canvas'))) {
      try {
        const canvas = parseCanvas((await this.ctx.vault.readFile(c)).content);
        if (!canvas.nodes.some((n) => n.type === 'file' && n.file === file)) continue;
        for (const f of flowsOfCanvas(c, canvas)) {
          if (!this.isConfirmed(f)) continue;
          for (const m of f.members.values()) {
            if (m.kind === 'card' && m.file === file && outgoing(f, m.id).length) out.push({ canvas: c, groupId: f.groupId, nodeId: m.id, flow: f.label });
          }
        }
      } catch {
        // unreadable canvas: no route
      }
    }
    return out;
  }

  /**
   * A card on a flow canvas sends `text` along its arrows, like a chat's answer (the user clicked "Senden" first;
   * the route never runs on a card's own initiative). Joins the running run, else starts one.
   */
  emit(canvas: string, groupId: string, nodeId: string, text: string): Promise<{ runId: string }> {
    return this.exclusive(async () => {
      const flow = await this.mustFlow(canvas, groupId);
      const member = flow.members.get(nodeId);
      if (!member || member.kind !== 'card' || !outgoing(flow, nodeId).length) throw new HttpError(400, 'Die Karte hat in diesem Flow keine ausgehenden Pfeile');
      const st = this.state(canvas, groupId);
      let run = this.current(st);
      if (!run || run.stopped || run.ended) {
        run = this.newRun(st);
        this.log(st, run.id, 'start', `Lauf gestartet durch die Karte ${member.name}`, { from: member.name });
      }
      await this.answer(st, run, nodeId, text, {});
      await this.drain();
      return { runId: run.id };
    });
  }

  private async startRun(st: FlowState, flow: Flow, text: string, what: string): Promise<string> {
    const starts: Member[] = [];
    const missing: string[] = [];
    for (const m of startNodes(flow)) {
      if (await this.fileExists(m.file)) starts.push(m);
      else missing.push(m.name);
    }
    if (!starts.length) throw new HttpError(400, 'Der Flow hat keinen Start-Chat (einen Chat ohne eingehenden Pfeil)');
    const run = this.newRun(st);
    this.log(st, run.id, 'start', missing.length ? `${what} – ohne ${missing.join(', ')} (Datei fehlt)` : what);
    const lines = flow.config.oneTaskPerLine ? text.split('\n').map((l) => l.trim()).filter(Boolean) : [];
    if (lines.length) {
      for (const line of lines) {
        st.free.push({ id: nanoid(10), runId: run.id, sourceId: 'start', targets: starts.map((m) => ({ nodeId: m.id })), text: line, from: START_FROM, start: true, at: Date.now() });
      }
      this.touch(st);
      await this.drain();
    } else {
      const msg = text.trim() || START_TEXT;
      for (const m of starts) {
        if (await this.sendToChat(st, flow, run, m, msg, START_FROM)) this.log(st, run.id, 'hop', `Start → ${m.name}`, { to: m.name });
      }
    }
    return run.id;
  }

  stop(canvas: string, groupId: string): Promise<void> {
    return this.exclusive(async () => {
      await this.stopAll(this.state(canvas, groupId));
    });
  }

  /**
   * Stops the turns this flow started, takes its queued messages back and drops what waits.
   * No waiting for the stopped turns: the runtime moves on with the chat's queue after a stop, so a
   * message sent right after this (restart) simply queues and starts once the stopped turn has ended.
   */
  private async stopAll(st: FlowState): Promise<void> {
    for (const t of st.turns) {
      try {
        if (t.msgId) {
          const chat = await this.ctx.chats.read(t.path);
          const m = chat.messages.find((x) => x.id === t.msgId);
          this.ignored.add(t.msgId);
          if (m && isOpen(m.status)) await this.ctx.chats.stop(t.path);
        } else if (t.queueId) {
          await this.ctx.chats.dequeue(t.path, (q) => q.tag === t.id || q.id === t.queueId);
        }
      } catch (err) {
        console.error('[flows] stopping a turn failed:', err);
      }
    }
    const runIds = new Set([...st.turns.map((t) => t.runId), ...st.free.map((f) => f.runId), ...st.held.map((h) => h.runId)]);
    if (st.currentRunId) runIds.add(st.currentRunId);
    st.turns = [];
    st.free = [];
    st.held = [];
    st.waiting = [];
    for (const id of runIds) {
      const run = this.run(st, id);
      if (!run || run.stopped || run.state === 'done') continue;
      run.stopped = true;
      run.state = 'stopped';
      this.log(st, run.id, 'stopped', 'Flow gestoppt');
      this.ctx.hub.broadcast({ type: 'flow.state', canvas: st.canvas, groupId: st.groupId, runId: run.id, state: 'stopped' });
    }
    this.touch(st);
  }

  pause(canvas: string, groupId: string, paused: boolean): Promise<void> {
    return this.exclusive(async () => {
      await this.mustFlow(canvas, groupId, { unconfirmed: paused });
      const st = this.state(canvas, groupId);
      if (st.paused === paused) return;
      st.paused = paused;
      this.touch(st);
      if (paused) return;
      const held = st.held;
      st.held = [];
      for (const h of held) {
        const run = this.run(st, h.runId);
        if (run && !run.stopped) await this.answer(st, run, h.nodeId, h.text, { onlyEdge: h.onlyEdge, facts: h.facts });
      }
      await this.drain();
    });
  }

  async waiting(canvas: string, groupId: string): Promise<WaitingItem[]> {
    await this.ready;
    return this.items(this.state(canvas, groupId));
  }

  /** Every flow with something that waits for the user, oldest first. */
  async waitingAll(): Promise<{ canvas: string; groupId: string; items: WaitingItem[] }[]> {
    await this.ready;
    return [...this.states.values()]
      .map((st) => ({ canvas: st.canvas, groupId: st.groupId, items: this.items(st) }))
      .filter((f) => f.items.length)
      .sort((a, b) => Math.min(...a.items.map((i) => i.at)) - Math.min(...b.items.map((i) => i.at)));
  }

  async logOf(canvas: string, groupId: string): Promise<FlowLogEntry[]> {
    await this.ready;
    return [...this.state(canvas, groupId).log].reverse().slice(0, LOG_PAGE);
  }

  async status(canvas: string, groupId: string): Promise<FlowStateInfo> {
    await this.ready;
    const st = this.state(canvas, groupId);
    const run = this.current(st);
    return { runId: run?.id, state: run?.state ?? 'idle', paused: st.paused, running: !!run && !run.stopped && this.active(st, run.id) };
  }

  decide(canvas: string, groupId: string, itemId: string, decision: Decision, text?: string): Promise<void> {
    return this.exclusive(async () => {
      const st = this.state(canvas, groupId);
      const w = st.waiting.find((x) => x.item.id === itemId);
      if (!w) throw new HttpError(404, 'Dieser Eintrag wartet nicht mehr');
      const run = this.run(st, w.item.runId);
      if (!run) throw new HttpError(404, 'Lauf nicht gefunden');
      if (decision === 'sendback' && w.item.kind !== 'ask-first') throw new HttpError(400, 'Zurückschicken geht nur bei Antworten, die auf dich warten');
      if (decision === 'sendback' && !text?.trim()) throw new HttpError(400, 'Was soll anders werden? "text" fehlt');
      if (decision === 'accept' && !w.item.accept) throw new HttpError(400, 'Annehmen geht nur bei einer Rundengrenze an einem Pfeil mit Wort (PASS/FAIL)');
      if (decision === 'keep' && w.item.kind === 'no-route') {
        const opt = w.item.options?.find((o) => o.toLowerCase() === text?.trim().toLowerCase());
        if (!opt) throw new HttpError(400, `Als welches Wort soll es weitergehen? Möglich: ${(w.item.options ?? []).join(', ')}`);
      }
      const at = st.waiting.indexOf(w);
      st.waiting = st.waiting.filter((x) => x !== w);
      this.touch(st);
      if (run.stopped) return;
      try {
        await this.carryOut(st, run, w, decision, text);
      } catch (err) {
        // Nothing was decided: the item waits again where it was.
        if (!st.waiting.includes(w)) st.waiting.splice(Math.min(at, st.waiting.length), 0, w);
        this.touch(st);
        throw err;
      }
    });
  }

  private async carryOut(st: FlowState, run: RunRec, w: Waiting, decision: Decision, text?: string): Promise<void> {
    const { canvas, groupId } = st;
    if (!st.currentRunId || this.current(st)?.state === 'done') st.currentRunId = run.id;
    const p = w.p;

    if (decision === 'drop') {
      if (p.t === 'bucket') delete run.buckets[p.targetId];
      const what =
        w.item.kind === 'no-route' ? `Antwort bleibt im Chat: ${w.item.text}` : w.item.kind === 'limit' ? `Stopp: ${w.item.text}` : w.item.kind === 'failed' ? `Übersprungen: ${w.item.text}` : `Verworfen: ${w.item.text}`;
      this.log(st, run.id, w.item.kind === 'failed' ? 'skipped' : 'dropped', what);
      return;
    }

    const flow = await this.readFlow(canvas, groupId);
    if (!flow) {
      this.log(st, run.id, 'skipped', 'Flow nicht mehr vorhanden');
      return;
    }
    if (decision === 'sendback') {
      if (p.t !== 'deliver') return;
      const sender = flow.members.get(w.item.nodeId ?? '');
      if (!sender || sender.kind !== 'chat') {
        this.log(st, run.id, 'skipped', 'Absender nicht mehr im Flow');
        return;
      }
      this.log(st, run.id, 'sentback', `Zurück an ${sender.name}: ${cut(text!.trim(), 120)}`, { to: sender.name });
      await this.sendToChat(st, flow, run, sender, text!, USER_FROM, w.item.edgeId);
      return;
    }
    if (decision === 'accept') {
      // The rounds are used up and the user takes the work as it is: the held answer goes on as the other word.
      const edge = p.t === 'deliver' ? flow.edges.find((e) => e.id === p.edgeIds[0]) : undefined;
      const word = w.item.accept!.toLowerCase();
      const ways = edge ? outgoing(flow, edge.fromNode).filter((e) => e.when?.trim().toLowerCase() === word) : [];
      if (p.t !== 'deliver' || !ways.length) {
        this.log(st, run.id, 'skipped', `${w.item.text}: kein Pfeil mit ${w.item.accept} mehr – übersprungen`);
        return;
      }
      this.log(st, run.id, 'kept', `Angenommen wie es ist: ${w.item.text}`, { from: p.from });
      for (const e of ways) {
        const target = flow.members.get(e.toNode);
        if (target) await this.deliver(st, flow, run, { edges: [e], target, text: p.text, from: p.from, facts: p.facts });
      }
      await this.drain();
      return;
    }

    // keep
    if (p.t === 'deliver') {
      const edges = p.edgeIds.map((id) => flow.edges.find((e) => e.id === id)).filter((e): e is CanvasEdge => !!e);
      const target = flow.members.get(p.targetId);
      if (!target || (p.edgeIds.length && !edges.length)) {
        this.log(st, run.id, 'skipped', `${w.item.text}: Pfeil oder Ziel fehlt – übersprungen`);
        return;
      }
      const pair = p.limit === 'rounds' && edges[0] ? pairOf(flow, edges[0]) : undefined;
      if (pair) {
        run.edgeLimit[pair.key] = (run.edgeLimit[pair.key] ?? pair.tries) + pair.tries;
      } else if (p.limit === 'tries' && edges[0]) {
        const tries = edges[0].tries ?? DEFAULT_TRIES;
        run.edgeLimit[edges[0].id] = (run.edgeLimit[edges[0].id] ?? tries) + tries;
      } else if (p.limit === 'hops') {
        const max = flow.config.budget?.maxHops || DEFAULT_MAX_HOPS;
        run.hopLimit = (run.hopLimit ?? max) + max;
      } else if (p.limit === 'cost') {
        const max = flow.config.budget?.maxCostUsd ?? 0;
        run.costLimit = (run.costLimit ?? max) + max;
      }
      this.log(st, run.id, 'kept', p.limit ? `Weiter: ${w.item.text}` : `Freigegeben: ${p.from} → ${target.name}`, { from: p.from, to: target.name });
      await this.deliver(st, flow, run, { edges, target, text: p.text, from: p.from, facts: p.facts });
    } else if (p.t === 'route') {
      const member = flow.members.get(p.nodeId);
      if (!member) return;
      const word = text?.trim() || undefined;
      this.log(st, run.id, 'kept', word ? `Antwort von ${member.name} geht weiter als ${word.toUpperCase()}` : `Antwort von ${member.name} geht weiter`, { from: member.name });
      await this.route(st, flow, run, member, p.text, { word, facts: p.facts });
    } else if (p.t === 'resend') {
      const member = flow.members.get(p.nodeId);
      if (!member || member.kind !== 'chat') {
        this.log(st, run.id, 'skipped', `${w.item.text}: Chat gehört nicht mehr zum Flow`);
        return;
      }
      this.log(st, run.id, 'kept', `Nochmal gesendet an ${member.name}`, { to: member.name });
      await this.sendToChat(st, flow, run, member, p.text, p.from, p.onlyEdge, p.dirs);
    } else if (p.t === 'bucket') {
      const target = flow.members.get(p.targetId);
      if (!target) return;
      this.log(st, run.id, 'kept', `${target.name} bekommt, was da ist`, { to: target.name });
      await this.releaseBucket(st, flow, run, target, await this.requiredWaitAll(flow, target.id), true);
    }
    await this.drain();
  }

  // ───────────── schedules ─────────────

  /** Starts due scheduled runs. Called once a minute and at boot; tests call it with a fake clock. */
  async tick(): Promise<void> {
    if (this.closed) return;
    if (!(await exists(this.ctx.config.root))) {
      if (this.timer) clearInterval(this.timer);
      return;
    }
    await this.exclusive(async () => {
      const now = this.now();
      for (const c of await this.ctx.vault.listFiles((f) => f.endsWith('.canvas'))) {
        let flows: Flow[];
        try {
          flows = flowsOfCanvas(c, parseCanvas((await this.ctx.vault.readFile(c)).content));
        } catch {
          continue;
        }
        for (const flow of flows) {
          const s = flow.config.schedule;
          if (!s || !['hour', 'day', 'week'].includes(s.every)) continue;
          // A schedule counts only as part of a flow the user confirmed (not one written into the file by an agent or a device).
          if (!this.isConfirmed(flow)) {
            this.noteUnconfirmed(flow);
            continue;
          }
          const st = this.state(flow.canvas, flow.groupId);
          const key = scheduleKey(s);
          const last = st.schedule?.key === key && !s.paused ? st.schedule.lastCheck : undefined;
          st.schedule = { key, lastCheck: now };
          this.touch(st);
          if (last === undefined) continue;
          const due = prevDue(s, now);
          if (due <= last) continue;
          const cur = this.current(st);
          const runId = cur?.id ?? '';
          if (now - due > MISSED_GRACE_MS && nextDue(s, now) - now < NEAR_NEXT_MS) {
            this.log(st, runId, 'skipped', `Zeitplan: verpasster Termin ${stamp(due)} ausgelassen – der nächste ist nah`);
          } else if (cur && !cur.stopped && this.active(st, cur.id)) {
            this.log(st, runId, 'skipped', `Zeitplan: Termin ${stamp(due)} ausgelassen – der vorige Lauf läuft noch`);
          } else {
            await this.startRun(st, flow, s.text ?? '', `Lauf gestartet nach Zeitplan (${stamp(due)})`).catch((err) => {
              this.log(st, runId, 'failed', `Zeitplan: ${err instanceof Error ? err.message : String(err)}`);
            });
          }
        }
      }
    });
  }
}

/** The flow engine of a server. */
export const engineOf = (ctx: ServerContext): FlowEngine | undefined => byCtx.get(ctx);

/**
 * Runs before `POST /api/flows/start`. Starting a flow in the window is the user's confirmation of the flow as the
 * canvas shows it. A paired device and a schedule start only what is already confirmed; an agent's token on top of
 * that only flows whose chats have no more rights than its own chat.
 */
export function flowStartGate(ctx: ServerContext): RequestHandler {
  return async (req, _res, next) => {
    const engine = byCtx.get(ctx);
    const caller = callerOf(req);
    const { canvas, groupId } = (req.body ?? {}) as { canvas?: unknown; groupId?: unknown };
    if (!engine || typeof canvas !== 'string' || typeof groupId !== 'string') return next(); // the route answers 400
    const rel = normalizeVaultPath(canvas);
    if (caller?.kind === 'window') await engine.confirm(rel, groupId);
    else if (caller?.kind === 'agent') await engine.agentMayStart(rel, groupId, caller.grant.permission());
    next();
  };
}
