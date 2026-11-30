import fs from 'node:fs';
import net from 'node:net';

interface Status {
  pid?: number;
  serverPid?: number;
  port?: number;
}

export interface StatusProbes {
  pidAlive(pid: number): boolean;
  portOpen(port: number): Promise<boolean>;
}

export const probes: StatusProbes = {
  pidAlive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'EPERM';
    }
  },
  portOpen: (port) =>
    new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port, timeout: 1000 });
      s.once('connect', () => (s.destroy(), resolve(true)));
      s.once('timeout', () => (s.destroy(), resolve(false)));
      s.once('error', () => resolve(false));
    }),
};

/**
 * A hard kill leaves the status file behind. At start: if the file names a pid that is gone or a port nobody answers
 * on (or cannot be read at all), it is stale and removed, so scripts never read a dead port while the server boots.
 * A live entry is left alone (the single-instance lock decides who runs; our own status overwrites it).
 */
export async function clearStaleStatus(file: string, p: StatusProbes = probes): Promise<'none' | 'stale' | 'live'> {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return 'none';
  }
  let s: Status | null = null;
  try {
    s = JSON.parse(text) as Status;
  } catch {
    /* unreadable counts as stale */
  }
  const live =
    !!s && Number.isInteger(s.pid) && Number.isInteger(s.port) && s.pid !== process.pid && p.pidAlive(s.pid!) && (await p.portOpen(s.port!));
  if (live) return 'live';
  fs.rmSync(file, { force: true });
  return 'stale';
}
