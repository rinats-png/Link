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

export type UpgradeCheck = (req: IncomingMessage) => { status: number; reason: string } | null;
const upgradeChecks = new WeakMap<Server, Set<UpgradeCheck>>();

/**
 * Extra rule for WebSocket handshakes of one server (the remote-access module checks the paired device here,
 * so the terminal cannot be reached without it). Returns a function that removes the check again.
 */
export function addUpgradeCheck(server: Server, check: UpgradeCheck): () => void {
  const set = upgradeChecks.get(server) ?? new Set<UpgradeCheck>();
  upgradeChecks.set(server, set);
  set.add(check);
  return () => void set.delete(check);
}

const STATUS_TEXT: Record<number, string> = { 401: 'Unauthorized', 403: 'Forbidden', 429: 'Too Many Requests' };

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
      for (const check of upgradeChecks.get(server) ?? []) {
        const denied = check(req);
        if (!denied) continue;
        socket.write(`HTTP/1.1 ${denied.status} ${STATUS_TEXT[denied.status] ?? 'Forbidden'}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
        return true;
      }
    }
    return emit(event, ...args);
  }) as typeof server.emit;
}

/**
 * Extra rule for `/vault-raw`: another site (or another port on localhost, which is "same-site") may not pull vault
 * files in as images, scripts or styles. Allowed are navigations (opening a file, a card in its iframe) and
 * subresources of our own pages — cards included: a card has an opaque origin, so its requests count as
 * cross-site, but its Referer is the card's own `/vault-raw/` address on this server, which no foreign page can send.
 */
export function rawRefusal(req: IncomingMessage): string | null {
  const site = req.headers['sec-fetch-site'];
  if (site !== 'cross-site' && site !== 'same-site') return null;
  const dest = String(req.headers['sec-fetch-dest'] ?? '');
  if (req.headers['sec-fetch-mode'] === 'navigate' && (dest === 'document' || dest === 'iframe')) return null;
  const referer = req.headers.referer;
  if (typeof referer === 'string') {
    try {
      const r = new URL(referer);
      if (r.host.toLowerCase() === String(req.headers.host ?? '').toLowerCase() && r.pathname.startsWith('/vault-raw/')) return null;
    } catch {
      /* no usable referer */
    }
  }
  return 'Fremde Seite';
}

/** Headers for the app's pages and /api (not /vault-raw, which sets its own CSP and must stay embeddable by the app). */
export function appHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!isRawPath(req.path)) {
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }
  next();
}

export const isRawPath = (p: string) => p === '/vault-raw' || p.startsWith('/vault-raw/');

/** CSP of a card (`.html` from the vault): own opaque origin, scripts and forms, no network, no frames. */
export const CARD_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'";
