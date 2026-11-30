import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * An app started from the Dock, the Start menu or a desktop launcher does not see the PATH of the user's shell,
 * so `claude`, `codex` and `git` would go missing. Adds the login shell's PATH (macOS/Linux) and the usual
 * install locations of npm, the Claude installer, nvm/volta/fnm/bun/pnpm, Homebrew and Git for Windows.
 * Directories that do not exist are left out. Order: login shell, inherited PATH, known locations.
 */
export async function extendPath(): Promise<void> {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const current = (process.env[key] ?? '').split(path.delimiter).filter(Boolean);
  const fromShell = process.platform === 'win32' ? [] : await loginShellPath();
  const known = (process.platform === 'win32' ? windowsDirs() : unixDirs()).filter((d) => isDir(d));
  process.env[key] = [...new Set([...fromShell, ...current, ...known])].join(path.delimiter);
}

const MARK = '__TESSERA_PATH__';

/** PATH as the user's interactive login shell sets it, or [] after 4 s or on any error. */
function loginShellPath(): Promise<string[]> {
  const shell = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
  return new Promise((resolve) => {
    execFile(
      shell,
      ['-i', '-l', '-c', `printf '\\n${MARK}%s${MARK}\\n' "$PATH"`],
      // Keeps oh-my-zsh & co. from updating themselves or asking questions.
      { timeout: 4000, env: { ...process.env, DISABLE_AUTO_UPDATE: 'true', ZSH_DISABLE_COMPFIX: 'true' }, maxBuffer: 1024 * 1024 },
      (_err, stdout) => {
        const m = new RegExp(`${MARK}(.*?)${MARK}`).exec(String(stdout ?? ''));
        resolve(m ? m[1]!.split(':').filter((d) => d.startsWith('/')) : []);
      },
    );
  });
}

function unixDirs(): string[] {
  const home = os.homedir();
  const h = (...p: string[]) => path.join(home, ...p);
  const nvm = process.env.NVM_DIR || h('.nvm');
  return [
    h('.local', 'bin'),
    h('.claude', 'local'),
    h('.npm-global', 'bin'),
    h('.volta', 'bin'),
    h('.bun', 'bin'),
    h('.yarn', 'bin'),
    h('.local', 'share', 'pnpm'),
    h('Library', 'pnpm'),
    h('.local', 'share', 'fnm', 'aliases', 'default', 'bin'),
    h('.fnm', 'aliases', 'default', 'bin'),
    ...newestNodeBin(path.join(nvm, 'versions', 'node')),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ];
}

function windowsDirs(): string[] {
  const env = process.env;
  const home = os.homedir();
  const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const programFiles = env.ProgramFiles || 'C:\\Program Files';
  return [
    path.join(appData, 'npm'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.bun', 'bin'),
    path.join(local, 'pnpm'),
    path.join(local, 'Volta', 'bin'),
    path.join(programFiles, 'Volta'),
    ...(env.NVM_SYMLINK ? [env.NVM_SYMLINK] : []),
    path.join(appData, 'fnm', 'aliases', 'default'),
    path.join(programFiles, 'nodejs'),
    path.join(programFiles, 'Git', 'cmd'),
    path.join(local, 'Programs', 'Git', 'cmd'),
    path.join(local, 'Microsoft', 'WinGet', 'Links'),
  ];
}

/** `<nvm>/versions/node/<newest>/bin`, when nvm is installed. */
function newestNodeBin(versionsDir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(versionsDir).filter((n) => /^v\d+\.\d+\.\d+$/.test(n));
  } catch {
    return [];
  }
  const num = (v: string) => v.slice(1).split('.').map(Number);
  names.sort((a, b) => {
    const [x, y] = [num(a), num(b)];
    return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
  });
  const newest = names.at(-1);
  return newest ? [path.join(versionsDir, newest, 'bin')] : [];
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
