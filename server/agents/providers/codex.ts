import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { ChatStep, EffortLevel, PermissionMode, ProviderInfo, TurnUsage } from '@shared/types';
import { clipDetail, clipOutput, labelForTool, THINK_LABEL } from '../labels';
import { findExecutable, launch, shimTarget } from './exec';
import { killTree } from '../../proc';
import type { Provider, TurnHandle, TurnInput, TurnSink } from './types';

export const CODEX_LOGIN_HINT = 'Codex ist nicht angemeldet: im Terminal `codex login` ausführen (ChatGPT-Konto oder API-Schlüssel).';
const NOT_FOUND_HINT = 'CLI `codex` nicht gefunden – installieren mit `npm i -g @openai/codex` und einmal `codex login`';
const READY_HINT = 'Codex fragt nicht nach: „Erst fragen“ arbeitet bei Codex nur lesend, „Dateien ändern“ in der Schreib-Sandbox des Arbeitsordners';
/** `info()` answers from the cache for this long; the providers route and every turn ask fresh. */
const INFO_TTL_MS = 30_000;
const STATUS_TIMEOUT_MS = 5000;

const MODELS = [
  { id: 'default', label: 'Standard' },
  // No "auto": the routing tiers name Claude models.
  { id: 'gpt-5-codex', label: 'GPT-5 Codex' },
  { id: 'gpt-5', label: 'GPT-5' },
];

/**
 * Sandbox flags per Tessera permission (checked against `codex exec --help`, CLI 0.172.0).
 * `codex exec` never asks: requests to leave the sandbox are refused. `--approve-for-me` would hand those
 * requests to an automatic reviewer instead of the user, so Tessera does not use it.
 */
export function codexPermissionArgs(permission: PermissionMode): string[] {
  switch (permission) {
    case 'full':
      return ['--dangerously-bypass-approvals-and-sandbox'];
    case 'edits':
      return ['--sandbox', 'workspace-write'];
    default:
      // readonly, and ask: nothing can be asked, so nothing is changed without the user.
      return ['--sandbox', 'read-only'];
  }
}

/** The command line for one turn (options of `exec` before `resume`; the prompt behind `--`). */
export function codexArgs(turn: Pick<TurnInput, 'cwd' | 'prompt' | 'sessionId' | 'model' | 'effort' | 'permission' | 'addDirs' | 'attachments'>): string[] {
  const args = ['exec', '--json', '--skip-git-repo-check', '-C', turn.cwd];
  if (turn.model) args.push('-m', turn.model);
  // "xhigh" exists in 0.172.0 but not for every model; "max" stays "high".
  if (turn.effort) args.push('-c', `model_reasoning_effort="${turn.effort === 'max' ? 'high' : turn.effort}"`);
  args.push(...codexPermissionArgs(turn.permission));
  for (const d of turn.addDirs ?? []) args.push('--add-dir', d);
  // `--image=<path>` binds the value (a bare `-i` takes several values); `--` ends the options, so a prompt
  // or session id starting with "-" is never read as one. `resume` has its own `--image`.
  const images = (turn.attachments ?? []).filter((a) => a.kind === 'image' && path.isAbsolute(a.path)).map((a) => `--image=${a.path}`);
  if (turn.sessionId) args.push('resume', ...images, '--', turn.sessionId, turn.prompt);
  else args.push(...images, '--', turn.prompt);
  return args;
}

/** "Reconnecting... 2/5 (…)" and the fallback from WebSockets to HTTPS: the CLI retries by itself. */
const isTransient = (msg: string) => /^reconnecting\.\.\.|^falling back from websockets/i.test(msg.trim());

/** A final error of the CLI in words the user can act on. */
export function codexErrorText(msg: string): string {
  const m = msg.trim();
  if (/\b401\b|unauthori[sz]ed|not logged in|missing bearer/i.test(m)) return CODEX_LOGIN_HINT;
  if (/no rollout found for thread id/i.test(m)) return 'Codex kennt das frühere Gespräch dieses Chats nicht mehr. Beginne mit /clear ein neues.';
  if (/\b429\b|rate.?limit|usage limit/i.test(m)) return `Codex: Nutzungsgrenze erreicht – später noch einmal versuchen. (${m.split('\n')[0].slice(0, 200)})`;
  return `Codex: ${m.split('\n')[0].replace(/,\s*(cf-ray|request id):.*$/i, '').slice(0, 300)}`;
}

/** Program, arguments and environment to start the CLI (a `.js` target of a Windows shim runs with node). */
const command = (cli: string, args: string[]) => launch(cli, args);

/** Login state as `codex login status` reports it (exit 0 = logged in). */
function loginStatus(cli: string): Promise<'ready' | 'logged-out' | 'unknown'> {
  return new Promise((resolve) => {
    const l = command(cli, ['login', 'status']);
    execFile(l.file, l.args, { timeout: STATUS_TIMEOUT_MS, env: { ...process.env, ...l.env } }, (err, stdout, stderr) => {
      if (!err) return resolve('ready');
      if (/not logged in/i.test(`${stdout}\n${stderr}`)) return resolve('logged-out');
      resolve('unknown');
    });
  });
}

/**
 * OpenAI Codex CLI via `codex exec --json` (JSONL events), follow-ups via `codex exec resume <id>`.
 * Checked against CLI 0.172.0 without a login: thread.started, turn.started, error ("Reconnecting… n/5"),
 * item.completed with an item of type error, turn.failed (fixture tests/fixtures/codex-401.*).
 * The items of a successful turn (agent_message, reasoning, command_execution, file_change, mcp_tool_call,
 * web_search, todo_list) and turn.completed.usage are written after the documentation and NOT checked against
 * a real run; unknown event and item types are logged once per turn and otherwise ignored.
 */
export class CodexProvider implements Provider {
  readonly id = 'codex';
  readonly systemPrompt = false;
  private cached?: { at: number; info: Promise<ProviderInfo> };

  private cli(): string | undefined {
    const own = process.env.TESSERA_CODEX_PATH;
    if (own) return existsSync(own) ? own : undefined;
    // Windows: npm's `codex.cmd` cannot be started without a shell; start the program it names.
    const found = findExecutable('codex');
    return found && shimTarget(found);
  }

  info(opts: { fresh?: boolean } = {}): Promise<ProviderInfo> {
    if (!opts.fresh && this.cached && Date.now() - this.cached.at < INFO_TTL_MS) return this.cached.info;
    const info = this.check();
    this.cached = { at: Date.now(), info };
    return info;
  }

  private async check(): Promise<ProviderInfo> {
    // `max` becomes `high` (codexArgs); `xhigh` is not offered, not every model has it.
    const base = { id: 'codex', name: 'Codex', models: MODELS, efforts: ['low', 'medium', 'high'] as EffortLevel[] };
    const cli = this.cli();
    if (!cli) return { ...base, available: false, hint: NOT_FOUND_HINT };
    const status = await loginStatus(cli);
    if (status === 'logged-out') return { ...base, available: false, hint: CODEX_LOGIN_HINT };
    return { ...base, available: true, hint: status === 'unknown' ? `Anmeldung nicht prüfbar (\`codex login status\` schlug fehl). ${READY_HINT}` : READY_HINT };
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

    // stdin closed: with an open pipe the CLI waits ("Reading additional input from stdin...").
    const l = command(cli, codexArgs(turn));
    const child = spawn(l.file, l.args, { cwd: turn.cwd, env: { ...process.env, ...l.env, ...turn.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const stderr: string[] = [];
    child.stderr.on('data', (d) => {
      stderr.push(String(d));
      if (stderr.length > 40) stderr.shift();
    });
    const steps = new Map<string, ChatStep>();
    const unknown = new Set<string>();
    let wrote = false;
    let failure: string | undefined;

    const note = (what: string) => {
      if (unknown.has(what)) return;
      unknown.add(what);
      console.warn(`[codex] unbekanntes Ereignis ${what} – ignoriert (${turn.chatPath})`);
    };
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

    // Item shapes after the documentation (not seen in a real successful run here).
    const onItem = (phase: string, item: Record<string, any>) => {
      const id = String(item.id ?? Math.random());
      const done = phase === 'item.completed';
      switch (item.type) {
        case 'agent_message':
          if (done && item.text) {
            sink.text((wrote ? '\n\n' : '') + String(item.text));
            wrote = true;
          }
          break;
        case 'reasoning':
          open(id, { kind: 'think', label: THINK_LABEL });
          if (done) close(id, { ok: true });
          break;
        case 'command_execution': {
          const l = labelForTool('Bash', { command: String(item.command ?? '') });
          open(id, { kind: l.kind, label: l.label, detail: l.detail });
          if (done) close(id, { output: clipOutput(String(item.aggregated_output ?? '')), ok: item.exit_code === 0 || (item.exit_code == null && item.status === 'completed') });
          break;
        }
        case 'file_change': {
          const changes: { path: string; kind: string }[] = Array.isArray(item.changes) ? item.changes : [];
          const c = changes[0];
          const name = c ? path.basename(String(c.path)) : 'Dateien';
          const more = changes.length > 1 ? ` (+${changes.length - 1})` : '';
          const kind = c?.kind === 'add' ? 'create' : 'edit';
          const label = c?.kind === 'add' ? `legt ${name}${more} an` : c?.kind === 'delete' ? `löscht ${name}${more}` : `ändert ${name}${more}`;
          open(id, { kind, label, detail: clipDetail(changes.map((x) => `${x.kind} ${x.path}`).join('\n')) });
          if (done) close(id, { ok: item.status !== 'failed' });
          break;
        }
        case 'web_search': {
          const l = labelForTool('WebSearch', { query: String(item.query ?? '') });
          open(id, l);
          if (done) close(id, { ok: true });
          break;
        }
        case 'mcp_tool_call': {
          const l = labelForTool(`mcp__${item.server}__${item.tool}`, item.arguments ?? {});
          open(id, l);
          if (done) close(id, { ok: item.status !== 'failed', output: item.result ? clipOutput(JSON.stringify(item.result)) : undefined });
          break;
        }
        case 'todo_list':
          open(id, { kind: 'think', label: 'plant die nächsten Schritte' });
          if (done) close(id, { ok: true });
          break;
        case 'error':
          // Seen for real: "Falling back from WebSockets to HTTPS transport. …" – the CLI goes on by itself.
          if (!isTransient(String(item.message ?? ''))) failure = String(item.message ?? 'Fehler');
          break;
        default:
          note(`item ${String(item.type)}`);
      }
    };

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let ev: Record<string, any>;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (!ev || typeof ev !== 'object') return;
      try {
        switch (ev.type) {
          case 'thread.started':
            if (ev.thread_id) sink.session(String(ev.thread_id));
            break;
          case 'turn.started':
            break;
          case 'item.started':
          case 'item.updated':
          case 'item.completed':
            if (ev.item && typeof ev.item === 'object') onItem(ev.type, ev.item);
            break;
          case 'turn.completed': {
            // A transient error earlier in the turn (e.g. a retried request) does not fail a completed turn.
            failure = undefined;
            const u = ev.usage ?? {};
            const usage: TurnUsage = { inputTokens: Number(u.input_tokens) || 0, outputTokens: Number(u.output_tokens) || 0, cacheReadTokens: Number(u.cached_input_tokens) || 0, model: turn.model };
            sink.usage(usage);
            break;
          }
          case 'turn.failed':
            failure = String(ev.error?.message ?? 'Zug fehlgeschlagen');
            break;
          case 'error':
            if (!isTransient(String(ev.message ?? ''))) failure = String(ev.message ?? 'Fehler');
            break;
          default:
            note(String(ev.type));
        }
      } catch (err) {
        console.warn('[codex] Ereignis nicht lesbar:', err);
      }
    });

    child.on('error', (err) => finish(err.message));
    child.on('close', (code) => {
      for (const s of steps.values()) if (!s.endedAt) close(s.id, { ok: !stopped && code === 0 });
      if (failure) return finish(codexErrorText(failure));
      if (code === 0) return finish();
      const tail = stderr
        .join('')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/^Reading (additional input|prompt) from stdin/i.test(l));
      const last = tail.find((l) => /^Error:/i.test(l));
      finish(last ? codexErrorText(last.replace(/^Error:\s*/i, '')) : `codex beendet mit Code ${code}\n${tail.slice(-5).join('\n')}`);
    });

    return {
      stop() {
        stopped = true;
        killTree(child);
        setTimeout(() => child.exitCode === null && killTree(child, 'SIGKILL'), 3000).unref();
      },
    };
  }
}
