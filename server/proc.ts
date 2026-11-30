import { execFile } from 'node:child_process';
import path from 'node:path';

interface Killable {
  pid?: number;
  kill(signal?: NodeJS.Signals): unknown;
}

type RunTaskkill = (file: string, args: string[], cb: (err: Error | null) => void) => unknown;

const runTaskkill: RunTaskkill = (file, args, cb) => execFile(file, args, { windowsHide: true, timeout: 10_000 }, (err) => cb(err));

/**
 * Ends a process this server started, with its children where the platform needs help: Windows has no SIGTERM for
 * a process tree, so `taskkill /T /F` goes after the pid. Elsewhere it is `child.kill(signal)`, as before. The pid
 * must come from our own ChildProcess (or pty), never from client input. `run` is injectable for tests.
 */
export function killTree(child: Killable, signal: NodeJS.Signals = 'SIGTERM', run: RunTaskkill = runTaskkill): void {
  const pid = child.pid;
  if (process.platform !== 'win32' || !Number.isInteger(pid) || (pid as number) <= 0) {
    child.kill(signal);
    return;
  }
  const exe = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  run(exe, ['/PID', String(pid), '/T', '/F'], (err) => {
    if (err) child.kill(signal);
  });
}
