import http from 'node:http';
import os from 'node:os';
import type { Socket } from 'node:net';
import type { Express } from 'express';
import { wsAllowedForDevice } from './access';

/** The computer's own IPv4 addresses in other networks, best guess for "home Wi-Fi" first. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list ?? []) {
      const v4 = a.family === 'IPv4' || (a.family as unknown) === 4;
      if (v4 && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
    }
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return [...new Set(out)].sort((a, b) => rank(a) - rank(b));
}

interface Listener {
  server: http.Server;
  sockets: Set<Socket>;
}

/**
 * Extra HTTP listeners on the computer's LAN addresses, serving the same Express app as the main server. WebSocket
 * handshakes go to the main server's `upgrade` listeners (so `guardUpgrades` and the device check apply).
 */
export class LanListeners {
  private listeners = new Map<string, Listener>();
  problems: string[] = [];

  constructor(
    private app: Express,
    private main: () => http.Server,
    private port: () => number,
    private addresses: () => string[] = lanAddresses,
  ) {}

  urls(): string[] {
    return [...this.listeners.keys()].map((ip) => `http://${ip}:${this.port()}`);
  }

  /** Opens listeners for new addresses and closes those whose address is gone. One failing address does not stop the others. */
  async sync(): Promise<void> {
    const wanted = new Set(this.addresses());
    for (const ip of [...this.listeners.keys()]) if (!wanted.has(ip)) await this.close(ip);
    const problems: string[] = [];
    await Promise.all(
      [...wanted]
        .filter((ip) => !this.listeners.has(ip))
        .map(async (ip) => {
          try {
            await this.open(ip);
          } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            problems.push(code === 'EADDRINUSE' ? `Port ${this.port()} ist auf ${ip} schon belegt.` : `${ip}: ${(err as Error).message}`);
          }
        }),
    );
    this.problems = problems;
  }

  private open(ip: string): Promise<void> {
    const server = http.createServer(this.app);
    // Open to the whole network: a few phones need few connections, and none may keep one half open for long.
    server.maxConnections = 64;
    server.headersTimeout = 10_000;
    server.requestTimeout = 120_000;
    server.keepAliveTimeout = 5_000;
    const sockets = new Set<Socket>();
    server.on('connection', (s) => {
      sockets.add(s);
      s.once('close', () => sockets.delete(s));
    });
    server.on('upgrade', (req, socket, head) => {
      if (!wsAllowedForDevice(req.url ?? '/')) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.main().emit('upgrade', req, socket, head);
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port(), ip, () => {
        server.off('error', reject);
        server.on('error', (err) => console.error(`[remote] listener ${ip}:`, err));
        this.listeners.set(ip, { server, sockets });
        resolve();
      });
    });
  }

  private async close(ip: string): Promise<void> {
    const l = this.listeners.get(ip);
    if (!l) return;
    this.listeners.delete(ip);
    for (const s of l.sockets) s.destroy();
    await new Promise<void>((resolve) => l.server.close(() => resolve()));
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.listeners.keys()].map((ip) => this.close(ip)));
    this.problems = [];
  }
}
