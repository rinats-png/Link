import type { IncomingMessage, Server } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import os from 'node:os';

/**
 * Tessera runs agents and (later) a terminal on the user's machine, so every request that can change
 * something must come from Tessera's own page or from a local tool — never from another website, from a
 * sandboxed card (opaque origin) or from a page that reached us through DNS rebinding.
 *
 *  1. Host header: only loopback names, plus this machine's own addresses while remote access is on.
 *  2. Origin header (sent by browsers on every non-GET and on WebSocket handshakes): must be our own
 *     address. "null" (sandboxed iframes, i.e. cards) is rejected.
 *  3. Sec-Fetch-Site (sent by browsers): cross-site and same-site are rejected — this also stops
 *     "simple" requests that skip the CORS preflight, e.g. a card POSTing to the upload route.
 *
 * Tools without a browser (curl, tessera-ctl, agents) send none of these headers and pass rule 2 and 3.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

let remoteEnabled = false;
/** The remote-access module flips this; until then only loopback hosts are accepted. */
export function setRemoteAccess(enabled: boolean): void {
  remoteEnabled = enabled;
}

function ownAddresses(): Set<string> {
  const out = new Set<string>();
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list ?? []) out.add(a.family === 'IPv6' ? `[${a.address}]` : a.address);
  return out;
}

function hostName(hostHeader: string): string {
  // "127.0.0.1:4517" → "127.0.0.1", "[::1]:4517" → "[::1]"
  return hostHeader.startsWith('[') ? hostHeader.slice(0, hostHeader.indexOf(']') + 1) : hostHeader.split(':')[0]!;
}

export function isLoopbackRequest(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

/** Returns a reason when the request must be refused, otherwise null. */
export function refusalReason(req: IncomingMessage, opts: { checkOrigin: boolean }): string | null {
  const host = String(req.headers.host ?? '').toLowerCase();
  if (!host) return 'Host fehlt';
  const name = hostName(host);
  if (!LOOPBACK.has(name) && !(remoteEnabled && ownAddresses().has(name))) return 'Unbekannter Host';
  if (!opts.checkOrigin) return null;

  const origin = req.headers.origin;
  if (typeof origin === 'string') {
    let originHost = '';
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      /* "null" or garbage */
    }
    // Behind the Vite dev proxy the Host header is the server's own; the page's host arrives as
    // X-Forwarded-Host. A foreign page cannot forge that header without a (failing) CORS preflight.
    const forwarded = isLoopbackRequest(req) ? String(req.headers['x-forwarded-host'] ?? '').toLowerCase() : '';
    const forwardedOk = forwarded !== '' && originHost === forwarded && (LOOPBACK.has(hostName(forwarded)) || (remoteEnabled && ownAddresses().has(hostName(forwarded))));
    if (originHost !== host && !forwardedOk) return 'Fremde Herkunft';
  }
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site' || site === 'same-site') return 'Fremde Herkunft';
  return null;
}

/** Express guard for /api (strict) and /vault-raw (host only: cards load their own files from a null origin). */
export function guard(opts: { checkOrigin: boolean }) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const reason = refusalReason(req, opts);
    if (reason) {
      res.status(403).json({ error: `Abgelehnt: ${reason}` });
      return;
    }
    next();
  };
}

/**
 * Refuses untrusted WebSocket handshakes before any module sees them. Done once here, so a module that adds
 * its own `upgrade` listener (events, terminal) cannot forget the check.
 */
export function guardUpgrades(server: Server): void {
  const emit = server.emit.bind(server);
  server.emit = ((event: string, ...args: unknown[]) => {
    if (event === 'upgrade') {
      const [req, socket] = args as [IncomingMessage, { destroy(): void; write(data: string): void }];
      if (refusalReason(req, { checkOrigin: true })) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return true;
      }
    }
    return emit(event, ...args);
  }) as typeof server.emit;
}
