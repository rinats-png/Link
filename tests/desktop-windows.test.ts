// Windows-related fixes for the desktop app that can be checked on Linux.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shimTarget } from '../server/agents/providers/exec';
import { renameRetrying } from '../server/vault/fsutil';
import { classifyCommand, CTL_PATH } from '../server/agents/permissions';
import { assistantPrompt } from '../server/agents/assistant-prompt';
import { APP_ROOT } from '../server/config';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-win-'));

describe('shimTarget (npm .cmd shims on Windows)', () => {
  it('returns the program an npm shim starts: a .js file or a native .exe', () => {
    const dir = tmp();
    const js = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    fs.mkdirSync(path.dirname(js), { recursive: true });
    fs.writeFileSync(js, '');
    const shim = path.join(dir, 'claude.cmd');
    fs.writeFileSync(
      shim,
      [
        '@ECHO off',
        'IF EXIST "%dp0%\\node.exe" (',
        '  SET "_prog=%dp0%\\node.exe"',
        ') ELSE (',
        '  SET "_prog=node"',
        ')',
        'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
      ].join('\r\n'),
    );
    expect(shimTarget(shim)).toBe(js);

    const exe = path.join(dir, 'node_modules', 'codex', 'bin', 'codex.exe');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.writeFileSync(exe, '');
    const shim2 = path.join(dir, 'codex.CMD');
    fs.writeFileSync(shim2, '@ECHO off\r\n"%~dp0\\node_modules\\codex\\bin\\codex.exe"   %*\r\n');
    expect(shimTarget(shim2)).toBe(exe);
  });

  it('leaves everything else alone: other files, unknown shims, missing targets', () => {
    const dir = tmp();
    expect(shimTarget('/usr/local/bin/claude')).toBe('/usr/local/bin/claude');
    const odd = path.join(dir, 'tool.bat');
    fs.writeFileSync(odd, '@echo off\r\necho hi\r\n');
    expect(shimTarget(odd)).toBe(odd);
    const gone = path.join(dir, 'gone.cmd');
    fs.writeFileSync(gone, '"%dp0%\\node_modules\\x\\cli.js" %*');
    expect(shimTarget(gone)).toBe(gone);
    expect(shimTarget(path.join(dir, 'missing.cmd'))).toBe(path.join(dir, 'missing.cmd'));
  });
});

describe('renameRetrying (Windows: replacing a file another process holds open)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('retries EPERM/EBUSY and succeeds once the file is free', async () => {
    const dir = tmp();
    const from = path.join(dir, 'a.tmp');
    const to = path.join(dir, 'a.json');
    fs.writeFileSync(from, 'new');
    fs.writeFileSync(to, 'old');
    const real = fsp.rename;
    let calls = 0;
    vi.spyOn(fsp, 'rename').mockImplementation(async (a, b) => {
      calls++;
      if (calls <= 2) throw Object.assign(new Error('busy'), { code: calls === 1 ? 'EPERM' : 'EBUSY' });
      return real(a, b);
    });
    await renameRetrying(from, to);
    expect(calls).toBe(3);
    expect(fs.readFileSync(to, 'utf8')).toBe('new');
  });

  it('gives up after a few tries and fails at once on other errors', async () => {
    let calls = 0;
    vi.spyOn(fsp, 'rename').mockImplementation(async () => {
      calls++;
      throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    });
    await expect(renameRetrying('/x', '/y')).rejects.toThrow('busy');
    expect(calls).toBe(6);

    calls = 0;
    vi.spyOn(fsp, 'rename').mockImplementation(async () => {
      calls++;
      throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    });
    await expect(renameRetrying('/x', '/y')).rejects.toThrow('gone');
    expect(calls).toBe(1);
  });
});

describe('tessera-ctl in the desktop app (TESSERA_CTL_COMMAND)', () => {
  afterEach(() => {
    delete process.env.TESSERA_CTL_COMMAND;
  });

  it('CTL_PATH follows the app root (the bundled server sets TESSERA_APP_ROOT)', () => {
    expect(CTL_PATH).toBe(path.join(APP_ROOT, 'bin', 'tessera-ctl.mjs'));
    expect(fs.existsSync(CTL_PATH)).toBe(true);
  });

  it('the wrapper counts like `node <ctl>`: showing/placing is a tool, starting agents is not', () => {
    const wrapper = 'C:/Users/ana/AppData/Roaming/Aether/bin/tessera-ctl.cmd';
    expect(classifyCommand(`${wrapper} status`)).toBe('other');
    process.env.TESSERA_CTL_COMMAND = wrapper;
    expect(classifyCommand(`${wrapper} status`)).toBe('tool');
    expect(classifyCommand(`"${wrapper}" place Karte.html`)).toBe('tool');
    expect(classifyCommand(`${wrapper} spawn --provider demo`)).toBe('other');
    expect(classifyCommand(`${wrapper} place ~/geheim.html`)).toBe('sensitive');
    expect(classifyCommand('C:/elsewhere/tessera-ctl.cmd status')).toBe('other');
    expect(classifyCommand(`node ${CTL_PATH} status`)).toBe('tool');
  });

  it('the assistant prompt names the wrapper instead of `node <path>`', () => {
    const o = { vaultRoot: '/v', chatPath: 'a.chat', ctlPath: CTL_PATH, url: 'http://127.0.0.1:1' };
    expect(assistantPrompt(o)).toContain(`node ${CTL_PATH} place`);
    process.env.TESSERA_CTL_COMMAND = '/home/ana/.config/Aether/bin/tessera-ctl';
    const p = assistantPrompt(o);
    expect(p).toContain('/home/ana/.config/Aether/bin/tessera-ctl place');
    expect(p).not.toContain(`node ${CTL_PATH}`);
  });
});
