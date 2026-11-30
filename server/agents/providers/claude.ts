import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentAnswer, AgentQuestion, ChatStep, ProviderInfo } from '@shared/types';
import { readJson, writeJson } from '../../vault/fsutil';
import { clipDetail, clipOutput, commandSummary, labelForTool, THINK_LABEL, truncate } from '../labels';
import { AlwaysRules, chatIdOf, describeRule, ruleFor } from '../always';
import { EDIT_TOOLS, guardedGrep, hardenedCommand, isInsideDir, realPath, SHELL_TOOLS, toolDecision, toolPath, type ToolContext } from '../permissions';
import { findExecutable, jsRunner, shimTarget } from './exec';
import type { Provider, TurnHandle, TurnInput, TurnSink } from './types';

type Sdk = typeof import('@anthropic-ai/claude-agent-sdk');
type PermissionResult = import('@anthropic-ai/claude-agent-sdk').PermissionResult;
type PermissionUpdate = import('@anthropic-ai/claude-agent-sdk').PermissionUpdate;
type HookCallback = import('@anthropic-ai/claude-agent-sdk').HookCallback;
type SDKMessage = import('@anthropic-ai/claude-agent-sdk').SDKMessage;

const READONLY_DENIAL = 'Dieser Chat darf nur lesen. Erkläre stattdessen, was du ändern würdest.';
const APP_DATA_DENIAL = 'Die Daten der App (Einstellungen, Rechte, Register) sind für Agenten gesperrt.';
const READ_DIR_DENIAL = 'Dieser Ordner gehört einem anderen Agenten und ist dir nur zum Lesen freigegeben.';
/** Project instructions (CLAUDE.md) the adapter reads itself, at most this many bytes. */
const INSTRUCTIONS_MAX = 20 * 1024;

const MODELS = [
  { id: 'default', label: 'Standard' },
  { id: 'auto', label: 'Auto (je Nachricht)' },
  { id: 'fable', label: 'Fable' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku' },
];

/**
 * Claude Code through @anthropic-ai/claude-agent-sdk (which drives the installed `claude` CLI).
 * Permissions: readonly → reads only, everything else denied · ask → every edit and command asks ·
 * edits → edits inside the working dirs pass, commands ask · full → bypassPermissions.
 * Shell commands on the read-only positive list (permissions.ts) pass in every mode.
 */
export class ClaudeProvider implements Provider {
  readonly id = 'claude';
  readonly systemPrompt = true;
  private sdk?: Promise<Sdk>;
  private costFile: string;
  private rules: AlwaysRules;
  private stateDir: string;
  private vaultRoot?: string;

  /** `vaultRoot`: without it the turn's AETHER_VAULT names the vault (the state folder no longer lies inside it). */
  constructor(opts: { stateDir: string; vaultRoot?: string }) {
    // total_cost_usd is cumulative per session (also across resumes); we keep the last total per session.
    this.costFile = path.join(opts.stateDir, 'claude-session-costs.json');
    this.rules = new AlwaysRules(opts.stateDir);
    this.stateDir = opts.stateDir;
    this.vaultRoot = opts.vaultRoot;
  }

  private cli(): string | undefined {
    const cli = process.env.AETHER_CLAUDE_PATH || findExecutable('claude');
    // Windows: the SDK spawns this path without a shell, so `claude.cmd` must become the program it starts.
    return cli && shimTarget(cli);
  }

  /** The gate (toolDecision with `writeRoots`) lets the agent read `readDirs` and denies writing there. */
  readOnlyDirs(): boolean {
    return true;
  }

  async info(): Promise<ProviderInfo> {
    const cli = this.cli();
    return {
      id: 'claude',
      name: 'Claude Code',
      available: !!cli,
      hint: cli ? undefined : 'CLI `claude` nicht gefunden – Claude Code installieren (Installer von claude.com/claude-code oder `npm i -g @anthropic-ai/claude-code`), einmal `claude` zum Anmelden starten, dann die App neu starten',
      models: MODELS,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    };
  }

  run(turn: TurnInput, sink: TurnSink): TurnHandle {
    const abort = new AbortController();
    let finished = false;
    const finish = (err?: string) => {
      if (finished) return;
      finished = true;
      err === undefined ? sink.done() : sink.error(err);
    };
    this.sdk ??= import('@anthropic-ai/claude-agent-sdk');
    this.sdk
      .then((sdk) => this.drive(sdk, turn, sink, abort))
      .then(
        (err) => finish(abort.signal.aborted ? undefined : err),
        (err) => finish(abort.signal.aborted ? undefined : err instanceof Error ? err.message : String(err)),
      );
    return { stop: () => abort.abort() };
  }

  /** Runs one query; resolves with an error message or undefined on success. */
  private async drive(sdk: Sdk, turn: TurnInput, sink: TurnSink, abort: AbortController): Promise<string | undefined> {
    const cli = this.cli();
    if (!cli) return 'Claude Code CLI nicht gefunden';
    const writeRoots = [turn.cwd, ...(turn.addDirs ?? [])];
    const roots = [...writeRoots, ...(turn.readDirs ?? [])];
    const stderr: string[] = [];
    // The SDK starts a `.js` target (npm install, Windows shim) with `node` from PATH, which the installed app does
    // not have: run it with this process's runtime instead (the SDK spawns `executable` as given).
    const js = /\.[cm]?js$/i.test(cli) ? jsRunner() : undefined;
    // GIT_NO_LAZY_FETCH: a reading git command of the agent fetches no missing object from a repository's remote.
    const env: Record<string, string | undefined> = { ...process.env, ...turn.env, ...js?.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'aether', GIT_NO_LAZY_FETCH: '1' };
    // Claude Code refuses --dangerously-skip-permissions as root unless it is told it runs in a sandbox.
    if (turn.permission === 'full' && process.getuid?.() === 0) env.IS_SANDBOX = '1';

    const vaultRoot = this.vaultRoot ?? turn.env.AETHER_VAULT ?? path.dirname(this.stateDir);
    const pctx: ToolContext = { cwd: turn.cwd, roots, writeRoots, vaultRoot, appDir: this.stateDir };
    // The shell keeps its folder between commands (the CLI names it with every tool call): relative paths and
    // patterns of a command are judged from there.
    let shellCwd = turn.cwd;
    const ctxFor = (name: string): ToolContext => (SHELL_TOOLS.has(name) ? { ...pctx, cwd: shellCwd } : pctx);
    // A reading git command runs with the safe switches, a search without the secret list (permissions.ts,
    // hardenedCommand, guardedGrep).
    const safe = (name: string, input: Record<string, unknown>) => {
      if (name === 'Grep') return guardedGrep(input);
      if (!SHELL_TOOLS.has(name) || typeof input.command !== 'string') return input;
      const command = hardenedCommand(input.command, ctxFor(name));
      return command === input.command ? input : { ...input, command };
    };
    const chat = { path: turn.chatPath, id: turn.chatId ?? (await chatIdOf(vaultRoot, turn.chatPath)) };
    const inReadDir = (name: string, input: Record<string, unknown>) => {
      const target = toolPath(name, input, turn.cwd);
      return !!target && (turn.readDirs ?? []).some((d) => isInsideDir(realPath(d), realPath(target)));
    };
    const denial = (name: string, input: Record<string, unknown>) => ({
      behavior: 'deny' as const,
      message: turn.permission === 'readonly' ? READONLY_DENIAL : inReadDir(name, input) ? READ_DIR_DENIAL : APP_DATA_DENIAL,
    });
    const canUseTool = async (
      name: string,
      input: Record<string, unknown>,
      opts: { signal: AbortSignal; suggestions?: PermissionUpdate[] },
    ): Promise<PermissionResult> => {
      if (name === 'AskUserQuestion') return this.question(input, sink);
      const decision = await toolDecision(turn.permission, name, input, ctxFor(name));
      if (decision === 'deny') return denial(name, input);
      if (decision === 'allow' || (await this.rules.matches(chat, name, input, turn.cwd))) return { behavior: 'allow', updatedInput: safe(name, input) };
      const l = labelForTool(name, input, turn.cwd);
      // "Immer" must be what the card says: the rule is fixed before asking and named in the details.
      const guarded = EDIT_TOOLS.has(name) && (await toolDecision('edits', name, input, pctx)) !== 'allow';
      const rule = guarded ? undefined : await ruleFor(name, input, turn.cwd, opts.suggestions);
      const scope = rule ? describeRule(rule) : 'nur dieses eine Mal (geschützter Ordner, fragt jedes Mal)';
      const detail = [permissionDetail(name, input), `${ALWAYS_PREFIX}${scope}`].filter(Boolean).join('\n\n');
      const answer = await sink.ask({ kind: 'permission', tool: name, summary: summaryFor(name, input, l.label), detail });
      if (opts.signal.aborted) return { behavior: 'deny', message: 'Abgebrochen', interrupt: true };
      if (answer.kind !== 'permission' || answer.decision === 'deny') {
        return { behavior: 'deny', message: answer.kind === 'permission' && answer.note ? `Abgelehnt: ${answer.note}` : 'Vom Nutzer abgelehnt' };
      }
      // "Immer erlauben" is the app's own rule for this chat; protected folders (.git/, .claude/ …) ask every time.
      if (answer.decision === 'always' && rule) await this.rules.add(chat, rule).catch(() => {});
      return { behavior: 'allow', updatedInput: safe(name, input) };
    };

    // `edits` runs in `default` too: acceptEdits would let the CLI run file commands (`printf > x`, mkdir, mv …)
    // without asking us; in `default` those reach canUseTool, which allows edits inside the working dirs itself.
    const permissionMode = turn.permission === 'full' ? 'bypassPermissions' : 'default';
    // The hook runs before the CLI's own shortcuts (allow rules, reads it deems harmless, commands it deems
    // read-only): what the app denies is denied, what it wants to ask about or to rewrite reaches canUseTool.
    const gate: HookCallback = async (hookInput) => {
      if (hookInput.hook_event_name !== 'PreToolUse') return {};
      const name = hookInput.tool_name;
      const input = (hookInput.tool_input ?? {}) as Record<string, unknown>;
      if (name === 'AskUserQuestion') return {};
      if (typeof hookInput.cwd === 'string' && path.isAbsolute(hookInput.cwd)) shellCwd = hookInput.cwd;
      const decision = await toolDecision(turn.permission, name, input, ctxFor(name));
      if (decision === 'deny') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: denial(name, input).message } };
      if (decision === 'ask' && !(await this.rules.matches(chat, name, input, turn.cwd)))
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Die App fragt den Nutzer' } };
      // Nothing to ask, but the command must not run as written: canUseTool hands the CLI the safe form.
      if (safe(name, input) !== input) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Läuft in sicherer Form (Git-Schalter, ohne Geheimnisse)' } };
      return {};
    };
    const instructions = await projectInstructions(turn.cwd);
    const append = [turn.systemAppend, instructions].filter(Boolean).join('\n\n');
    const q = sdk.query({
      prompt: turn.prompt,
      options: {
        cwd: turn.cwd,
        resume: turn.sessionId,
        model: turn.model,
        effort: turn.effort,
        additionalDirectories: turn.addDirs?.length ? turn.addDirs : undefined,
        systemPrompt: { type: 'preset', preset: 'claude_code', append: append || undefined },
        // Only the user's own settings (~/.claude). A working folder's .claude/settings(.local).json could bring
        // hooks (commands that run on every tool call) and allow rules that skip canUseTool — also in readonly.
        // Its CLAUDE.md still reaches the agent, through `append` above.
        settingSources: ['user'],
        includePartialMessages: true,
        pathToClaudeCodeExecutable: cli,
        ...(js ? { executable: js.file as 'node', executableArgs: js.args } : {}),
        permissionMode,
        allowDangerouslySkipPermissions: permissionMode === 'bypassPermissions' || undefined,
        canUseTool,
        hooks: turn.permission === 'full' ? undefined : { PreToolUse: [{ hooks: [gate] }] },
        abortController: abort,
        env,
        stderr: (d) => {
          stderr.push(d);
          if (stderr.length > 50) stderr.shift();
        },
      },
    });

    const steps = new Map<string, ChatStep>();
    const thinking = new Map<number, ChatStep>();
    const streamed = new Set<string>();
    let currentMsg = '';
    let wroteText = false;
    let lastChar = '';
    let model: string | undefined;
    let sessionId: string | undefined;
    const emitText = (t: string, newBlock: boolean) => {
      if (!t) return;
      if (newBlock && wroteText && lastChar !== '\n') t = '\n\n' + t;
      wroteText = true;
      lastChar = t.slice(-1);
      sink.text(t);
    };
    let blockStart = false;

    try {
      for await (const m of q as AsyncIterable<SDKMessage>) {
        if ('session_id' in m && m.session_id && m.session_id !== sessionId) {
          sessionId = m.session_id;
          sink.session(sessionId);
        }
        if (m.type === 'stream_event') {
          if (m.parent_tool_use_id) continue;
          const ev = m.event;
          if (ev.type === 'message_start') {
            currentMsg = ev.message.id;
            streamed.add(currentMsg);
          } else if (ev.type === 'content_block_start') {
            const b = ev.content_block;
            if (b.type === 'text') blockStart = true;
            else if (b.type === 'thinking' || b.type === 'redacted_thinking') {
              const s: ChatStep = { id: `think-${currentMsg}-${ev.index}`, kind: 'think', label: THINK_LABEL, at: Date.now() };
              thinking.set(ev.index, s);
              sink.step(s);
            }
          } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
            emitText(ev.delta.text, blockStart);
            blockStart = false;
          } else if (ev.type === 'content_block_stop') {
            const s = thinking.get(ev.index);
            if (s) {
              thinking.delete(ev.index);
              sink.stepUpdate({ ...s, ok: true, endedAt: Date.now() });
            }
          }
        } else if (m.type === 'assistant') {
          if (m.parent_tool_use_id) continue;
          model = m.message.model || model;
          for (const b of m.message.content) {
            if (b.type === 'text' && !streamed.has(m.message.id)) emitText(b.text, true);
            else if (b.type === 'tool_use' && !steps.has(b.id)) {
              const input = (b.input ?? {}) as Record<string, unknown>;
              const l = labelForTool(b.name, input, turn.cwd);
              const s: ChatStep = { id: b.id, kind: l.kind, label: l.label, detail: l.detail, at: Date.now() };
              steps.set(b.id, s);
              sink.step(s);
            }
          }
        } else if (m.type === 'user') {
          if (m.parent_tool_use_id) continue;
          const content = m.message.content;
          if (!Array.isArray(content)) continue;
          for (const b of content) {
            if (b.type !== 'tool_result') continue;
            const s = steps.get(b.tool_use_id);
            if (!s) continue;
            const out = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
            const done: ChatStep = { ...s, output: clipOutput(out), ok: !b.is_error, endedAt: Date.now() };
            steps.set(s.id, done);
            sink.stepUpdate(done);
          }
        } else if (m.type === 'result') {
          const u = m.usage;
          const total = typeof m.total_cost_usd === 'number' ? m.total_cost_usd : undefined;
          sink.usage({
            inputTokens: (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0),
            outputTokens: u?.output_tokens ?? 0,
            cacheReadTokens: u?.cache_read_input_tokens ?? 0,
            costUsd: total === undefined ? undefined : await this.turnCost(m.session_id, total).catch((err) => {
              // Bookkeeping only: never turns a successful turn into an error.
              console.error('[claude] cost bookkeeping failed:', err);
              return undefined;
            }),
            model: model ?? Object.keys(m.modelUsage ?? {})[0],
          });
          if (m.subtype === 'success' && !m.is_error) {
            if (!wroteText && m.result) emitText(m.result, true);
            return undefined;
          }
          if (m.subtype === 'success') return m.result || 'Claude Code meldet einen Fehler';
          return m.errors?.join('\n') || `Claude Code: ${m.subtype}`;
        }
      }
    } catch (err) {
      if (abort.signal.aborted) return undefined;
      const tail = stderr.join('').trim().split('\n').slice(-5).join('\n');
      return (err instanceof Error ? err.message : String(err)) + (tail ? `\n${tail}` : '');
    } finally {
      for (const s of steps.values()) if (!s.endedAt) sink.stepUpdate({ ...s, endedAt: Date.now(), ok: !abort.signal.aborted });
      for (const s of thinking.values()) sink.stepUpdate({ ...s, endedAt: Date.now() });
    }
    return abort.signal.aborted ? undefined : 'Claude Code hat ohne Ergebnis beendet';
  }

  private async question(input: Record<string, unknown>, sink: TurnSink): Promise<PermissionResult> {
    const raw = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : [];
    const questions: AgentQuestion[] = raw.map((q) => ({
      question: String(q.question ?? ''),
      header: typeof q.header === 'string' ? q.header : undefined,
      multiSelect: q.multiSelect === true,
      options: Array.isArray(q.options)
        ? (q.options as Record<string, unknown>[]).map((o) => ({ label: String(o.label ?? ''), description: typeof o.description === 'string' ? o.description : undefined }))
        : [],
    }));
    const a: AgentAnswer = await sink.ask({ kind: 'question', questions });
    if (a.kind !== 'question') return { behavior: 'deny', message: 'Der Nutzer hat die Frage nicht beantwortet.' };
    const answers: Record<string, string> = {};
    questions.forEach((q, i) => (answers[q.question] = (a.answers[i] ?? []).join(', ')));
    return { behavior: 'allow', updatedInput: { ...input, answers } };
  }

  /** Converts the cumulative session total into this turn's cost (undefined when the earlier total is unknown). */
  private async turnCost(sessionId: string, total: number): Promise<number | undefined> {
    let lost = false;
    const costs = await readJson<Record<string, number>>(this.costFile, {}, { onCorrupt: () => (lost = true) });
    if (lost) {
      // Without the earlier total the whole session total would count as this turn's cost.
      costs[sessionId] = total;
      await writeJson(this.costFile, costs).catch(() => {});
      return undefined;
    }
    const before = costs[sessionId] ?? 0;
    costs[sessionId] = total;
    await writeJson(this.costFile, costs).catch(() => {});
    return Math.max(0, Math.round((total - (total >= before ? before : 0)) * 1e6) / 1e6);
  }
}

/** Last paragraph of a permission request's `detail`: what "Immer" allows (the card shows it next to the button). */
export const ALWAYS_PREFIX = 'Immer erlauben gilt für: ';

function summaryFor(tool: string, input: Record<string, unknown>, label: string): string {
  // The whole command, never just its first member: what the user allows must be what they see.
  if (tool === 'Bash' || tool === 'PowerShell') return `Befehl ausführen: ${commandSummary(String(input.command ?? ''))}`;
  if (EDIT_TOOLS.has(tool)) return `Datei ${tool === 'Write' ? 'schreiben' : 'ändern'}: ${label.replace(/^(ändert|legt) (.*?)( an)?$/, '$2')}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function permissionDetail(tool: string, input: Record<string, unknown>): string | undefined {
  if (tool === 'Bash' || tool === 'PowerShell') return clipDetail(String(input.command ?? ''));
  if (tool === 'Write') return truncate(`${input.file_path}\n\n${String(input.content ?? '')}`, 1500);
  if (tool === 'Edit') return truncate(`${input.file_path}\n\n− ${String(input.old_string ?? '')}\n+ ${String(input.new_string ?? '')}`, 1500);
  return clipDetail(JSON.stringify(input));
}

/**
 * CLAUDE.md files of the working folder and the folders above it (up to the home folder, whose own file the CLI
 * loads as user setting), outermost first, together at most INSTRUCTIONS_MAX bytes.
 */
export async function projectInstructions(cwd: string): Promise<string> {
  const home = path.resolve(os.homedir());
  const dirs: string[] = [];
  for (let dir = path.resolve(cwd); dir !== home; ) {
    dirs.unshift(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const parts: string[] = [];
  let size = 0;
  for (const dir of dirs) {
    for (const name of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md']) {
      const file = path.join(dir, name);
      const st = await fs.stat(file).catch(() => null);
      if (!st?.isFile()) continue;
      const left = INSTRUCTIONS_MAX - size;
      if (left <= 0) break;
      const buf = await fs.readFile(file).catch(() => null);
      if (!buf) continue;
      const text = buf.subarray(0, left).toString('utf8');
      size += Buffer.byteLength(text);
      parts.push(`### ${file}\n${text.trim()}${buf.length > left ? '\n[… gekürzt]' : ''}`);
    }
  }
  if (!parts.length) return '';
  return `## Projekt-Anweisungen (CLAUDE.md des Arbeitsordners)\n${parts.join('\n\n')}`;
}
