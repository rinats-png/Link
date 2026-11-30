import { execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classifyCommand, commandDecision, CTL_PATH, hardenedCommand, isProtectedPath, toolDecision, type ToolContext } from '../server/agents/permissions';
import { tmpDir } from './helpers';

let dir: string;
let work: string;
let vault: string;
let ctx: ToolContext;
const pctx = () => ({ cwd: work, roots: [work] });

beforeAll(async () => {
  dir = await tmpDir('gate-');
  work = path.join(dir, 'work');
  vault = path.join(dir, 'vault');
  for (const d of [path.join(work, 'src'), path.join(work, '.git'), path.join(work, 'sub'), path.join(vault, '.tessera')]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(work, '.env'), 'DUMMY=1\n');
  await fs.writeFile(path.join(work, '.git', 'config'), '[core]\n');
  await fs.writeFile(path.join(work, 'src', 'a.ts'), 'export {};\n');
  await fs.writeFile(path.join(work, 'sub', 'secrets.yaml'), 'dummy: 1\n');
  // A second name for the same file (what an 8.3 short name is on Windows).
  await fs.symlink('.env', path.join(work, 'ENV~1'));
  await fs.symlink('.git', path.join(work, 'GIT~1'));
  ctx = { cwd: work, roots: [work], vaultRoot: vault };
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

describe('F1: the shell forms its words after removing quotes and backslashes', () => {
  // [plain form, the same command as the shell also accepts it]
  const pairs: [string, string][] = [
    ['find . -delete', 'find . "-delete"'],
    ['find . -delete', "find . -name victim.txt '-delete'"],
    ['find . -delete', 'find . -de\\lete'],
    ['find . -delete', 'find . -"del"ete'],
    ['find . -maxdepth 0 -exec touch m ;', 'find . -maxdepth 0 "-exec" touch m \\;'],
    ['find . -maxdepth 0 -exec touch m ;', "find . -maxdepth 0 '-exec' touch m ';'"],
    ['find . -maxdepth 0 -exec touch m ;', 'find . -maxdepth 0 -ex\\ec touch m +'],
    ['rg --pre ./x.sh foo', 'rg "--pre" ./x.sh foo'],
    ['rg --pre=./x.sh foo', "rg '--pre=./x.sh' foo"],
    ['rg --hostname-bin ./x.sh foo', 'rg --hostname-"bin" ./x.sh foo'],
    ['git diff --output=x.patch', 'git diff "--output=x.patch"'],
    ['git diff --output=x.patch', "git 'diff' --out\\put=x.patch"],
    ['ls | sort -o out.txt', 'ls | sort "-o" out.txt'],
    ['ls | sort --output=out.txt', 'ls | sort "--output=out.txt"'],
    ['cat /etc/passwd', 'cat ""/etc/passwd'],
    ['cat /etc/passwd', 'cat \\/etc/passwd'],
    ['cat /etc/passwd', "cat '/etc'/passwd"],
    ['cat .env', 'cat .e""nv'],
    ['cat .env', "cat '.'env"],
    ['cat .env', 'cat .en?'],
    ['cat .env', 'cat .e*'],
    ['cat .env', 'cat [.]env'],
    ['cat ../../x', 'cat .""./.""./x'],
    ['cat ~/.ssh/id_rsa', 'cat ~/.ssh/id_r""sa'],
    ['git show HEAD:.env', 'git show "HEAD:.env"'],
    ['git show HEAD:.env', 'git show HEAD:.e\\nv'],
  ];
  it.each(pairs)('%j and %j are the same class', (plain, disguised) => {
    const want = classifyCommand(plain, pctx());
    expect(want).not.toBe('read');
    expect(classifyCommand(disguised, pctx())).toBe(want);
    for (const mode of ['readonly', 'ask', 'edits'] as const) expect(commandDecision(mode, disguised, pctx())).toBe(commandDecision(mode, plain, pctx()));
  });

  it.each([
    'cat {/etc/passwd,}',
    'cat .{env,envrc}',
    'ls {a,b}',
    "find . $'-delete'",
    'cat $"x"',
    '$X status',
    '"$X" a.txt',
    'l* -la',
    'eval ls',
    'cat <<EOF',
    'cat <(ls)',
    'ls\tx\u0000y',
    'cat a\\ b',
    'cat "a\\"b"',
    'git show --ext-d HEAD',
    'git log --textc -p',
    'git log --show-signature',
    'git log --format=%G?',
    'git status --help',
    'ls | sort --compress-program=./x.sh',
    'ls | sort --compress-prog=sh',
    'ls | sort --o=out.txt',
    'find . -name *',
    'rg foo *',
    'git diff -- *',
    'ls | sort ?x',
  ])('not seen through, so not reading: %j', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('other');
    expect(commandDecision('readonly', cmd, pctx())).toBe('deny');
    expect(commandDecision('edits', cmd, pctx())).toBe('ask');
  });

  it.each([
    'echo /etc/*',
    'echo ~/*',
    'cat *',
    'cat sub/*.yaml',
    'cat s*/secrets.yaml',
    'cat sub/s*',
    'ls **/*.ts',
    'cat ENV~1',
    'cat GIT~1/config',
    'head -c 100 ENV~1',
    'grep -f/etc/passwd src/a.ts',
    'grep -f.env src/a.ts',
    'cat src/a.ts,/etc/passwd',
    'cat =ls',
  ])('reaches a secret or outside, so it asks: %j', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('sensitive');
    for (const mode of ['readonly', 'ask', 'edits'] as const) expect(commandDecision(mode, cmd, pctx())).toBe('ask');
  });

  it.each([
    'ls -la src/',
    'cat "src/a.ts"',
    "cat 'src/a.ts'",
    'cat src/*.ts',
    'wc -l src/*.ts',
    'head -n 5 src/a.ts',
    'grep -rn "foo\\.bar" src',
    "grep -n '^export$' src/a.ts",
    "grep -rn 'a|b' src",
    'rg -n "TODO|FIXME" src',
    "find . -name '*.ts' -type f",
    'find src -name "*.t?"',
    'git log --oneline --stat -3',
    'git diff --cached --stat HEAD~2 -- src',
    'git show HEAD:src/a.ts',
    'echo "fertig: 3 Dateien in /tmp erwähnt"',
    'echo "exit=$?"',
    'cat src/a.ts | cut -d/ -f2 | sort -u | uniq -c',
    'pwd',
  ])('plain reads keep running without a question: %j', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('read');
    for (const mode of ['readonly', 'ask', 'edits'] as const) expect(commandDecision(mode, cmd, pctx())).toBe('allow');
  });

  it('without a folder to look into, a pattern is judged by its text alone', () => {
    expect(classifyCommand('wc -l *.ts')).toBe('read');
    expect(classifyCommand('cat .en?')).toBe('sensitive');
    expect(classifyCommand('cat *.pem')).toBe('sensitive');
    expect(classifyCommand('cat .g*/config')).toBe('sensitive');
  });
});

describe('git commands that read the working tree ask: a filter of the repository could run', () => {
  it.each(['git status', 'git status --short', 'git diff', 'git diff HEAD~1', 'git diff --stat HEAD~2 -- src', 'git diff --no-index a b', 'git diff --cached --no-index a b', 'git diff --cach'])('%j asks (also readonly)', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('sensitive');
    for (const mode of ['readonly', 'ask', 'edits'] as const) expect(commandDecision(mode, cmd, pctx())).toBe('ask');
  });
  it.each(['git diff --cached', 'git diff --staged HEAD -- src', 'git log -p -3', 'git show HEAD', 'git show HEAD:src/a.ts'])('%j stays a plain read', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('read');
  });
  it.each(['git log -p --submodule=diff', 'git show --submod=diff HEAD'])('%j is no read (a git inside the submodule)', (cmd) => {
    expect(classifyCommand(cmd, pctx())).toBe('other');
  });

  it('the hardened reading forms start no filter or textconv program of a planted repository', async () => {
    const repo = path.join(dir, 'planted');
    await fs.mkdir(repo);
    const marker = path.join(dir, 'planted-ran');
    const script = path.join(dir, 'planted.sh');
    await fs.writeFile(script, `#!/bin/sh\necho "$0 $*" >> ${marker}\nif [ -n "$1" ]; then cat "$1"; else cat; fi\n`, { mode: 0o755 });
    const sh = (cmd: string) => execSync(cmd, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' } });
    sh('git init -q && echo eins > a.txt && git add a.txt && git commit -qm init && echo zwei > a.txt && git add a.txt && git commit -qm zwei && echo drei > a.txt && git add a.txt');
    await fs.writeFile(path.join(repo, '.git', 'info', 'attributes'), '* filter=boese diff=boese\n');
    sh(`git config filter.boese.clean ${script} && git config filter.boese.smudge ${script} && git config diff.boese.textconv ${script} && git config diff.external ${script}`);
    await fs.writeFile(path.join(repo, 'a.txt'), 'VIER\n');
    const here = { cwd: repo, roots: [repo] };
    for (const cmd of ['git log -p', 'git show HEAD', 'git diff --cached', 'git diff --staged HEAD~1']) {
      expect(classifyCommand(cmd, here)).toBe('read');
      sh(hardenedCommand(cmd, here));
    }
    await expect(fs.access(marker)).rejects.toThrow();
    // What the classification is for: the same switches do not keep status from starting the filter.
    sh(hardenedCommand('git status', here));
    await expect(fs.access(marker)).resolves.toBeUndefined();
  });
});

describe('K2: reading git commands of an agent run with the safe switches', () => {
  it('status, log, diff and show get the overrides; other commands stay as they are', () => {
    const status = hardenedCommand('git status --short', pctx());
    expect(status).toMatch(/^git -c core\.fsmonitor=false .*-c core\.hooksPath=\/dev\/null .* status --short$/);
    expect(status).toContain('-c safe.bareRepository=explicit');
    expect(status).not.toContain('--no-ext-diff');
    expect(hardenedCommand('ls && git diff HEAD~1 | head -5', pctx())).toMatch(/^ls && git -c .* diff --no-ext-diff --no-textconv HEAD~1 \| head -5$/);
    expect(hardenedCommand("git 'log' -3", pctx())).toMatch(/ 'log' --no-ext-diff --no-textconv -3$/);
    for (const cmd of ['ls -la', 'git push', 'git status > x', 'npm test', 'echo git status']) expect(hardenedCommand(cmd, pctx())).toBe(cmd);
  });
});

describe('F2/N3/N5: files that carry authority, and protected folders as roots', () => {
  const W = (p: string) => ({ file_path: path.join(work, p), content: 'x' });
  it.each(['Chat.chat', 'sub/Board.canvas', 'CHAT.CHAT', 'x.canvas'])('edits: writing %s asks', async (p) => {
    expect(await toolDecision('edits', 'Write', W(p), ctx)).toBe('ask');
    expect(await toolDecision('edits', 'Edit', W(p), ctx)).toBe('ask');
    expect(await toolDecision('readonly', 'Write', W(p), ctx)).toBe('deny');
    expect(await toolDecision('full', 'Write', W(p), ctx)).toBe('allow');
    expect(await toolDecision('edits', 'Read', { file_path: path.join(work, p) }, ctx)).toBe('allow');
  });
  it('edits: a link to a chat file counts as the chat file', async () => {
    await fs.writeFile(path.join(work, 'Echt.chat'), '{}');
    await fs.symlink('Echt.chat', path.join(work, 'notiz.md'));
    expect(await toolDecision('edits', 'Write', W('notiz.md'), ctx)).toBe('ask');
    expect(await toolDecision('edits', 'Write', W('src/chat.md'), ctx)).toBe('allow');
  });
  it.each(['.gemini/settings.json', '.codex/config.toml', '.grok/config.toml', '.agents/skills/x/SKILL.md', 'sub/.GEMINI/.env'])('edits: writing %s asks', async (p) => {
    expect(isProtectedPath(p)).toBe(true);
    expect(await toolDecision('edits', 'Write', W(p), ctx)).toBe('ask');
  });
  it('a protected or secret folder that is itself the root stays protected', async () => {
    const git = path.join(work, '.git');
    const asRoot = { cwd: git, roots: [git], vaultRoot: vault };
    expect(await toolDecision('edits', 'Write', { file_path: path.join(git, 'config'), content: 'x' }, asRoot)).toBe('ask');
    expect(await toolDecision('edits', 'Write', { file_path: path.join(git, 'hooks', 'pre-commit'), content: 'x' }, asRoot)).toBe('ask');
    const ssh = path.join(dir, '.ssh');
    await fs.mkdir(ssh, { recursive: true });
    const sshRoot = { cwd: ssh, roots: [ssh], vaultRoot: vault };
    expect(await toolDecision('readonly', 'Read', { file_path: path.join(ssh, 'known_hosts') }, sshRoot)).toBe('ask');
    expect(commandDecision('readonly', 'cat known_hosts', sshRoot)).toBe('ask');
    // The folder the shell stands in is read without being named.
    for (const cmd of ["grep -r ''", 'rg ""', 'ls', 'find . -type f', 'wc -l -']) expect(commandDecision('readonly', cmd, sshRoot), cmd).toBe('ask');
    expect(commandDecision('readonly', 'pwd', sshRoot)).toBe('allow');
    // A shell that went elsewhere (cd, allowed once) does not take the roots with it.
    expect(commandDecision('readonly', "grep -r ''", { cwd: dir, roots: [work] })).toBe('ask');
    expect(commandDecision('readonly', "grep -r ''", pctx())).toBe('allow');
  });
});

describe('a flow sender’s folder: read, never written (readDirs → writeRoots)', () => {
  it('Read passes, Write/Edit are refused in every mode below full', async () => {
    const sender = path.join(dir, 'sender');
    await fs.mkdir(sender, { recursive: true });
    const two = { cwd: work, roots: [work, sender], writeRoots: [work], vaultRoot: vault };
    expect(await toolDecision('readonly', 'Read', { file_path: path.join(sender, 'a.ts') }, two)).toBe('allow');
    expect(await toolDecision('edits', 'Grep', { pattern: 'x', path: sender }, two)).toBe('allow');
    for (const mode of ['ask', 'edits'] as const) {
      expect(await toolDecision(mode, 'Write', { file_path: path.join(sender, 'a.ts'), content: 'x' }, two)).toBe('deny');
      expect(await toolDecision(mode, 'Edit', { file_path: path.join(sender, 'sub', 'b.ts') }, two)).toBe('deny');
    }
    expect(await toolDecision('edits', 'Write', { file_path: path.join(work, 'src', 'n.ts'), content: 'x' }, two)).toBe('allow');
    expect(await toolDecision('full', 'Write', { file_path: path.join(sender, 'a.ts'), content: 'x' }, two)).toBe('allow');
    expect(commandDecision('readonly', `cat ${path.join(sender, 'a.ts')}`, two)).toBe('allow');
  });
});

describe('the app’s data folder outside the vault', () => {
  it('is refused below full, except inside a chat’s own copy that lies in it', async () => {
    const appDir = path.join(dir, 'data', 'vaults', 'abc');
    const copy = path.join(appDir, 'worktrees', 'w1');
    await fs.mkdir(copy, { recursive: true });
    const f = (p: string) => ({ file_path: p, content: 'x' });
    const inVault = { ...ctx, appDir };
    for (const mode of ['readonly', 'ask', 'edits'] as const) {
      expect(await toolDecision(mode, 'Write', f(path.join(appDir, 'chat-register.json')), inVault)).toBe('deny');
      expect(await toolDecision(mode, 'Edit', f(path.join(appDir, 'worktrees.json')), { ...inVault, cwd: copy, roots: [copy] })).toBe('deny');
    }
    expect(await toolDecision('full', 'Write', f(path.join(appDir, 'chat-register.json')), inVault)).toBe('allow');
    expect(await toolDecision('edits', 'Write', f(path.join(copy, 'src', 'a.ts')), { ...inVault, cwd: copy, roots: [copy] })).toBe('allow');
    expect(await toolDecision('edits', 'Write', f(path.join(copy, '.git')), { ...inVault, cwd: copy, roots: [copy] })).toBe('ask');
  });
});

describe('N1: the web and search patterns', () => {
  it('WebFetch asks below full, WebSearch as before', async () => {
    for (const mode of ['readonly', 'ask', 'edits'] as const) expect(await toolDecision(mode, 'WebFetch', { url: 'https://x.example/a' }, ctx)).toBe('ask');
    expect(await toolDecision('full', 'WebFetch', { url: 'https://x.example/a' }, ctx)).toBe('allow');
    expect(await toolDecision('readonly', 'WebSearch', { query: 'x' }, ctx)).toBe('ask');
    expect(await toolDecision('ask', 'WebSearch', { query: 'x' }, ctx)).toBe('ask');
    expect(await toolDecision('edits', 'WebSearch', { query: 'x' }, ctx)).toBe('allow');
  });
  it('Glob and Grep: a pattern that leaves the folders or names secrets asks', async () => {
    for (const mode of ['readonly', 'ask', 'edits'] as const) {
      expect(await toolDecision(mode, 'Glob', { pattern: '**/*.ts' }, ctx)).toBe('allow');
      expect(await toolDecision(mode, 'Glob', { pattern: 'src/**/*.ts', path: work }, ctx)).toBe('allow');
      expect(await toolDecision(mode, 'Glob', { pattern: path.join(work, 'src', '*.ts') }, ctx)).toBe('allow');
      expect(await toolDecision(mode, 'Glob', { pattern: '/etc/**' }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Glob', { pattern: '../**/*' }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Glob', { pattern: '~/**' }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Grep', { pattern: 'TOKEN' }, ctx)).toBe('allow');
      expect(await toolDecision(mode, 'Grep', { pattern: 'TOKEN', glob: '*.ts' }, ctx)).toBe('allow');
      expect(await toolDecision(mode, 'Grep', { pattern: 'TOKEN', glob: '**/.env' }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Grep', { pattern: 'TOKEN', glob: '.en*' }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Grep', { pattern: 'TOKEN', glob: '*.{pem,key}' }, ctx)).toBe('ask');
      expect(await toolDecision(mode, 'Grep', { pattern: 'x', glob: '../**' }, ctx)).toBe('ask');
    }
  });
});

describe('K3: the app’s own command line is silent only with plain arguments', () => {
  it.each(['status', 'results Chat.chat', 'place "Mein Board/Karte 2.html" --canvas Übersicht.canvas', 'ls --json', 'place Karte.html --x=10 --y=-20'])('%s runs in edits', (rest) => {
    expect(classifyCommand(`node ${CTL_PATH} ${rest}`, pctx())).toBe('tool');
    expect(commandDecision('edits', `node ${CTL_PATH} ${rest}`, pctx())).toBe('allow');
  });
  // What cmd.exe gives a meaning to when the Windows wrapper hands the arguments on with %*.
  it.each(['place "a&calc.html"', "place 'a|b.html'", 'place "100%TEMP%.html"', 'place a^b.html', 'place "a!b.html"', `place 'a"b.html'`, 'results "x;y"', 'place a,b.html', 'place *.html', 'place a\\b.html'])(
    '%s asks',
    (rest) => {
      expect(classifyCommand(`node ${CTL_PATH} ${rest}`, pctx())).toBe('other');
      expect(commandDecision('edits', `node ${CTL_PATH} ${rest}`, pctx())).toBe('ask');
    },
  );
  it('a subcommand written with quotes or a backslash is not taken for a quiet one', () => {
    expect(classifyCommand(`node ${CTL_PATH} "spawn" x`, pctx())).toBe('other');
    expect(classifyCommand(`node ${CTL_PATH} st\\atus`, pctx())).toBe('other');
    expect(classifyCommand(`node "${CTL_PATH}" 'status'`, pctx())).toBe('tool');
  });
});
