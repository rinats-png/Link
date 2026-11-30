import fs from 'node:fs';
import path from 'node:path';

/** Absolute path of an executable on PATH, or undefined. */
export function findExecutable(name: string): string | undefined {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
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

/**
 * How to start `file` without a shell. An npm shim becomes the program it names; a `.js` target runs with this
 * process's node (inside the app that is Electron, which needs ELECTRON_RUN_AS_NODE, see desktop/server-host.ts).
 * With `cmd: true` a Windows `.cmd`/`.bat` that could not be resolved runs through `cmd.exe /d /s /c` with escaped
 * arguments; without it the caller gets the file back and spawn fails, which is right for arguments that may
 * contain a newline (cmd cannot carry those).
 */
export function launch(file: string, args: string[], opts: { cmd?: boolean } = {}): Launch {
  const target = shimTarget(file);
  if (/\.[cm]?js$/i.test(target)) {
    return { file: process.execPath, args: [target, ...args], env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : undefined };
  }
  if (opts.cmd && process.platform === 'win32' && /\.(cmd|bat)$/i.test(target)) {
    if (args.some((a) => /[\r\n\0]/.test(a))) throw new Error('Argument mit Zeilenumbruch lässt sich nicht an cmd.exe übergeben');
    const double = /node_modules[\\/]\.bin[\\/][^\\/]+\.(cmd|bat)$/i.test(target);
    const line = [cmdEscapeCommand(target), ...args.map((a) => cmdEscapeArg(a, double))].join(' ');
    return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
  }
  return { file: target, args };
}
