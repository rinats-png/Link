import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ServerContext } from '../context';
import { HttpError } from '../errors';
import { callerOf } from '../security';
import { normalizeVaultPath } from '../vault/paths';
import { MAX_SESSIONS, SessionRegistry, type TermSession } from './sessions';

export const TERM_WS_PATH = '/ws/term';

const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

const isInside = (root: string, target: string) => {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * Where a terminal may start. `folder` = vault folder → nearest linked working folder, else the vault folder.
 * `cwd` = absolute path, only a linked working folder, a chat's own copy below `<appDir>/worktrees`, or the vault.
 */
export async function resolveTermCwd(ctx: ServerContext, query: URLSearchParams): Promise<string> {
  const cwdParam = query.get('cwd');
  const folderParam = query.get('folder');
  if (cwdParam !== null) {
    if (!path.isAbsolute(cwdParam) || cwdParam.includes('\0')) throw new HttpError(400, 'cwd muss ein absoluter Pfad sein');
    const real = await fs.promises.realpath(cwdParam).catch(() => null);
    if (!real) throw new HttpError(404, 'Ordner nicht gefunden');
    const realVault = await fs.promises.realpath(ctx.config.root);
    let allowed = false;
    for (const link of ctx.projects.list()) {
      const wd = await fs.promises.realpath(link.workdir).catch(() => null);
      if (wd && real === wd) allowed = true;
    }
    if (real === realVault) allowed = true;
    if (!allowed && isInside(realVault, real) && !path.relative(realVault, real).split(path.sep).some((s) => s.startsWith('.'))) allowed = true;
    const copies = await fs.promises.realpath(path.join(ctx.config.appDir, 'worktrees')).catch(() => null);
    if (copies && real !== copies && isInside(copies, real)) allowed = true;
    if (!allowed) throw new HttpError(403, 'Dieser Ordner ist nicht freigegeben');
    return real;
  }
  if (folderParam !== null) {
    const folder = normalizeVaultPath(folderParam);
    const cwd = ctx.projects.workdirFor(folder ? `${folder}/x` : 'x');
    const st = await fs.promises.stat(cwd).catch(() => null);
    if (!st?.isDirectory()) throw new HttpError(404, 'Ordner nicht gefunden');
    return cwd;
  }
  throw new HttpError(400, 'folder oder cwd fehlt');
}

function reject(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * WS /ws/term?folder=<vault folder>|cwd=<absolute>[&id=<session id>]
 * Raw data both ways (binary frames from the server; the client may send text or binary). Control frames as JSON text:
 * client → `{ resize: [cols, rows] }`, `{ close: true }`; server → `{ exit: code }`, `{ info: 'simple' }`, `{ error: text }`.
 * With an id the shell survives the socket: reconnecting replays the last ~200 KB of output.
 */
export function registerTerminal(server: Server, ctx: ServerContext): () => void {
  // Typed text and control frames; a paste larger than 256 KiB closes the socket (ws default is 100 MiB).
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  const registry = new SessionRegistry();

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== TERM_WS_PATH) return;
    // Only the window that showed this start's secret; without a caller no check ran for this handshake.
    if (callerOf(req)?.kind !== 'window') return reject(socket, 401, 'Unauthorized');
    void (async () => {
      let cwd: string;
      try {
        cwd = await resolveTermCwd(ctx, url.searchParams);
      } catch (err) {
        const e = err instanceof HttpError ? err : new HttpError(500, 'Fehler');
        reject(socket, e.status, e.status === 403 ? 'Forbidden' : e.status === 404 ? 'Not Found' : 'Bad Request');
        return;
      }
      const wanted = url.searchParams.get('id');
      if (wanted !== null && !ID_RE.test(wanted)) return reject(socket, 400, 'Bad Request');
      wss.handleUpgrade(req, socket, head, (ws) => attach(ws, wanted, cwd, url.searchParams));
    })();
  });

  function attach(ws: WebSocket, wanted: string | null, cwd: string, query: URLSearchParams): void {
    let session: TermSession | undefined = wanted ? registry.get(wanted) : undefined;
    const ephemeral = wanted === null;
    if (!session) {
      if (registry.liveCount() >= MAX_SESSIONS) {
        ws.send(JSON.stringify({ error: `Es laufen schon ${MAX_SESSIONS} Terminals. Beende eines, bevor du ein neues öffnest.` }));
        ws.close(1013, 'too many terminals');
        return;
      }
      const cols = Number(query.get('cols')) || 80;
      const rows = Number(query.get('rows')) || 24;
      session = registry.create(wanted ?? `~${randomBytes(6).toString('hex')}`, cwd, cols, rows);
    }
    const s = session;
    if (s.simple) ws.send(JSON.stringify({ info: 'simple' }));
    const past = s.replay();
    if (past.length) ws.send(past, { binary: true });
    if (s.exited !== null) ws.send(JSON.stringify({ exit: s.exited }));
    s.clients.add(ws);
    s.lastActive = Date.now();

    ws.on('message', (data, isBinary) => {
      s.lastActive = Date.now();
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
      if (!isBinary && buf.length < 200 && buf[0] === 0x7b /* { */) {
        try {
          const msg = JSON.parse(buf.toString('utf8')) as { resize?: unknown; close?: unknown };
          if (Array.isArray(msg.resize)) {
            const [c, r] = msg.resize.map(Number);
            if (c! >= 1 && r! >= 1 && c! <= 1000 && r! <= 500) s.resize(Math.floor(c!), Math.floor(r!));
            return;
          }
          if (msg.close === true) {
            registry.remove(s.id);
            return;
          }
        } catch {
          /* not a control frame: typed text */
        }
      }
      s.input(buf.toString('utf8'));
    });
    ws.on('close', () => {
      s.clients.delete(ws);
      s.lastActive = Date.now();
      if (ephemeral) registry.remove(s.id);
    });
    ws.on('error', () => ws.terminate());
  }

  const stop = () => {
    registry.closeAll();
    for (const ws of wss.clients) ws.terminate();
  };
  // Upgraded sockets keep `server.close()` waiting, so shells must end before it is called.
  const close = server.close.bind(server) as (cb?: (err?: Error) => void) => Server;
  server.close = ((cb?: (err?: Error) => void) => {
    stop();
    return close(cb);
  }) as typeof server.close;
  process.once('exit', stop);
  return stop;
}
