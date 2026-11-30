import { type ChildProcessByStdio, execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { ChatStep, EffortLevel, PermissionMode, ProviderInfo, ProviderModel } from '@shared/types';
import { clipDetail, clipOutput, labelForTool, type StepLabel, THINK_LABEL } from '../labels';
import { findExecutable, launch, readJsonLines, shimTarget, USUAL_BIN_DIRS } from './exec';
import { killTree } from '../../proc';
import type { Provider, TurnHandle, TurnInput, TurnSink } from './types';

export const GROK_LOGIN_HINT = 'Grok ist nicht angemeldet: im Terminal `grok login` ausführen, oder die Variable `XAI_API_KEY` setzen.';
export const GROK_BWRAP_HINT = 'Grok braucht unter Linux das Paket `bubblewrap` für seine Sandbox: `sudo apt install bubblewrap` (oder das Paket deiner Distribution), dann „Neu prüfen“.';
export const GROK_NO_SANDBOX = 'Grok hat unter Windows keine Sandbox; „Alles erlaubt“ gäbe ihm dort Zugriff auf den ganzen Rechner und ist deshalb gesperrt. Wähle „Dateien ändern“.';
const NOT_FOUND_HINT = 'CLI `grok` nicht gefunden – installieren mit `npm i -g @xai-official/grok`';
const READY_HINT = 'Grok fragt nicht nach: „Erst fragen“ arbeitet bei Grok nur lesend, „Dateien ändern“ ändert Dateien im Arbeitsordner, führt aber nur lesende Befehle aus';
const LOST_SESSION = 'Grok kennt das frühere Gespräch dieses Chats nicht mehr. Beginne mit /clear ein neues.';
const FIXED_SANDBOX = 'Grok kann die Rechte eines begonnenen Gesprächs nicht wechseln: seine Sandbox steht seit dem ersten Zug fest. Stelle die Rechte zurück oder beginne mit /clear ein neues Gespräch.';
/** `info()` answers from the cache for this long; the providers route and every turn ask fresh. */
const INFO_TTL_MS = 30_000;
const STATUS_TIMEOUT_MS = 5000;

const STANDARD: ProviderModel = { id: 'default', label: 'Standard' };
/** What `grok models` lists without a login (CLI 1.0.92). */
const MODELS: ProviderModel[] = [STANDARD, { id: 'grok-4.6', label: 'grok-4.6' }, { id: 'grok-4.5', label: 'grok-4.5' }];
/** The CLI also knows `none` and `minimal`; a model only takes the levels it offers itself. */
const EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * Permission mode and sandbox per permission (checked against `grok help` and the CLI's own guide, 1.0.92).
 * A headless run cannot ask: a call that would need approval is refused. `plan` refuses every edit, `acceptEdits`
 * lets file edits through, `bypassPermissions` lets every tool call through — always inside the sandbox
 * (`read-only`: no writes outside ~/.grok and the temp folders; `workspace`: writes only in the working folder),
 * which the kernel enforces on Linux and macOS. Windows has no sandbox: no flag there, and no `full` (see run()).
 */
export function grokPermissionArgs(permission: PermissionMode, platform: NodeJS.Platform = process.platform): string[] {
  const sandbox = (profile: string) => (platform === 'win32' ? [] : ['--sandbox', profile]);
  switch (permission) {
    case 'full':
      return ['--permission-mode', 'bypassPermissions', '--sandbox', 'workspace'];
    case 'edits':
      return ['--permission-mode', 'acceptEdits', ...sandbox('workspace')];
    default:
      // readonly, and ask: nothing can be asked, so nothing is changed without the user.
      return ['--permission-mode', 'plan', ...sandbox('read-only')];
  }
}

/**
 * The command line for one turn. The prompt travels in a file: on the command line a prompt starting with "-"
 * is read as an option and one that names a command (`update`) can be taken for it; `--verbatim` keeps a leading
 * "/" from being read as a slash command. A new conversation gets its id up front (`--session-id`), because a run
 * that ends in an error or is stopped does not report one. A resumed one keeps the folders it was created with.
 * Every value is bound to its option (`--model=<m>`), so one that starts with "-" is never an option of its own.
 */
export function grokArgs(
  turn: Pick<TurnInput, 'cwd' | 'sessionId' | 'model' | 'effort' | 'permission' | 'addDirs' | 'readDirs'>,
  promptFile: string,
  newSession: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const args = ['--prompt-file', promptFile, '--verbatim', '--output-format', 'streaming-json', `--cwd=${turn.cwd}`];
  if (turn.model) args.push(`--model=${turn.model}`);
  if (turn.effort && EFFORTS.includes(turn.effort)) args.push(`--effort=${turn.effort}`);
  args.push(...grokPermissionArgs(turn.permission, platform));
  if (turn.sessionId) args.push(`--resume=${turn.sessionId}`);
  else {
    args.push(`--session-id=${newSession}`);
    // Folders to read only go the same way: the sandbox lets the CLI write nowhere but in the working folder.
    for (const d of [...(turn.addDirs ?? []), ...(turn.readDirs ?? [])]) args.push(`--add-dir=${d}`);
  }
  return args;
}

/** A final error of the CLI in words the user can act on. */
export function grokErrorText(msg: string): string {
  const m = msg.trim();
  if (/not signed in|not authenticated|no cached credentials|\b401\b|unauthori[sz]ed/i.test(m)) return GROK_LOGIN_HINT;
  if (/bwrap|bubblewrap/i.test(m)) return GROK_BWRAP_HINT;
  if (/omit --sandbox to resume/i.test(m)) return FIXED_SANDBOX;
  if (/no session found|session not found|no session id or title matched/i.test(m)) return LOST_SESSION;
  if (/\b429\b|rate.?limit|usage limit|quota/i.test(m)) return `Grok: Nutzungsgrenze erreicht – später noch einmal versuchen. (${m.split('\n')[0].slice(0, 200)})`;
  return `Grok: ${m.split('\n')[0].slice(0, 300)}`;
}

/** What `grok models` prints (login state and models, no model is asked), or undefined when it fails. */
function listModels(cli: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const l = launch(cli, ['models']);
    const child = execFile(l.file, l.args, { timeout: STATUS_TIMEOUT_MS, env: { ...process.env, ...l.env } }, (err, stdout, stderr) => resolve(err ? undefined : `${stdout}\n${stderr}`));
    child.stdin?.end();
  });
}

/** A tool call (ACP: `kind`, `toolName`, `rawInput`, `locations`) on the labels of `labelForTool`. */
function labelFor(ev: Record<string, any>, cwd: string): StepLabel {
  const input: Record<string, unknown> = ev.rawInput && typeof ev.rawInput === 'object' ? ev.rawInput : {};
  const name = String(ev.toolName ?? '');
  const file = input.path ?? input.file_path ?? input.target_file ?? ev.locations?.[0]?.path;
  switch (ev.kind) {
    case 'execute':
      return labelForTool('Bash', { command: String(input.command ?? ev.title ?? '') });
    case 'read':
      return labelForTool(name === 'list_dir' ? 'LS' : 'Read', { path: file });
    case 'edit':
      return labelForTool(/write/i.test(name) ? 'Write' : 'Edit', { path: file }, cwd);
    case 'delete':
      return { kind: 'edit', label: `löscht ${typeof file === 'string' && file ? path.basename(file) : 'eine Datei'}`, detail: typeof file === 'string' ? file : undefined };
    case 'search':
    case 'fetch':
      if (typeof input.url === 'string') return labelForTool('WebFetch', input);
      if (/web/i.test(name) || ev.kind === 'fetch') return labelForTool('WebSearch', input);
      return labelForTool('Grep', { pattern: input.pattern ?? input.query, path: input.path });
    case 'think':
      return labelForTool('TodoWrite');
    default:
      return labelForTool(name || String(ev.title ?? 'ein Werkzeug'), input);
  }
}

const outputOf = (ev: Record<string, any>): string | undefined => {
  const text = (Array.isArray(ev.content) ? ev.content : [])
    .map((c: any) => c?.content?.text ?? c?.text ?? '')
    .filter(Boolean)
    .join('\n');
  const raw = ev.rawOutput;
  return clipOutput(text || (typeof raw === 'string' ? raw : raw == null ? '' : JSON.stringify(raw))) || undefined;
};

/**
 * xAI Grok CLI via `grok --output-format streaming-json` (NDJSON, one ACP session update per line), follow-ups
 * via `-r <session>`. Checked against CLI 1.0.92 without a login: the `error` line and exit 1 of a run that is not
 * signed in, `grok models`, the refusal to start a sandbox without bubblewrap (fixtures tests/fixtures/grok-*).
 * The events of a run that reaches the model (text, thought, tool_call, tool_call_update, usage, plan, end) are
 * written after the CLI's own guide and NOT checked against a real run; unknown event types are logged once per
 * turn and otherwise ignored.
 */
export class GrokProvider implements Provider {
  readonly id = 'grok';
  readonly systemPrompt = false;
  private cached?: { at: number; info: Promise<ProviderInfo> };

  /** Under the OS sandbox a `--add-dir` folder is readable, not writable (docs/PROVIDERS.md); Windows has none. */
  readOnlyDirs(): boolean {
    return process.platform !== 'win32';
  }

  private cli(): string | undefined {
    const own = process.env.TESSERA_GROK_PATH;
    if (own) return fs.existsSync(own) ? own : undefined;
    // Both installers (script and npm) put the program here; npm's `grok.cmd` cannot be started without a shell.
    const home = path.join(process.env.GROK_HOME || path.join(os.homedir(), '.grok'), 'bin', process.platform === 'win32' ? 'grok.exe' : 'grok');
    if (fs.existsSync(home)) return home;
    const found = findExecutable('grok', USUAL_BIN_DIRS);
    return found && shimTarget(found);
  }

  info(opts: { fresh?: boolean } = {}): Promise<ProviderInfo> {
    if (!opts.fresh && this.cached && Date.now() - this.cached.at < INFO_TTL_MS) return this.cached.info;
    const info = this.check();
    this.cached = { at: Date.now(), info };
    return info;
  }

  private async check(): Promise<ProviderInfo> {
    const base = { id: 'grok', name: 'Grok', models: MODELS, efforts: EFFORTS };
    const cli = this.cli();
    if (!cli) return { ...base, available: false, hint: NOT_FOUND_HINT };
    const out = await listModels(cli);
    if (out !== undefined && /not authenticated/i.test(out)) return { ...base, available: false, hint: GROK_LOGIN_HINT };
    // Every turn runs in the sandbox, and on Linux the CLI refuses to start one without bubblewrap.
    if (process.platform === 'linux' && !findExecutable('bwrap')) return { ...base, available: false, hint: GROK_BWRAP_HINT };
    if (out === undefined) return { ...base, available: true, hint: `Anmeldung nicht prüfbar (\`grok models\` schlug fehl). ${READY_HINT}` };
    const ids = [...out.matchAll(/^\s*[*-]\s+(\S+)/gm)].map((m) => m[1]!);
    return { ...base, models: ids.length ? [STANDARD, ...ids.map((id) => ({ id, label: id }))] : MODELS, available: true, hint: READY_HINT };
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
    const refuse = (why: string): TurnHandle => {
      queueMicrotask(() => finish(why));
      return { stop() {} };
    };
    if (!cli) return refuse('Grok CLI nicht gefunden');
    // "Everything allowed" is only offered inside the sandbox.
    if (turn.permission === 'full' && process.platform === 'win32') return refuse(GROK_NO_SANDBOX);

    const promptFile = path.join(os.tmpdir(), `grok-prompt-${randomUUID()}.txt`);
    const session = turn.sessionId ?? randomUUID();
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      fs.writeFileSync(promptFile, turn.prompt, { mode: 0o600, flag: 'wx' });
      // stdin closed: nothing is typed, and an open pipe could be read as more prompt.
      const l = launch(cli, grokArgs(turn, promptFile, session));
      child = spawn(l.file, l.args, { cwd: turn.cwd, env: { ...process.env, ...l.env, ...turn.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      // The prompt never stays behind in the temp folder.
      fs.rmSync(promptFile, { force: true });
      return refuse(`Grok ließ sich nicht starten: ${err instanceof Error ? err.message : String(err)}`);
    }
    const stderr: string[] = [];
    child.stderr.on('data', (d) => {
      stderr.push(String(d));
      if (stderr.length > 40) stderr.shift();
    });
    const steps = new Map<string, ChatStep>();
    const unknown = new Set<string>();
    let wrote = false;
    let gap = false;
    let thinking = 0;
    let failure: string | undefined;

    const open = (id: string, s: Omit<ChatStep, 'id' | 'at'>) => {
      if (steps.has(id)) return;
      const step: ChatStep = { id, at: Date.now(), ...s };
      steps.set(id, step);
      sink.step(step);
    };
    const close = (id: string, patch: Partial<ChatStep>) => {
      const s = steps.get(id);
      if (!s || s.endedAt) return;
      const next = { ...s, ...patch, endedAt: Date.now() };
      steps.set(id, next);
      sink.stepUpdate(next);
    };
    const ended = (status: unknown) => status === 'completed' || status === 'failed';

    readJsonLines(child.stdout, 'grok', (ev) => {
      // Anything but an error means the conversation exists and can be continued.
      if (ev.type !== 'error') sink.session(session);
      if (ev.type !== 'thought') close(`think-${thinking}`, { ok: true });
      switch (ev.type) {
        case 'text':
          if (!ev.data) break;
          sink.text((wrote && gap ? '\n\n' : '') + String(ev.data));
          wrote = true;
          gap = false;
          break;
        case 'thought':
          if (steps.get(`think-${thinking}`)?.endedAt) thinking++;
          open(`think-${thinking}`, { kind: 'think', label: THINK_LABEL });
          break;
        case 'tool_call':
          gap = true;
          open(String(ev.toolCallId), labelFor(ev, turn.cwd));
          if (ended(ev.status)) close(String(ev.toolCallId), { ok: ev.status === 'completed', output: outputOf(ev) });
          break;
        case 'tool_call_update':
          if (ended(ev.status)) close(String(ev.toolCallId), { ok: ev.status === 'completed', output: outputOf(ev) });
          break;
        case 'plan': {
          const id = `plan-${steps.size}`;
          const entries: unknown[] = Array.isArray(ev.entries) ? ev.entries : [];
          open(id, { kind: 'think', label: 'plant die nächsten Schritte', detail: clipDetail(entries.map((e: any) => String(e?.content ?? '')).filter(Boolean).join('\n')) || undefined });
          close(id, { ok: true });
          break;
        }
        // One per model response; `end` carries the sums of the run.
        case 'usage':
        case 'available_commands':
        case 'max_turns_reached':
          break;
        case 'end': {
          if (ev.sessionId) sink.session(String(ev.sessionId));
          // An error the CLI got over earlier (a retried call) does not fail a turn that ended normally.
          failure = ev.error ? String(ev.error) : ev.stopReason && ev.stopReason !== 'end_turn' ? `Zug endete vorzeitig (${String(ev.stopReason)})` : undefined;
          const u = ev.usage;
          if (!u || typeof u !== 'object') break;
          sink.usage({
            // `input_tokens` leaves out both cache buckets.
            inputTokens: (Number(u.input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0),
            outputTokens: Number(u.output_tokens) || 0,
            cacheReadTokens: Number(u.cache_read_input_tokens) || 0,
            // Present only when the service named a complete price for this run.
            ...(typeof ev.total_cost_usd === 'number' ? { costUsd: ev.total_cost_usd } : {}),
            model: Object.keys(ev.modelUsage ?? {})[0] ?? turn.model,
          });
          break;
        }
        case 'error':
          failure = String(ev.message ?? 'Fehler');
          break;
        default:
          if (/^auto_compact/.test(String(ev.type)) || unknown.has(String(ev.type))) break;
          unknown.add(String(ev.type));
          console.warn(`[grok] unbekanntes Ereignis ${String(ev.type)} – ignoriert (${turn.chatPath})`);
      }
    });

    child.on('error', (err) => {
      fs.rm(promptFile, { force: true }, () => {});
      finish(err.message);
    });
    child.on('close', (code) => {
      fs.rm(promptFile, { force: true }, () => {});
      for (const s of steps.values()) close(s.id, { ok: !stopped && code === 0 });
      if (failure) return finish(grokErrorText(failure));
      if (code === 0) return finish();
      const lines = stderr
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const said = lines.find((line) => /^error:/i.test(line))?.replace(/^error:\s*/i, '') ?? lines.at(-1);
      finish(grokErrorText(said ?? `grok beendet mit Code ${code}`));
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
