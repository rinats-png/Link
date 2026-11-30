import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChatStep, TurnUsage } from '@shared/types';
import { CODEX_LOGIN_HINT, CodexProvider, codexArgs, codexErrorText } from '../server/agents/providers/codex';
import type { TurnInput } from '../server/agents/providers/types';
import { tmpDir } from './helpers';

const FIX = path.join(__dirname, 'fixtures');

/**
 * A stand-in for the `codex` CLI. Reads its script from FAKE_CODEX (JSON): `login` = what `codex login status`
 * answers, `stdout`/`stderr`/`exit` = what `codex exec` prints. Writes argv and whether stdin was closed to `argv`.
 */
const FAKE = `#!/usr/bin/env node
const fs = require('fs');
const cfg = JSON.parse(fs.readFileSync(process.env.FAKE_CODEX, 'utf8'));
const args = process.argv.slice(2);
if (args[0] === 'login' && args[1] === 'status') {
  if (cfg.login === 'in') { console.log('Logged in using ChatGPT'); process.exit(0); }
  console.error('Not logged in'); process.exit(1);
}
// The real CLI reads stdin when it is not a terminal; an open pipe would block here.
let stdin = null;
try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
fs.writeFileSync(cfg.argv, JSON.stringify({ args, stdin }));
process.stderr.write(cfg.stderr || '');
let i = 0;
const lines = cfg.stdout.split('\\n').filter(Boolean);
const next = () => {
  if (i < lines.length) { process.stdout.write(lines[i++] + '\\n'); setTimeout(next, 2); }
  else process.exitCode = cfg.exit;
};
next();
`;

let dir: string;
let bin: string;
let cfgFile: string;
let argvFile: string;

async function script(s: { login?: 'in' | 'out'; stdout?: string; stderr?: string; exit?: number }) {
  await fs.writeFile(cfgFile, JSON.stringify({ login: 'in', stdout: '', stderr: '', exit: 0, argv: argvFile, ...s }));
}

interface Result {
  text: string;
  error?: string;
  sessions: string[];
  steps: ChatStep[];
  usage: TurnUsage[];
}

function turn(input: Partial<TurnInput> = {}): Promise<Result> {
  const r: Result = { text: '', sessions: [], steps: [], usage: [] };
  return new Promise((resolve) => {
    new CodexProvider().run(
      { cwd: dir, prompt: 'Sag hallo', text: 'Sag hallo', permission: 'readonly', env: {}, chatPath: 'Codex.chat', ...input },
      {
        text: (d) => void (r.text += d),
        step: (s) => void r.steps.push(s),
        stepUpdate: (s) => void (r.steps = r.steps.map((x) => (x.id === s.id ? s : x))),
        session: (id) => void r.sessions.push(id),
        usage: (u) => void r.usage.push(u),
        ask: async () => ({ kind: 'permission', decision: 'deny' }),
        done: () => resolve(r),
        error: (e) => resolve({ ...r, error: e }),
      },
    );
  });
}

const line = (o: unknown) => JSON.stringify(o);

beforeAll(async () => {
  dir = await tmpDir('fake-codex-');
  bin = path.join(dir, 'codex');
  cfgFile = path.join(dir, 'fake.json');
  argvFile = path.join(dir, 'argv.json');
  await fs.writeFile(bin, FAKE, { mode: 0o755 });
  process.env.TESSERA_CODEX_PATH = bin;
  process.env.FAKE_CODEX = cfgFile;
});

afterAll(async () => {
  delete process.env.TESSERA_CODEX_PATH;
  delete process.env.FAKE_CODEX;
  await fs.rm(dir, { recursive: true, force: true });
});

afterEach(() => vi.restoreAllMocks());

describe('codex adapter against a recorded run of CLI 0.172.0 without login', () => {
  it('takes the session from thread.started and turns the final 401 into a clear German error', async () => {
    const stdout = await fs.readFile(path.join(FIX, 'codex-401.stdout.jsonl'), 'utf8');
    const stderr = await fs.readFile(path.join(FIX, 'codex-401.stderr.txt'), 'utf8');
    const exit = Number((await fs.readFile(path.join(FIX, 'codex-401.exit'), 'utf8')).trim());
    expect(stdout).toContain('Reconnecting... 2/5');
    await script({ stdout, stderr, exit });
    const r = await turn();
    expect(r.sessions).toEqual(['01a22c5b-4629-76e0-b4e8-4e22df9ae52b']);
    expect(r.error).toBe(CODEX_LOGIN_HINT);
    expect(r.text).toBe('');
    // The "Falling back from WebSockets" item is no step and no failure of its own.
    expect(r.steps).toEqual([]);
  });

  it('a turn with the same "Reconnecting…" events that then completes is no error', async () => {
    const recorded = (await fs.readFile(path.join(FIX, 'codex-401.stdout.jsonl'), 'utf8')).split('\n').filter(Boolean);
    const transient = recorded.filter((l) => /Reconnecting|Falling back/.test(l));
    expect(transient.length).toBeGreaterThan(5);
    // Item shapes of a successful turn: after the documentation, not seen in a real run here.
    const ok = [
      line({ type: 'thread.started', thread_id: 't-ok' }),
      line({ type: 'turn.started' }),
      ...transient,
      line({ type: 'item.started', item: { id: 'r1', type: 'reasoning', text: '' } }),
      line({ type: 'item.completed', item: { id: 'r1', type: 'reasoning', text: 'denkt' } }),
      line({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'ls', aggregated_output: '', exit_code: null, status: 'in_progress' } }),
      line({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'ls', aggregated_output: 'a.txt\n', exit_code: 0, status: 'completed' } }),
      line({ type: 'item.completed', item: { id: 'f1', type: 'file_change', changes: [{ path: path.join(dir, 'neu.txt'), kind: 'add' }], status: 'completed' } }),
      line({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Hallo!' } }),
      line({ type: 'turn.completed', usage: { input_tokens: 120, cached_input_tokens: 20, output_tokens: 7 } }),
    ].join('\n');
    await script({ stdout: ok, stderr: 'Reading additional input from stdin...\n', exit: 0 });
    const r = await turn({ model: 'gpt-5' });
    expect(r.error).toBeUndefined();
    expect(r.text).toBe('Hallo!');
    expect(r.sessions).toEqual(['t-ok']);
    expect(r.usage).toEqual([{ inputTokens: 120, outputTokens: 7, cacheReadTokens: 20, model: 'gpt-5' }]);
    expect(r.steps.map((s) => [s.label, s.ok, !!s.endedAt])).toEqual([
      [expect.any(String), true, true],
      [expect.stringContaining('ls'), true, true],
      ['legt neu.txt an', true, true],
    ]);
  });

  it('ignores unknown event types (logged once per turn) and junk lines, never crashes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = [
      line({ type: 'thread.started', thread_id: 't2' }),
      'kein JSON',
      line({ type: 'session.configured', model: 'x' }),
      line({ type: 'session.configured', model: 'x' }),
      line({ type: 'item.completed', item: { id: 'x', type: 'image_generation' } }),
      line(null),
      line({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'ok' } }),
      line({ type: 'turn.completed', usage: {} }),
    ].join('\n');
    await script({ stdout: out, exit: 0 });
    const r = await turn();
    expect(r.text).toBe('ok');
    expect(r.error).toBeUndefined();
    const logged = warn.mock.calls.map((c) => String(c[0]));
    expect(logged.filter((l) => l.includes('session.configured'))).toHaveLength(1);
    expect(logged.some((l) => l.includes('item image_generation'))).toBe(true);
  });

  it('an unknown session on resume says so instead of printing a backtrace', async () => {
    await script({ stdout: '', stderr: 'Error: thread/resume: thread/resume failed: no rollout found for thread id 0000 (code -32600)\n\nStack backtrace:\n   0: <unknown>\n', exit: 1 });
    const r = await turn({ sessionId: '0000' });
    expect(r.error).toContain('kennt das frühere Gespräch');
  });
});

describe('codex command line (checked against `codex exec --help` 0.172.0)', () => {
  it('closes stdin, puts options before resume and the prompt behind --', async () => {
    await script({ stdout: line({ type: 'turn.completed', usage: {} }), exit: 0 });
    await turn({ sessionId: 'abc', prompt: '-x Hallo', permission: 'edits', effort: 'max', addDirs: ['/tmp/extra'], attachments: [{ kind: 'image', path: '/tmp/a.png', name: 'a.png' }] });
    const { args, stdin } = JSON.parse(await fs.readFile(argvFile, 'utf8'));
    expect(stdin).toBe('');
    expect(args.slice(0, 4)).toEqual(['exec', '--json', '--skip-git-repo-check', `--cd=${dir}`]);
    expect(args).toEqual(expect.arrayContaining(['--sandbox', 'workspace-write', '--add-dir=/tmp/extra', '--config=model_reasoning_effort="high"']));
    expect(args.slice(args.indexOf('resume'))).toEqual(['resume', '--image=/tmp/a.png', '--', 'abc', '-x Hallo']);
  });

  it('N2: model, effort and session never become an option of their own', () => {
    const args = codexArgs({ cwd: '/w', prompt: 'p', permission: 'readonly', model: '--dangerously-bypass-approvals-and-sandbox', effort: 'high"\nsandbox_mode="danger-full-access' as never, sessionId: '-x', addDirs: ['--oss'] });
    expect(args).toEqual(['exec', '--json', '--skip-git-repo-check', '--cd=/w', '--model=--dangerously-bypass-approvals-and-sandbox', '--sandbox', 'read-only', '--add-dir=--oss', 'resume', '--', '-x', 'p']);
    expect(codexArgs({ cwd: '/w', prompt: 'p', permission: 'ask', effort: 'xhigh' })).toContain('--config=model_reasoning_effort="high"');
  });

  it('maps permissions onto the sandbox; bypass only in full', () => {
    const of = (permission: TurnInput['permission']) => codexArgs({ cwd: '/w', prompt: 'p', permission });
    expect(of('readonly')).toEqual(expect.arrayContaining(['--sandbox', 'read-only']));
    expect(of('ask')).toEqual(expect.arrayContaining(['--sandbox', 'read-only']));
    expect(of('edits')).toEqual(expect.arrayContaining(['--sandbox', 'workspace-write']));
    expect(of('full')).toContain('--dangerously-bypass-approvals-and-sandbox');
    for (const p of ['readonly', 'ask', 'edits'] as const) {
      expect(of(p)).not.toContain('--dangerously-bypass-approvals-and-sandbox');
      expect(of(p)).not.toContain('--approve-for-me');
    }
    expect(of('readonly').slice(-2)).toEqual(['--', 'p']);
  });

  it('names a 401 and a rate limit in plain words', () => {
    expect(codexErrorText('unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses')).toBe(CODEX_LOGIN_HINT);
    expect(codexErrorText('stream error: 429 Too Many Requests')).toMatch(/^Codex: Nutzungsgrenze/);
    expect(codexErrorText('model not found, request id: req_1')).toBe('Codex: model not found');
  });
});

describe('codex availability', () => {
  it('tells "not found", "not logged in" and "ready" apart; caches, but asks fresh on request', async () => {
    const saved = process.env.TESSERA_CODEX_PATH;
    process.env.TESSERA_CODEX_PATH = path.join(dir, 'fehlt');
    const missing = await new CodexProvider().info();
    expect(missing).toMatchObject({ available: false, hint: expect.stringContaining('nicht gefunden') });
    process.env.TESSERA_CODEX_PATH = saved;

    await script({ login: 'out' });
    const p = new CodexProvider();
    expect(await p.info()).toMatchObject({ available: false, hint: CODEX_LOGIN_HINT });
    await script({ login: 'in' });
    expect((await p.info()).available).toBe(false); // from the cache
    expect(await p.info({ fresh: true })).toMatchObject({ available: true, hint: expect.stringContaining('nur lesend') });
  });
});
