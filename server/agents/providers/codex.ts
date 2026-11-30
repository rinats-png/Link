import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import type { ChatStep, ProviderInfo } from '@shared/types';
import { clipDetail, clipOutput, labelForTool, THINK_LABEL } from '../labels';
import { findExecutable } from './exec';
import type { Provider, TurnHandle, TurnInput, TurnSink } from './types';

/**
 * OpenAI Codex CLI via `codex exec --json` (JSONL events), follow-ups via `codex exec resume <id>`.
 * UNTESTED here: the CLI is not installed in the build container; written against the documented event shapes
 * (thread.started, item.started/updated/completed, turn.completed/failed, error).
 * `codex exec` cannot ask interactively, so `ask`/`edits` map to the workspace-write sandbox.
 */
export class CodexProvider implements Provider {
  readonly id = 'codex';
  readonly systemPrompt = false;

  private cli(): string | undefined {
    return process.env.TESSERA_CODEX_PATH || findExecutable('codex');
  }

  async info(): Promise<ProviderInfo> {
    const cli = this.cli();
    return {
      id: 'codex',
      name: 'Codex',
      available: !!cli,
      hint: cli
        ? 'Codex fragt nicht nach: „Fragen“ und „Dateien ändern“ arbeiten in der Schreib-Sandbox des Arbeitsordners'
        : 'CLI `codex` nicht gefunden – installieren mit `npm i -g @openai/codex` und einmal `codex login`',
      models: [
        { id: 'default', label: 'Standard' },
        { id: 'auto', label: 'Auto (je Nachricht)' },
        { id: 'gpt-5-codex', label: 'GPT-5 Codex' },
        { id: 'gpt-5', label: 'GPT-5' },
      ],
    };
  }

  run(turn: TurnInput, sink: TurnSink): TurnHandle {
    const cli = this.cli();
    let finished = false;
    let stopped = false;
    const finish = (err?: string) => {
      if (finished) return;
      finished = true;
      err === undefined || stopped ? sink.done() : sink.error(err);
    };
    if (!cli) {
      queueMicrotask(() => finish('Codex CLI nicht gefunden'));
      return { stop() {} };
    }

    const args = ['exec', '--json', '--skip-git-repo-check'];
    if (turn.model) args.push('-m', turn.model);
    if (turn.effort) args.push('-c', `model_reasoning_effort=${turn.effort === 'max' ? 'high' : turn.effort}`);
    if (turn.permission === 'full') args.push('--dangerously-bypass-approvals-and-sandbox');
    else args.push('--sandbox', turn.permission === 'readonly' ? 'read-only' : 'workspace-write');
    for (const d of turn.addDirs ?? []) args.push('--add-dir', d);
    // `--image=<path>` binds the value (a bare `-i` takes several values); `--` ends the options, so a prompt
    // or session id starting with "-" is never read as one.
    for (const a of turn.attachments ?? []) if (a.kind === 'image' && path.isAbsolute(a.path)) args.push(`--image=${a.path}`);
    if (turn.sessionId) args.push('resume', '--', turn.sessionId, turn.prompt);
    else args.push('--', turn.prompt);

    const child = spawn(cli, args, { cwd: turn.cwd, env: { ...process.env, ...turn.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const stderr: string[] = [];
    child.stderr.on('data', (d) => {
      stderr.push(String(d));
      if (stderr.length > 40) stderr.shift();
    });
    const steps = new Map<string, ChatStep>();
    let wrote = false;
    let failure: string | undefined;

    const open = (id: string, s: Omit<ChatStep, 'id' | 'at'>) => {
      if (steps.has(id)) return steps.get(id)!;
      const step: ChatStep = { id, at: Date.now(), ...s };
      steps.set(id, step);
      sink.step(step);
      return step;
    };
    const close = (id: string, patch: Partial<ChatStep>) => {
      const s = steps.get(id);
      if (!s) return;
      const next = { ...s, ...patch, endedAt: Date.now() };
      steps.set(id, next);
      sink.stepUpdate(next);
    };

    const onItem = (phase: string, item: Record<string, any>) => {
      const id = String(item.id ?? Math.random());
      switch (item.type) {
        case 'agent_message':
          if (phase === 'item.completed' && item.text) {
            sink.text((wrote ? '\n\n' : '') + String(item.text));
            wrote = true;
          }
          break;
        case 'reasoning':
          open(id, { kind: 'think', label: THINK_LABEL });
          if (phase === 'item.completed') close(id, { ok: true });
          break;
        case 'command_execution': {
          const l = labelForTool('Bash', { command: String(item.command ?? '') });
          open(id, { kind: l.kind, label: l.label, detail: l.detail });
          if (phase === 'item.completed') close(id, { output: clipOutput(String(item.aggregated_output ?? '')), ok: item.exit_code === 0 || item.status === 'completed' });
          break;
        }
        case 'file_change': {
          const changes: { path: string; kind: string }[] = Array.isArray(item.changes) ? item.changes : [];
          const c = changes[0];
          const name = c ? path.basename(c.path) : 'Dateien';
          const more = changes.length > 1 ? ` (+${changes.length - 1})` : '';
          const kind = c?.kind === 'add' ? 'create' : 'edit';
          const label = c?.kind === 'add' ? `legt ${name}${more} an` : c?.kind === 'delete' ? `löscht ${name}${more}` : `ändert ${name}${more}`;
          open(id, { kind, label, detail: clipDetail(changes.map((x) => `${x.kind} ${x.path}`).join('\n')) });
          if (phase === 'item.completed') close(id, { ok: item.status !== 'failed' });
          break;
        }
        case 'web_search': {
          const l = labelForTool('WebSearch', { query: String(item.query ?? '') });
          open(id, l);
          if (phase === 'item.completed') close(id, { ok: true });
          break;
        }
        case 'mcp_tool_call': {
          const l = labelForTool(`mcp__${item.server}__${item.tool}`, item.arguments ?? {});
          open(id, l);
          if (phase === 'item.completed') close(id, { ok: item.status !== 'failed', output: item.result ? clipOutput(JSON.stringify(item.result)) : undefined });
          break;
        }
        case 'todo_list':
          open(id, { kind: 'think', label: 'plant die nächsten Schritte' });
          if (phase === 'item.completed') close(id, { ok: true });
          break;
        case 'error':
          failure = String(item.message ?? 'Fehler');
          break;
      }
    };

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let ev: Record<string, any>;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      switch (ev.type) {
        case 'thread.started':
          if (ev.thread_id) sink.session(String(ev.thread_id));
          break;
        case 'item.started':
        case 'item.updated':
        case 'item.completed':
          if (ev.item) onItem(ev.type, ev.item);
          break;
        case 'turn.completed': {
          // A transient error earlier in the turn (e.g. a retried request) does not fail a completed turn.
          failure = undefined;
          const u = ev.usage ?? {};
          sink.usage({ inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, cacheReadTokens: u.cached_input_tokens ?? 0, model: turn.model });
          break;
        }
        case 'turn.failed':
          failure = ev.error?.message ?? 'Codex: Zug fehlgeschlagen';
          break;
        case 'error':
          failure = ev.message ?? 'Codex-Fehler';
          break;
      }
    });

    child.on('error', (err) => finish(err.message));
    child.on('close', (code) => {
      for (const s of steps.values()) if (!s.endedAt) close(s.id, { ok: !stopped && code === 0 });
      if (failure) return finish(failure);
      if (code === 0) return finish();
      finish(`codex beendet mit Code ${code}\n${stderr.join('').trim().split('\n').slice(-5).join('\n')}`);
    });

    return {
      stop() {
        stopped = true;
        child.kill('SIGTERM');
        setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 3000).unref();
      },
    };
  }
}
