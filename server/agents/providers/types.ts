import type { AgentAnswer, AgentQuestion, Attachment, ChatStep, EffortLevel, PermissionMode, ProviderInfo, TurnUsage } from '@shared/types';

/** Everything a provider needs for one turn. The runtime has already composed the prompt. */
export interface TurnInput {
  /** Absolute working directory. */
  cwd: string;
  /** Full prompt for the CLI (hidden context, attachments and the user's text). */
  prompt: string;
  /** The user's own words, without hidden context (the demo provider reacts to these). */
  text: string;
  /** Continue this CLI session. */
  sessionId?: string;
  model?: string;
  effort?: EffortLevel;
  permission: PermissionMode;
  /** Appended to the CLI's system prompt (only for providers with `systemPrompt: true`). */
  systemAppend?: string;
  /** Extra absolute directories the agent may touch. */
  addDirs?: string[];
  /**
   * Extra absolute directories the agent may read but not change (a flow sender's folder). Only for providers whose
   * `readOnlyDirs` says they can keep it so; for the others the runtime leaves them out and says so in the prompt.
   */
  readDirs?: string[];
  attachments?: Attachment[];
  /** Extra environment for the agent process (TESSERA_URL, …). */
  env: Record<string, string>;
  /** Vault path of the chat this turn belongs to. */
  chatPath: string;
  /** The chat's id as the runtime knows it ("Immer erlauben" is bound to it); without it the adapter reads the file. */
  chatId?: string;
}

export type AskRequest =
  | { kind: 'permission'; tool: string; summary: string; detail?: string }
  | { kind: 'question'; questions: AgentQuestion[] };

/**
 * Where a provider reports what happens. Exactly one of `done`/`error` ends the turn.
 * `ask` resolves with the user's answer (a stopped turn resolves it with a denial).
 */
export interface TurnSink {
  text(delta: string): void;
  step(step: ChatStep): void;
  /** Replaces the step with the same id (output, ok, endedAt). */
  stepUpdate(step: ChatStep): void;
  session(id: string): void;
  usage(usage: TurnUsage): void;
  ask(request: AskRequest): Promise<AgentAnswer>;
  done(): void;
  error(message: string): void;
}

export interface TurnHandle {
  stop(): void;
}

export interface Provider {
  readonly id: string;
  /** true: `systemAppend` goes into the CLI's system prompt; false: the runtime prepends it to the prompt. */
  readonly systemPrompt: boolean;
  /** True when the provider can hand the agent `readDirs` for reading only, in this permission mode. */
  readOnlyDirs?(permission: PermissionMode): boolean;
  /** `fresh`: check again now (login, CLI) instead of answering from a cache. */
  info(opts?: { fresh?: boolean }): Promise<ProviderInfo>;
  run(turn: TurnInput, sink: TurnSink): TurnHandle;
}
