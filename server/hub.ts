import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import type { ServerEvent } from '@shared/types';
import { callerOf } from './security';

/** Event channel to all browser clients: WS `/ws`, one JSON object per message. */
export class Hub {
  // Clients only send pings; 1 MiB is plenty (ws defaults to 100 MiB).
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  private ping?: NodeJS.Timeout;

  constructor(private version: string) {
    this.wss.on('connection', (ws) => {
      (ws as WebSocket & { alive?: boolean }).alive = true;
      ws.on('pong', () => ((ws as WebSocket & { alive?: boolean }).alive = true));
      // e.g. a message above maxPayload: ws closes with 1009 and reports it here.
      ws.on('error', () => ws.terminate());
      this.send(ws, { type: 'hello', version: this.version });
    });
  }

  attach(server: Server): void {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return;
      // Only a handshake whose sender the checks identified (window or paired device).
      if (!callerOf(req)) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
    });
    this.ping = setInterval(() => {
      for (const ws of this.wss.clients) {
        const w = ws as WebSocket & { alive?: boolean };
        if (!w.alive) {
          ws.terminate();
          continue;
        }
        w.alive = false;
        ws.ping();
      }
    }, 30_000);
    this.ping.unref();
  }

  broadcast(event: ServerEvent): void {
    const data = JSON.stringify(event);
    for (const ws of this.wss.clients) if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }

  get clientCount(): number {
    return this.wss.clients.size;
  }

  close(): void {
    if (this.ping) clearInterval(this.ping);
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }

  private send(ws: WebSocket, event: ServerEvent): void {
    ws.send(JSON.stringify(event));
  }
}
