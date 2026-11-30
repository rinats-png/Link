import type { Server } from 'node:http';
import type { ServerContext } from '../context';

export const TERM_WS_PATH = '/ws/term';

/**
 * EXTENSION POINT — replaced by the terminal module (Phase 3).
 *
 * Owns: WS /ws/term?cwd=<absolute>|folder=<vault folder>. Raw data both ways; control frames as JSON
 * `{ resize: [cols, rows] }`. Use node-pty when it loads (optionalDependency), else a plain child process.
 * Resolve `folder` with ctx.projects.workdirFor(folder + '/x') and ctx.vault.abs().
 *
 * This stub rejects the upgrade with 501.
 */
export function registerTerminal(server: Server, _ctx: ServerContext): void {
  server.on('upgrade', (req, socket) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== TERM_WS_PATH) return;
    socket.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
}
