import { spawn as spawnChild, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { systemExe } from '../agents/providers/exec';
import { killTree } from '../proc';

const BUFFER_BYTES = 200 * 1024;
export const MAX_SESSIONS = 12;
export const IDLE_MS = 6 * 60 * 60 * 1000;
const TOMBSTONE_MS = 10 * 60 * 1000;

/** What a shell looks like to the session, whether it runs in a PTY or behind plain pipes. */
interface Proc {
  readonly pty: boolean;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

type PtyModule = typeof import('node-pty');
let ptyModule: PtyModule | null | undefined;

const require = createRequire(import.meta.url);
function loadPty(): PtyModule | null {
  if (process.env.TESSERA_TERM_NOPTY === '1') return null;
  if (ptyModule !== undefined) return ptyModule;
  try {
    ptyModule = require('node-pty') as PtyModule;
  } catch {
    ptyModule = null;
  }
  return ptyModule;
}

/**
 * The shell of a terminal, always by its full path: the session starts in a working folder, and a bare name
 * (`powershell.exe`, `bash`) could be found there first.
 */
export function shellCommand(platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
  // SHELL only when it names an existing file by its full path (Git Bash exports `/usr/bin/bash` on Windows).
  const wanted = process.env.SHELL;
  const isAbsolute = platform === 'win32' ? path.win32.isAbsolute : path.posix.isAbsolute;
  if (wanted && isAbsolute(wanted) && fs.existsSync(wanted)) return { file: wanted, args: [] };
  if (platform === 'win32') return { file: systemExe('WindowsPowerShell', 'v1.0', 'powershell.exe'), args: [] };
  return { file: fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', args: [] };
}

export class TermSession {
  readonly clients = new Set<WebSocket>();
  exited: number | null = null;
  lastActive = Date.now();
  private chunks: Buffer[] = [];
  private bytes = 0;
  private proc!: Proc;
  private line = '';
  /** True when the shell runs behind plain pipes instead of a PTY. */
  simple = false;

  constructor(
    readonly id: string,
    readonly cwd: string,
    private onEnd: (s: TermSession) => void,
    cols = 80,
    rows = 24,
  ) {
    const { file, args } = shellCommand();
    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>;
    const pty = loadPty();
    if (pty) {
      try {
        const p = pty.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env });
        p.onData((d) => this.emit(Buffer.from(d)));
        p.onExit(({ exitCode }) => this.ended(exitCode));
        this.proc = { pty: true, write: (d) => p.write(d), resize: (c, r) => p.resize(c, r), kill: () => killTree({ pid: p.pid, kill: () => p.kill() }) };
        return;
      } catch (err) {
        console.error('[term] node-pty failed, using a plain shell:', err instanceof Error ? err.message : err);
      }
    }
    this.simple = true;
    const child: ChildProcess = spawnChild(file, process.platform === 'win32' ? args : ['-i', ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdout?.on('data', (d: Buffer) => this.emit(d));
    child.stderr?.on('data', (d: Buffer) => this.emit(d));
    child.on('error', (err) => {
      this.emit(Buffer.from(`\r\n${err.message}\r\n`));
      this.ended(1);
    });
    child.on('exit', (code) => this.ended(code ?? 0));
    this.proc = {
      pty: false,
      write: (d) => this.simpleInput(child, d),
      resize: () => undefined,
      kill: () => killTree(child),
    };
  }

  /** Line-buffered input with local echo: without a terminal nobody else would echo or edit. */
  private simpleInput(child: ChildProcess, data: string): void {
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        this.emit(Buffer.from('\r\n'));
        child.stdin?.write(this.line + '\n');
        this.line = '';
      } else if (ch === '\x7f' || ch === '\b') {
        if (this.line) {
          this.line = this.line.slice(0, -1);
          this.emit(Buffer.from('\b \b'));
        }
      } else if (ch === '\x03') {
        this.line = '';
        this.emit(Buffer.from('^C\r\n'));
        child.kill('SIGINT');
      } else if (ch >= ' ') {
        this.line += ch;
        this.emit(Buffer.from(ch));
      }
    }
  }

  private emit(data: Buffer): void {
    this.chunks.push(data);
    this.bytes += data.length;
    while (this.bytes > BUFFER_BYTES && this.chunks.length > 1) this.bytes -= this.chunks.shift()!.length;
    if (this.bytes > BUFFER_BYTES) {
      // One huge chunk: keep its tail, starting on a UTF-8 character boundary.
      let tail = this.chunks[0]!.subarray(this.chunks[0]!.length - BUFFER_BYTES);
      let i = 0;
      while (i < tail.length && (tail[i]! & 0xc0) === 0x80) i++;
      tail = tail.subarray(i);
      this.chunks = [tail];
      this.bytes = tail.length;
    }
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(data, { binary: true });
  }

  private ended(code: number): void {
    if (this.exited !== null) return;
    this.exited = code;
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ exit: code }));
    this.onEnd(this);
  }

  /** Output so far (what a reconnecting client replays). */
  replay(): Buffer {
    return Buffer.concat(this.chunks);
  }

  input(data: string): void {
    this.lastActive = Date.now();
    if (this.exited === null) this.proc.write(data);
  }

  resize(cols: number, rows: number): void {
    if (this.exited !== null) return;
    try {
      this.proc.resize(cols, rows);
    } catch {
      /* the PTY may already be gone */
    }
  }

  kill(): void {
    if (this.exited === null) {
      try {
        this.proc.kill();
      } catch {
        /* already gone */
      }
    }
  }
}

/** All live terminals of the server. A session outlives its WebSocket so a page reload can pick it up again. */
export class SessionRegistry {
  private sessions = new Map<string, TermSession>();
  private timer: NodeJS.Timeout;

  constructor() {
    this.timer = setInterval(() => this.sweep(), 5 * 60 * 1000);
    this.timer.unref();
  }

  get(id: string): TermSession | undefined {
    return this.sessions.get(id);
  }

  liveCount(): number {
    let n = 0;
    for (const s of this.sessions.values()) if (s.exited === null) n++;
    return n;
  }

  create(id: string, cwd: string, cols?: number, rows?: number): TermSession {
    const s = new TermSession(id, cwd, (x) => this.onEnd(x), cols, rows);
    this.sessions.set(id, s);
    return s;
  }

  remove(id: string): void {
    const s = this.sessions.get(id);
    if (!s) return;
    s.kill();
    for (const ws of s.clients) ws.close(1000, 'closed');
    this.sessions.delete(id);
  }

  /** Idle (no client) for too long → end; finished sessions disappear after a while. */
  sweep(now = Date.now()): void {
    for (const s of [...this.sessions.values()]) {
      if (s.clients.size > 0) continue;
      const limit = s.exited === null ? IDLE_MS : TOMBSTONE_MS;
      if (now - s.lastActive > limit) this.remove(s.id);
    }
  }

  closeAll(): void {
    clearInterval(this.timer);
    for (const id of [...this.sessions.keys()]) this.remove(id);
  }

  private onEnd(s: TermSession): void {
    s.lastActive = Date.now();
    if (s.clients.size === 0 && s.id.startsWith('~')) this.sessions.delete(s.id);
  }
}
