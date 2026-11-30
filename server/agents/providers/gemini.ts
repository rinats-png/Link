import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatStep, PermissionMode, ProviderInfo, ProviderModel } from '@shared/types';
import { clipOutput, labelForTool, type StepLabel } from '../labels';
import { findExecutable, launch, readJsonLines, shimTarget, USUAL_BIN_DIRS } from './exec';
import { killTree } from '../../proc';
import type { Provider, TurnHandle, TurnInput, TurnSink } from './types';

export const GEMINI_LOGIN_HINT = 'Gemini ist nicht angemeldet: im Terminal `gemini` starten und dort anmelden (Google-Konto), oder die Variable `GEMINI_API_KEY` setzen.';
const NOT_FOUND_HINT = 'CLI `gemini` nicht gefunden – installieren mit `npm i -g @google/gemini-cli`';
const READY_HINT = 'Gemini fragt nicht nach: „Erst fragen“ arbeitet bei Gemini nur lesend, „Dateien ändern“ ändert Dateien in den Arbeitsordnern, führt aber keine Befehle aus';
const LOST_SESSION = 'Gemini kennt das frühere Gespräch dieses Chats nicht mehr. Beginne mit /clear ein neues.';
/** `info()` answers from the cache for this long; the providers route and every turn ask fresh. */
const INFO_TTL_MS = 30_000;
const MODELS_TIMEOUT_MS = 15_000;

const STANDARD: ProviderModel = { id: 'default', label: 'Standard' };

/**
 * Approval mode per permission (checked against `gemini --help` and the policy files of CLI 0.71.1).
 * Headless, the CLI cannot ask: what would need a confirmation is refused. `plan` allows reading tools only (its
 * own plan notes go to `~/.gemini/tmp/…/plans`), `auto_edit` allows write_file/replace inside the working folders
 * and still refuses shell commands, `yolo` allows every tool. The CLI has no sandbox without Docker/Podman.
 */
export function geminiApprovalMode(permission: PermissionMode): 'plan' | 'auto_edit' | 'yolo' {
  // readonly, and ask: nothing can be asked, so nothing is changed without the user.
  return permission === 'full' ? 'yolo' : permission === 'edits' ? 'auto_edit' : 'plan';
}

/**
 * The command line for one turn. `--skip-trust`: in a folder the CLI does not trust it silently falls back to the
 * approval mode `default`. `--prompt=<text>` binds the value, so a prompt starting with "-" is never read as an option.
 */
export function geminiArgs(turn: Pick<TurnInput, 'prompt' | 'sessionId' | 'model' | 'permission' | 'addDirs'>): string[] {
  const args = ['-o', 'stream-json', '--skip-trust', '--approval-mode', geminiApprovalMode(turn.permission)];
  if (turn.model) args.push('-m', turn.model);
  for (const d of turn.addDirs ?? []) args.push('--include-directories', d);
  if (turn.sessionId) args.push('-r', turn.sessionId);
  args.push(`--prompt=${turn.prompt}`);
  return args;
}

/** A final error of the CLI in words the user can act on (`code`: its exit code, 41 = no login). */
export function geminiErrorText(msg: string, code?: number | null): string {
  const m = msg.trim();
  if (code === 41 || /set an Auth method|GEMINI_API_KEY|API key not valid|UNAUTHENTICATED|\b401\b/i.test(m)) return GEMINI_LOGIN_HINT;
  if (/No previous sessions found|Invalid session identifier|Error resuming session/i.test(m)) return LOST_SESSION;
  if (/\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(m)) return `Gemini: Nutzungsgrenze erreicht – später noch einmal versuchen. (${m.split('\n')[0].slice(0, 200)})`;
  return `Gemini: ${m.split('\n')[0].slice(0, 300)}`;
}

/**
 * Whether the CLI would start a headless run without asking for a login — the rule of the CLI itself: an auth
 * variable (also from its own `.env`) or an auth method chosen in `~/.gemini/settings.json`. Nothing is sent anywhere.
 */
function signedIn(): boolean {
  const names = ['GEMINI_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_GENAI_USE_GCA'];
  if (names.some((n) => process.env[n])) return true;
  const read = (file: string) => {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  };
  const dir = path.join(process.env.GEMINI_CLI_HOME || os.homedir(), '.gemini');
  if (/"selectedType"\s*:\s*"[^"]+"/.test(read(path.join(dir, 'settings.json')))) return true;
  const assigned = new RegExp(`^\\s*(?:export\\s+)?(?:${names.join('|')})\\s*=\\s*\\S`, 'm');
  return [path.join(dir, '.env'), path.join(os.homedir(), '.env')].some((f) => assigned.test(read(f)));
}

/** The models the CLI lists (`--list-models` needs no login), or undefined when that fails. */
function listModels(cli: string): Promise<ProviderModel[] | undefined> {
  return new Promise((resolve) => {
    const l = launch(cli, ['--list-models', '-o', 'json']);
    const child = execFile(l.file, l.args, { timeout: MODELS_TIMEOUT_MS, env: { ...process.env, ...l.env } }, (_err, stdout) => {
      try {
        const list = (JSON.parse(stdout) as { id?: unknown; displayName?: unknown }[])
          // The CLI's "auto" is its default; a model called "auto" would start this app's own routing.
          .filter((m) => typeof m.id === 'string' && m.id && m.id !== 'auto')
          .map((m) => ({ id: String(m.id), label: String(m.displayName || m.id) }));
        resolve(list.length ? [STANDARD, ...list] : undefined);
      } catch {
        resolve(undefined);
      }
    });
    // Without a terminal the CLI reads stdin first.
    child.stdin?.end();
  });
}

/** Gemini's tool names on the labels of `labelForTool` (names from the CLI's tool definitions). */
function labelFor(name: string, p: Record<string, unknown>, cwd: string): StepLabel {
  switch (name) {
    case 'read_file':
      return labelForTool('Read', p);
    case 'write_file':
      return labelForTool('Write', p, cwd);
    case 'replace':
      return labelForTool('Edit', p);
    case 'run_shell_command':
      return labelForTool('Bash', p);
    case 'glob':
      return labelForTool('Glob', p);
    case 'grep_search':
    case 'search_file_content':
      return labelForTool('Grep', { pattern: p.pattern, path: p.dir_path ?? p.path });
    case 'list_directory':
      return labelForTool('LS', { path: p.dir_path ?? p.path });
    case 'google_web_search':
      return labelForTool('WebSearch', p);
    case 'web_fetch': {
      const url = /https?:\/\/\S+/.exec(String(p.prompt ?? ''))?.[0];
      return url ? labelForTool('WebFetch', { url }) : labelForTool(name, p);
    }
    case 'write_todos':
      return labelForTool('TodoWrite');
    default:
      return labelForTool(name, p);
  }
}

/**
 * Google Gemini CLI via `gemini -o stream-json` (JSONL events), follow-ups via `-r <session>`.
 * Checked against CLI 0.71.1 without a login: exit 41 with one line on stderr and nothing on stdout, the error of
 * an unknown session, `--list-models` (fixtures tests/fixtures/gemini-*). The events of a run that reaches the model
 * (init, message, tool_use, tool_result, error, result) are written after the CLI's source and NOT checked against a
 * real run; unknown event types are logged once per turn and otherwise ignored.
 */
export class GeminiProvider implements Provider {
  readonly id = 'gemini';
  readonly systemPrompt = false;
  private cached?: { at: number; info: Promise<ProviderInfo> };
  private models?: { cli: string; list: ProviderModel[] };

  private cli(): string | undefined {
    const own = process.env.TESSERA_GEMINI_PATH;
    if (own) return fs.existsSync(own) ? own : undefined;
    const found = findExecutable('gemini', USUAL_BIN_DIRS);
    if (!found) return undefined;
    // npm links `gemini` to a .js file whose shebang needs `node` on PATH; launch() runs a .js with this runtime.
    try {
      return shimTarget(fs.realpathSync(found));
    } catch {
      return shimTarget(found);
    }
  }

  info(opts: { fresh?: boolean } = {}): Promise<ProviderInfo> {
    if (!opts.fresh && this.cached && Date.now() - this.cached.at < INFO_TTL_MS) return this.cached.info;
    const info = this.check();
    this.cached = { at: Date.now(), info };
    return info;
  }

  private async check(): Promise<ProviderInfo> {
    // No `efforts`: the CLI has no switch for it.
    const base = { id: 'gemini', name: 'Gemini', models: [STANDARD] };
    const cli = this.cli();
    if (!cli) return { ...base, available: false, hint: NOT_FOUND_HINT };
    // The list belongs to the installed CLI, not to the account: asked once (the CLI takes over a second to start).
    if (this.models?.cli !== cli) {
      const list = await listModels(cli);
      if (list) this.models = { cli, list };
    }
    const models = this.models?.cli === cli ? this.models.list : base.models;
    if (!signedIn()) return { ...base, models, available: false, hint: GEMINI_LOGIN_HINT };
    return { ...base, models, available: true, hint: READY_HINT };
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
      queueMicrotask(() => finish('Gemini CLI nicht gefunden'));
      return { stop() {} };
    }

    // stdin closed: without a terminal the CLI reads stdin and puts it before the prompt.
    const l = launch(cli, geminiArgs(turn));
    const child = spawn(l.file, l.args, { cwd: turn.cwd, env: { ...process.env, ...l.env, ...turn.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const stderr: string[] = [];
    child.stderr.on('data', (d) => {
      stderr.push(String(d));
      if (stderr.length > 40) stderr.shift();
    });
    const steps = new Map<string, ChatStep>();
    const unknown = new Set<string>();
    let wrote = false;
    let gap = false;
    let model: string | undefined;
    let warning: string | undefined;
    let failure: string | undefined;

    const open = (id: string, s: Omit<ChatStep, 'id' | 'at'>) => {
      if (steps.has(id)) return;
      const step: ChatStep = { id, at: Date.now(), ...s };
      steps.set(id, step);
      sink.step(step);
    };
    const close = (id: string, patch: Partial<ChatStep>) => {
      const s = steps.get(id);
      if (!s) return;
      const next = { ...s, ...patch, endedAt: Date.now() };
      steps.set(id, next);
      sink.stepUpdate(next);
    };

    readJsonLines(child.stdout, 'gemini', (ev) => {
      switch (ev.type) {
        case 'init':
          if (ev.session_id) sink.session(String(ev.session_id));
          if (ev.model) model = String(ev.model);
          break;
        case 'message':
          // The user's own message is echoed; the answer comes in pieces (`delta`).
          if (ev.role !== 'assistant' || !ev.content) break;
          sink.text((wrote && gap ? '\n\n' : '') + String(ev.content));
          wrote = true;
          gap = false;
          break;
        case 'tool_use':
          gap = true;
          open(String(ev.tool_id), labelFor(String(ev.tool_name), ev.parameters && typeof ev.parameters === 'object' ? ev.parameters : {}, turn.cwd));
          break;
        case 'tool_result':
          close(String(ev.tool_id), { ok: ev.status === 'success', output: clipOutput(String(ev.output ?? ev.error?.message ?? '')) || undefined });
          break;
        case 'error':
          // A note of the CLI ("Loop detected …", a blocked call): it goes on or ends with a `result` that says so.
          warning = String(ev.message ?? '');
          break;
        case 'result': {
          failure = ev.status === 'error' ? String(ev.error?.message || warning || 'Zug fehlgeschlagen') : undefined;
          const s = ev.stats;
          if (!s || typeof s !== 'object') break;
          const cached = Number(s.cached) || 0;
          const used = Object.entries((s.models ?? {}) as Record<string, { total_tokens?: number }>).sort((a, b) => (Number(b[1]?.total_tokens) || 0) - (Number(a[1]?.total_tokens) || 0))[0]?.[0];
          // No costs: the CLI reports tokens only. `input` is the part of `input_tokens` that was not cached.
          sink.usage({ inputTokens: Number(s.input) || Math.max(0, (Number(s.input_tokens) || 0) - cached), outputTokens: Number(s.output_tokens) || 0, cacheReadTokens: cached, model: used ?? model ?? turn.model });
          break;
        }
        default:
          if (unknown.has(String(ev.type))) break;
          unknown.add(String(ev.type));
          console.warn(`[gemini] unbekanntes Ereignis ${String(ev.type)} – ignoriert (${turn.chatPath})`);
      }
    });

    child.on('error', (err) => finish(err.message));
    child.on('close', (code) => {
      for (const s of steps.values()) if (!s.endedAt) close(s.id, { ok: !stopped && code === 0 });
      if (failure) return finish(geminiErrorText(failure, code));
      if (code === 0) return finish();
      const last = stderr
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !/^at\s/.test(line))
        .at(-1);
      finish(geminiErrorText(last ?? `gemini beendet mit Code ${code}`, code));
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
