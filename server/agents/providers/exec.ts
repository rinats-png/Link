import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable } from 'node:stream';

/** Where installers put command-line tools; an app started from the desktop often lacks these on its PATH. */
export const USUAL_BIN_DIRS =
  process.platform === 'win32'
    ? [path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'npm')]
    : [path.join(os.homedir(), '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', path.join(os.homedir(), '.npm-global', 'bin')];

/** A program of Windows itself by its full path. A bare name would first be looked for in the folder the process starts in. */
export const systemExe = (...rel: string[]) => path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', ...rel);

/**
 * Absolute path of an executable on PATH (then in `moreDirs`), or undefined. Relative PATH entries (".", "bin")
 * are skipped: they would name a different folder for every process, among them the folders agents write to.
 */
export function findExecutable(name: string, moreDirs: string[] = []): string | undefined {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of [...(process.env.PATH ?? '').split(path.delimiter), ...moreDirs]) {
    if (!path.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        if (fs.statSync(p).isFile()) return p;
      } catch {}
    }
  }
  return undefined;
}

/**
 * Node cannot start a `.cmd`/`.bat` without a shell (EINVAL on Windows), and a shell would have to quote every
 * argument. npm's shim (`claude.cmd`) names the real program as `"%dp0%\…"`; returns that program (`.exe`, or
 * `.js` to run with node) when it exists, otherwise `file` unchanged.
 */
export function shimTarget(file: string): string {
  if (!/\.(cmd|bat)$/i.test(file)) return file;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return file;
  }
  // The last match: the first ones are the shim's own `node.exe` lookup.
  const targets = [...text.matchAll(/"%~?dp0%?\\([^"%]+?\.(?:exe|js|cjs|mjs))"/gi)].map((m) => m[1]!).filter((t) => !/^node\.exe$/i.test(t));
  const rel = targets.at(-1);
  if (!rel) return file;
  const target = path.join(path.dirname(file), ...rel.split('\\'));
  return fs.existsSync(target) ? target : file;
}

/** Program, arguments and extra environment to start a file without a shell. */
export interface Launch {
  file: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  windowsVerbatimArguments?: boolean;
}

// cmd.exe metacharacters (cross-spawn's list, after https://qntm.org/cmd).
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
export const cmdEscapeCommand = (cmd: string): string => cmd.replace(CMD_META, '^$1');

/**
 * One argument for `cmd.exe /d /s /c "…"`: quoted for the target's own parser (backslashes before a quote are
 * doubled, the quote escaped), then every cmd metacharacter gets a caret, so `& | ^ % "` stay text.
 * `double` for shims whose batch file runs the argument through cmd once more.
 */
export function cmdEscapeArg(arg: string, double = false): string {
  let s = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
  s = `"${s}"`.replace(CMD_META, '^$1');
  return double ? s.replace(CMD_META, '^$1') : s;
}

/** Preload that removes ELECTRON_RUN_AS_NODE again as soon as the program runs. */
const DROP_RUN_AS_NODE = 'data:text/javascript,delete process.env.ELECTRON_RUN_AS_NODE';

/**
 * How to run a `.js` file with this process's runtime (there may be no `node` on PATH). Inside the app that is
 * Electron, which needs ELECTRON_RUN_AS_NODE (see desktop/server-host.ts); a preload drops it at once, so the
 * program's own children (shells, git, an editor that is an Electron app) start normally.
 */
export function jsRunner(): { file: string; args: string[]; env?: NodeJS.ProcessEnv } {
  if (!process.versions.electron) return { file: process.execPath, args: [] };
  return { file: process.execPath, args: ['--import', DROP_RUN_AS_NODE], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

/**
 * How to start `file` without a shell. An npm shim becomes the program it names; a `.js` target runs with
 * `jsRunner()`.
 * With `cmd: true` a Windows `.cmd`/`.bat` that could not be resolved runs through `cmd.exe /d /s /c` with escaped
 * arguments; without it the caller gets the file back and spawn fails, which is right for arguments that may
 * contain a newline (cmd cannot carry those).
 */
export function launch(file: string, args: string[], opts: { cmd?: boolean } = {}): Launch {
  const target = shimTarget(file);
  if (/\.[cm]?js$/i.test(target)) {
    const r = jsRunner();
    return { file: r.file, args: [...r.args, target, ...args], env: r.env };
  }
  if (opts.cmd && process.platform === 'win32' && /\.(cmd|bat)$/i.test(target)) {
    if (args.some((a) => /[\r\n\0]/.test(a))) throw new Error('Argument mit Zeilenumbruch lässt sich nicht an cmd.exe übergeben');
    const double = /node_modules[\\/]\.bin[\\/][^\\/]+\.(cmd|bat)$/i.test(target);
    const line = [cmdEscapeCommand(target), ...args.map((a) => cmdEscapeArg(a, double))].join(' ');
    const comspec = process.env.ComSpec;
    return { file: comspec && path.win32.isAbsolute(comspec) ? comspec : systemExe('cmd.exe'), args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
  }
  return { file: target, args };
}

/**
 * Calls `onEvent` for every line of `stream` that is a JSON object (the event stream of a CLI). Other lines are
 * skipped; an event the handler cannot digest is logged under `tag` and does not end the stream.
 */
export function readJsonLines(stream: Readable, tag: string, onEvent: (ev: Record<string, any>) => void): void {
  readline.createInterface({ input: stream }).on('line', (line) => {
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }
    if (!ev || typeof ev !== 'object') return;
    try {
      onEvent(ev);
    } catch (err) {
      console.warn(`[${tag}] Ereignis nicht lesbar:`, err);
    }
  });
}
