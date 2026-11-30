import path from 'node:path';
import type { AgentAnswer, AgentQuestion, ChatStep, ProviderInfo } from '@shared/types';
import { readJson, writeJson } from '../../vault/fsutil';
import { clipDetail, clipOutput, labelForTool, THINK_LABEL, truncate } from '../labels';
import { commandDecision } from '../permissions';
import { findExecutable } from './exec';
import type { Provider, TurnHandle, TurnInput, TurnSink } from './types';

type Sdk = typeof import('@anthropic-ai/claude-agent-sdk');
type PermissionResult = import('@anthropic-ai/claude-agent-sdk').PermissionResult;
type PermissionUpdate = import('@anthropic-ai/claude-agent-sdk').PermissionUpdate;
type HookCallback = import('@anthropic-ai/claude-agent-sdk').HookCallback;
type SDKMessage = import('@anthropic-ai/claude-agent-sdk').SDKMessage;

/** Tools that only look. In `readonly` everything else is denied without asking. */
const READ_TOOLS = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'TodoWrite', 'Task', 'Agent',
  'ToolSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'ExitPlanMode', 'EnterPlanMode',
]);
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const READONLY_DENIAL = 'Dieser Chat darf nur lesen. Erkläre stattdessen, was du ändern würdest.';

const MODELS = [
  { id: 'default', label: 'Standard' },
  { id: 'auto', label: 'Auto (je Nachricht)' },
  { id: 'fable', label: 'Fable' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku' },
];

const isInside = (dir: string, p: string) => {
  const rel = path.relative(dir, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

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

  constructor(opts: { stateDir: string }) {
    // total_cost_usd is cumulative per session (also across resumes); we keep the last total per session.
    this.costFile = path.join(opts.stateDir, 'claude-session-costs.json');
  }

  private cli(): string | undefined {
    return process.env.TESSERA_CLAUDE_PATH || findExecutable('claude');
  }

  async info(): Promise<ProviderInfo> {
    const cli = this.cli();
    return {
      id: 'claude',
      name: 'Claude Code',
      available: !!cli,
      hint: cli ? undefined : 'CLI `claude` nicht gefunden – installieren mit `npm i -g @anthropic-ai/claude-code` und einmal `claude` zum Anmelden starten',
      models: MODELS,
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
    const roots = [turn.cwd, ...(turn.addDirs ?? [])];
    const stderr: string[] = [];
    const env: Record<string, string | undefined> = { ...process.env, ...turn.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'tessera' };
    // Claude Code refuses --dangerously-skip-permissions as root unless it is told it runs in a sandbox.
    if (turn.permission === 'full' && process.getuid?.() === 0) env.IS_SANDBOX = '1';

    const canUseTool = async (
      name: string,
      input: Record<string, unknown>,
      opts: { signal: AbortSignal; suggestions?: PermissionUpdate[] },
    ): Promise<PermissionResult> => {
      if (name === 'AskUserQuestion') return this.question(input, sink);
      const shell = SHELL_TOOLS.has(name) ? commandDecision(turn.permission, String(input.command ?? '')) : undefined;
      if (shell === 'deny' || (turn.permission === 'readonly' && !shell && !READ_TOOLS.has(name))) return { behavior: 'deny', message: READONLY_DENIAL };
      if (turn.permission === 'full' || shell === 'allow' || READ_TOOLS.has(name)) return { behavior: 'allow', updatedInput: input };
      if (turn.permission === 'edits' && EDIT_TOOLS.has(name)) {
        const file = String(input.file_path ?? input.notebook_path ?? '');
        if (file && roots.some((r) => isInside(r, path.resolve(turn.cwd, file)))) return { behavior: 'allow', updatedInput: input };
      }
      const l = labelForTool(name, input, turn.cwd);
      const answer = await sink.ask({ kind: 'permission', tool: name, summary: summaryFor(name, l.label), detail: permissionDetail(name, input) });
      if (opts.signal.aborted) return { behavior: 'deny', message: 'Abgebrochen', interrupt: true };
      if (answer.kind !== 'permission' || answer.decision === 'deny') {
        return { behavior: 'deny', message: answer.kind === 'permission' && answer.note ? `Abgelehnt: ${answer.note}` : 'Vom Nutzer abgelehnt' };
      }
      return answer.decision === 'always' && opts.suggestions?.length
        ? { behavior: 'allow', updatedInput: input, updatedPermissions: opts.suggestions }
        : { behavior: 'allow', updatedInput: input };
    };

    // `edits` runs in `default` too: acceptEdits would let the CLI run file commands (`printf > x`, mkdir, mv …)
    // without asking us; in `default` those reach canUseTool, which allows edits inside the working dirs itself.
    const permissionMode = turn.permission === 'full' ? 'bypassPermissions' : 'default';
    // readonly: the hook runs before the CLI's own shortcuts (allow rules, commands it deems harmless),
    // so nothing outside the read tools and the read-only command list gets through.
    const readonlyGate: HookCallback = async (hookInput) => {
      if (hookInput.hook_event_name !== 'PreToolUse') return {};
      const name = hookInput.tool_name;
      const input = (hookInput.tool_input ?? {}) as Record<string, unknown>;
      if (name === 'AskUserQuestion' || READ_TOOLS.has(name)) return {};
      if (SHELL_TOOLS.has(name) && commandDecision('readonly', String(input.command ?? '')) === 'allow') return {};
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: READONLY_DENIAL } };
    };
    const q = sdk.query({
      prompt: turn.prompt,
      options: {
        cwd: turn.cwd,
        resume: turn.sessionId,
        model: turn.model,
        effort: turn.effort,
        additionalDirectories: turn.addDirs?.length ? turn.addDirs : undefined,
        systemPrompt: { type: 'preset', preset: 'claude_code', append: turn.systemAppend || undefined },
        includePartialMessages: true,
        pathToClaudeCodeExecutable: cli,
        permissionMode,
        allowDangerouslySkipPermissions: permissionMode === 'bypassPermissions' || undefined,
        canUseTool,
        hooks: turn.permission === 'readonly' ? { PreToolUse: [{ hooks: [readonlyGate] }] } : undefined,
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
            costUsd: total === undefined ? undefined : await this.turnCost(m.session_id, total),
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

  /** Converts the cumulative session total into this turn's cost. */
  private async turnCost(sessionId: string, total: number): Promise<number> {
    const costs = await readJson<Record<string, number>>(this.costFile, {});
    const before = costs[sessionId] ?? 0;
    costs[sessionId] = total;
    await writeJson(this.costFile, costs).catch(() => {});
    return Math.max(0, Math.round((total - (total >= before ? before : 0)) * 1e6) / 1e6);
  }
}

function summaryFor(tool: string, label: string): string {
  if (tool === 'Bash' || tool === 'PowerShell') return `Befehl ausführen: ${label.replace(/^führt (.*) aus$/, '$1')}`;
  if (EDIT_TOOLS.has(tool)) return `Datei ${tool === 'Write' ? 'schreiben' : 'ändern'}: ${label.replace(/^(ändert|legt) (.*?)( an)?$/, '$2')}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function permissionDetail(tool: string, input: Record<string, unknown>): string | undefined {
  if (tool === 'Bash' || tool === 'PowerShell') return clipDetail(String(input.command ?? ''));
  if (tool === 'Write') return truncate(`${input.file_path}\n\n${String(input.content ?? '')}`, 1500);
  if (tool === 'Edit') return truncate(`${input.file_path}\n\n− ${String(input.old_string ?? '')}\n+ ${String(input.new_string ?? '')}`, 1500);
  return clipDetail(JSON.stringify(input));
}
