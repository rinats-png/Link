import { Bus } from './bus';
import type { Config } from './config';
import { Hub } from './hub';
import { ProjectStore } from './vault/projects';
import { SettingsStore } from './vault/settings';
import { Vault } from './vault/vault';
import type { AgentAnswer, Attachment, ChatFile, ChatMessage, RunStatus, SendResult } from '@shared/types';
import { ChatRuntime } from './agents/runtime';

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
  /** The only writer of `.chat` files: send, stop, read and mutate chats (server/agents). */
  chats: ChatService;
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
  stop(path: string): Promise<void>;
  /** Answers an open AgentRequest of a running turn. */
  answer(path: string, requestId: string, answer: AgentAnswer): Promise<void>;
  isBusy(path: string): boolean;
  /** Worktree of the chat if it has one, else ctx.projects.workdirFor(path). */
  workdirFor(path: string): Promise<string>;
  onTurn(hooks: TurnHooks): void;
}

export async function createContext(config: Config): Promise<ServerContext> {
  const bus = new Bus();
  const hub = new Hub(config.version);
  const settings = new SettingsStore(config.appDir);
  await settings.load();
  const projects = new ProjectStore(config.appDir, config.root);
  await projects.load();
  const vault = new Vault({ root: config.root, appDir: config.appDir, bus, settings: () => settings.get() });
  const ctx = { config, vault, hub, projects, settings, bus } as ServerContext;
  ctx.chats = new ChatRuntime(ctx);
  return ctx;
}
