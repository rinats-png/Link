import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentAnswer } from '@shared/types';
import { classifyCommand, commandDecision, CTL_PATH, isProtectedPath, toolDecision, type ToolContext } from '../server/agents/permissions';
import { commandSummary, labelForTool } from '../server/agents/labels';
import { AlwaysRules, describeRule, ruleFor, ruleMatches } from '../server/agents/always';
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
  dir = await tmpDir('tessera-agents-sec-');
  work = path.join(dir, 'work');
  vault = path.join(dir, 'vault');
  outside = path.join(dir, 'outside');
  for (const d of [work, path.join(work, '.git'), path.join(vault, '.tessera'), outside]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(outside, 'x.txt'), 'x');
  await fs.symlink(outside, path.join(work, 'link-out'));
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
  ])('%j reaches outside or a secret → ask (also readonly)', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('sensitive');
    expect(commandDecision('readonly', cmd, pctx())).toBe('ask');
    expect(commandDecision('ask', cmd, pctx())).toBe('ask');
    expect(commandDecision('edits', cmd, pctx())).toBe('ask');
    expect(commandDecision('full', cmd, pctx())).toBe('allow');
  });
  it.each(['cat src/a.ts', 'ls -la', 'git show HEAD:package.json', 'git diff HEAD~1', 'cat README.md'])(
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
    ['.tessera/settings.json'],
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
  it("the vault's .tessera/ is refused in every mode below full", async () => {
    const f = { file_path: path.join(vault, '.tessera', 'settings.json'), content: '{}' };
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
  it('WebFetch/WebSearch ask in readonly and ask, not in edits/full', async () => {
    for (const t of ['WebFetch', 'WebSearch']) {
      expect(await toolDecision('readonly', t, { url: 'https://x.example' }, ctx)).toBe('ask');
      expect(await toolDecision('ask', t, { url: 'https://x.example' }, ctx)).toBe('ask');
      expect(await toolDecision('edits', t, { url: 'https://x.example' }, ctx)).toBe('allow');
      expect(await toolDecision('full', t, { url: 'https://x.example' }, ctx)).toBe('allow');
    }
  });
});

describe('H2: "Immer erlauben" kept by Tessera', () => {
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
    await rules.add('A.chat', { tool: 'Bash', command: 'make' });
    expect(await rules.matches('A.chat', 'Bash', { command: 'make' }, work)).toBe(true);
    expect(await rules.matches('B.chat', 'Bash', { command: 'make' }, work)).toBe(false);
  });
});

/** Runs one Claude turn against the stand-in SDK and returns the options it got. */
async function claudeTurn(permission: TurnInput['permission'], cwd: string, stateDir: string, answers: AgentAnswer[] = [], asked: AskRequest[] = []) {
  process.env.TESSERA_CLAUDE_PATH = '/bin/true';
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
      const { options } = await claudeTurn(mode, work, path.join(vault, '.tessera'));
      expect(options.settingSources).toEqual(['user']);
      expect(options.hooks?.PreToolUse?.length).toBe(1);
      expect(options.systemPrompt.append).toContain('Projektregel: immer Tabs.');
      expect(options.permissionMode).toBe('default');
    }
    const { options } = await claudeTurn('full', work, path.join(vault, '.tessera'));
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

  it('readonly: a hook denies writes even when the CLI would allow them; a project allow rule changes nothing', async () => {
    const { options } = await claudeTurn('readonly', work, path.join(dir, 'state-git'));
    const deny = await options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'touch x' } }, 'id', {
      signal: new AbortController().signal,
    });
    expect(deny.hookSpecificOutput.permissionDecision).toBe('deny');
  });

  it('"Immer erlauben" on a command is Tessera’s rule for this chat (not written into the working folder)', async () => {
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
    process.env.TESSERA_CODEX_PATH = fake;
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

  it('tessera-ctl: showing and placing run in edits, starting agents asks; the path must match exactly', () => {
    const place = `node ${ctl} place "Countdown.html" --canvas "Beispiel/Board.canvas" 2>&1; echo "exit=$?"; cat Beispiel/Board.canvas | head -c 3000`;
    expect(classifyCommand(place, pctx())).toBe('tool');
    expect(commandDecision('edits', place, pctx())).toBe('allow');
    expect(commandDecision('ask', place, pctx())).toBe('ask');
    expect(commandDecision('readonly', place, pctx())).toBe('deny');
    for (const sub of ['status', 'ls', 'results x.chat', 'help']) expect(commandDecision('edits', `node ${ctl} ${sub}`, pctx())).toBe('allow');
    for (const sub of ['spawn x', 'send a.chat hi', 'stop a.chat', 'flow start a.canvas g']) expect(commandDecision('edits', `node ${ctl} ${sub}`, pctx())).toBe('ask');
    expect(commandDecision('edits', 'node /tmp/evil/bin/tessera-ctl.mjs status', pctx())).toBe('ask');
    expect(commandDecision('edits', 'node tessera-ctl.mjs status', pctx())).toBe('ask');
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
