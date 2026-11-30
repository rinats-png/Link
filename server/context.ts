import { Bus } from './bus';
import type { Config } from './config';
import { Health } from './health';
import { Hub } from './hub';
import { ProjectStore } from './vault/projects';
import { SettingsStore } from './vault/settings';
import { Vault } from './vault/vault';
import type { AgentAnswer, Attachment, ChatFile, ChatMessage, ProviderInfo, RunStatus, SendResult } from '@shared/types';
import { ChatRuntime } from './agents/runtime';
import { Auth } from './security';

/**
 * What every server module gets. Modules (agents, flows, cards, term) receive this in their
 * `register*` function and must not import each other — use `bus` for cross-module events.
 */
export interface ServerContext {
  config: Config;
  vault: Vault;
  /** Broadcast ServerEvents to all browser clients. */
  hub: Hub;
  projects: ProjectStore;
  settings: SettingsStore;
  /** Server-internal events (see BusEvents in bus.ts). */
  bus: Bus;
  /** Notices for the user without an event of their own (GET /api/health). */
  health: Health;
  /** The secret of this server start and the tokens made from it: who may call the API from this computer. */
  auth: Auth;
  /**
   * Starts a flow run for a caller inside the server (schedules). Set by the flow engine; unlike a start from the
   * window it does not confirm a flow that was changed outside the app.
   */
  startFlow?(canvas: string, groupId: string, text: string): Promise<{ runId: string }>;
  /** The only writer of `.chat` files: send, stop, read and mutate chats (server/agents). */
  chats: ChatService;
  /**
   * Registers clean-up work for server shutdown (stop timers, end processes, write pending files).
   * `close()` runs them in registration order, each with a time limit, before the server closes.
   */
  onClose(fn: () => void | Promise<void>): void;
}

export interface SendOptions {
  via?: ChatMessage['via'];
  /** Precedes this one message for the agent, but is not shown in the chat. */
  hiddenContext?: string;
  /** Start a new conversation before this message (like /clear). */
  fresh?: boolean;
  attachments?: Attachment[];
  /** Model for this turn only (overrides chat.model). */
  model?: string;
  /** Free marker of the sender; travels through the queue and comes back in chat.started/chat.finished. */
  tag?: string;
}

/** A message waiting in `chat.queue`, with the options it was sent with. */
export interface QueuedItem {
  id: string;
  text: string;
  via?: ChatMessage['via'];
  tag?: string;
}

export interface TurnInfo {
  path: string;
  /** The assistant message of this turn. */
  messageId: string;
  /** Absolute working directory the agent runs in. */
  workdir: string;
  provider: string;
  /** Model the turn runs with (after "auto" routing), undefined = provider default. */
  model?: string;
  /** The user's message. */
  prompt: string;
  /** Snapshot of the chat when the hook runs. */
  chat: ChatFile;
}

export interface TurnHooks {
  /**
   * Asked before every turn (also for messages the user typed). What it returns is put in front of the
   * prompt as hidden context (with the message's own hiddenContext) and never shown in the chat.
   * Errors are logged and ignored.
   */
  context?(info: TurnInfo): Promise<string | void> | string | void;
  /** Before the provider starts (e.g. take a shadow copy). Errors are logged, never fail the turn. */
  before?(info: TurnInfo): Promise<void>;
  /** After the turn; the returned fields are merged into the assistant message (e.g. `changes`). */
  after?(info: TurnInfo & { status: RunStatus; text: string }): Promise<Partial<ChatMessage> | void>;
}

export interface ChatService {
  read(path: string): Promise<ChatFile>;
  /** Serialized per path, written atomically, broadcasts chat.updated. */
  update(path: string, mutate: (chat: ChatFile) => void | ChatFile): Promise<ChatFile>;
  /** Busy chat → message goes to `chat.queue` and is sent after the current turn ({ queued: true, id }). */
  send(path: string, text: string, opts?: SendOptions): Promise<SendResult>;
  /**
   * Stops the running turn; queued messages go on afterwards (the next one starts).
   * `clearQueue: true` also drops every queued message.
   */
  stop(path: string, opts?: { clearQueue?: boolean }): Promise<void>;
  /** Removes the queued messages `match` accepts; resolves with how many were removed. */
  dequeue(path: string, match: (item: QueuedItem) => boolean): Promise<number>;
  /** Answers an open AgentRequest of a running turn. */
  answer(path: string, requestId: string, answer: AgentAnswer): Promise<void>;
  isBusy(path: string): boolean;
  /** Worktree of the chat if it has one, else ctx.projects.workdirFor(path). */
  workdirFor(path: string): Promise<string>;
  onTurn(hooks: TurnHooks): void;
  /** What every registered provider reports (from its cache; may be up to a few seconds old). */
  providerInfos(): Promise<ProviderInfo[]>;
}

const closers = new WeakMap<ServerContext, (() => void | Promise<void>)[]>();
export const CLOSE_TIMEOUT_MS = 8000;

/** Runs the onClose handlers of `ctx` in order; each gets at most `timeoutMs`. Runs them only once. */
export async function runCloseHandlers(ctx: ServerContext, timeoutMs = CLOSE_TIMEOUT_MS): Promise<void> {
  const fns = closers.get(ctx) ?? [];
  closers.set(ctx, []);
  for (const fn of fns) {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), timeoutMs)));
    try {
      const r = await Promise.race([Promise.resolve().then(fn), limit]);
      if (r === 'timeout') console.error('[close] a shutdown handler took too long');
    } catch (err) {
      console.error('[close] shutdown handler failed:', err);
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function createContext(config: Config, health = new Health()): Promise<ServerContext> {
  const bus = new Bus();
  const hub = new Hub(config.version);
  const settings = new SettingsStore(config.appDir, health);
  await settings.load();
  const projects = new ProjectStore(config.appDir, config.root, health, [config.appDir]);
  await projects.load();
  const vault = new Vault({ root: config.root, appDir: config.vaultDir, bus, settings: () => settings.get(), health });
  const auth = new Auth(() => config.port);
  const ctx = { config, vault, hub, projects, settings, bus, health, auth } as ServerContext;
  closers.set(ctx, []);
  ctx.onClose = (fn) => void closers.get(ctx)?.push(fn);
  ctx.chats = new ChatRuntime(ctx);
  return ctx;
}
