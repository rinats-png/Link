import http from 'node:http';
import https from 'node:https';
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

/** Tailscale hands out addresses from the shared range 100.64.0.0/10. */
export const isTailscale = (ip: string): boolean => {
  const m = /^100\.(\d+)\./.exec(ip);
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127;
};

interface Listener {
  server: http.Server;
  sockets: Set<Socket>;
}

/**
 * Extra listeners on the computer's LAN addresses, serving the same Express app as the main server. WebSocket
 * handshakes go to the main server's `upgrade` listeners (so `guardUpgrades` and the device check apply).
 *
 * With `tls` they speak HTTPS (the Android app's access). Its port is kept (`onPort`): when `port()` is still 0, the
 * first address takes the main port + 1, or any free one if that is taken, and the others follow.
 */
export class LanListeners {
  private listeners = new Map<string, Listener>();
  problems: string[] = [];

  constructor(
    private app: Express,
    private main: () => http.Server,
    private port: () => number,
    private addresses: () => string[] = lanAddresses,
    private tls?: { material: () => { key: string; cert: string }; onPort: (port: number) => void },
  ) {}

  /** Addresses with an open listener, in the order of `addresses()` (home network first). */
  ips(): string[] {
    const open = new Set(this.listeners.keys());
    return this.addresses().filter((ip) => open.has(ip));
  }

  urls(): string[] {
    return this.ips().map((ip) => `${this.tls ? 'https' : 'http'}://${ip}:${this.port()}`);
  }

  /** Opens listeners for new addresses and closes those whose address is gone. One failing address does not stop the others. */
  async sync(): Promise<void> {
    const wanted = new Set(this.addresses());
    for (const ip of [...this.listeners.keys()]) if (!wanted.has(ip)) await this.close(ip);
    const problems: string[] = [];
    const tryOpen = async (ip: string) => {
      try {
        await this.open(ip);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        problems.push(code === 'EADDRINUSE' ? `Port ${this.port()} ist auf ${ip} schon belegt.` : `${ip}: ${(err as Error).message}`);
      }
    };
    const fresh = [...wanted].filter((ip) => !this.listeners.has(ip));
    // An HTTPS port is chosen once, by the first address, and kept; the others then open on it.
    if (this.port() === 0 && fresh.length) await tryOpen(fresh.shift()!);
    await Promise.all(fresh.map(tryOpen));
    this.problems = problems;
  }

  private async open(ip: string): Promise<void> {
    if (this.port() !== 0 || !this.tls) return this.listen(ip, this.port());
    const main = this.main().address();
    const preferred = typeof main === 'object' && main ? main.port + 1 : 0;
    try {
      await this.listen(ip, preferred);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || preferred === 0) throw err;
      await this.listen(ip, 0);
    }
  }

  private listen(ip: string, port: number): Promise<void> {
    const server = this.tls
      ? https.createServer({ ...this.tls.material(), minVersion: 'TLSv1.2', handshakeTimeout: 10_000 }, this.app)
      : http.createServer(this.app);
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
      server.listen(port, ip, () => {
        server.off('error', reject);
        const got = (server.address() as { port: number }).port;
        if (this.tls && got !== this.port()) this.tls.onPort(got);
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
