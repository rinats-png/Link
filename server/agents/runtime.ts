import fs from 'node:fs/promises';
import path from 'node:path';
import { nanoid } from 'nanoid';
import {
  DEFAULT_SETTINGS,
  type ActivityItem,
  type AgentAnswer,
  type AgentRequest,
  type Attachment,
  type CanvasFile,
  type ChatFile,
  type ChatMessage,
  type ChatStep,
  type ProviderInfo,
  type RunStatus,
  type SendResult,
  type TurnUsage,
} from '@shared/types';
import { placeNode, PLACE_GAP } from '../cards';
import { WorktreeRegistry } from '../changes/worktree';
import type { ChatService, QueuedItem, SendOptions, ServerContext, TurnHooks, TurnInfo } from '../context';
import { HttpError } from '../errors';
import { corruptText } from '../health';
import { PERMISSION_RANK } from '../security';
import { ChatRegister, SESSION_RE, applyRecord, fileExistsIn, recordOf } from '../vault/chat-register';
import { backupFile, readJson, writeJson } from '../vault/fsutil';
import { dirnameOf, displayName, isSameOrBelow, joinVault, normalizeVaultPath } from '../vault/paths';
import { remapPath } from '../vault/refs';
import { sanitizeName, uniqueName } from '../vault/vault';
import { AlwaysRules } from './always';
import { assistantPrompt } from './assistant-prompt';
import { truncate } from './labels';
import { decisionLabel } from './permissions';
import { ClaudeProvider } from './providers/claude';
import { CodexProvider } from './providers/codex';
import { DemoProvider } from './providers/demo';
import { GeminiProvider } from './providers/gemini';
import { GrokProvider } from './providers/grok';
import type { AskRequest, Provider, TurnInput, TurnSink } from './providers/types';
import { routeModel } from './routing';

const FLUSH_MS = 1000;
const RECENT_MAX = 20;
const HISTORY_MAX = 24;
const STOP_GRACE_MS = 5000;
const FINAL_WRITE_TRIES = 3;
const FINAL_WRITE_RETRY_MS = 300;
/** After a start, chats with a waiting queue go on: first after this delay, then one chat after another. */
const RESUME_DELAY_MS = 1000;
const RESUME_GAP_MS = 300;
const DEFAULT_TURN_IDLE_MS = 15 * 60_000;
/** While a step is open (e.g. a long shell command without output) the idle limit is this many times longer. */
const OPEN_STEP_FACTOR = 4;

/** Idle limit of a turn: AETHER_TURN_IDLE_MS (tests use small values), else 15 minutes. */
function turnIdleMs(): number {
  const v = Number(process.env.AETHER_TURN_IDLE_MS);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_TURN_IDLE_MS;
}

function durationText(ms: number): string {
  if (ms >= 60_000) {
    const min = Math.round(ms / 60_000);
    return `${min} ${min === 1 ? 'Minute' : 'Minuten'}`;
  }
  const sec = Math.max(1, Math.round(ms / 1000));
  return `${sec} ${sec === 1 ? 'Sekunde' : 'Sekunden'}`;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Thrown inside startTurn when the queued item was removed by someone else in the meantime. */
class QueueItemGone extends Error {}
export const SLOT_WAIT_LABEL = 'wartet auf einen freien Platz';
export const RESTART_ERROR = 'Beim Neustart unterbrochen';
/** Where the options of queued messages live, so they survive a restart (`.chat` keeps only id, text, at). */
export const QUEUE_OPTIONS_FILE = 'chat-queue.json';

/** `text` since the queue's authority moved here; older entries without it take the text from the chat file. */
type StoredQueueOpts = Record<string, { path: string; opts: SendOptions; text?: string }>;

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** A model name as the CLIs take it: letters, digits and a few separators — never something that reads as an option. */
export const MODEL_RE = /^[A-Za-z0-9][\w.:\/@\[\]-]{0,119}$/;

function isInsideDir(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

interface PendingAsk {
  request: AgentRequest;
  resolve(a: AgentAnswer): void;
}

interface Run {
  path: string;
  messageId: string;
  text: string;
  opts: SendOptions;
  /** Set when the message waited in chat.queue. */
  queueId?: string;
  workdir: string;
  provider: string;
  model?: string;
  routed?: string;
  stopped: boolean;
  /** Stopped because the server shuts down: the message is marked like a turn cut off by a restart. */
  shutdown?: boolean;
  deleted: boolean;
  finished: boolean;
  hasSlot: boolean;
  wake?: () => void;
  handle?: { stop(): void };
  /** Ends the provider wait (used when a stopped provider does not finish on its own). */
  forceEnd?: () => void;
  /** Re-arms the idle watchdog (every sign of life of the provider; pauses while asks are open). */
  alive?: () => void;
  /** Set when the watchdog stopped the turn: it ends as an error with this text. */
  idleError?: string;
  /** finalize ran (it must run once only). */
  finalized?: boolean;
  /** Ends the agent's API token of this turn. */
  revoke?: () => void;
  asks: Map<string, PendingAsk>;
  flushTimer?: NodeJS.Timeout;
}

type RecentItem = ActivityItem;

const isOpen = (s?: RunStatus) => s === 'working' || s === 'waiting';
const clone = <T>(v: T): T => structuredClone(v);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Drops entries of a chat file that are not even objects with an id (`messages: [null]`, a pending request
 * without kind …) and makes `text` a string. Mutates `chat`; returns how many entries were dropped.
 */
export function sanitizeChat(chat: ChatFile): number {
  let dropped = 0;
  const keep = <T>(list: unknown, ok: (v: Record<string, unknown>) => boolean): T[] | undefined => {
    if (list === undefined) return undefined;
    const arr: unknown[] = Array.isArray(list) ? list : [list];
    const out = arr.filter((v) => isObj(v) && ok(v));
    dropped += arr.length - out.length;
    return out as T[];
  };
  chat.messages = keep<ChatMessage>(chat.messages, (m) => typeof m.id === 'string' && (m.role === 'user' || m.role === 'assistant')) ?? [];
  for (const m of chat.messages) {
    if (typeof m.text !== 'string') m.text = m.text == null ? '' : String(m.text);
    if (m.steps !== undefined) m.steps = keep<ChatStep>(m.steps, (st) => typeof st.id === 'string' && typeof st.label === 'string');
  }
  if (chat.pending !== undefined) chat.pending = keep<AgentRequest>(chat.pending, (r) => typeof r.id === 'string' && (r.kind === 'permission' || (r.kind === 'question' && Array.isArray(r.questions))));
  if (chat.queue !== undefined) chat.queue = keep(chat.queue, (q) => typeof q.id === 'string' && typeof q.text === 'string');
  return dropped;
}

/** Compact transcript for a provider that cannot resume the old session (provider switch, branch). */
export function historyContext(messages: ChatMessage[]): string {
  const last = messages.slice(-HISTORY_MAX);
  const lines = last.map((m) => {
    const who = m.role === 'user' ? 'Nutzer' : 'Agent';
    const body = m.text.trim() || (m.steps?.length ? `(${m.steps.slice(0, 6).map((s) => s.label).join(', ')})` : '(keine Antwort)');
    return `${who}: ${truncate(body, 1500)}`;
  });
  const scope = messages.length > HISTORY_MAX ? `die neuesten ${HISTORY_MAX} von ${messages.length} Nachrichten` : 'alle Nachrichten';
  return `Bisheriger Verlauf dieses Chats (${scope}; die frühere Sitzung kann hier nicht fortgesetzt werden):\n\n${lines.join('\n\n')}`;
}

function composePrompt(text: string, hidden: string[], attachments: { name: string; abs: string; kind: string }[]): string {
  const parts: string[] = [];
  if (hidden.length) parts.push(`<kontext>\n${hidden.join('\n\n')}\n</kontext>`);
  if (attachments.length) parts.push('Anhänge:\n' + attachments.map((a) => `- ${a.name} (${a.kind}): ${a.abs}`).join('\n'));
  parts.push(text);
  return parts.join('\n\n');
}

function lineFor(m: ChatMessage | undefined): string | undefined {
  if (!m) return undefined;
  if (isOpen(m.status)) {
    const open = [...(m.steps ?? [])].reverse().find((s) => !s.endedAt);
    if (open) return open.label;
    const tail = m.text.trim().split('\n').pop();
    if (tail) return truncate(tail, 140);
    return m.steps?.at(-1)?.label;
  }
  if (m.status === 'error' && m.error) return truncate(m.error.split('\n')[0], 140);
  const first = m.text.trim().split('\n').find((l) => l.trim());
  return first ? truncate(first.trim(), 140) : m.error ? truncate(m.error, 140) : undefined;
}

/**
 * The agent runtime: the only writer of `.chat` files. One run per chat at a time; further
 * messages wait in `chat.queue`. While a run streams, the in-memory chat is the source of truth
 * and is written at most once per FLUSH_MS and at the end of the turn.
 */
export class ChatRuntime implements ChatService {
  readonly providers = new Map<string, Provider>();
  private live = new Map<string, ChatFile>();
  private runs = new Map<string, Run>();
  private locks = new Map<string, Promise<unknown>>();
  /** Options of queued messages by queue id (persisted in QUEUE_OPTIONS_FILE). */
  private queueOpts = new Map<string, { path: string; opts: SendOptions; text?: string }>();
  private queueLoaded: Promise<void>;
  private queueFile: string;
  private queueWrite: Promise<void> = Promise.resolve();
  private closing = false;
  private hooks: TurnHooks[] = [];
  private active = 0;
  private waiters: Run[] = [];
  private recent: RecentItem[] = [];
  private recentLoaded?: Promise<void>;
  private activityTimer?: NodeJS.Timeout;
  private recentFile: string;
  private worktrees: WorktreeRegistry;
  /** Rights, KI, id and instructions of every chat: the file only shows them. */
  readonly register: ChatRegister;
  /** "Immer erlauben" per chat (the same file the Claude adapter writes), for the routes and to follow moves. */
  readonly rules: AlwaysRules;
  /** Content of chat files already set aside because of broken entries (so a re-read does not copy again). */
  private backedUp = new Map<string, string>();

  constructor(private ctx: ServerContext) {
    this.recentFile = path.join(ctx.config.appDir, 'activity.json');
    this.worktrees = new WorktreeRegistry(ctx.config.appDir);
    this.register = new ChatRegister(ctx.config.appDir, {
      settings: () => ctx.settings.get(),
      knownProvider: (id) => this.providers.has(id),
      fileExists: fileExistsIn(ctx.config.root),
      health: ctx.health,
    });
    this.queueFile = path.join(ctx.config.appDir, QUEUE_OPTIONS_FILE);
    this.queueLoaded = readJson<StoredQueueOpts>(this.queueFile, {}, {
      onCorrupt: (backup) =>
        ctx.health.add('warn', corruptText('Optionen eingereihter Nachrichten (chat-queue.json)', backup, 'Eingereihte Nachrichten laufen nach einem Neustart nicht von selbst weiter.')),
    })
      .then((stored) => {
        for (const [id, v] of Object.entries(stored ?? {})) if (v && typeof v.path === 'string' && v.opts) this.queueOpts.set(id, v);
      })
      .catch((err) => console.error('[agents] reading queue options failed:', err));
    void this.queueLoaded.then(() => {
      if (this.closing) return;
      setTimeout(() => void this.resumeQueues().catch((err) => console.error('[agents] resuming queues failed:', err)), RESUME_DELAY_MS).unref();
    });
    this.rules = new AlwaysRules(ctx.config.appDir);
    for (const p of [new ClaudeProvider({ stateDir: ctx.config.appDir, vaultRoot: ctx.config.root }), new CodexProvider(), new GeminiProvider(), new GrokProvider(), new DemoProvider({ placeCard: (c, n, h) => this.placeCard(c, n, h) })]) {
      this.providers.set(p.id, p);
    }
    ctx.bus.on('vault.moved', ({ from, to }) => this.onMoved(from, to));
    ctx.bus.on('vault.deleted', ({ path: p }) => this.onDeleted(p));
    ctx.bus.on('vault.moved', ({ from, to }) => this.register.moved(from, to));
    ctx.bus.on('vault.deleted', ({ path: p }) => this.register.deleted(p));
    ctx.bus.on('vault.moved', ({ from, to }) => this.rules.moved(from, to));
    ctx.bus.on('vault.deleted', ({ path: p }) => this.rules.deleted(p));
    ctx.bus.on('settings.changed', () => this.wakeWaiters());
    ctx.onClose?.(() => this.close());
  }

  registerProvider(p: Provider): void {
    this.providers.set(p.id, p);
  }

  providerInfos(): Promise<ProviderInfo[]> {
    return Promise.all([...this.providers.values()].map((p) => p.info()));
  }

  onTurn(hooks: TurnHooks): void {
    this.hooks.push(hooks);
  }

  isBusy(p: string): boolean {
    return this.runs.has(this.norm(p));
  }

  // ───────────── files ─────────────

  private norm(p: string): string {
    const rel = normalizeVaultPath(p);
    if (!rel.endsWith('.chat')) throw new HttpError(400, 'Keine .chat-Datei');
    return rel;
  }

  private lock<T>(p: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(p) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    this.locks.set(p, next);
    next.then(
      () => this.locks.get(p) === next && this.locks.delete(p),
      () => this.locks.get(p) === next && this.locks.delete(p),
    );
    return next;
  }

  /** Reads the file and puts the register's record over it. `fix`: the file said something else (or was broken). */
  private async readDisk(p: string): Promise<ChatFile> {
    return (await this.readChecked(p)).chat;
  }

  private async readChecked(p: string): Promise<{ chat: ChatFile; fix: boolean }> {
    const { content } = await this.ctx.vault.readFile(p);
    let chat: ChatFile;
    try {
      chat = JSON.parse(content) as ChatFile;
    } catch {
      throw new HttpError(422, 'Chat-Datei ist kein gültiges JSON');
    }
    if (!chat || typeof chat !== 'object' || !Array.isArray(chat.messages)) throw new HttpError(422, 'Chat-Datei ist beschädigt');
    const dropped = sanitizeChat(chat);
    // The next write would lose the broken entries for good: keep the file as it was first (once per content).
    if (dropped && this.backedUp.get(p) !== content) {
      this.backedUp.set(p, content);
      const backup = await backupFile(await this.ctx.vault.abs(p), false);
      this.ctx.health.add(
        'warn',
        `Chat „${displayName(p, false)}“: ${dropped} unlesbare Einträge wurden übersprungen; die Datei ist als ${path.basename(backup)} gesichert.`,
        `chat-corrupt:${p}`,
      );
    }
    const fix = applyRecord(chat, await this.register.resolve(p, chat));
    return { chat, fix };
  }

  private async writeDisk(p: string, chat: ChatFile): Promise<void> {
    await this.ctx.vault.writeFile(p, JSON.stringify(chat, null, 2) + '\n');
  }

  /** Reads from disk and repairs turns that were cut off by a restart. Call inside the lock. */
  private async readRepaired(p: string): Promise<ChatFile> {
    const { chat, fix } = await this.readChecked(p);
    // `worktree` in the file is display only; the trusted record is <appDir>/worktrees.json.
    const wt = await this.worktrees.get(chat.id);
    const wtFix = fix || JSON.stringify(wt ?? null) !== JSON.stringify(chat.worktree ?? null);
    if (wtFix) {
      if (wt) chat.worktree = wt;
      else delete chat.worktree;
    }
    const current = this.runs.get(p)?.messageId;
    const stale = chat.messages.filter((m) => m.role === 'assistant' && isOpen(m.status) && m.id !== current);
    if (stale.length) {
      const now = Date.now();
      for (const m of stale) {
        m.status = 'stopped';
        m.error = RESTART_ERROR;
        m.endedAt ??= now;
        for (const s of m.steps ?? []) s.endedAt ??= now;
      }
      if (!current) chat.pending = [];
      chat.updatedAt = now;
    }
    if (stale.length || wtFix) await this.writeDisk(p, chat);
    return chat;
  }

  async read(path: string): Promise<ChatFile> {
    const p = this.norm(path);
    const live = this.live.get(p);
    if (live) return clone(live);
    return this.lock(p, () => this.readRepaired(p));
  }

  async update(path: string, mutate: (chat: ChatFile) => void | ChatFile): Promise<ChatFile> {
    const p = this.norm(path);
    return this.lock(p, async () => {
      const cur = this.live.get(p) ?? (await this.readRepaired(p));
      const next = mutate(cur) ?? cur;
      next.updatedAt = Date.now();
      // Callers are the server's own actions (meta route, templates, own copies …): what they set becomes the record.
      const rec = recordOf(next);
      await this.register.set(p, rec);
      applyRecord(next, rec);
      const run = this.runs.get(p);
      const running = !!run && !run.finished;
      if (running) this.live.set(p, next);
      if (!run?.deleted) {
        await this.writeDisk(p, next);
        // A chat kept in memory after a failed final write is on disk again.
        if (!running) this.live.delete(p);
      }
      const out = clone(next);
      this.ctx.hub.broadcast({ type: 'chat.updated', path: p, chat: out });
      return out;
    });
  }

  /**
   * Records a chat the server has just created with the default settings on behalf of the caller. `max` caps the
   * rights (a chat created by an agent never gets more than the agent's own chat has).
   */
  async registerCreated(path: string, max?: ChatFile['permission']): Promise<void> {
    const p = this.norm(path);
    await this.lock(p, async () => {
      const { content } = await this.ctx.vault.readFile(p);
      const chat = JSON.parse(content) as ChatFile;
      // Rights and KI come from the settings, not from the file just written (it lies where agents write).
      const s = this.ctx.settings.get();
      const { id } = await this.register.resolve(p, { id: chat.id });
      const rec = { id, permission: max && PERMISSION_RANK[s.defaultPermission] > PERMISSION_RANK[max] ? max : s.defaultPermission, provider: s.defaultProvider };
      await this.register.set(p, rec);
      if (applyRecord(chat, rec)) await this.writeDisk(p, chat);
    });
  }

  /** The rights of a chat as the register has them (what an agent's token is measured against). */
  async permissionOf(path: string): Promise<ChatFile['permission']> {
    return (await this.read(path)).permission;
  }

  async workdirFor(path: string): Promise<string> {
    const p = this.norm(path);
    const chat = await this.read(p).catch(() => null);
    return this.workdirOf(p, chat);
  }

  private async workdirOf(p: string, chat: ChatFile | null): Promise<string> {
    const wt = (await this.worktrees.get(chat?.id))?.path;
    if (wt && (await fs.stat(wt).catch(() => null))?.isDirectory()) return wt;
    return this.ctx.projects.workdirFor(p);
  }

  // ───────────── sending ─────────────

  async send(path: string, text: string, opts: SendOptions = {}): Promise<SendResult> {
    const p = this.norm(path);
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body && !opts.attachments?.length) throw new HttpError(400, 'Nachricht ist leer');
    if (this.closing) throw new HttpError(503, 'Der Server wird gerade beendet');

    if (this.runs.has(p)) {
      const id = nanoid(10);
      await this.queueLoaded;
      // Record first: the turn may end while the chat file is written and take this item right away. The record
      // (app data) is what gets sent later; the queue in the chat file only shows it.
      this.queueOpts.set(id, { path: p, opts, text: body });
      this.saveQueueOpts();
      try {
        await this.update(p, (c) => {
          (c.queue ??= []).push({ id, text: body, at: Date.now() });
        });
      } catch (err) {
        if (this.queueOpts.delete(id)) this.saveQueueOpts();
        throw err;
      }
      this.activitySoon();
      return { queued: true, id };
    }
    return this.startTurn(p, body, opts);
  }

  private async startTurn(p: string, body: string, opts: SendOptions, queueId?: string): Promise<{ messageId: string }> {
    // Claim the chat synchronously so a concurrent send queues instead of starting a second run.
    const run: Run = {
      path: p,
      messageId: nanoid(10),
      text: body,
      opts,
      ...(queueId ? { queueId } : {}),
      workdir: '',
      provider: '',
      stopped: false,
      deleted: false,
      finished: false,
      hasSlot: false,
      asks: new Map(),
    };
    this.runs.set(p, run);
    try {
      const user: ChatMessage = { id: nanoid(10), role: 'user', text: body };
      if (opts.attachments?.length) user.attachments = opts.attachments;
      if (opts.via) user.via = opts.via;
      const assistant: ChatMessage = { id: run.messageId, role: 'assistant', text: '', steps: [], status: 'working', startedAt: Date.now() };
      await this.update(p, (c) => {
        // A queued message leaves the queue in the same write that starts it: it is never lost in between.
        if (queueId) {
          if (!c.queue?.some((q) => q.id === queueId)) throw new QueueItemGone();
          c.queue = c.queue.filter((q) => q.id !== queueId);
        }
        if (opts.fresh) {
          c.clearedAt = c.messages.length;
          delete c.sessionId;
        }
        c.messages.push(user, assistant);
        c.pending = [];
      });
    } catch (err) {
      this.runs.delete(p);
      this.live.delete(p);
      throw err;
    }
    this.ctx.hub.broadcast({ type: 'chat.status', path: run.path, status: 'working', messageId: run.messageId });
    this.activitySoon();
    this.execute(run).catch((err) => console.error('[agents] turn failed unexpectedly:', err));
    return { messageId: run.messageId };
  }

  private msg(run: Run): ChatMessage | undefined {
    const chat = this.live.get(run.path);
    if (!chat) return undefined;
    for (let i = chat.messages.length - 1; i >= 0; i--) if (chat.messages[i].id === run.messageId) return chat.messages[i];
    return undefined;
  }

  private dirty(run: Run): void {
    if (run.flushTimer || run.finished) return;
    run.flushTimer = setTimeout(() => {
      run.flushTimer = undefined;
      const chat = this.live.get(run.path);
      if (!chat || run.finished || run.deleted) return;
      const p = run.path;
      this.lock(p, () => this.writeDisk(p, chat)).catch((err) => console.error('[agents] flush failed:', err));
    }, FLUSH_MS);
  }

  private addStep(run: Run, step: ChatStep): void {
    const m = this.msg(run);
    if (!m || run.finished) return;
    (m.steps ??= []).push(step);
    this.ctx.hub.broadcast({ type: 'chat.step', path: run.path, messageId: run.messageId, step });
    this.dirty(run);
    this.activitySoon();
  }

  private updateStep(run: Run, step: ChatStep): void {
    const m = this.msg(run);
    if (!m || run.finished) return;
    const steps = (m.steps ??= []);
    const i = steps.findIndex((s) => s.id === step.id);
    if (i >= 0) steps[i] = step;
    else steps.push(step);
    this.ctx.hub.broadcast({ type: 'chat.step.update', path: run.path, messageId: run.messageId, step });
    this.dirty(run);
    this.activitySoon();
  }

  private async execute(run: Run): Promise<void> {
    let error: string | undefined;
    let usage: TurnUsage | undefined;
    try {
      error = await this.runTurn(run, (u) => (usage = u));
    } catch (err) {
      error = errText(err);
    }
    await this.finalize(run, error, usage);
  }

  /** Runs the provider for one turn; resolves with its error (undefined = success or stopped). */
  private async runTurn(run: Run, setUsage: (u: TurnUsage) => void): Promise<string | undefined> {
    await this.acquireSlot(run);
    if (run.stopped) return undefined;
    const chat = this.live.get(run.path);
    if (!chat) throw new Error('Chat nicht geladen');
    run.workdir = await this.workdirOf(run.path, chat);
    run.provider = chat.provider;
    this.ctx.bus.emit('chat.started', { path: run.path, messageId: run.messageId, workdir: run.workdir, ...this.marks(run) });

    const provider = this.providers.get(chat.provider);
    if (!provider) throw new Error(`Unbekannte KI „${chat.provider}“`);
    const info = await provider.info({ fresh: true });
    if (!info.available) throw new Error(info.hint ?? `${info.name} ist auf diesem Rechner nicht verfügbar`);

    let model = run.opts.model ?? chat.model;
    if (!model || model === 'default') model = undefined;
    if (model === 'auto') {
      const settings = this.ctx.settings.get();
      const r = routeModel(run.text, settings.routing ?? DEFAULT_SETTINGS.routing, { attachments: run.opts.attachments });
      model = r.model;
      run.routed = r.model;
      const now = Date.now();
      this.addStep(run, { id: nanoid(10), kind: 'other', label: `Modell: ${r.model} · automatisch gewählt`, detail: r.reasons.join(' · ') || 'normale Aufgabe', ok: true, at: now, endedAt: now });
    }
    run.model = model;
    // Model, effort and session id end up on a command line. They are checked here, for every provider alike:
    // a known model or at least a plain name, a known effort level, a session id that looks like one.
    if (model !== undefined && !info.models.some((m) => m.id === model) && !MODEL_RE.test(model)) throw new Error(`Ungültiger Modellname „${truncate(model, 60)}“`);
    if (chat.effort !== undefined && !EFFORTS.includes(chat.effort)) throw new Error('Ungültige Aufwandsstufe');
    if (chat.sessionId !== undefined && !SESSION_RE.test(String(chat.sessionId))) delete chat.sessionId;

    // A failing hook never fails the turn, but the chat says so (the agent may lack its brief or a shadow copy).
    const failedStep = (label: string, err: unknown) => {
      console.error(`[agents] ${label}:`, err);
      const now = Date.now();
      this.addStep(run, { id: nanoid(10), kind: 'other', label: `${label}: ${truncate(errText(err), 200)}`, ok: false, at: now, endedAt: now });
    };
    const info0 = this.turnInfo(run, chat);
    const extra: string[] = [];
    for (const h of this.hooks) {
      if (!h.context) continue;
      try {
        const r = await h.context(info0);
        if (typeof r === 'string' && r.trim()) extra.push(r.trim());
      } catch (err) {
        failedStep('Kontext konnte nicht geladen werden', err);
      }
    }
    const { prompt, systemAppend, addDirs, readDirs, attachments } = await this.buildPrompt(run, chat, provider, extra);
    // The app data (registers, devices, rights) must never lie inside a folder the agent works in.
    const appReal = await fs.realpath(this.ctx.config.appDir).catch(() => path.resolve(this.ctx.config.appDir));
    for (const dir of [run.workdir, ...addDirs, ...readDirs]) {
      const real = await fs.realpath(dir).catch(() => path.resolve(dir));
      if (isInsideDir(real, appReal)) throw new Error(`Der Ordner ${dir} enthält die App-Daten von Aether; darin kann kein Agent arbeiten.`);
    }
    for (const h of this.hooks) {
      if (!h.before) continue;
      try {
        await h.before(info0);
      } catch (err) {
        failedStep('Vorbereitung des Zugs fehlgeschlagen', err);
      }
    }
    if (run.stopped) return undefined;

    const { config } = this.ctx;
    // The agent's own, narrow access for aether-ctl: only for this turn, measured against this chat's rights.
    const grant = this.ctx.auth.grantAgent({ chat: () => run.path, permission: () => this.live.get(run.path)?.permission ?? 'readonly' });
    run.revoke = grant.revoke;
    const input: TurnInput = {
      cwd: run.workdir,
      prompt,
      text: run.text,
      sessionId: chat.sessionId,
      model,
      effort: chat.effort,
      permission: chat.permission ?? 'edits',
      systemAppend,
      addDirs,
      ...(readDirs.length ? { readDirs } : {}),
      attachments,
      chatPath: run.path,
      // From the register, not from the chat file: "Immer erlauben" rules are bound to it.
      chatId: chat.id,
      env: {
        AETHER_URL: `http://${config.host}:${config.port}`,
        AETHER_TOKEN: grant.token,
        AETHER_CHAT: run.path,
        AETHER_VAULT: config.root,
        AETHER_CTL: path.join(config.appRoot, 'bin', 'aether-ctl.mjs'),
      },
    };
    await fs.mkdir(run.workdir, { recursive: true }).catch(() => {});

    return new Promise<string | undefined>((resolve) => {
      let ended = false;
      let idleTimer: NodeJS.Timeout | undefined;
      const end = (e?: string) => {
        if (ended) return;
        ended = true;
        clearTimeout(idleTimer);
        run.alive = undefined;
        resolve(e);
      };
      // Watchdog: a provider that gives no sign of life is stopped; paused while the user is asked something.
      const limit = turnIdleMs();
      run.alive = () => {
        clearTimeout(idleTimer);
        if (ended || run.asks.size) return;
        const open = this.msg(run)?.steps?.some((st) => !st.endedAt);
        const ms = open ? limit * OPEN_STEP_FACTOR : limit;
        idleTimer = setTimeout(() => {
          run.idleError = `Keine Aktivität seit ${durationText(ms)} – gestoppt.`;
          this.stopRun(run);
          end(run.idleError);
        }, ms);
        idleTimer.unref?.();
      };
      run.forceEnd = () => {
        if (ended) return;
        // The provider did not finish after stop: try once more and end the turn anyway.
        try {
          run.handle?.stop();
        } catch {}
        const now = Date.now();
        this.addStep(run, { id: nanoid(10), kind: 'other', label: 'Der Agent hat auf Stopp nicht reagiert – Zug beendet', ok: false, at: now, endedAt: now });
        end();
      };
      const sink: TurnSink = {
        text: (d) => {
          const m = this.msg(run);
          if (!m || ended || !d) return;
          m.text += d;
          this.ctx.hub.broadcast({ type: 'chat.delta', path: run.path, messageId: run.messageId, text: d });
          this.dirty(run);
          run.alive?.();
        },
        step: (st) => {
          if (ended) return;
          this.addStep(run, st);
          run.alive?.();
        },
        stepUpdate: (st) => {
          if (ended) return;
          this.updateStep(run, st);
          run.alive?.();
        },
        session: (id) => {
          const c = this.live.get(run.path);
          if (c && c.sessionId !== id && SESSION_RE.test(id)) {
            c.sessionId = id;
            void this.register.set(run.path, recordOf(c)).catch((err) => console.error('[agents] saving the session failed:', err));
            this.dirty(run);
          }
        },
        usage: (u) => setUsage({ ...u, model: u.model ?? run.routed ?? run.model }),
        ask: (req) => this.ask(run, req),
        done: () => end(),
        error: (msg) => end(msg || 'Unbekannter Fehler'),
      };
      try {
        run.handle = provider.run(input, sink);
      } catch (err) {
        end(errText(err));
      }
      run.alive?.();
      if (run.stopped) this.stopRun(run);
    });
  }

  /**
   * Folders agents work in anyway: a linked working folder, an own copy, a folder of the vault. Only these may come
   * along as an absolute attachment (the flow engine passes the sender's folder) — never a path somebody typed.
   */
  private async isWorkRoot(dir: string): Promise<boolean> {
    const real = await fs.realpath(dir).catch(() => null);
    if (!real || !(await fs.stat(real).catch(() => null))?.isDirectory()) return false;
    const { config, projects } = this.ctx;
    const same = async (other: string) => (await fs.realpath(other).catch(() => null)) === real;
    for (const l of projects.list()) if (await same(l.workdir)) return true;
    const copies = await fs.realpath(this.worktrees.dir).catch(() => null);
    if (copies && real !== copies && isInsideDir(copies, real)) return true;
    const vault = await fs.realpath(config.root);
    return isInsideDir(vault, real) && !path.relative(vault, real).split(path.sep).some((seg) => seg.startsWith('.'));
  }

  private async buildPrompt(run: Run, chat: ChatFile, provider: Provider, extra: string[] = []) {
    const { config, projects } = this.ctx;
    const conv = chat.messages.slice(chat.clearedAt ?? 0).filter((m) => m.id !== run.messageId);
    conv.pop(); // the user message of this turn
    const hidden: string[] = [];
    if (!chat.sessionId && conv.length) hidden.push(historyContext(conv));
    hidden.push(...extra);
    if (run.opts.hiddenContext) hidden.push(run.opts.hiddenContext);

    const assistantMode = chat.assistant === true || !projects.projectFor(run.path);
    const sys: string[] = [];
    if (assistantMode) {
      sys.push(
        assistantPrompt({
          vaultRoot: config.root,
          chatPath: run.path,
          ctlPath: path.join(config.appRoot, 'bin', 'aether-ctl.mjs'),
          url: `http://127.0.0.1:${config.port}`,
        }),
      );
    }
    const role = chat.instructions?.trim() ? `## Rolle dieses Chats (Dauer-Anweisungen, gelten immer)\n${chat.instructions.trim()}` : '';

    const addDirs = new Set<string>();
    const readDirs = new Set<string>();
    if (assistantMode && path.resolve(run.workdir) !== path.resolve(config.root)) addDirs.add(config.root);
    const attachments: (Attachment & { abs: string })[] = [];
    const canRead = provider.readOnlyDirs?.(chat.permission ?? 'edits') ?? false;
    for (const a of run.opts.attachments ?? []) {
      // Vault attachments are resolved like every path from a client (no hidden name, no link out of the vault).
      const abs = a.vault ? await this.ctx.vault.abs(a.path) : path.resolve(a.path);
      const dir = a.kind === 'folder' ? abs : path.dirname(abs);
      if (!a.vault && !(a.kind === 'folder' && (await this.isWorkRoot(abs)))) throw new HttpError(400, `Anhang außerhalb der Vault: ${a.name}`);
      const rel = path.relative(run.workdir, dir);
      const outside = rel.startsWith('..') || path.isAbsolute(rel);
      if (!a.vault && outside) {
        // Another agent's folder (a flow sender's): to read, never to change. A provider that cannot keep it so
        // does not get it at all.
        if (!canRead) {
          hidden.push(`Der vorherige Agent hat in ${abs} gearbeitet; du kannst es nicht direkt öffnen.`);
          continue;
        }
        readDirs.add(dir);
      } else if (outside) addDirs.add(dir);
      attachments.push({ ...a, abs });
    }

    let systemAppend: string | undefined;
    if (provider.systemPrompt) {
      systemAppend = [...sys, role].filter(Boolean).join('\n\n') || undefined;
    } else {
      if (!chat.sessionId) hidden.unshift(...sys);
      if (role) hidden.push(role);
    }
    const prompt = composePrompt(run.text, hidden, attachments);
    return {
      prompt,
      systemAppend,
      addDirs: [...addDirs],
      readDirs: [...readDirs],
      attachments: attachments.map(({ abs, ...a }) => ({ ...a, path: abs, vault: false })) as Attachment[],
    };
  }

  /** tag/queueId for chat.started and chat.finished. */
  private marks(run: Run): { tag?: string; queueId?: string } {
    return { ...(run.opts.tag !== undefined ? { tag: run.opts.tag } : {}), ...(run.queueId ? { queueId: run.queueId } : {}) };
  }

  private turnInfo(run: Run, chat: ChatFile): TurnInfo {
    return { path: run.path, messageId: run.messageId, workdir: run.workdir, provider: run.provider, model: run.model, prompt: run.text, chat: clone(chat) };
  }

  private async ask(run: Run, req: AskRequest): Promise<AgentAnswer> {
    const denial: AgentAnswer = req.kind === 'permission' ? { kind: 'permission', decision: 'deny', note: 'Zug wurde gestoppt' } : { kind: 'question', answers: [] };
    if (run.stopped || run.finished) return denial;
    const request: AgentRequest = { ...req, id: nanoid(10), at: Date.now() } as AgentRequest;
    const answer = new Promise<AgentAnswer>((resolve) => run.asks.set(request.id, { request, resolve }));
    run.alive?.();
    await this.update(run.path, (c) => {
      (c.pending ??= []).push(request);
      const m = c.messages.find((x) => x.id === run.messageId);
      if (m) m.status = 'waiting';
    });
    this.ctx.hub.broadcast({ type: 'chat.status', path: run.path, status: 'waiting', messageId: run.messageId });
    this.activitySoon();
    return answer;
  }

  async answer(path: string, requestId: string, answer: AgentAnswer): Promise<void> {
    const p = this.norm(path);
    const run = this.runs.get(p);
    const pending = run?.asks.get(requestId);
    if (!run || !pending) throw new HttpError(404, 'Keine offene Rückfrage mit dieser Kennung');
    if (!answer || typeof answer !== 'object' || answer.kind !== pending.request.kind) throw new HttpError(400, 'Antwort passt nicht zur Rückfrage');
    if (answer.kind === 'permission' && !['allow', 'always', 'deny'].includes(answer.decision)) throw new HttpError(400, 'Ungültige Entscheidung');
    if (answer.kind === 'question' && !Array.isArray(answer.answers)) throw new HttpError(400, '"answers" fehlt');
    run.asks.delete(requestId);
    await this.update(p, (c) => {
      c.pending = (c.pending ?? []).filter((r) => r.id !== requestId);
      const m = c.messages.find((x) => x.id === run.messageId);
      if (m && m.status === 'waiting' && run.asks.size === 0) m.status = 'working';
    });
    if (run.asks.size === 0) this.ctx.hub.broadcast({ type: 'chat.status', path: p, status: 'working', messageId: run.messageId });
    const now = Date.now();
    for (const d of decisionLabel(pending.request, answer)) {
      this.addStep(run, { id: nanoid(10), kind: 'other', label: d.label, ...(d.detail ? { detail: d.detail } : {}), ok: d.ok, at: now, endedAt: now });
    }
    this.activitySoon();
    run.alive?.();
    pending.resolve(answer);
  }

  async stop(path: string, opts: { clearQueue?: boolean } = {}): Promise<void> {
    const p = this.norm(path);
    if (opts.clearQueue) {
      const chat = await this.read(p).catch(() => null);
      if (chat?.queue?.length) await this.dequeue(p, () => true);
    }
    const run = this.runs.get(p);
    if (run) return this.stopRun(run);
    if (!(await fs.stat(await this.ctx.vault.abs(p)).catch(() => null))) throw new HttpError(404, 'Chat nicht gefunden');
  }

  async dequeue(path: string, match: (item: QueuedItem) => boolean): Promise<number> {
    const p = this.norm(path);
    await this.queueLoaded;
    const removed: string[] = [];
    await this.update(p, (c) => {
      c.queue = (c.queue ?? []).filter((q) => {
        const o = this.queuedFor(p, q.id)?.opts ?? {};
        const item: QueuedItem = { id: q.id, text: q.text, ...(o.via ? { via: o.via } : {}), ...(o.tag !== undefined ? { tag: o.tag } : {}) };
        if (!match(item)) return true;
        removed.push(q.id);
        return false;
      });
    });
    let changed = false;
    for (const id of removed) if (this.queuedFor(p, id)) changed = this.queueOpts.delete(id) || changed;
    if (changed) this.saveQueueOpts();
    if (removed.length) this.activitySoon();
    return removed.length;
  }

  private stopRun(run: Run): void {
    run.stopped = true;
    for (const [id, a] of run.asks) {
      run.asks.delete(id);
      a.resolve(a.request.kind === 'permission' ? { kind: 'permission', decision: 'deny', note: 'Zug wurde gestoppt' } : { kind: 'question', answers: [] });
    }
    if (run.wake) {
      this.waiters = this.waiters.filter((w) => w !== run);
      run.wake();
    }
    if (run.handle) {
      try {
        run.handle.stop();
      } catch (err) {
        console.error('[agents] stop failed:', err);
      }
      setTimeout(() => run.forceEnd?.(), STOP_GRACE_MS).unref();
    }
  }

  // ───────────── concurrency ─────────────

  private async acquireSlot(run: Run): Promise<void> {
    let waitStep: ChatStep | undefined;
    for (;;) {
      const max = this.ctx.settings.get().maxConcurrentAgents ?? 0;
      if (run.stopped) break;
      if (!max || this.active < max) {
        this.active++;
        run.hasSlot = true;
        break;
      }
      if (!waitStep) {
        waitStep = { id: nanoid(10), kind: 'other', label: SLOT_WAIT_LABEL, at: Date.now() };
        this.addStep(run, waitStep);
      }
      await new Promise<void>((resolve) => {
        run.wake = resolve;
        this.waiters.push(run);
      });
      run.wake = undefined;
    }
    if (waitStep) this.updateStep(run, { ...waitStep, ok: !run.stopped, endedAt: Date.now() });
  }

  private releaseSlot(run: Run): void {
    if (!run.hasSlot) return;
    run.hasSlot = false;
    this.active = Math.max(0, this.active - 1);
    this.waiters.shift()?.wake?.();
  }

  private wakeWaiters(): void {
    const all = this.waiters;
    this.waiters = [];
    for (const w of all) w.wake?.();
  }

  // ───────────── end of turn ─────────────

  private async finalize(run: Run, error: string | undefined, usage: TurnUsage | undefined): Promise<void> {
    if (run.finalized) return;
    run.finalized = true;
    if (run.flushTimer) clearTimeout(run.flushTimer);
    run.flushTimer = undefined;
    run.alive = undefined;
    run.revoke?.();
    this.releaseSlot(run);
    if (run.idleError) error = run.idleError;
    let status: RunStatus = run.idleError ? 'error' : run.stopped ? 'stopped' : error ? 'error' : 'done';
    // A failed turn keeps its error; a turn stopped by a shutdown is marked like one cut off by a restart.
    let msgError = run.shutdown ? RESTART_ERROR : status === 'error' ? error : undefined;
    const m = this.msg(run);
    const text = m?.text ?? '';
    const chat = this.live.get(run.path);
    let final: ChatFile | undefined;
    let keepLive = false;

    try {
      let extra: Partial<ChatMessage> = {};
      if (chat && run.workdir) {
        const info = { ...this.turnInfo(run, chat), status, text };
        for (const h of this.hooks) {
          if (!h.after) continue;
          try {
            const r = await h.after(info);
            if (r && typeof r === 'object') extra = { ...extra, ...r };
          } catch (err) {
            console.error('[agents] onTurn.after failed:', err);
          }
        }
      }

      const apply = (c: ChatFile) => {
        const msg = c.messages.find((x) => x.id === run.messageId);
        if (msg) {
          const now = Date.now();
          Object.assign(msg, extra);
          msg.status = status;
          msg.endedAt ??= now;
          if (msgError) msg.error = msgError;
          if (usage) msg.usage = usage;
          for (const st of msg.steps ?? []) st.endedAt ??= now;
        }
        c.pending = [];
      };
      if (!run.deleted) {
        for (let attempt = 1; ; attempt++) {
          try {
            final = await this.update(run.path, apply);
            break;
          } catch (err) {
            if (attempt < FINAL_WRITE_TRIES) {
              await new Promise((r) => setTimeout(r, FINAL_WRITE_RETRY_MS * attempt));
              continue;
            }
            console.error('[agents] final write failed:', err);
            // The answer stays in memory (reads serve it, the next successful write persists it).
            status = 'error';
            msgError = `Die Antwort konnte nicht gespeichert werden: ${errText(err)}`;
            error = msgError;
            const live = this.live.get(run.path);
            if (live) apply(live);
            keepLive = !!live;
            break;
          }
        }
      }
      // Before the run is released: whoever waits for "not busy" may delete the vault right after.
      const last = final ?? (keepLive ? this.live.get(run.path) : undefined);
      if (last && !run.deleted) {
        const fm = last.messages.find((x) => x.id === run.messageId);
        try {
          await this.remember({ path: run.path, name: displayName(run.path, false), provider: last.provider, status, since: fm?.endedAt ?? Date.now(), line: lineFor(fm) });
        } catch (err) {
          console.error('[agents] activity index:', err);
        }
      }
    } catch (err) {
      console.error('[agents] finishing the turn failed:', err);
    }

    run.finished = true;
    if (!keepLive) this.live.delete(run.path);
    this.runs.delete(run.path);

    this.ctx.hub.broadcast({ type: 'chat.status', path: run.path, status, messageId: run.messageId, ...(status === 'error' && error ? { error } : {}) });
    this.ctx.bus.emit('chat.finished', {
      path: run.path,
      messageId: run.messageId,
      status,
      text,
      workdir: run.workdir,
      ...(usage ? { usage } : {}),
      ...this.marks(run),
      ...(msgError ? { error: msgError } : {}),
    });
    this.activitySoon();

    // Queued messages go out one after another, also after a stop (stop ends only the running turn).
    const base = final ?? (keepLive ? this.live.get(run.path) : undefined);
    if (base && !this.closing && base.queue?.length && !this.runs.has(run.path)) {
      await this.queueLoaded;
      this.pruneQueueOpts(run.path, base.queue.map((q) => q.id));
      this.saveQueueOpts();
      // Entries the server did not queue for this chat (written into the file from outside) are never sent.
      const unknown = base.queue.filter((q) => !this.queuedFor(run.path, q.id)).map((q) => q.id);
      if (unknown.length) await this.update(run.path, (c) => void (c.queue = (c.queue ?? []).filter((q) => !unknown.includes(q.id)))).catch(() => {});
      const next = base.queue.find((q) => this.queuedFor(run.path, q.id));
      if (next) await this.startQueued(run.path, next);
    }
  }

  /**
   * Starts a queued message. The item leaves the queue only together with the start; if starting fails
   * it stays queued and the chat shows the error.
   */
  private async startQueued(p: string, next: { id: string; text: string }): Promise<void> {
    await this.queueLoaded;
    if (this.closing || this.runs.has(p)) return; // a turn that started meanwhile takes the queue along when it ends
    const stored = this.queuedFor(p, next.id);
    if (!stored) return;
    try {
      await this.startTurn(p, stored.text ?? next.text, stored.opts, next.id);
    } catch (err) {
      if (err instanceof QueueItemGone) return;
      console.error('[agents] sending queued message failed:', err);
      this.ctx.hub.broadcast({ type: 'chat.status', path: p, status: 'error', error: `Eingereihte Nachricht konnte nicht starten: ${errText(err)}` });
      return;
    }
    if (this.queueOpts.delete(next.id)) this.saveQueueOpts();
  }

  /**
   * After a start nothing runs, so waiting queues would not move. Per chat the first item goes out, one chat
   * after another. Items carrying a sender's tag are left to that sender (the flow engine resends its own),
   * items without stored options (lost) stay queued.
   */
  private async resumeQueues(): Promise<void> {
    for (const p of await this.ctx.vault.listFiles((f) => f.endsWith('.chat'))) {
      if (this.closing) return;
      if (this.runs.has(p)) continue;
      const chat = await this.read(p).catch(() => null);
      const first = chat?.queue?.find((q) => this.queuedFor(p, q.id));
      if (!first || this.runs.has(p)) continue;
      const stored = this.queuedFor(p, first.id);
      if (!stored || stored.opts.tag !== undefined) continue;
      await this.startQueued(p, first);
      await new Promise((r) => setTimeout(r, RESUME_GAP_MS));
    }
  }

  // ───────────── queue options ─────────────

  /** What was stored for a queued message, only in the chat it was queued for: an id in another chat's file counts as unknown. */
  private queuedFor(p: string, id: string): { path: string; opts: SendOptions; text?: string } | undefined {
    const stored = this.queueOpts.get(id);
    return stored?.path === p ? stored : undefined;
  }

  /** Forgets options of `p` whose message is no longer queued (removed by someone else). */
  private pruneQueueOpts(p: string, ids: string[]): void {
    for (const [id, v] of this.queueOpts) if (v.path === p && !ids.includes(id)) this.queueOpts.delete(id);
  }

  private saveQueueOpts(): void {
    const snapshot: StoredQueueOpts = Object.fromEntries(this.queueOpts);
    this.queueWrite = this.queueWrite
      .then(() => (Object.keys(snapshot).length ? writeJson(this.queueFile, snapshot) : fs.rm(this.queueFile, { force: true })))
      .catch((err) => console.error('[agents] saving queue options failed:', err));
  }

  // ───────────── shutdown ─────────────

  /** Stops every turn (marked as cut off by a restart), writes the chat files and waits for pending writes. */
  private async close(): Promise<void> {
    this.closing = true;
    for (const run of this.runs.values()) {
      run.shutdown = true;
      this.stopRun(run);
    }
    while (this.runs.size) await new Promise((r) => setTimeout(r, 20));
    if (this.activityTimer) clearTimeout(this.activityTimer);
    this.activityTimer = undefined;
    await this.queueWrite;
    await Promise.all([...this.locks.values()].map((l) => l.catch(() => {})));
  }

  // ───────────── more chat actions ─────────────

  async clear(path: string): Promise<ChatFile> {
    const p = this.norm(path);
    if (this.runs.has(p)) throw new HttpError(409, 'Der Chat arbeitet gerade');
    return this.update(p, (c) => {
      c.clearedAt = c.messages.length;
      delete c.sessionId;
      c.pending = [];
    });
  }

  async removeQueued(path: string, id: string): Promise<void> {
    await this.dequeue(path, (q) => q.id === id);
  }

  /** New chat "<Name> · Zweig" next to the original with the messages up to and including `messageId`. */
  async branch(path: string, messageId: string): Promise<{ path: string }> {
    const p = this.norm(path);
    const chat = await this.read(p);
    const idx = chat.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) throw new HttpError(404, 'Nachricht nicht gefunden');
    const folder = dirnameOf(p);
    const name = await uniqueName(await this.ctx.vault.abs(folder), sanitizeName(`${displayName(p, false)} · Zweig`), '.chat');
    const target = joinVault(folder, name);
    const now = Date.now();
    const messages = clone(chat.messages.slice(0, idx + 1)).map((m) => {
      if (isOpen(m.status)) m.status = 'stopped';
      return m;
    });
    const next: ChatFile = { version: 1, id: nanoid(12), provider: chat.provider, permission: chat.permission, messages, createdAt: now, updatedAt: now };
    for (const k of ['model', 'assistant', 'icon', 'instructions', 'effort'] as const) if (chat[k] !== undefined) (next as any)[k] = chat[k];
    if (chat.clearedAt !== undefined && chat.clearedAt <= idx) next.clearedAt = chat.clearedAt;
    await this.register.set(target, recordOf(next));
    await this.writeDisk(target, next);
    return { path: target };
  }

  // ───────────── activity ─────────────

  private loadRecent(): Promise<void> {
    this.recentLoaded ??= (async () => {
      const stored = await readJson<RecentItem[] | null>(this.recentFile, null); // broken: set aside and rebuilt below
      if (Array.isArray(stored)) {
        this.recent = stored.filter((r) => r && typeof r.path === 'string');
        return;
      }
      // No index yet: rebuild it once from the chat files.
      const files = await this.ctx.vault.listFiles((f) => f.endsWith('.chat'));
      const items: RecentItem[] = [];
      for (const f of files) {
        const chat = await this.readDisk(f).catch(() => null);
        const m = chat && [...chat.messages].reverse().find((x) => x.role === 'assistant' && x.endedAt);
        if (!chat || !m) continue;
        items.push({ path: f, name: displayName(f, false), provider: chat.provider, status: m.status ?? 'done', since: m.endedAt!, line: lineFor(m) });
      }
      this.recent = items.sort((a, b) => b.since - a.since).slice(0, RECENT_MAX);
      await writeJson(this.recentFile, this.recent).catch(() => {});
    })().catch((err) => {
      // Do not cache the failure: the next call tries again.
      this.recentLoaded = undefined;
      throw err;
    });
    return this.recentLoaded;
  }

  private async remember(item: RecentItem): Promise<void> {
    await this.loadRecent();
    this.recent = [item, ...this.recent.filter((r) => r.path !== item.path)].slice(0, RECENT_MAX);
    await writeJson(this.recentFile, this.recent).catch((err) => console.error('[agents] activity index:', err));
  }

  async activity(): Promise<ActivityItem[]> {
    await this.loadRecent();
    const items: ActivityItem[] = [];
    for (const run of this.runs.values()) {
      const chat = this.live.get(run.path);
      const m = this.msg(run);
      if (!chat || !m) continue;
      const item: ActivityItem = {
        path: run.path,
        name: displayName(run.path, false),
        provider: chat.provider,
        status: m.status ?? 'working',
        since: m.startedAt ?? Date.now(),
        line: lineFor(m),
      };
      if (m.status === 'waiting' && chat.pending?.length) item.request = chat.pending[0];
      items.push(item);
    }
    items.sort((a, b) => b.since - a.since);
    for (const r of this.recent) if (!this.runs.has(r.path)) items.push(r);
    return items;
  }

  private activitySoon(): void {
    if (this.activityTimer) return;
    this.activityTimer = setTimeout(() => {
      this.activityTimer = undefined;
      this.activity()
        .then((items) => this.ctx.hub.broadcast({ type: 'activity', items }))
        .catch((err) => console.error('[agents] activity failed:', err));
    }, 150);
    this.activityTimer.unref?.();
  }

  // ───────────── vault events ─────────────

  private onMoved(from: string, to: string): void {
    const remapKeys = <V>(map: Map<string, V>) => {
      for (const [k, v] of [...map]) {
        const n = remapPath(k, from, to);
        if (n !== null && n !== k) {
          map.delete(k);
          map.set(n, v);
        }
      }
    };
    remapKeys(this.runs);
    remapKeys(this.live);
    for (const [k, run] of this.runs) run.path = k;
    let optsMoved = false;
    for (const v of this.queueOpts.values()) {
      const n = remapPath(v.path, from, to);
      if (n !== null && n !== v.path) {
        v.path = n;
        optsMoved = true;
      }
    }
    if (optsMoved) this.saveQueueOpts();
    let changed = false;
    this.recent = this.recent.map((r) => {
      const n = remapPath(r.path, from, to);
      if (n === null || n === r.path) return r;
      changed = true;
      return { ...r, path: n, name: displayName(n, false) };
    });
    if (changed) void writeJson(this.recentFile, this.recent).catch(() => {});
    this.activitySoon();
  }

  private onDeleted(p: string): void {
    for (const run of this.runs.values()) {
      if (!isSameOrBelow(run.path, p)) continue;
      run.deleted = true;
      this.stopRun(run);
    }
    let optsGone = false;
    for (const [id, v] of this.queueOpts) {
      if (!isSameOrBelow(v.path, p)) continue;
      this.queueOpts.delete(id);
      optsGone = true;
    }
    if (optsGone) this.saveQueueOpts();
    const before = this.recent.length;
    this.recent = this.recent.filter((r) => !isSameOrBelow(r.path, p));
    if (this.recent.length !== before) void writeJson(this.recentFile, this.recent).catch(() => {});
    this.activitySoon();
  }

  // ───────────── demo card helper ─────────────

  /** Writes `<name>.html` next to the chat and places it right of the chat on every canvas that shows it. */
  private async placeCard(chatPath: string, name: string, html: string): Promise<{ path: string; canvases: string[] }> {
    const { vault } = this.ctx;
    const folder = dirnameOf(chatPath);
    const file = joinVault(folder, await uniqueName(await vault.abs(folder), sanitizeName(name), '.html'));
    await vault.writeFile(file, html);
    const canvases: string[] = [];
    for (const c of await vault.listFiles((f) => f.endsWith('.canvas'))) {
      try {
        let placed = false;
        await vault.withLock(c, async () => {
          const canvas = JSON.parse((await vault.readFile(c)).content) as CanvasFile;
          const node = canvas.nodes?.find((n) => n.type === 'file' && n.file === chatPath);
          if (!node) return;
          // Right of the chat; further down while that spot is taken.
          const [w, h] = [480, 380];
          const x = node.x + node.width + PLACE_GAP;
          let y = node.y;
          for (let i = 0; i < 50; i++) {
            const hit = canvas.nodes.find((n) => n.type !== 'group' && x < n.x + n.width && x + w > n.x && y < n.y + n.height && y + h > n.y);
            if (!hit) break;
            y = hit.y + hit.height + PLACE_GAP;
          }
          placeNode(canvas, file, { x, y, width: w, height: h });
          // Triggered by an agent: this write confirms nothing on the canvas.
          await vault.writeUnlocked(c, JSON.stringify(canvas, null, 2) + '\n', undefined, { trusted: false });
          placed = true;
        });
        if (placed) canvases.push(c);
      } catch (err) {
        console.error('[agents] placing card failed:', err);
      }
    }
    return { path: file, canvases };
  }
}
