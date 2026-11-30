// Windows branches that can be checked on Linux: process.platform is set by hand or the work is injected.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cmdEscapeArg, launch } from '../server/agents/providers/exec';
import { CodexProvider } from '../server/agents/providers/codex';
import { killTree } from '../server/proc';
import { clearStaleStatus, type StatusProbes } from '../desktop/status';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-win2-'));
const setPlatform = (p: string) => Object.defineProperty(process, 'platform', { value: p, configurable: true });
const realPlatform = process.platform;
afterEach(() => {
  setPlatform(realPlatform);
  delete (process.versions as Record<string, unknown>).electron;
  delete process.env.ComSpec;
  delete process.env.TESSERA_CODEX_PATH;
  vi.restoreAllMocks();
});

describe('killTree', () => {
  const child = (pid: number | undefined) => ({ pid, kill: vi.fn() });

  it('Windows: taskkill /T /F with a fixed argument array and our own pid, no shell', () => {
    setPlatform('win32');
    process.env.SystemRoot = 'C:\\Windows';
    const c = child(4242);
    const run = vi.fn((_f: string, _a: string[], cb: (e: Error | null) => void) => cb(null));
    killTree(c, 'SIGTERM', run);
    expect(run).toHaveBeenCalledWith('C:\\Windows\\System32\\taskkill.exe', ['/PID', '4242', '/T', '/F'], expect.any(Function));
    expect(c.kill).not.toHaveBeenCalled();
  });

  it('Windows: falls back to child.kill when taskkill fails or there is no valid pid', () => {
    setPlatform('win32');
    const c = child(7);
    killTree(c, 'SIGTERM', (_f, _a, cb) => cb(new Error('Zugriff verweigert')));
    expect(c.kill).toHaveBeenCalledWith('SIGTERM');
    for (const pid of [undefined, 0, -1, 1.5]) {
      const d = child(pid);
      const run = vi.fn();
      killTree(d, 'SIGKILL', run);
      expect(run).not.toHaveBeenCalled();
      expect(d.kill).toHaveBeenCalledWith('SIGKILL');
    }
  });

  it('elsewhere: plain kill with the given signal, taskkill never runs', () => {
    const c = child(99);
    const run = vi.fn();
    killTree(c, 'SIGKILL', run);
    expect(c.kill).toHaveBeenCalledWith('SIGKILL');
    expect(run).not.toHaveBeenCalled();
  });
});

/** The first-pass quoting is CommandLineToArgvW's inverse: carets removed, a quoted word parsed back. */
function parseArg(escaped: string): string {
  const s = escaped.replace(/\^(.)/g, '$1');
  let out = '';
  let i = 1; // after the opening quote
  while (i < s.length - 1) {
    let bs = 0;
    while (s[i] === '\\') (bs++, i++);
    if (s[i] === '"') {
      out += '\\'.repeat(Math.floor(bs / 2));
      if (bs % 2) out += '"';
      i++;
    } else out += '\\'.repeat(bs) + (i < s.length - 1 ? s[i++] : '');
  }
  return out;
}

describe('cmd.exe argument escaping', () => {
  const cases: Record<string, string> = {
    'plain': '"plain"'.replace(/"/g, '^"'),
    'with space.md': '^"with^ space.md^"',
    'a&b': '^"a^&b^"',
    'a^b': '^"a^^b^"',
    '50%': '^"50^%^"',
    '%PATH%': '^"^%PATH^%^"',
    'say "hi"': '^"say^ \\^"hi\\^"^"',
    'C:\\dir\\': '^"C:\\dir\\\\^"',
    'x|y>z<w': '^"x^|y^>z^<w^"',
  };
  for (const [arg, want] of Object.entries(cases)) {
    it(`escapes ${JSON.stringify(arg)}`, () => {
      expect(cmdEscapeArg(arg)).toBe(want);
      expect(parseArg(cmdEscapeArg(arg))).toBe(arg);
    });
  }

  it('round-trips a mix of every nasty character, and no metacharacter stays bare', () => {
    const nasty = 'C:\\Users\\Ana Müller\\a&b^c "q" 100% (x)!,;=\\\\"';
    const esc = cmdEscapeArg(nasty);
    expect(parseArg(esc)).toBe(nasty);
    expect(esc.replace(/\^./g, '')).not.toMatch(/[()\][%!^"`<>&|;, *?]/);
  });

  it('shims in node_modules\\.bin are escaped twice', () => {
    expect(cmdEscapeArg('a&b', true)).toBe('^^^"a^^^&b^^^"');
  });
});

describe('launch', () => {
  it('runs a .js target with this node; inside Electron with ELECTRON_RUN_AS_NODE', () => {
    expect(launch('/x/cli.js', ['a'])).toEqual({ file: process.execPath, args: ['/x/cli.js', 'a'], env: undefined });
    Object.defineProperty(process.versions, 'electron', { value: '33.0.0', configurable: true });
    const l = launch('/x/cli.mjs', ['a']);
    expect(l.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
    // The program's own children (shells, git, an Electron editor) must not inherit it: a preload drops it again.
    expect(l.args).toEqual(['--import', 'data:text/javascript,delete process.env.ELECTRON_RUN_AS_NODE', '/x/cli.mjs', 'a']);
  });

  it('resolves a .cmd shim to its program before anything else', () => {
    const dir = tmp();
    const js = path.join(dir, 'node_modules', 'ed', 'cli.js');
    fs.mkdirSync(path.dirname(js), { recursive: true });
    fs.writeFileSync(js, '');
    fs.writeFileSync(path.join(dir, 'ed.cmd'), '"%dp0%\\node_modules\\ed\\cli.js" %*');
    setPlatform('win32');
    const l = launch(path.join(dir, 'ed.cmd'), ['f.md'], { cmd: true });
    expect(l.file).toBe(process.execPath);
    expect(l.args).toEqual([js, 'f.md']);
  });

  it('an unresolvable .cmd goes through cmd.exe /d /s /c with escaped, verbatim arguments', () => {
    setPlatform('win32');
    process.env.ComSpec = 'C:\\Windows\\System32\\cmd.exe';
    const l = launch('C:\\Program Files\\Code\\bin\\code.cmd', ['C:\\Vault\\a & b\\50%^"x".md'], { cmd: true });
    expect(l.file).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(l.windowsVerbatimArguments).toBe(true);
    expect(l.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(l.args[3]).toBe(
      '"C:\\Program^ Files\\Code\\bin\\code.cmd ^"C:\\Vault\\a^ ^&^ b\\50^%^^\\^"x\\^".md^""',
    );
  });

  it('without cmd: true the .cmd is handed back untouched (codex: the prompt may hold newlines)', () => {
    setPlatform('win32');
    expect(launch('C:\\x\\tool.cmd', ['a'])).toEqual({ file: 'C:\\x\\tool.cmd', args: ['a'] });
  });

  it('refuses a line break in a cmd argument', () => {
    setPlatform('win32');
    expect(() => launch('C:\\x\\tool.cmd', ['a\nb'], { cmd: true })).toThrow(/Zeilenumbruch/);
  });

  it('other platforms: the file and arguments as given', () => {
    expect(launch('/usr/bin/code', ['a b'], { cmd: true })).toEqual({ file: '/usr/bin/code', args: ['a b'] });
  });
});

describe('codex behind a Windows shim', () => {
  const FAKE_JS = `
const fs = require('fs');
fs.writeFileSync(process.env.FAKE_OUT, JSON.stringify(process.argv.slice(2)));
if (process.argv[2] === 'login') process.exit(0);
console.log(JSON.stringify({ type: 'thread.started', thread_id: 't1' }));
if (process.env.FAKE_HANG) setInterval(() => {}, 1000); else console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
`;

  function setup() {
    const dir = tmp();
    const js = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    fs.mkdirSync(path.dirname(js), { recursive: true });
    fs.writeFileSync(js, FAKE_JS);
    const shim = path.join(dir, 'codex.cmd');
    fs.writeFileSync(shim, '@ECHO off\r\n"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
    process.env.TESSERA_CODEX_PATH = shim;
    process.env.FAKE_OUT = path.join(dir, 'out.json');
    return dir;
  }

  const turn = { cwd: os.tmpdir(), prompt: 'hallo', chatPath: 'x.chat', permission: 'ask', text: 'hallo' } as never;
  const sink = (done: () => void, steps: string[] = []) =>
    ({ text() {}, step() {}, stepUpdate() {}, session: (id: string) => steps.push(id), usage() {}, ask: async () => ({ kind: 'permission', decision: 'deny' }), done, error: (e: string) => steps.push('ERR ' + e) }) as never;

  it('starts the .js target with node (login check and run)', async () => {
    const dir = setup();
    expect((await new CodexProvider().info({ fresh: true })).available).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'))).toEqual(['login', 'status']);
    const seen: string[] = [];
    await new Promise<void>((resolve) => new CodexProvider().run(turn, sink(resolve, seen)));
    expect(seen).toEqual(['t1']);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'))[0]).toBe('exec');
  });

  it('stop() ends a hanging run', async () => {
    setup();
    process.env.FAKE_HANG = '1';
    try {
      const t0 = Date.now();
      await new Promise<void>((resolve) => {
        const h = new CodexProvider().run(turn, sink(resolve));
        setTimeout(() => h.stop(), 300);
      });
      expect(Date.now() - t0).toBeLessThan(2500);
    } finally {
      delete process.env.FAKE_HANG;
    }
  });
});

describe('stale status file of the desktop shell', () => {
  const alive = (pid: boolean, port: boolean): StatusProbes => ({ pidAlive: () => pid, portOpen: async () => port });
  const write = (o: unknown) => {
    const f = path.join(tmp(), 'desktop-status.json');
    fs.writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o));
    return f;
  };

  it('removes it when the pid is gone, the port is silent, or the file is junk', async () => {
    for (const [pid, port] of [[false, true], [true, false], [false, false]] as const) {
      const f = write({ pid: 4000, serverPid: 4001, port: 5555 });
      expect(await clearStaleStatus(f, alive(pid, port))).toBe('stale');
      expect(fs.existsSync(f)).toBe(false);
    }
    const junk = write('{nope');
    expect(await clearStaleStatus(junk, alive(true, true))).toBe('stale');
    expect(fs.existsSync(junk)).toBe(false);
  });

  it('leaves a live one and a missing one alone', async () => {
    const f = write({ pid: 4000, port: 5555 });
    expect(await clearStaleStatus(f, alive(true, true))).toBe('live');
    expect(fs.existsSync(f)).toBe(true);
    expect(await clearStaleStatus(path.join(tmp(), 'none.json'), alive(false, false))).toBe('none');
  });

  it('the real probes: own pid is alive, a closed port is not', async () => {
    const { probes } = await import('../desktop/status');
    expect(probes.pidAlive(process.pid)).toBe(true);
    expect(probes.pidAlive(2 ** 22 + 12345)).toBe(false);
    expect(await probes.portOpen(1)).toBe(false);
  });
});
