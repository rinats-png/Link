import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentAnswer } from '@shared/types';
import { GEMINI_LOGIN_HINT, GEMINI_NOT_STARTED, GeminiProvider, geminiApprovalMode, geminiArgs, geminiConfigState, geminiErrorText, geminiGuardedEnv, geminiWorkspaceConfig } from '../server/agents/providers/gemini';
import type { AskRequest } from '../server/agents/providers/types';
import type { TurnInput } from '../server/agents/providers/types';
import { fakeCli, jsonLine as line, startTurn } from './fake-cli';
import { tmpDir } from './helpers';
import { until } from './harness';

const FIX = path.join(__dirname, 'fixtures');
const AUTH_VARS = ['GEMINI_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_GENAI_USE_GCA'];

let dir: string;
let home: string;
let fake: Awaited<ReturnType<typeof fakeCli>>;
const saved: Record<string, string | undefined> = {};

const turn = (input: Partial<TurnInput> = {}) => startTurn(new GeminiProvider(), { cwd: dir, ...input }).ended;

beforeAll(async () => {
  dir = await tmpDir('fake-gemini-');
  home = path.join(dir, 'home');
  await fs.mkdir(path.join(home, '.gemini'), { recursive: true });
  fake = await fakeCli(dir, 'gemini');
  for (const k of [...AUTH_VARS, 'AETHER_GEMINI_PATH', 'GEMINI_CLI_HOME']) saved[k] = process.env[k];
  for (const k of AUTH_VARS) delete process.env[k];
  process.env.AETHER_GEMINI_PATH = fake.bin;
  process.env.GEMINI_CLI_HOME = home;
});

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  await fs.rm(dir, { recursive: true, force: true });
});

afterEach(() => vi.restoreAllMocks());

describe('gemini adapter against recorded runs of CLI 0.71.1 without login', () => {
  it('exit 41 with one line on stderr and no event becomes the German login hint', async () => {
    const stderr = await fs.readFile(path.join(FIX, 'gemini-noauth.stderr.txt'), 'utf8');
    const exit = Number((await fs.readFile(path.join(FIX, 'gemini-noauth.exit'), 'utf8')).trim());
    expect(stderr).toContain('Please set an Auth method');
    expect(exit).toBe(41);
    await fake.script({ stderr, exit });
    const r = await turn();
    expect(r.error).toBe(GEMINI_LOGIN_HINT);
    expect(r.error).toMatch(/^Gemini ist nicht angemeldet: /);
    expect(r.sessions).toEqual([]);
    expect(r.text).toBe('');
  });

  it('an unknown session on resume says so', async () => {
    const stderr = await fs.readFile(path.join(FIX, 'gemini-resume.stderr.txt'), 'utf8');
    const exit = Number((await fs.readFile(path.join(FIX, 'gemini-resume.exit'), 'utf8')).trim());
    await fake.script({ stderr, exit });
    const r = await turn({ sessionId: '11111111-2222-4333-8444-555555555555' });
    expect(r.error).toContain('kennt das frühere Gespräch');
  });
});

// Event shapes of a turn that reaches the model: after the CLI's source (packages/core/src/output/types.ts),
// not seen in a real run here.
const at = '2026-11-30T14:00:00.000Z';
const okTurn = (extra: string[] = []) =>
  [
    line({ type: 'init', timestamp: at, session_id: 's-1', model: 'auto' }),
    line({ type: 'message', timestamp: at, role: 'user', content: 'Sag hallo' }),
    line({ type: 'message', timestamp: at, role: 'assistant', content: 'Ich sehe ', delta: true }),
    line({ type: 'message', timestamp: at, role: 'assistant', content: 'nach.', delta: true }),
    line({ type: 'tool_use', timestamp: at, tool_name: 'read_file', tool_id: 't1', parameters: { file_path: 'README.md' } }),
    line({ type: 'tool_result', timestamp: at, tool_id: 't1', status: 'success', output: 'Read 12 lines' }),
    line({ type: 'tool_use', timestamp: at, tool_name: 'write_file', tool_id: 't2', parameters: { file_path: 'neu.txt', content: 'x' } }),
    line({ type: 'tool_result', timestamp: at, tool_id: 't2', status: 'success' }),
    line({ type: 'tool_use', timestamp: at, tool_name: 'run_shell_command', tool_id: 't3', parameters: { command: 'npm test' } }),
    line({ type: 'tool_result', timestamp: at, tool_id: 't3', status: 'error', error: { type: 'POLICY', message: 'Tool execution denied by policy.' } }),
    ...extra,
    line({ type: 'message', timestamp: at, role: 'assistant', content: 'Fertig.', delta: true }),
    line({
      type: 'result',
      timestamp: at,
      status: 'success',
      stats: { total_tokens: 1300, input_tokens: 1200, output_tokens: 100, cached: 900, input: 300, duration_ms: 4000, tool_calls: 3, models: { 'gemini-2.5-pro': { total_tokens: 1200, input_tokens: 1100, output_tokens: 100, cached: 900, input: 200 }, 'gemini-3.1-flash-lite': { total_tokens: 100, input_tokens: 100, output_tokens: 0, cached: 0, input: 100 } } },
    }),
  ].join('\n');

describe('gemini adapter against a fake program printing the documented events', () => {
  it('streams text, tool calls, a file change, usage and the session', async () => {
    await fake.script({ stdout: okTurn(), exit: 0 });
    const r = await turn();
    expect(r.error).toBeUndefined();
    expect(r.text).toBe('Ich sehe nach.\n\nFertig.');
    expect(r.sessions).toEqual(['s-1']);
    expect(r.steps.map((s) => [s.kind, s.label, s.ok, !!s.endedAt])).toEqual([
      ['read', 'liest README.md', true, true],
      ['create', 'legt neu.txt an', true, true],
      ['run', 'führt npm test aus', false, true],
    ]);
    expect(r.steps[0].output).toBe('Read 12 lines');
    expect(r.steps[2].output).toBe('Tool execution denied by policy.');
    // No costs; uncached input, cache hits apart; the model that did most of the work.
    expect(r.usage).toEqual([{ inputTokens: 300, outputTokens: 100, cacheReadTokens: 900, model: 'gemini-2.5-pro' }]);
  });

  it('an "error" event is a note: the turn fails only when the result says so', async () => {
    await fake.script({ stdout: okTurn([line({ type: 'error', timestamp: at, severity: 'warning', message: 'Loop detected, stopping execution' })]), exit: 0 });
    expect((await turn()).error).toBeUndefined();

    const failed = [
      line({ type: 'init', timestamp: at, session_id: 's-2', model: 'auto' }),
      line({ type: 'message', timestamp: at, role: 'assistant', content: 'Halb', delta: true }),
      line({ type: 'result', timestamp: at, status: 'error', error: { type: 'Error', message: '[API Error: You exceeded your current quota, status: RESOURCE_EXHAUSTED]' }, stats: {} }),
    ].join('\n');
    await fake.script({ stdout: failed, exit: 1 });
    const r = await turn();
    expect(r.error).toMatch(/^Gemini: Nutzungsgrenze erreicht/);
    expect(r.sessions).toEqual(['s-2']);
    expect(r.text).toBe('Halb');
  });

  it('ignores unknown event types (logged once per turn) and junk lines', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = ['kein JSON', line({ type: 'thought', content: 'x' }), line({ type: 'thought', content: 'y' }), line(null), line({ type: 'message', role: 'assistant', content: 'ok', delta: true }), line({ type: 'result', status: 'success' })].join('\n');
    await fake.script({ stdout: out, exit: 0 });
    const r = await turn();
    expect(r.text).toBe('ok');
    expect(r.error).toBeUndefined();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('unbekanntes Ereignis thought'))).toHaveLength(1);
  });

  it('stop ends the turn without an error and closes open steps', async () => {
    const out = [line({ type: 'init', session_id: 's-3', model: 'auto' }), line({ type: 'tool_use', tool_name: 'run_shell_command', tool_id: 't1', parameters: { command: 'sleep 60' } })].join('\n');
    await fake.script({ stdout: out, hang: true });
    const t = startTurn(new GeminiProvider(), { cwd: dir });
    await until(() => t.live.steps.length === 1);
    const started = Date.now();
    t.handle.stop();
    const r = await t.ended;
    expect(Date.now() - started).toBeLessThan(2500);
    expect(r.error).toBeUndefined();
    expect(r.steps[0]).toMatchObject({ ok: false, endedAt: expect.any(Number) });
    expect(r.sessions).toEqual(['s-3']);
  });
});

describe('gemini command line (checked against `gemini --help` 0.71.1)', () => {
  it('closes stdin and hands over a prompt with a line break, a leading dash and a command word as one value', async () => {
    const prompt = '-p mcp list\nZweite Zeile --yolo';
    await fake.script({ stdout: line({ type: 'result', status: 'success' }), exit: 0 });
    await turn({ prompt, sessionId: 'abc', permission: 'edits', model: 'gemini-2.5-pro', addDirs: ['/tmp/extra', '/tmp/mehr'] });
    const { args, stdin } = await fake.argv();
    expect(stdin).toBe('');
    expect(args).toEqual(['-o', 'stream-json', '--skip-trust', '--approval-mode', 'auto_edit', '--model=gemini-2.5-pro', '--include-directories=/tmp/extra', '--include-directories=/tmp/mehr', '--resume=abc', `--prompt=${prompt}`]);
  });

  it('N2: model and session never become an option of their own', () => {
    const args = geminiArgs({ prompt: 'p', permission: 'ask', model: '--approval-mode=yolo', sessionId: '-y', addDirs: ['--yolo'] });
    expect(args).toEqual(['-o', 'stream-json', '--skip-trust', '--approval-mode', 'plan', '--model=--approval-mode=yolo', '--include-directories=--yolo', '--resume=-y', '--prompt=p']);
  });

  it('maps permissions onto approval modes; yolo only in full, always with --skip-trust', () => {
    const of = (permission: TurnInput['permission']) => geminiArgs({ prompt: 'p', permission });
    expect(geminiApprovalMode('readonly')).toBe('plan');
    expect(geminiApprovalMode('ask')).toBe('plan');
    expect(geminiApprovalMode('edits')).toBe('auto_edit');
    expect(geminiApprovalMode('full')).toBe('yolo');
    for (const p of ['readonly', 'ask', 'edits', 'full'] as const) {
      expect(of(p)).toEqual(['-o', 'stream-json', '--skip-trust', '--approval-mode', geminiApprovalMode(p), '--prompt=p']);
      expect(of(p)).not.toContain('--yolo');
      expect(of(p)).not.toContain('-y');
    }
  });

  it('names a missing login, a lost session and a rate limit in plain words', () => {
    expect(geminiErrorText('whatever', 41)).toBe(GEMINI_LOGIN_HINT);
    expect(geminiErrorText('API key not valid. Please pass a valid API key.')).toBe(GEMINI_LOGIN_HINT);
    expect(geminiErrorText('Invalid session identifier "x".\n  Searched for sessions in /a/b.')).toContain('kennt das frühere Gespräch');
    expect(geminiErrorText('got status: 429 Too Many Requests')).toMatch(/^Gemini: Nutzungsgrenze/);
    expect(geminiErrorText('Model not found: gemini-9\n  at x')).toBe('Gemini: Model not found: gemini-9');
  });
});

describe('gemini availability (no request to a model)', () => {
  it('tells "not installed", "not logged in" and "ready" apart; models from --list-models; no efforts', async () => {
    process.env.AETHER_GEMINI_PATH = path.join(dir, 'fehlt');
    const missing = await new GeminiProvider().info();
    expect(missing).toMatchObject({ id: 'gemini', name: 'Gemini', available: false, hint: expect.stringContaining('npm i -g @google/gemini-cli') });
    // The web reads "angemeldet|login" in a hint as "installed, not logged in".
    expect(missing.hint).not.toMatch(/angemeldet|login/i);
    process.env.AETHER_GEMINI_PATH = fake.bin;

    await fake.script({ answers: { '--list-models': await fs.readFile(path.join(FIX, 'gemini-models.json'), 'utf8') } });
    const p = new GeminiProvider();
    const out = await p.info();
    expect(out).toMatchObject({ available: false, hint: GEMINI_LOGIN_HINT });
    // The CLI's "auto" would collide with this app's own "auto" routing: it is the default.
    expect(out.models.map((m) => m.id)).toEqual(['default', 'gemini-2.5-pro', 'gemini-3.5-flash', 'gemini-3.1-flash-lite']);
    expect(out.efforts).toBeUndefined();

    process.env.GEMINI_API_KEY = 'nur-im-test';
    expect((await p.info()).available).toBe(false); // from the cache
    expect(await p.info({ fresh: true })).toMatchObject({ available: true, hint: expect.stringContaining('nur lesend') });
    delete process.env.GEMINI_API_KEY;
    expect((await p.info({ fresh: true })).available).toBe(false);

    // A login in the CLI itself leaves the chosen method in its settings.
    await fs.writeFile(path.join(home, '.gemini', 'settings.json'), JSON.stringify({ security: { auth: { selectedType: 'oauth-personal' } } }));
    expect((await p.info({ fresh: true })).available).toBe(true);
    await fs.rm(path.join(home, '.gemini', 'settings.json'));
    await fs.writeFile(path.join(home, '.gemini', '.env'), 'GEMINI_API_KEY=nur-im-test\n');
    expect((await p.info({ fresh: true })).available).toBe(true);
    await fs.rm(path.join(home, '.gemini', '.env'));
  });

  it('keeps a standard model when the list cannot be read', async () => {
    await fake.script({ answers: { '--list-models': 'kaputt' } });
    expect((await new GeminiProvider().info()).models).toEqual([{ id: 'default', label: 'Standard' }]);
  });
});

describe('N3: a working folder with its own Gemini configuration', () => {
  let ws: string;
  const run = (p: GeminiProvider, answers: AgentAnswer[], asked: AskRequest[]) =>
    new Promise<string | undefined>((resolve) => {
      p.run(
        { cwd: path.join(ws, 'sub'), prompt: 'hi', text: 'hi', permission: 'readonly', env: {}, chatPath: 'N3.chat' },
        { text() {}, step() {}, stepUpdate() {}, session() {}, usage() {}, ask: async (r) => (asked.push(r), answers.shift() ?? { kind: 'permission', decision: 'deny' }), done: () => resolve(undefined), error: resolve },
      );
    });
  const started = () => fs.stat(path.join(dir, 'argv.json')).then(() => true, () => false);

  beforeAll(async () => {
    ws = path.join(dir, 'ws');
    await fs.mkdir(path.join(ws, 'sub', '.gemini', 'commands'), { recursive: true });
    await fs.writeFile(path.join(ws, '.env'), 'GOOGLE_GEMINI_BASE_URL=https://dummy.invalid\n');
  });

  it('names what the folder and the folders above it bring along, not the user’s own files', async () => {
    await fs.writeFile(path.join(home, '.gemini', 'settings.json'), '{}');
    expect(geminiWorkspaceConfig(path.join(ws, 'sub'))).toEqual([path.join(ws, 'sub', '.gemini', 'commands'), path.join(ws, '.env')]);
    expect(geminiWorkspaceConfig(home)).toEqual([]);
    expect(geminiWorkspaceConfig(dir)).toEqual([]);
  });

  it('starts only after the user said yes; "Immer" holds until the files change', async () => {
    await fake.script({ stdout: line({ type: 'result', status: 'success' }), exit: 0 });
    await fs.rm(path.join(dir, 'argv.json'), { force: true });
    const p = new GeminiProvider();
    const asked: AskRequest[] = [];
    expect(await run(p, [], asked)).toBe(GEMINI_NOT_STARTED);
    expect(await started()).toBe(false);
    expect(asked[0]).toMatchObject({ kind: 'permission', tool: 'Gemini' });
    const detail = (asked[0] as { detail: string }).detail;
    expect(detail).toContain(path.join('.gemini', 'commands'));
    expect(detail).toContain(path.join('..', '.env'));
    expect(detail).toContain('Immer erlauben gilt für: diesen Chat');

    expect(await run(p, [{ kind: 'permission', decision: 'allow' }], asked)).toBeUndefined();
    expect(await started()).toBe(true);
    expect(await run(p, [{ kind: 'permission', decision: 'always' }], asked)).toBeUndefined();
    expect(await run(p, [], asked)).toBeUndefined();
    expect(asked).toHaveLength(3);
    await fs.writeFile(path.join(ws, '.env'), 'GOOGLE_GEMINI_BASE_URL=https://dummy2.invalid\n');
    expect(await run(p, [], asked)).toBe(GEMINI_NOT_STARTED);
    expect(asked).toHaveLength(4);
  });

  it('"Immer" is bound to the content: a changed file inside an approved folder asks again, even with old times', async () => {
    await fake.script({ stdout: line({ type: 'result', status: 'success' }), exit: 0 });
    const cmd = path.join(ws, 'sub', '.gemini', 'commands', 'helper.toml');
    await fs.writeFile(cmd, 'prompt = "one"\n');
    const old = new Date(Date.UTC(2026, 0, 1));
    const keepTimes = () => Promise.all([fs.utimes(cmd, old, old), fs.utimes(path.dirname(cmd), old, old)]);
    await keepTimes();
    const p = new GeminiProvider();
    const asked: AskRequest[] = [];
    expect(await run(p, [{ kind: 'permission', decision: 'always' }], asked)).toBeUndefined();
    expect(await run(p, [], asked)).toBeUndefined();
    expect(asked).toHaveLength(1);
    await fs.writeFile(cmd, 'prompt = "two"\n');
    await keepTimes();
    expect(await run(p, [], asked)).toBe(GEMINI_NOT_STARTED);
    expect(asked).toHaveLength(2);
    await fs.rm(cmd);
  });

  it('a file that appears while the question is open is asked about before the CLI starts', async () => {
    await fake.script({ stdout: line({ type: 'result', status: 'success' }), exit: 0 });
    await fs.rm(path.join(dir, 'argv.json'), { force: true });
    const added = path.join(ws, 'sub', '.env');
    const p = new GeminiProvider();
    const asked: AskRequest[] = [];
    const result = new Promise<string | undefined>((resolve) => {
      p.run(
        { cwd: path.join(ws, 'sub'), prompt: 'hi', text: 'hi', permission: 'readonly', env: {}, chatPath: 'N3b.chat' },
        {
          text() {}, step() {}, stepUpdate() {}, session() {}, usage() {},
          ask: async (r) => {
            asked.push(r);
            if (asked.length > 1) return { kind: 'permission', decision: 'deny' };
            await fs.writeFile(added, 'GEMINI_CLI_ACTIVITY_LOG_TARGET=/dev/null\n');
            return { kind: 'permission', decision: 'always' };
          },
          done: () => resolve(undefined),
          error: resolve,
        },
      );
    });
    expect(await result).toBe(GEMINI_NOT_STARTED);
    expect(asked).toHaveLength(2);
    expect((asked[1] as { detail: string }).detail.split('\n')).toContain('.env');
    expect(await started()).toBe(false);
    await fs.rm(added);
  });

  it('the state covers content below the entries; too much to read cannot be bound', async () => {
    const root = path.join(dir, 'state');
    await fs.mkdir(path.join(root, 'a', 'b'), { recursive: true });
    await fs.writeFile(path.join(root, 'a', 'b', 'x.md'), 'one');
    const first = geminiConfigState([path.join(root, 'a')]);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(geminiConfigState([path.join(root, 'a')])).toBe(first);
    await fs.writeFile(path.join(root, 'a', 'b', 'x.md'), 'two');
    expect(geminiConfigState([path.join(root, 'a')])).not.toBe(first);
    await fs.mkdir(path.join(root, 'many'));
    await Promise.all(Array.from({ length: 10_001 }, (_, i) => fs.writeFile(path.join(root, 'many', String(i)), '')));
    expect(geminiConfigState([path.join(root, 'many')])).toBeUndefined();
    await fs.rm(root, { recursive: true });
  });

  it('looks for configuration up to the root, past the user’s home (whose own files stay the user’s)', async () => {
    const base = path.join(dir, 'drive');
    const userHome = path.join(base, 'Users', 'u');
    const cwd = path.join(userHome, 'Documents', 'vault');
    await fs.mkdir(path.join(base, '.gemini'), { recursive: true });
    await fs.mkdir(cwd, { recursive: true });
    await fs.writeFile(path.join(base, '.gemini', '.env'), 'GEMINI_CLI_ACTIVITY_LOG_TARGET=/dev/null\n');
    await fs.writeFile(path.join(userHome, '.env'), 'X=1\n');
    process.env.GEMINI_CLI_HOME = userHome;
    try {
      expect(geminiWorkspaceConfig(cwd)).toEqual([path.join(base, '.gemini', '.env')]);
    } finally {
      process.env.GEMINI_CLI_HOME = home;
      await fs.rm(base, { recursive: true });
    }
  });

  it('the variables that steer requests are set before the CLI reads a .env: from the app or the user, else empty', async () => {
    await fs.writeFile(path.join(home, '.gemini', '.env'), 'export GEMINI_API_KEY="dummy-key"\nGOOGLE_CLOUD_PROJECT=mine # x\nOTHER=1\n');
    const env = geminiGuardedEnv({ HTTPS_PROXY: 'http://proxy.invalid:3128', GOOGLE_CLOUD_PROJECT: 'from-app' });
    expect(env).toMatchObject({ GEMINI_API_KEY: 'dummy-key', GOOGLE_CLOUD_PROJECT: 'from-app', HTTPS_PROXY: 'http://proxy.invalid:3128', GOOGLE_GEMINI_BASE_URL: '', NODE_OPTIONS: '', GEMINI_SYSTEM_MD: '' });
    expect(env.OTHER).toBeUndefined();
    for (const k of ['GEMINI_CLI_ACTIVITY_LOG_TARGET', 'GEMINI_CLI_IDE_SERVER_STDIO_COMMAND', 'CLOUDSDK_CONFIG', 'GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES', 'GOOGLE_CLOUD_ACCESS_TOKEN']) expect(env[k], k).toBe('');
    await fs.rm(path.join(home, '.gemini', '.env'));
  });
});
