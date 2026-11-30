import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GROK_BWRAP_HINT, GROK_LOGIN_HINT, GROK_NO_SANDBOX, GrokProvider, grokArgs, grokErrorText, grokPermissionArgs } from '../server/agents/providers/grok';
import type { TurnInput } from '../server/agents/providers/types';
import { fakeCli, jsonLine as line, startTurn } from './fake-cli';
import { tmpDir } from './helpers';
import { until } from './harness';

const FIX = path.join(__dirname, 'fixtures');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let dir: string;
let fake: Awaited<ReturnType<typeof fakeCli>>;
let savedPath: string | undefined;

const turn = (input: Partial<TurnInput> = {}) => startTurn(new GrokProvider(), { cwd: dir, ...input }).ended;
const fixture = (name: string) => fs.readFile(path.join(FIX, name), 'utf8');

beforeAll(async () => {
  dir = await tmpDir('fake-grok-');
  fake = await fakeCli(dir, 'grok');
  process.env.TESSERA_GROK_PATH = fake.bin;
  savedPath = process.env.PATH;
});

afterAll(async () => {
  delete process.env.TESSERA_GROK_PATH;
  process.env.PATH = savedPath;
  await fs.rm(dir, { recursive: true, force: true });
});

afterEach(() => vi.restoreAllMocks());

describe('grok adapter against recorded runs of CLI 1.0.92 without login', () => {
  it('the "error" line and exit 1 become the German login hint; no session is kept', async () => {
    const stdout = await fixture('grok-noauth.stdout.jsonl');
    expect(stdout).toContain('"type":"error"');
    await fake.script({ stdout, stderr: await fixture('grok-noauth.stderr.txt'), exit: Number((await fixture('grok-noauth.exit')).trim()) });
    const r = await turn();
    expect(r.error).toBe(GROK_LOGIN_HINT);
    expect(r.error).toMatch(/^Grok ist nicht angemeldet: /);
    // The id the adapter chose up front is only announced once the conversation exists.
    expect(r.sessions).toEqual([]);
    expect(r.text).toBe('');
  });

  it('the refusal to start a sandbox without bubblewrap says what to install', async () => {
    await fake.script({ stderr: await fixture('grok-no-bwrap.stderr.txt'), exit: Number((await fixture('grok-no-bwrap.exit')).trim()) });
    expect((await turn()).error).toBe(GROK_BWRAP_HINT);
  });
});

// Event shapes of a turn that reaches the model: after the CLI's own guide (14-headless-mode.md, "streaming-json"),
// not seen in a real run here.
const okTurn = (end: Record<string, unknown> = {}, extra: string[] = []) =>
  [
    line({ type: 'thought', data: 'Ich sehe mir ' }),
    line({ type: 'thought', data: 'den Ordner an.' }),
    line({ type: 'text', data: 'Ich sehe ' }),
    line({ type: 'text', data: 'nach.' }),
    line({ type: 'tool_call', toolCallId: 'c1', title: 'Read', kind: 'read', status: 'in_progress', toolName: 'read_file', rawInput: { path: 'src/main.rs' }, content: [], locations: [] }),
    line({ type: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [], rawOutput: { lines: 42 }, locations: [] }),
    line({ type: 'usage', messageId: 'resp_1', stopReason: 'tool_use', usage: { input_tokens: 400, output_tokens: 20 } }),
    line({ type: 'tool_call', toolCallId: 'c2', title: 'Write', kind: 'edit', status: 'pending', toolName: 'write', rawInput: { path: 'neu.txt' }, content: [], locations: [{ path: 'neu.txt' }] }),
    line({ type: 'tool_call_update', toolCallId: 'c2', status: 'completed', content: [{ type: 'diff', path: 'neu.txt', newText: 'x' }], locations: [] }),
    line({ type: 'tool_call', toolCallId: 'c3', title: 'npm test', kind: 'execute', status: 'in_progress', toolName: 'run_terminal_command', rawInput: { command: 'npm test' }, content: [], locations: [] }),
    line({ type: 'tool_call_update', toolCallId: 'c3', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'permission required' } }], locations: [] }),
    line({ type: 'plan', entries: [{ content: 'Tests reparieren', status: 'pending' }] }),
    ...extra,
    line({ type: 'text', data: 'Fertig.' }),
    line({
      type: 'end',
      stopReason: 'end_turn',
      sessionId: 'vom-cli',
      requestId: 'r1',
      cwd: '/repo',
      num_turns: 3,
      usage: { input_tokens: 7210, cache_read_input_tokens: 41000, cache_creation_input_tokens: 90, output_tokens: 1893, reasoning_tokens: 412, total_tokens: 50193 },
      modelUsage: { 'grok-4.6': { inputTokens: 7210, outputTokens: 1893, cacheReadInputTokens: 41000, modelCalls: 3, costUSD: 0.0127 } },
      total_cost_usd: 0.0127,
      ...end,
    }),
  ].join('\n');

describe('grok adapter against a fake program printing the documented events', () => {
  it('streams text, thinking, tool calls, a file change, a plan, usage with costs and the session', async () => {
    await fake.script({ stdout: okTurn(), exit: 0 });
    const r = await turn();
    expect(r.error).toBeUndefined();
    expect(r.text).toBe('Ich sehe nach.\n\nFertig.');
    expect(r.steps.map((s) => [s.kind, s.label, s.ok, !!s.endedAt])).toEqual([
      ['think', 'denkt nach', true, true],
      ['read', 'liest main.rs', true, true],
      ['create', 'legt neu.txt an', true, true],
      ['run', 'führt npm test aus', false, true],
      ['think', 'plant die nächsten Schritte', true, true],
    ]);
    expect(r.steps[1].output).toBe('{"lines":42}');
    expect(r.steps[3].output).toBe('permission required');
    expect(r.steps[4].detail).toBe('Tests reparieren');
    // The sums of `end`, not the per-response `usage` lines; uncached input plus cache writes, cache hits apart.
    expect(r.usage).toEqual([{ inputTokens: 7300, outputTokens: 1893, cacheReadTokens: 41000, costUsd: 0.0127, model: 'grok-4.6' }]);
    // First the id handed to the CLI with -s, then the one the CLI names itself.
    const { args } = await fake.argv();
    expect(r.sessions).toEqual([args.find((a) => a.startsWith('--session-id='))!.slice('--session-id='.length), 'vom-cli']);
    expect(r.sessions[0]).toMatch(UUID);
  });

  it('an error the CLI got over does not fail a turn that ends normally; an early stop reason does', async () => {
    await fake.script({ stdout: okTurn({}, [line({ type: 'error', message: 'connection reset, retrying' })]), exit: 0 });
    expect((await turn()).error).toBeUndefined();

    await fake.script({ stdout: okTurn({ stopReason: 'max_tokens' }), exit: 0 });
    expect((await turn()).error).toBe('Grok: Zug endete vorzeitig (max_tokens)');

    await fake.script({ stdout: okTurn({ stopReason: 'hook_stopped', error: 'Agent stopped by global/50-guard: build is frozen' }), exit: 1 });
    expect((await turn()).error).toBe('Grok: Agent stopped by global/50-guard: build is frozen');
  });

  it('without costs in "end" none are reported; unknown event types are logged once, junk lines ignored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = ['kein JSON', line({ type: 'available_commands', tools: [] }), line({ type: 'auto_compact_started' }), line({ type: 'neu' }), line({ type: 'neu' }), line(null), line({ type: 'text', data: 'ok' }), line({ type: 'end', stopReason: 'end_turn', sessionId: 's', usage: { input_tokens: 5, output_tokens: 1 }, cost_is_partial: true })].join('\n');
    await fake.script({ stdout: out, exit: 0 });
    const r = await turn({ model: 'grok-4.5' });
    expect(r.text).toBe('ok');
    expect(r.usage).toEqual([{ inputTokens: 5, outputTokens: 1, cacheReadTokens: 0, model: 'grok-4.5' }]);
    const logged = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('unbekanntes Ereignis'));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('neu');
  });

  it('stop ends the turn without an error, closes open steps and keeps the session for the next turn', async () => {
    const out = [line({ type: 'text', data: 'Moment' }), line({ type: 'tool_call', toolCallId: 'c1', kind: 'execute', status: 'in_progress', toolName: 'run_terminal_command', rawInput: { command: 'sleep 60' } })].join('\n');
    await fake.script({ stdout: out, hang: true });
    const t = startTurn(new GrokProvider(), { cwd: dir });
    await until(() => t.live.steps.length === 1);
    const started = Date.now();
    t.handle.stop();
    const r = await t.ended;
    expect(Date.now() - started).toBeLessThan(2500);
    expect(r.error).toBeUndefined();
    expect(r.steps[0]).toMatchObject({ label: 'führt sleep 60 aus', ok: false, endedAt: expect.any(Number) });
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0]).toMatch(UUID);
  });
});

describe('grok command line (checked against `grok help` 1.0.92)', () => {
  const done = line({ type: 'end', stopReason: 'end_turn', sessionId: 's' });

  it('closes stdin and hands over the prompt in a file: line break, leading dash, a command word, a leading slash', async () => {
    const prompt = '/update -p models\nZweite Zeile --always-approve';
    await fake.script({ stdout: done, exit: 0 });
    await turn({ prompt, permission: 'edits', model: 'grok-4.6', effort: 'xhigh', addDirs: ['/tmp/extra'] });
    const { args, stdin, promptFile } = await fake.argv();
    expect(stdin).toBe('');
    expect(promptFile).toBe(prompt);
    expect(args.join(' ')).not.toContain('Zweite Zeile');
    const file = args[1];
    expect(args).toEqual(['--prompt-file', file, '--verbatim', '--output-format', 'streaming-json', `--cwd=${dir}`, '--model=grok-4.6', '--effort=xhigh', '--permission-mode', 'acceptEdits', '--sandbox', 'workspace', expect.stringMatching(/^--session-id=[0-9a-f-]{36}$/), '--add-dir=/tmp/extra']);
    // The file with the prompt is gone when the turn is over.
    await until(async () => !(await fs.stat(file).catch(() => null)));
  });

  it('a follow-up resumes the session and names neither a new id nor folders (the CLI keeps those of the first turn)', async () => {
    await fake.script({ stdout: done, exit: 0 });
    await turn({ sessionId: 'abc', addDirs: ['/tmp/extra'] });
    const { args } = await fake.argv();
    expect(args.at(-1)).toBe('--resume=abc');
    expect(args.join(' ')).not.toMatch(/--session-id|--add-dir/);
  });

  it('N2: model, effort and session never become an option of their own', () => {
    const first = grokArgs({ cwd: '/w', permission: 'ask', model: '--permission-mode=bypassPermissions', effort: '--sandbox=off' as never, addDirs: ['--yolo'] }, '/tmp/p.txt', 'id', 'linux');
    expect(first).toEqual(['--prompt-file', '/tmp/p.txt', '--verbatim', '--output-format', 'streaming-json', '--cwd=/w', '--model=--permission-mode=bypassPermissions', '--permission-mode', 'plan', '--sandbox', 'read-only', '--session-id=id', '--add-dir=--yolo']);
    expect(grokArgs({ cwd: '/w', permission: 'ask', sessionId: '--always-approve' }, '/tmp/p.txt', 'id', 'linux').at(-1)).toBe('--resume=--always-approve');
  });

  it('maps permissions onto mode and sandbox; everything allowed never without the sandbox', () => {
    const linux = (p: TurnInput['permission']) => grokPermissionArgs(p, 'linux');
    expect(linux('readonly')).toEqual(['--permission-mode', 'plan', '--sandbox', 'read-only']);
    expect(linux('ask')).toEqual(['--permission-mode', 'plan', '--sandbox', 'read-only']);
    expect(linux('edits')).toEqual(['--permission-mode', 'acceptEdits', '--sandbox', 'workspace']);
    expect(linux('full')).toEqual(['--permission-mode', 'bypassPermissions', '--sandbox', 'workspace']);
    expect(grokPermissionArgs('full', 'darwin')).toEqual(linux('full'));
    // Windows has no sandbox: the modes that cannot change everything run without the flag …
    expect(grokPermissionArgs('readonly', 'win32')).toEqual(['--permission-mode', 'plan']);
    expect(grokPermissionArgs('edits', 'win32')).toEqual(['--permission-mode', 'acceptEdits']);
    for (const p of ['readonly', 'ask', 'edits', 'full'] as const) {
      const args = grokArgs({ cwd: '/w', permission: p }, '/tmp/p.txt', 'id', 'linux');
      expect(args).toContain('--sandbox');
      expect(args).not.toContain('--always-approve');
      expect(args).not.toContain('--yolo');
      expect(args.includes('bypassPermissions')).toBe(p === 'full');
    }
  });

  it('… and "everything allowed" is refused there before anything starts', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      await fs.rm(path.join(dir, 'argv.json'), { force: true });
      const r = await turn({ permission: 'full' });
      expect(r.error).toBe(GROK_NO_SANDBOX);
      expect(await fs.stat(path.join(dir, 'argv.json')).catch(() => null)).toBeNull();
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('names a missing login, a fixed sandbox, a lost session and a rate limit in plain words', () => {
    expect(grokErrorText('No cached credentials found. Run `grok login` first.')).toBe(GROK_LOGIN_HINT);
    // Pieced together from the texts in the program of 1.0.92; not seen in a real run.
    expect(grokErrorText("cannot resume with sandbox 'workspace': it was created with 'read-only'. Omit --sandbox to resume with 'read-only', or start a new session to use 'workspace'")).toContain('Sandbox steht seit dem ersten Zug fest');
    expect(grokErrorText('No session found with ID: abc')).toContain('kennt das frühere Gespräch');
    expect(grokErrorText('429 Too Many Requests')).toMatch(/^Grok: Nutzungsgrenze/);
    expect(grokErrorText('invalid reasoning effort: riesig\nmehr')).toBe('Grok: invalid reasoning effort: riesig');
  });
});

describe('grok availability (`grok models`, no request to a model)', () => {
  const withBwrap = async () => {
    await fs.writeFile(path.join(dir, 'bwrap'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    process.env.PATH = `${dir}${path.delimiter}${savedPath}`;
  };

  it('tells "not installed", "not logged in" and "ready" apart; fixed models without a login, listed ones with', async () => {
    await withBwrap();
    process.env.TESSERA_GROK_PATH = path.join(dir, 'fehlt');
    const missing = await new GrokProvider().info();
    expect(missing).toMatchObject({ id: 'grok', name: 'Grok', available: false, hint: expect.stringContaining('npm i -g @xai-official/grok') });
    expect(missing.hint).not.toMatch(/angemeldet|login/i);
    process.env.TESSERA_GROK_PATH = fake.bin;

    await fake.script({ answers: { models: await fixture('grok-models.stdout.txt') } });
    const p = new GrokProvider();
    const out = await p.info();
    expect(out).toMatchObject({ available: false, hint: GROK_LOGIN_HINT, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] });
    expect(out.models.map((m) => m.id)).toEqual(['default', 'grok-4.6', 'grok-4.5']);

    await fake.script({ answers: { models: 'You are using XAI_API_KEY.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5\n  - grok-code-2\n' } });
    expect((await p.info()).available).toBe(false); // from the cache
    const ready = await p.info({ fresh: true });
    expect(ready).toMatchObject({ available: true, hint: expect.stringContaining('nur lesend') });
    expect(ready.models.map((m) => m.id)).toEqual(['default', 'grok-4.6', 'grok-4.5', 'grok-code-2']);
  });

  it.runIf(process.platform === 'linux')('on Linux a login without bubblewrap is not enough: every turn runs in the sandbox', async () => {
    await fs.rm(path.join(dir, 'bwrap'), { force: true });
    // Only folders without a bubblewrap; the fake program is found through TESSERA_GROK_PATH and runs with this node.
    process.env.PATH = path.dirname(process.execPath);
    await fake.script({ answers: { models: 'You are using XAI_API_KEY.\n\nAvailable models:\n  * grok-4.6 (default)\n' } });
    const out = await new GrokProvider().info();
    process.env.PATH = savedPath;
    expect(out).toMatchObject({ available: false, hint: GROK_BWRAP_HINT });
    expect(out.hint).not.toMatch(/angemeldet|login/i);
  });
});
