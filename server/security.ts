import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage, Server } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PermissionMode } from '@shared/types';

/**
 * Aether runs agents and (later) a terminal on the user's machine, so every request that can change
 * something must come from Aether's own page or from a local tool — never from another website, from a
 * sandboxed card (opaque origin) or from a page that reached us through DNS rebinding.
 *
 *  1. Host header: only loopback names, plus this machine's own addresses while remote access is on.
 *  2. Origin header (sent by browsers on every non-GET and on WebSocket handshakes): must be our own
 *     address. "null" (sandboxed iframes, i.e. cards) is rejected.
 *  3. Sec-Fetch-Site (sent by browsers): cross-site and same-site are rejected — this also stops
 *     "simple" requests that skip the CORS preflight, e.g. a card POSTing to the upload route.
 *
 * Tools without a browser (curl, aether-ctl, agents) send none of these headers and pass rule 2 and 3.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
/**
 * A name below `.localhost`: browsers resolve it to this computer themselves (RFC 6761), no DNS answer can point one
 * elsewhere. The window uses one of its own (Auth.windowHost) because cookies are kept per host name, not per port.
 */
const LOCALHOST_NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.localhost$/;
const isLocalName = (name: string) => LOOPBACK.has(name) || LOCALHOST_NAME.test(name);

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
  if (!isLocalName(name) && !(remoteEnabled && ownAddresses().has(name))) return 'Unbekannter Host';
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
    const forwardedOk = forwarded !== '' && originHost === forwarded && (isLocalName(hostName(forwarded)) || (remoteEnabled && ownAddresses().has(hostName(forwarded))));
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
      const checks = upgradeChecks.get(server);
      // Without a registered check nobody can show who they are: refuse rather than let the handshake through.
      if (!checks?.size) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return true;
      }
      for (const check of checks) {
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

/**
 * Policy of the app's own pages (the same string in vite.config.ts). Beyond the frame rule it is the second layer
 * behind the chat's sanitizer: embedded media, plugins and forms cannot reach a foreign address, whatever markup
 * gets through. Pictures stay open: one from elsewhere loads only after the user's click (web/src/views/chat/markdown.tsx).
 */
export const APP_CSP = "frame-ancestors 'none'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'";

/** Headers for the app's pages and /api (not /vault-raw, which sets its own CSP and must stay embeddable by the app). */
export function appHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!isRawPath(req.path)) {
    res.setHeader('Content-Security-Policy', APP_CSP);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }
  next();
}

export const isRawPath = (p: string) => p === '/vault-raw' || p.startsWith('/vault-raw/');

/** CSP of a card (`.html` from the vault): own opaque origin, scripts and forms, no network, no frames. */
export const CARD_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'";

// ───────────────────────────── Who is asking? ─────────────────────────────

/**
 * Loopback alone proves nothing: every account and every program on this computer can connect to 127.0.0.1.
 * So each server start makes a secret, and a local request to /api, /vault-raw or a WebSocket has to show it:
 *
 *  - the window (browser tab or desktop shell) holds it as an HttpOnly, SameSite=Strict cookie, set under a host name of
 *    its own (`windowHost`, `<random>.localhost`): a browser sends a cookie of `127.0.0.1` to every program that
 *    listens on any port of `127.0.0.1` and is opened in it — including a page the app's web view embeds;
 *  - an agent gets a token of its own for `aether-ctl`: only the ctl routes, tied to the chat it runs in, never more
 *    rights than that chat has, no terminal, no settings;
 *  - a sandboxed card cannot send cookies, so its address carries a ticket for the files of its own folder (for a
 *    card in the vault root: the card alone); a file handed to the user's browser carries a ticket for that file.
 *
 * Paired devices are a separate matter (server/remote): they never come from loopback.
 */
export type Caller =
  | { kind: 'window' }
  | { kind: 'device'; id: string }
  | { kind: 'agent'; grant: AgentGrant }
  /** A card's own files, read through a ticket in the address. */
  | { kind: 'ticket' };

export interface AgentGrant {
  /** Vault path of the chat the agent runs in (follows a rename). */
  chat(): string;
  /** Rights of that chat; nothing the agent does through the API may exceed them. */
  permission(): PermissionMode;
  /** Chats this agent created during the turn (it may set them up, nothing else's settings). */
  created: Set<string>;
}

const callers = new WeakMap<IncomingMessage, Caller>();
/** Who sent the request, as the gate (server/remote) decided. Undefined only where no gate ran (unit tests). */
export const callerOf = (req: IncomingMessage): Caller | undefined => callers.get(req);
export const setCaller = (req: IncomingMessage, caller: Caller): void => void callers.set(req, caller);

export const PERMISSION_RANK: Record<PermissionMode, number> = { readonly: 0, ask: 1, edits: 2, full: 3 };

export function readCookie(headers: IncomingHttpHeaders, name: string): string | null {
  for (const part of String(headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

const digest = (s: string) => createHash('sha256').update(s).digest();
const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** Request path as Express routes it: dot segments resolved, slashes collapsed, lower case, no trailing slash. */
export function routePath(url: string): string {
  let p = '/';
  try {
    p = new URL(url.startsWith('/') ? `http://x${url}` : url, 'http://x').pathname;
  } catch {
    /* unreadable: treated as the root */
  }
  return p.replace(/\/{2,}/g, '/').replace(/(.)\/+$/, '$1').toLowerCase();
}

const under = (p: string, prefix: string) => p === prefix || p.startsWith(prefix + '/');
/** Everything that reads or changes something. The app's pages and assets are public code. */
export const needsProof = (method: string, p: string): boolean =>
  (method !== 'GET' && method !== 'HEAD') || under(p, '/api') || under(p, '/vault-raw') || under(p, '/ws');

/** What `aether-ctl` uses. The routes themselves bind each call to the agent's chat (see `Caller`). */
const AGENT_ROUTES = new Set([
  'GET /api/activity',
  'GET /api/vault/tree',
  'GET /api/vault/file',
  'GET /api/chats/get',
  'POST /api/vault/create',
  'PATCH /api/chats/meta',
  'POST /api/chats/send',
  'POST /api/chats/stop',
  'POST /api/canvas/place',
  'POST /api/flows/start',
]);

const TICKET = /^~([0-9a-f]{32})$/;

export type LocalVerdict = { ok: true; caller?: Caller } | { ok: false; status: number; error: string; login?: boolean };

export class Auth {
  private secret = randomBytes(32).toString('base64url');
  private logins = new Set<string>();
  private grants = new Map<string, AgentGrant>();
  /**
   * Host name of the window's addresses (sign-in, desktop shell). The cookie is bound to it: another server on this
   * computer, under 127.0.0.1 or localhost on whatever port, never receives it. Set at start (windowHostFor).
   */
  windowHost = '127.0.0.1';

  /** `port`: the cookie is named after it, because browsers share cookies between the ports of one host. */
  constructor(private port: () => number) {}

  get cookieName(): string {
    return `aether_session_${this.port()}`;
  }

  /** `name=value` of the window cookie, for whoever started this server in-process or as its child (desktop shell, tests). */
  windowCookie(): string {
    return `${this.cookieName}=${this.secret}`;
  }

  setCookieHeader(): string {
    return `${this.windowCookie()}; HttpOnly; SameSite=Strict; Path=/`;
  }

  isWindow(headers: IncomingHttpHeaders): boolean {
    const got = readCookie(headers, this.cookieName);
    return got !== null && sameSecret(got, this.secret);
  }

  /** A token for the sign-in address; it works once. */
  newLogin(): string {
    const token = randomBytes(24).toString('base64url');
    this.logins.add(token);
    return token;
  }

  redeemLogin(token: unknown): boolean {
    return typeof token === 'string' && this.logins.delete(token);
  }

  /** Token for the agent of one turn; `revoke` when the turn ends. */
  grantAgent(grant: Omit<AgentGrant, 'created'>): { token: string; revoke(): void } {
    const token = randomBytes(32).toString('base64url');
    const key = digest(token).toString('hex');
    this.grants.set(key, { ...grant, created: new Set() });
    return { token, revoke: () => void this.grants.delete(key) };
  }

  private agentOf(headers: IncomingHttpHeaders): AgentGrant | null {
    const m = /^Bearer\s+([\w-]{20,})$/i.exec(String(headers.authorization ?? ''));
    return m ? (this.grants.get(digest(m[1]!).toString('hex')) ?? null) : null;
  }

  /** Part of every ticket; replaced by `rotateTickets`, which makes all addresses handed out so far worthless. */
  private ticketSalt = randomBytes(16).toString('hex');

  /**
   * Ticket for one file, or for the files in and below a folder (a card's own files). A folder ticket is never
   * accepted for the vault root (see `ticketPath`).
   */
  rawTicket(scope: { file: string } | { folder: string }): string {
    const what = 'file' in scope ? `file\0${scope.file}` : `folder\0${scope.folder}`;
    return createHmac('sha256', this.secret).update(`raw\0${this.ticketSalt}\0${what}`).digest('hex').slice(0, 32);
  }

  /** Ends every ticket address handed out so far (a device lost its access, remote access was switched off). */
  rotateTickets(): void {
    this.ticketSalt = randomBytes(16).toString('hex');
  }

  /** `/vault-raw/~<ticket>/<path>` → the vault path when the ticket belongs to the file or a folder above it, else null. */
  ticketPath(url: string): string | null {
    let segs: string[];
    try {
      segs = new URL(url.startsWith('/') ? `http://x${url}` : url, 'http://x').pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      return null;
    }
    const m = segs.length > 2 && segs[0]!.toLowerCase() === 'vault-raw' ? TICKET.exec(segs[1]!) : null;
    if (!m) return null;
    const rest = segs.slice(2);
    if (rest.some((x) => x === '..' || x.includes('/') || x.includes('\\'))) return null;
    const file = rest.join('/');
    if (sameSecret(m[1]!, this.rawTicket({ file }))) return file;
    for (let i = rest.length - 1; i >= 1; i--) if (sameSecret(m[1]!, this.rawTicket({ folder: rest.slice(0, i).join('/') }))) return file;
    return null;
  }

  /** Decides for a request made on this computer. */
  checkLocal(req: { method?: string; url?: string; headers: IncomingHttpHeaders }): LocalVerdict {
    const method = (req.method ?? 'GET').toUpperCase();
    const p = routePath(req.url ?? '/');
    if (this.isWindow(req.headers)) return { ok: true, caller: { kind: 'window' } };
    if (!needsProof(method, p)) return { ok: true };
    const grant = this.agentOf(req.headers);
    if (grant) {
      if (AGENT_ROUTES.has(`${method} ${p}`)) return { ok: true, caller: { kind: 'agent', grant } };
      return { ok: false, status: 403, error: 'Das geht mit dem Zugang eines Agenten nicht.' };
    }
    if (method === 'GET' && under(p, '/vault-raw') && this.ticketPath(req.url ?? '/')) return { ok: true, caller: { kind: 'ticket' } };
    return { ok: false, status: 401, error: 'Nicht angemeldet. Öffne die Adresse, die beim Start im Terminal steht.', login: true };
  }
}

/**
 * The window's own host name for this vault, `aether-<random>.localhost`, kept in the app data so the page's origin
 * (and what the browser stores for it) stays the same from start to start. Not guessable from outside: a program
 * that wants the cookie would need the browser to open exactly this name on its own port.
 */
export async function windowHostFor(appDir: string): Promise<string> {
  const file = path.join(appDir, 'window-host');
  const kept = (await fs.readFile(file, 'utf8').catch(() => '')).trim();
  if (LOCALHOST_NAME.test(kept)) return kept;
  const host = `aether-${randomBytes(8).toString('hex')}.localhost`;
  await fs.writeFile(file, host + '\n', { mode: 0o600 });
  return host;
}

/** Removes a leading ticket segment from a `/vault-raw` path (the gate has checked it). */
export const stripTicket = (segments: string[]): string[] => (segments.length > 1 && TICKET.test(segments[0]!) ? segments.slice(1) : segments);

const page = (title: string, body: string) =>
  `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>` +
  `<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:18vh auto;padding:0 1.5rem;color:#e9ece6;background:#101615}h1{font-size:1.25rem}p{color:#b9c2bc}</style></head>` +
  `<body><h1>${title}</h1>${body}</body></html>`;

/**
 * `GET /auth?token=…`: the address printed at the start. A valid token (it works once) sets the window cookie and
 * leads on to the app; anything else explains where to find the address.
 */
export function loginRoute(auth: Auth, onUsed: () => void) {
  return (req: Request, res: Response): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    if (auth.redeemLogin(req.query.token)) {
      res.setHeader('Set-Cookie', auth.setCookieHeader());
      res.redirect(302, '/');
      onUsed();
      return;
    }
    if (auth.isWindow(req.headers)) {
      res.redirect(302, '/');
      return;
    }
    res
      .status(401)
      .type('html')
      .send(page('Anmeldung nötig', '<p>Diese Adresse gilt nur mit dem einmaligen Schlüssel, den Aether beim Start im Terminal ausgibt. Öffne die Adresse von dort (sie beginnt mit <code>/auth?token=</code>).</p><p>Nach einem Neustart des Servers gilt ein neuer Schlüssel.</p>'));
  };
}
