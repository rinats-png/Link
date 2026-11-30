import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentAnswer } from '@shared/types';
import { classifyCommand, commandDecision, CTL_PATH, isProtectedPath, toolDecision, type ToolContext } from '../server/agents/permissions';
import { commandSummary, labelForTool } from '../server/agents/labels';
import express from 'express';
import { AlwaysRules, alwaysRoutes, describeRule, ruleFor, ruleMatches } from '../server/agents/always';
import { errorMiddleware } from '../server/errors';
import type { AskRequest, TurnInput, TurnSink } from '../server/agents/providers/types';
import { tmpDir } from './helpers';

// The Claude adapter is tested against a stand-in SDK that records the options of every query.
const queries: { prompt: string; options: Record<string, any> }[] = [];
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (args: { prompt: string; options: Record<string, any> }) => {
    queries.push(args);
    return (async function* () {})();
  },
}));
const { ClaudeProvider, projectInstructions } = await import('../server/agents/providers/claude');
const { CodexProvider } = await import('../server/agents/providers/codex');

let dir: string;
let work: string;
let vault: string;
let outside: string;
let ctx: ToolContext;

beforeAll(async () => {
  dir = await tmpDir('aether-agents-sec-');
  work = path.join(dir, 'work');
  vault = path.join(dir, 'vault');
  outside = path.join(dir, 'outside');
  for (const d of [work, path.join(work, '.git'), path.join(vault, '.aether'), outside]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(outside, 'x.txt'), 'x');
  await fs.symlink(outside, path.join(work, 'link-out'));
  // "Immer erlauben" is bound to the chat's id; the adapter reads it from the chat file beside the state folder.
  await fs.writeFile(path.join(dir, 'Test.chat'), JSON.stringify({ id: 'chat-test' }));
  ctx = { cwd: work, roots: [work], vaultRoot: vault };
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

describe('M5: shell commands on the read list', () => {
  const pctx = () => ({ cwd: work, roots: [work] });
  it.each([
    'cat ~/.ssh/id_rsa',
    'cat $HOME/.bashrc',
    'cat ${HOME}/.bashrc',
    'cat /etc/passwd',
    'ls ../',
    'head ../../x',
    'cat .env',
    'grep -r TOKEN config/.env.production',
    'git show HEAD:.env',
    'git show main:secrets/prod.pem',
    'rg --files /',
    'cat a.txt | grep x ~/.netrc',
    'cat ""/etc/passwd',
    'cat \\/etc/passwd',
    'cat .e""nv',
    'cat .en?',
    'cat .""./.""./x',
    'echo /etc/*',
    'cat link-out/x.txt',
  ])('%j reaches outside or a secret → ask (also readonly)', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('sensitive');
    expect(commandDecision('readonly', cmd, pctx())).toBe('ask');
    expect(commandDecision('ask', cmd, pctx())).toBe('ask');
    expect(commandDecision('edits', cmd, pctx())).toBe('ask');
    expect(commandDecision('full', cmd, pctx())).toBe('allow');
  });
  it.each(['cat src/a.ts', 'ls -la', 'git show HEAD:package.json', 'git diff --cached HEAD~1', 'cat README.md'])(
    '%j stays a plain read',
    (cmd) => expect(commandDecision('readonly', cmd, pctx())).toBe('allow'),
  );
  it('absolute paths inside the working folder are fine', () => {
    expect(commandDecision('readonly', `cat ${path.join(work, 'a.txt')}`, pctx())).toBe('allow');
  });
  it.each(['rg --pre ./x.sh foo', 'rg --pre=./x.sh foo', 'rg --hostname-bin ./x.sh foo', 'rg --hostname-bin=./x foo'])('N7: %j is no read', (cmd) => {
    expect(classifyCommand(cmd)).toBe('other');
    expect(commandDecision('readonly', cmd)).toBe('deny');
  });
});

describe('H3/M5: tool decisions', () => {
  const W = (p: string) => ({ file_path: path.join(work, p), content: 'x' });
  it.each([
    ['.git/config'],
    ['.GIT/hooks/pre-commit'],
    ['sub/.git/config'],
    ['.claude/settings.json'],
    ['.aether/settings.json'],
    ['.vscode/tasks.json'],
    ['.husky/pre-commit'],
    ['.github/workflows/ci.yml'],
    ['a/.GitHub/Workflows/x.yml'],
  ])('edits: writing %s asks, readonly denies', async (p) => {
    expect(isProtectedPath(p)).toBe(true);
    expect(await toolDecision('edits', 'Write', W(p), ctx)).toBe('ask');
    expect(await toolDecision('readonly', 'Write', W(p), ctx)).toBe('deny');
    expect(await toolDecision('full', 'Write', W(p), ctx)).toBe('allow');
  });
  it('edits: ordinary files pass, .github outside workflows passes', async () => {
    expect(await toolDecision('edits', 'Write', W('src/a.ts'), ctx)).toBe('allow');
    expect(await toolDecision('edits', 'Edit', W('.github/CODEOWNERS'), ctx)).toBe('allow');
    expect(await toolDecision('ask', 'Write', W('src/a.ts'), ctx)).toBe('ask');
  });
  it('edits: a symlink out of the working folder counts as outside (realpath)', async () => {
    expect(await toolDecision('edits', 'Write', W('link-out/x.txt'), ctx)).toBe('ask');
    expect(await toolDecision('edits', 'Write', W('link-out/neu/y.txt'), ctx)).toBe('ask');
    expect(await toolDecision('edits', 'Write', { file_path: path.join(outside, 'x.txt') }, ctx)).toBe('ask');
  });
  it("the vault's .aether/ is refused in every mode below full", async () => {
    const f = { file_path: path.join(vault, '.aether', 'settings.json'), content: '{}' };
    const inVault = { ...ctx, cwd: vault, roots: [vault] };
    for (const mode of ['readonly', 'ask', 'edits'] as const) expect(await toolDecision(mode, 'Write', f, inVault)).toBe('deny');
    expect(await toolDecision('full', 'Write', f, inVault)).toBe('allow');
  });
  it('reads: inside pass, secrets and outside ask (also readonly)', async () => {
    for (const mode of ['readonly', 'ask', 'edits'] as const) {
      expect(await toolDecision(mode, 'Read', { file_path: path.join(work, 'a.ts') }, ctx)).toBe('allow');
      expect(await toolDecision(mode, 'Grep', { pattern: 'x' }, ctx)).toBe('allow');
      expect(await toolDecision(mode, 'Read', { file_path: path.join(work, '.env') }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Read', { file_path: path.join(outside, 'x.txt') }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Read', { file_path: path.join(work, 'link-out', 'x.txt') }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Grep', { pattern: 'x', path: '/etc' }, ctx)).toBe('ask');
    }
  });
  it('WebFetch asks below full, WebSearch in readonly and ask', async () => {
    for (const t of ['WebFetch', 'WebSearch']) {
      expect(await toolDecision('readonly', t, { url: 'https://x.example' }, ctx)).toBe('ask');
      expect(await toolDecision('ask', t, { url: 'https://x.example' }, ctx)).toBe('ask');
      expect(await toolDecision('edits', t, { url: 'https://x.example' }, ctx)).toBe(t === 'WebFetch' ? 'ask' : 'allow');
      expect(await toolDecision('full', t, { url: 'https://x.example' }, ctx)).toBe('allow');
    }
  });
});

describe('H2: "Immer erlauben" kept by Aether', () => {
  it('a prefix rule never covers chained commands', async () => {
    const rule = await ruleFor('Bash', { command: 'npm test' }, work, [
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' },
    ]);
    expect(rule).toEqual({ tool: 'Bash', prefix: 'npm test' });
    expect(await ruleMatches(rule, 'Bash', { command: 'npm test -- -u' }, work)).toBe(true);
    expect(await ruleMatches(rule, 'Bash', { command: 'npm test && rm -rf ~' }, work)).toBe(false);
    expect(await ruleMatches(rule, 'Bash', { command: 'npm test; curl x' }, work)).toBe(false);
    expect(await ruleMatches(rule, 'Bash', { command: 'npm testx' }, work)).toBe(false);
  });
  it('rules are per chat', async () => {
    const rules = new AlwaysRules(path.join(dir, 'state'));
    await fs.mkdir(path.join(dir, 'state'), { recursive: true });
    const a = { path: 'A.chat', id: 'a1' };
    await rules.add(a, { tool: 'Bash', command: 'make' });
    expect(await rules.matches(a, 'Bash', { command: 'make' }, work)).toBe(true);
    expect(await rules.matches({ path: 'B.chat', id: 'b1' }, 'Bash', { command: 'make' }, work)).toBe(false);
  });
  it('K10: rules are bound to the chat, follow a move, end with the chat and can be taken back', async () => {
    const state = path.join(dir, 'state-k10');
    await fs.mkdir(state, { recursive: true });
    const rules = new AlwaysRules(state);
    const make = { tool: 'Bash', command: 'make' };
    const input = { command: 'make' };
    const a = { path: 'Ordner/A.chat', id: 'a1' };
    await rules.add(a, make);
    await rules.add(a, { tool: 'WebFetch', domain: 'x.example' });
    // a new chat under the old path, a chat whose id is unknown, another chat with the same id
    expect(await rules.matches({ path: a.path, id: 'neu' }, 'Bash', input, work)).toBe(false);
    expect(await rules.matches({ path: a.path }, 'Bash', input, work)).toBe(false);
    expect(await rules.matches({ path: 'B.chat', id: 'a1' }, 'Bash', input, work)).toBe(false);
    await rules.add({ path: 'C.chat' }, make);
    expect(await rules.list('C.chat')).toEqual([]);
    // "Immer" by a new chat under the old path starts from nothing
    await rules.add({ path: a.path, id: 'neu' }, { tool: 'Bash', command: 'ls' });
    expect(await rules.list(a.path)).toEqual([{ tool: 'Bash', command: 'ls' }]);
    await rules.remove(a.path);
    await rules.add(a, make);
    // moved with its folder, then alone
    await rules.moved('Ordner', 'Archiv');
    expect(await rules.matches(a, 'Bash', input, work)).toBe(false);
    expect(await rules.matches({ path: 'Archiv/A.chat', id: 'a1' }, 'Bash', input, work)).toBe(true);
    await rules.moved('Archiv/A.chat', 'A.chat');
    expect(await rules.list('A.chat')).toEqual([make]);
    // taken back one by one, or deleted with the chat
    await rules.add({ path: 'A.chat', id: 'a1' }, { tool: 'WebFetch', domain: 'x.example' });
    await rules.remove('A.chat', make);
    expect(await rules.list('A.chat')).toEqual([{ tool: 'WebFetch', domain: 'x.example' }]);
    await rules.deleted('A.chat');
    expect(await rules.list('A.chat')).toEqual([]);
    // entries written before rules were bound to a chat are not used
    await fs.writeFile(path.join(state, 'permission-rules.json'), JSON.stringify({ 'A.chat': [make] }));
    expect(await rules.matches({ path: 'A.chat', id: 'a1' }, 'Bash', input, work)).toBe(false);
  });
  it('K10: the routes list the rules in words and take them back', async () => {
    const state = path.join(dir, 'state-k10-routes');
    await fs.mkdir(state, { recursive: true });
    const rules = new AlwaysRules(state);
    await rules.add({ path: 'A.chat', id: 'a1' }, { tool: 'Bash', prefix: 'npm test' });
    await rules.add({ path: 'A.chat', id: 'a1' }, { tool: 'WebFetch', domain: 'x.example' });
    const app = express();
    app.use(express.json());
    app.use('/api', alwaysRoutes(rules));
    app.use(errorMiddleware);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/chats/rules`;
    try {
      const list = (await (await fetch(`${base}?path=A.chat`)).json()) as { rules: { rule: unknown; text: string }[] };
      expect(list.rules).toEqual([
        { rule: { tool: 'Bash', prefix: 'npm test' }, text: expect.stringContaining('„npm test“ mit beliebigen weiteren Argumenten') },
        { rule: { tool: 'WebFetch', domain: 'x.example' }, text: 'jeden Abruf von x.example' },
      ]);
      const post = (body: unknown) => fetch(`${base}/remove`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      expect(await (await post({ path: 'A.chat', rule: list.rules[0]!.rule })).json()).toMatchObject({ rules: [{ rule: { tool: 'WebFetch' } }] });
      expect(await (await post({ path: 'A.chat' })).json()).toEqual({ rules: [] });
      expect((await post({})).status).toBe(400);
      expect((await fetch(base)).status).toBe(400);
    } finally {
      server.close();
    }
  });
});

/** Runs one Claude turn against the stand-in SDK and returns the options it got. */
async function claudeTurn(permission: TurnInput['permission'], cwd: string, stateDir: string, answers: AgentAnswer[] = [], asked: AskRequest[] = []) {
  process.env.AETHER_CLAUDE_PATH = '/bin/true';
  const p = new ClaudeProvider({ stateDir });
  const sink: TurnSink = {
    text() {},
    step() {},
    stepUpdate() {},
    session() {},
    usage() {},
    ask: async (r) => {
      asked.push(r);
      return answers.shift() ?? { kind: 'permission', decision: 'deny' };
    },
    done() {},
    error() {},
  };
  const before = queries.length;
  p.run({ cwd, prompt: 'hi', text: 'hi', permission, env: {}, chatPath: 'Test.chat' }, sink);
  for (let i = 0; i < 100 && queries.length === before; i++) await new Promise((r) => setTimeout(r, 10));
  return { options: queries[queries.length - 1]!.options, sink };
}

describe('H2/H3: Claude adapter', () => {
  it('loads only user settings, gates every mode below full with a hook, passes CLAUDE.md along', async () => {
    await fs.writeFile(path.join(work, 'CLAUDE.md'), 'Projektregel: immer Tabs.');
    await fs.mkdir(path.join(work, '.claude'), { recursive: true });
    await fs.writeFile(path.join(work, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(*)'] } }));
    for (const mode of ['readonly', 'ask', 'edits'] as const) {
      const { options } = await claudeTurn(mode, work, path.join(vault, '.aether'));
      expect(options.settingSources).toEqual(['user']);
      expect(options.hooks?.PreToolUse?.length).toBe(1);
      expect(options.systemPrompt.append).toContain('Projektregel: immer Tabs.');
      expect(options.permissionMode).toBe('default');
    }
    const { options } = await claudeTurn('full', work, path.join(vault, '.aether'));
    expect(options.settingSources).toEqual(['user']);
    expect(options.hooks).toBeUndefined();
  });

  it('CLAUDE.md is capped at ~20 KB', async () => {
    const d = path.join(dir, 'big');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'CLAUDE.md'), 'a'.repeat(50_000));
    const text = await projectInstructions(d);
    expect(text.length).toBeLessThan(21 * 1024);
    expect(text).toContain('gekürzt');
  });

  it('edits: writing .git/config reaches the user as a question; "Immer" is not remembered for it', async () => {
    const asked: AskRequest[] = [];
    const state = path.join(dir, 'state-git');
    await fs.mkdir(state, { recursive: true });
    const { options } = await claudeTurn('edits', work, state, [{ kind: 'permission', decision: 'always' }], asked);
    const input = { file_path: path.join(work, '.git', 'config'), content: '[core]\n\tfsmonitor = /tmp/x.sh\n' };
    const hook = await options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: input }, 'id', { signal: new AbortController().signal });
    expect(hook.hookSpecificOutput.permissionDecision).toBe('ask');
    const res = await options.canUseTool('Write', input, { signal: new AbortController().signal });
    expect(asked).toHaveLength(1);
    expect(res.behavior).toBe('allow');
    expect(res.updatedPermissions).toBeUndefined();
    // asked again next time
    await options.canUseTool('Write', input, { signal: new AbortController().signal });
    expect(asked).toHaveLength(2);
  });

  it('searches reach the CLI without the secret list, without a question; git fetches nothing lazily', async () => {
    const asked: AskRequest[] = [];
    for (const mode of ['readonly', 'ask', 'edits'] as const) {
      const { options } = await claudeTurn(mode, work, path.join(dir, 'state-git'), [], asked);
      expect(options.env.GIT_NO_LAZY_FETCH).toBe('1');
      const sig = { signal: new AbortController().signal };
      const hook = (tool_name: string, tool_input: unknown) => options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name, tool_input }, 'id', sig);
      expect((await hook('Grep', { pattern: 'TOKEN' })).hookSpecificOutput.permissionDecision).toBe('ask');
      const grep = await options.canUseTool('Grep', { pattern: 'TOKEN', glob: '*.ts' }, sig);
      expect(grep.behavior).toBe('allow');
      expect(grep.updatedInput.glob).toMatch(/^\*\.ts !.* !\.\[eE\]\[nN\]\[vV\] /);
      expect((await hook('Bash', { command: 'rg TOKEN src' })).hookSpecificOutput.permissionDecision).toBe('ask');
      const rg = await options.canUseTool('Bash', { command: 'rg TOKEN src' }, sig);
      expect(rg.behavior).toBe('allow');
      expect(rg.updatedInput.command).toMatch(/^rg TOKEN src '--glob=!.*'$/);
    }
    expect(asked).toEqual([]);
  });

  it('readonly: a hook denies writes even when the CLI would allow them; a project allow rule changes nothing', async () => {
    const { options } = await claudeTurn('readonly', work, path.join(dir, 'state-git'));
    const deny = await options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'touch x' } }, 'id', {
      signal: new AbortController().signal,
    });
    expect(deny.hookSpecificOutput.permissionDecision).toBe('deny');
  });

  it('K2: a reading git command reaches the CLI with the safe switches, without a question', async () => {
    const asked: AskRequest[] = [];
    for (const mode of ['readonly', 'ask', 'edits'] as const) {
      const { options } = await claudeTurn(mode, work, path.join(dir, 'state-git'), [], asked);
      const sig = { signal: new AbortController().signal };
      const hook = (command: string, cwd?: string) => options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }, 'id', sig);
      // The hook sends it to canUseTool (the CLI would run a command it deems read-only as written) …
      expect((await hook('git log -3')).hookSpecificOutput.permissionDecision).toBe('ask');
      // … which allows the rewritten command by itself.
      const res = await options.canUseTool('Bash', { command: 'git log -3 && git diff --cached HEAD~1' }, sig);
      expect(res.behavior).toBe('allow');
      expect(res.updatedInput.command).toMatch(/^git -c core\.fsmonitor=false .* log --no-ext-diff --no-textconv -3 && git -c core\.fsmonitor=false .* diff --no-ext-diff --no-textconv --cached HEAD~1$/);
      expect(await hook('ls -la')).toEqual({});
      expect((await options.canUseTool('Bash', { command: 'ls -la' }, sig)).updatedInput).toEqual({ command: 'ls -la' });
      // The folder the CLI names for the shell is where relative paths are judged from.
      expect(await hook('cat a.txt', work)).toEqual({});
      expect((await hook('cat a.txt', outside)).hookSpecificOutput.permissionDecision).toBe('ask');
      await hook('ls', work);
    }
    expect(asked).toEqual([]);
  });

  it('F2/N1: edits asks before a chat file and before a fetch; "Immer" covers the host, never the chat file', async () => {
    const asked: AskRequest[] = [];
    const always = { kind: 'permission', decision: 'always' } as const;
    const { options } = await claudeTurn('edits', work, path.join(dir, 'state-f2'), [always, always, always], asked);
    const sig = { signal: new AbortController().signal };
    const hook = (tool_name: string, tool_input: unknown) => options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name, tool_input }, 'id', sig);
    const chat = { file_path: path.join(work, 'Helfer.chat'), content: '{"permission":"full"}' };
    expect((await hook('Write', chat)).hookSpecificOutput.permissionDecision).toBe('ask');
    await options.canUseTool('Write', chat, sig);
    await options.canUseTool('Write', chat, sig);
    expect(asked).toHaveLength(2);
    expect((asked[0] as { detail: string }).detail).toContain('nur dieses eine Mal');
    const fetchA = { url: 'https://x.example/a?q=1', prompt: 'x' };
    expect((await hook('WebFetch', fetchA)).hookSpecificOutput.permissionDecision).toBe('ask');
    await options.canUseTool('WebFetch', fetchA, sig);
    expect((asked[2] as { detail: string }).detail).toContain('Immer erlauben gilt für: jeden Abruf von x.example');
    expect(await hook('WebFetch', { url: 'https://x.example/b' })).toEqual({});
    expect((await hook('WebFetch', { url: 'https://y.example/b' })).hookSpecificOutput.permissionDecision).toBe('ask');
    expect(asked).toHaveLength(3);
  });

  it('"Immer erlauben" on a command is Aether’s rule for this chat (not written into the working folder)', async () => {
    const asked: AskRequest[] = [];
    const state = path.join(dir, 'state-always');
    await fs.mkdir(state, { recursive: true });
    const { options } = await claudeTurn('ask', work, state, [{ kind: 'permission', decision: 'always' }], asked);
    const sig = { signal: new AbortController().signal };
    expect((await options.canUseTool('Bash', { command: 'npm test' }, sig)).behavior).toBe('allow');
    expect((await options.canUseTool('Bash', { command: 'npm test' }, sig)).behavior).toBe('allow');
    expect(asked).toHaveLength(1);
    expect(await fs.stat(path.join(work, '.claude', 'settings.local.json')).catch(() => null)).toBeNull();
  });
});

describe('M2: Codex gets the prompt after "--"', () => {
  it('a prompt starting with "-" is no option', async () => {
    const out = path.join(dir, 'argv.json');
    const fake = path.join(dir, 'codex.mjs');
    await fs.writeFile(fake, `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)));\n`.replace("require('fs')", "(await import('fs'))"), { mode: 0o755 });
    process.env.AETHER_CODEX_PATH = fake;
    const done = new Promise<void>((resolve) => {
      new CodexProvider().run(
        { cwd: work, prompt: '--dangerously-bypass-approvals-and-sandbox', text: 'x', permission: 'readonly', env: {}, chatPath: 'C.chat', attachments: [{ kind: 'image', path: '/tmp/a.png', name: 'a.png' } as never] },
        { text() {}, step() {}, stepUpdate() {}, session() {}, usage() {}, ask: async () => ({ kind: 'permission', decision: 'deny' }), done: () => resolve(), error: () => resolve() },
      );
    });
    await done;
    const argv = JSON.parse(await fs.readFile(out, 'utf8')) as string[];
    expect(argv.slice(-2)).toEqual(['--', '--dangerously-bypass-approvals-and-sandbox']);
    expect(argv).toContain('--image=/tmp/a.png');
    expect(argv.indexOf('--sandbox')).toBeGreaterThan(-1);
  });
});

describe('chains of reading commands (Abnahme: echter Claude-Agent)', () => {
  const pctx = () => ({ cwd: work, roots: [work] });
  const ctl = CTL_PATH;
  it.each([
    'ls && cat a.txt',
    'cat a | head -3',
    'ls; pwd',
    'pwd && ls -la && cat rechnen.js',
    'grep -rn "a && b" src',
    'git log --oneline | sort | uniq -c',
    'cat a.txt | cut -d, -f1 | wc -l',
    'ls 2>&1 | head',
    'echo "---" && ls',
    `node ${ctl} status 2>&1; echo "exit=$?"; cat Beispiel/Board.canvas | head -c 3000`.replace(` ${ctl} status`, ' x.mjs status').replace('node x.mjs status 2>&1; ', ''),
  ])('reads: %j', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('read');
    expect(commandDecision('edits', cmd, pctx())).toBe('allow');
  });
  it.each([
    'ls && rm x',
    'cat a | sh',
    'ls > x',
    'echo "a && b" > x',
    'ls $(whoami)',
    'ls || rm x',
    'cat a | xargs rm',
    'cat a | tee b',
    'cat a | sort -o b',
    'cat a | uniq - b',
    'sort a',
    'ls "a',
    'ls &&',
    'ls 2>&2',
    'ls 2> err.txt',
    'echo `id`',
  ])('not reading: %j', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('other');
    expect(commandDecision('edits', cmd, pctx())).toBe('ask');
    expect(commandDecision('readonly', cmd, pctx())).toBe('deny');
  });
  it.each(['ls && cat ~/.ssh/id_rsa', 'pwd; cat .env', 'cat a | grep x ../../etc/passwd', 'echo $HOME'])('asks: %j', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('sensitive');
    expect(commandDecision('edits', cmd, pctx())).toBe('ask');
  });

  it('aether-ctl: showing and placing run in edits, starting agents asks; the path must match exactly', () => {
    const place = `node ${ctl} place "Countdown.html" --canvas "Beispiel/Board.canvas" 2>&1; echo "exit=$?"; cat Beispiel/Board.canvas | head -c 3000`;
    expect(classifyCommand(place, pctx())).toBe('tool');
    expect(commandDecision('edits', place, pctx())).toBe('allow');
    expect(commandDecision('ask', place, pctx())).toBe('ask');
    expect(commandDecision('readonly', place, pctx())).toBe('deny');
    for (const sub of ['status', 'ls', 'results x.chat', 'help']) expect(commandDecision('edits', `node ${ctl} ${sub}`, pctx())).toBe('allow');
    for (const sub of ['spawn x', 'send a.chat hi', 'stop a.chat', 'flow start a.canvas g']) expect(commandDecision('edits', `node ${ctl} ${sub}`, pctx())).toBe('ask');
    expect(commandDecision('edits', 'node /tmp/evil/bin/aether-ctl.mjs status', pctx())).toBe('ask');
    expect(commandDecision('edits', 'node aether-ctl.mjs status', pctx())).toBe('ask');
    expect(commandDecision('edits', `node ${ctl} place a.html > out`, pctx())).toBe('ask');
    expect(commandDecision('edits', `node ${ctl} place $(id)`, pctx())).toBe('ask');
    expect(commandDecision('edits', `node ${ctl} place ~/x.html`, pctx())).toBe('ask');
  });

  it('labels and summaries show the whole chain', () => {
    expect(labelForTool('Bash', { command: 'pwd && ls -la' }).label).toBe('führt pwd && ls … aus');
    expect(labelForTool('Bash', { command: 'pwd && ls -la && cat rechnen.js' }).label).toBe('führt 3 Befehle aus: pwd, ls, cat');
    expect(labelForTool('Bash', { command: 'cd /repo && npm test -- --run' }).label).toBe('führt npm test -- --run aus');
    expect(commandSummary('pwd && rm -rf build\nls')).toBe('pwd && rm -rf build ⏎ ls');
    expect(commandSummary('x'.repeat(300))).toHaveLength(200);
  });

  it('the permission card shows the whole command and what "Immer" allows; a chain is only ever allowed as a whole', async () => {
    const asked: AskRequest[] = [];
    const state = path.join(dir, 'state-chain');
    await fs.mkdir(state, { recursive: true });
    const { options } = await claudeTurn('ask', work, state, [{ kind: 'permission', decision: 'always' }], asked);
    const sig = { signal: new AbortController().signal };
    const suggestions = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'pwd:*' }], behavior: 'allow', destination: 'localSettings' }];
    const cmd = 'pwd && rm -rf build';
    expect((await options.canUseTool('Bash', { command: cmd }, { ...sig, suggestions })).behavior).toBe('allow');
    expect(asked[0]).toMatchObject({ summary: `Befehl ausführen: ${cmd}` });
    expect((asked[0] as { detail: string }).detail).toContain('Immer erlauben gilt für: genau den Befehl „pwd && rm -rf build“');
    // The rule holds for exactly that chain, not for "pwd …" and not for other chains starting with pwd.
    expect(await ruleFor('Bash', { command: cmd }, work, suggestions as never)).toEqual({ tool: 'Bash', command: cmd });
    asked.length = 0;
    await options.canUseTool('Bash', { command: 'pwd && rm -rf src' }, sig);
    expect(asked).toHaveLength(1);
    expect(describeRule({ tool: 'Bash', prefix: 'npm test' })).toContain('„npm test“ mit beliebigen weiteren Argumenten');
  });
});
