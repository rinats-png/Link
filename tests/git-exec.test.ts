// N6/K12: programs are started by their full path, and git's version is checked for what the hardening needs.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { findExecutable, launch } from '../server/agents/providers/exec';
import { git, gitExecutable } from '../server/changes/git';
import { gitInfo } from '../server/project/git';
import { shellCommand } from '../server/term/sessions';
import { tmpDir } from './helpers';

let dir: string;
const PATH = process.env.PATH;
const SHELL = process.env.SHELL;

/** A program `<folder>/<name>` that leaves `marker` behind and prints `out`. */
function plant(folder: string, name: string, out = ''): string {
  fs.mkdirSync(folder, { recursive: true });
  const marker = path.join(dir, `ran-${path.basename(folder)}-${name}`);
  fs.writeFileSync(path.join(folder, name), `#!/bin/sh\necho ran > "${marker}"\necho "${out}"\n`, { mode: 0o755 });
  return marker;
}

beforeAll(async () => {
  dir = await tmpDir('git-exec-');
});
afterEach(() => {
  process.env.PATH = PATH;
  if (SHELL === undefined) delete process.env.SHELL;
  else process.env.SHELL = SHELL;
  delete process.env.ComSpec;
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true });
  vi.resetModules();
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const realPlatform = process.platform;

describe.skipIf(process.platform === 'win32')('N6: no program is looked up in the working folder', () => {
  it('findExecutable skips relative PATH entries', () => {
    const bin = path.join(dir, 'bin');
    plant(bin, 'mytool');
    process.env.PATH = [path.relative(process.cwd(), bin), '.', ''].join(path.delimiter);
    expect(findExecutable('mytool')).toBeUndefined();
    expect(findExecutable('mytool', [path.relative(process.cwd(), bin)])).toBeUndefined();
    process.env.PATH = bin;
    expect(findExecutable('mytool')).toBe(path.join(bin, 'mytool'));
  });

  it('git runs by its full path: a file called git in the working folder is not started, whatever PATH says', async () => {
    const wd = path.join(dir, 'wd');
    const marker = plant(wd, 'git', 'git version 9.9.9');
    process.env.PATH = `.${path.delimiter}${PATH}`;
    expect(path.isAbsolute(gitExecutable()!)).toBe(true);
    expect((await git(['--version'], { cwd: wd })).stdout.toString()).not.toContain('9.9.9');
    expect(await gitInfo(wd, true)).toBeNull();
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('the terminal starts its shell by a full path', () => {
    delete process.env.SHELL;
    expect(shellCommand().file).toMatch(/^\/bin\/(ba)?sh$/);
    expect(shellCommand('win32').file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    process.env.SHELL = 'bash';
    expect(path.isAbsolute(shellCommand().file)).toBe(true);
    // Git Bash exports a path that is no Windows file.
    process.env.SHELL = '/usr/bin/no-such-bash';
    expect(shellCommand('win32').file).toMatch(/powershell\.exe$/);
  });

  it('cmd.exe is never started by its bare name', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    for (const comspec of [undefined, 'cmd.exe', 'bin\\cmd.exe']) {
      if (comspec) process.env.ComSpec = comspec;
      expect(launch('C:\\x\\tool.cmd', ['a'], { cmd: true }).file).toBe('C:\\Windows\\System32\\cmd.exe');
    }
  });
});

describe.skipIf(process.platform === 'win32')('K12: the version check says what the hardening needs', () => {
  it('a git older than 2.41 still serves the shadow copies, but is not run in a user’s repository', async () => {
    const old = path.join(dir, 'old');
    const marker = plant(old, 'git', 'git version 2.39.5');
    process.env.PATH = old;
    vi.resetModules();
    const fresh = await import('../server/changes/git');
    expect(fresh.gitExecutable()).toBe(path.join(old, 'git'));
    expect(await fresh.gitAvailable()).toBe(true);
    expect(await fresh.gitHardened()).toBe(false);
    fs.rmSync(marker);
    const project = await import('../server/project/git');
    expect(await project.gitInfo(dir, true)).toBeNull();
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('the installed git is new enough here, and no git at all is neither', async () => {
    const { gitAvailable, gitHardened } = await import('../server/changes/git');
    expect(await gitAvailable()).toBe(true);
    expect(await gitHardened()).toBe(true);
    process.env.PATH = path.join(dir, 'empty');
    vi.resetModules();
    const none = await import('../server/changes/git');
    expect(await none.gitAvailable()).toBe(false);
    expect(await none.gitHardened()).toBe(false);
  });
});
