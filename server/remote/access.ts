import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { readJson, writeJson } from '../vault/fsutil';
import { readCookie, refusalReason, type Auth, type Caller } from '../security';

export { readCookie };

/**
 * Access rules for remote devices (phones in the same network). Pure logic, no Express and no sockets, so the
 * rules can be tested with a made-up `remoteAddress`. Wiring: ./index.ts.
 */

export const COOKIE = 'aether_device';
export const MAX_DEVICES = 8;
export const CODE_TTL_MS = 10 * 60_000;
export const DEVICE_TTL_MS = 30 * 24 * 3600_000;
export const COOKIE_MAX_AGE_S = 180 * 24 * 3600;
const TOUCH_EVERY_MS = 60_000;

export interface DeviceRecord {
  id: string;
  /** SHA-256 (hex) of the cookie token. The token itself is never stored. */
  hash: string;
  name: string;
  created: number;
  lastSeen: number;
  /** `app`: paired by the Android app; its token counts only as a Bearer key over TLS. Missing on browser devices. */
  kind?: 'app';
}

export interface RemoteDevice {
  id: string;
  name: string;
  created: number;
  lastSeen: number;
}

export const publicDevice = (d: DeviceRecord): RemoteDevice => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen });

const sha256 = (s: string) => createHash('sha256').update(s).digest();
/** Constant-time equality of two strings of any length (compares their hashes). */
const safeEqual = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

/** Rough device name from the User-Agent. */
export function deviceName(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  return 'Browser';
}

// ───────────── Where does the request come from? ─────────────

const isLoopbackAddress = (a: string) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';

/**
 * True only for requests made on this computer. Behind the Vite dev proxy the socket is always loopback; the proxy
 * appends the real client to X-Forwarded-For, so the last entry counts. A local process can fake that header only to
 * look *less* trusted, never more.
 */
export function clientIsLoopback(req: { headers: IncomingHttpHeaders; socket: { remoteAddress?: string } }): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress ?? '')) return false;
  const xff = req.headers['x-forwarded-for'];
  const last = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').pop()?.trim();
  return !last || isLoopbackAddress(last);
}

/** Address a request comes from, for per-address limits: behind the Vite dev proxy the last X-Forwarded-For entry. */
export function clientAddress(req: { headers: IncomingHttpHeaders; socket: { remoteAddress?: string } }): string {
  const socket = req.socket.remoteAddress ?? '';
  if (!isLoopbackAddress(socket)) return socket;
  const xff = req.headers['x-forwarded-for'];
  return (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').pop()?.trim() || socket;
}

/** `secure`: set through the HTTPS access, so the browser never sends it over plain http. */
export const cookieHeader = (token: string, secure = false) =>
  `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE_S}${secure ? '; Secure' : ''}`;

// ───────────── Pairing code and throttle ─────────────

/** `throttled`: this address, for a minute; `locked`: all addresses, until the hour is over or remote access restarts. */
export type PairResult = 'ok' | 'bad' | 'throttled' | 'locked';

const MAX_PER_ADDRESS_MINUTE = 5;
const MAX_TOTAL_HOUR = 20;

/**
 * One six-digit code at a time. It dies after 10 minutes, after a successful pairing and when the total limit
 * (20 misses an hour, all senders together) is reached; the next `current()` makes a new one.
 * Each sender address additionally gets 5 tries a minute, so one machine on the network cannot lock the others out:
 * its own excess tries are refused without touching the code or the total.
 */
export class PairingCode {
  private code: string | null = null;
  private expiresAt = 0;
  private failures: { t: number; from: string }[] = [];

  constructor(private now: () => number = Date.now) {}

  current(): { code: string; expiresAt: number } {
    if (!this.code || this.now() >= this.expiresAt) {
      this.code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      this.expiresAt = this.now() + CODE_TTL_MS;
    }
    return { code: this.code, expiresAt: this.expiresAt };
  }

  invalidate(): void {
    this.code = null;
  }

  /** New start (remote switched on): fresh code, counters cleared. */
  reset(): void {
    this.code = null;
    this.failures = [];
  }

  attempt(input: string, from = ''): PairResult {
    const t = this.now();
    this.failures = this.failures.filter((f) => t - f.t < 3600_000);
    if (this.failures.length >= MAX_TOTAL_HOUR) {
      this.invalidate();
      return 'locked';
    }
    if (this.failures.filter((f) => f.from === from && t - f.t < 60_000).length >= MAX_PER_ADDRESS_MINUTE) return 'throttled';
    const valid = this.code && t < this.expiresAt ? this.code : null;
    // Always compare something, so a missing code costs the same time as a wrong one.
    const match = safeEqual(input, valid ?? '------');
    if (valid && match && /^\d{6}$/.test(input)) {
      this.invalidate();
      return 'ok';
    }
    this.failures.push({ t, from });
    if (this.failures.length >= MAX_TOTAL_HOUR) this.invalidate();
    return 'bad';
  }
}

// ───────────── Devices ─────────────

interface RemoteFile {
  enabled: boolean;
  devices: DeviceRecord[];
  /** Port of the HTTPS access, chosen once and kept so the app's pairing data stays valid. */
  httpsPort?: number;
}

/** `<appDir>/remote.json`: switched on or off, and the paired devices (hashes only). */
export class DeviceStore {
  enabled = false;
  /** 0 until the HTTPS access opened for the first time. */
  httpsPort = 0;
  private devices: DeviceRecord[] = [];
  private saving: Promise<void> = Promise.resolve();
  private lastTouched = new Map<string, number>();
  /** Called for every device that loses its place (expired, pushed out by a ninth one, unpaired): its sockets must go. */
  onDrop?: (id: string) => void;

  constructor(
    private file: string,
    private now: () => number = Date.now,
  ) {}

  async load(): Promise<void> {
    const data = await readJson<Partial<RemoteFile>>(this.file, {});
    this.enabled = data.enabled === true;
    this.httpsPort = Number.isInteger(data.httpsPort) && data.httpsPort! > 0 && data.httpsPort! < 65536 ? data.httpsPort! : 0;
    this.devices = (Array.isArray(data.devices) ? data.devices : []).filter(
      (d): d is DeviceRecord => !!d && typeof d.id === 'string' && typeof d.hash === 'string' && typeof d.lastSeen === 'number',
    );
    this.expire();
  }

  save(): Promise<void> {
    const snapshot: RemoteFile = { enabled: this.enabled, devices: this.devices, ...(this.httpsPort ? { httpsPort: this.httpsPort } : {}) };
    this.saving = this.saving.then(() => writeJson(this.file, snapshot)).catch((err) => console.error('[remote] could not save remote.json:', err));
    return this.saving;
  }

  list(): DeviceRecord[] {
    return [...this.devices].sort((a, b) => b.lastSeen - a.lastSeen);
  }

  /** Forgets devices unused for 30 days. Runs with every lookup and on the remote module's timer. */
  expire(): void {
    const t = this.now();
    const gone = this.devices.filter((d) => t - d.lastSeen >= DEVICE_TTL_MS);
    if (!gone.length) return;
    this.devices = this.devices.filter((d) => !gone.includes(d));
    for (const d of gone) this.onDrop?.(d.id);
    void this.save();
  }

  /** Looks the token up in constant time over all devices. */
  find(token: string | null): DeviceRecord | null {
    if (!token) return null;
    this.expire();
    const hash = createHash('sha256').update(token).digest();
    let found: DeviceRecord | null = null;
    for (const d of this.devices) {
      const theirs = Buffer.from(d.hash, 'hex');
      if (theirs.length === hash.length && timingSafeEqual(theirs, hash)) found = d;
    }
    return found;
  }

  /** Remembers "last seen" (at most once a minute per device, written to disk lazily). */
  touch(d: DeviceRecord): void {
    const t = this.now();
    if (t - (this.lastTouched.get(d.id) ?? 0) < TOUCH_EVERY_MS) return;
    this.lastTouched.set(d.id, t);
    d.lastSeen = t;
    void this.save();
  }

  /** Stores a new device; the one unused the longest makes room when 8 are paired. */
  add(token: string, name: string, kind?: 'app'): DeviceRecord {
    const t = this.now();
    const rec: DeviceRecord = { id: randomBytes(6).toString('hex'), hash: createHash('sha256').update(token).digest('hex'), name, created: t, lastSeen: t, ...(kind ? { kind } : {}) };
    this.devices.push(rec);
    while (this.devices.length > MAX_DEVICES) {
      const oldest = this.devices.reduce((a, b) => (b.lastSeen < a.lastSeen ? b : a));
      this.devices = this.devices.filter((d) => d !== oldest);
      this.onDrop?.(oldest.id);
    }
    void this.save();
    return rec;
  }

  remove(id: string): boolean {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.id !== id);
    if (this.devices.length === before) return false;
    this.onDrop?.(id);
    void this.save();
    return true;
  }
}

// ───────────── The decision ─────────────

/**
 * Path of a request URL, normalised exactly like the WebSocket handlers do it (`new URL(url).pathname`: dot segments and
 * `%2e` resolved), so a check here and the route that runs afterwards always see the same path.
 */
export function pathnameOf(url: string): string {
  try {
    return new URL(url.startsWith('/') ? `http://x${url}` : url, 'http://x').pathname;
  } catch {
    return '/';
  }
}
/** Same, lower case, no trailing slash (Express routes case-insensitively) and repeated slashes collapsed: used for the limits. */
const norm = (url: string): string => pathnameOf(url).replace(/\/{2,}/g, '/').replace(/(.)\/+$/, '$1').toLowerCase();
const pathOf = (url: string): string => pathnameOf(url).replace(/(.)\/+$/, '$1').toLowerCase();

/** A WebSocket handshake from anywhere but this computer may open the event channel and nothing else. */
export function wsAllowedForDevice(url: string): boolean {
  return pathnameOf(url) === '/ws';
}

const PERMISSION_RANK: Record<string, number> = { readonly: 0, ask: 1, edits: 2, full: 3 };
/** True when `next` is the same as `current` or stricter (readonly < ask < edits < full). */
export const permissionNotRaised = (current: unknown, next: unknown): boolean =>
  typeof next === 'string' && next in PERMISSION_RANK && typeof current === 'string' && current in PERMISSION_RANK && PERMISSION_RANK[next]! <= PERMISSION_RANK[current]!;

/** Settings a paired device may not change: they widen what agents may do or start programs. */
export const DEVICE_LOCKED_SETTINGS = ['defaultPermission', 'defaultProvider', 'defaultModel', 'routing', 'editor', 'maxConcurrentAgents'] as const;

/**
 * True for a name the file system (or Windows, which drops trailing dots and spaces) treats as a chat file.
 * A paired device may not write, upload or rename into one: chat files are the server's.
 */
export const isChatName = (p: unknown): boolean => {
  if (typeof p !== 'string') return false;
  // The last segment as normalizeVaultPath writes it: backslashes separate, empty and '.' segments vanish.
  const last = p.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.').pop() ?? '';
  return /\.chat$/i.test(last.replace(/[. ]+$/, ''));
};

/** Reachable without a paired device: the pairing page and what it needs. Nothing here reveals anything. */
function isPublic(method: string, p: string): boolean {
  if (method === 'POST' && p === '/api/remote/pair') return true;
  if (method !== 'GET' && method !== 'HEAD') return false;
  return p === '/pair' || p === '/manifest.webmanifest' || PUBLIC_ICONS.test(p);
}

/** The app's symbols from `web/public/` (tab icon, home-screen icons): an unpaired phone may load them, nothing else. */
const PUBLIC_ICONS = /^\/(icon\.svg|favicon\.svg|favicon\.ico|apple-touch-icon\.png|icon-(192|512)\.png|icon-maskable-\d+\.png)$/;

/** What a paired device may not do, however paired it is. See docs/REMOTE.md. */
export function deviceForbidden(method: string, url: string): string | null {
  const p = norm(url);
  const m = method.toUpperCase();
  const write = m !== 'GET' && m !== 'HEAD';
  if (p === '/ws/term' || p.startsWith('/ws/term/')) return 'Das Terminal gibt es nur am Rechner.';
  if (p === '/api/remote' && write) return 'Fernzugriff lässt sich nur am Rechner ändern.';
  if (p === '/api/remote/device') return 'Geräte lassen sich nur am Rechner entkoppeln.';
  if (p === '/api/projects' && write) return 'Projekte lassen sich nur am Rechner verknüpfen.';
  if (p === '/api/fs' || p.startsWith('/api/fs/')) return 'Die Ordner des Rechners sind von hier aus nicht einsehbar.';
  if (p === '/api/project/file' && write) return 'Projektdateien lassen sich nur am Rechner ändern.';
  if (p === '/api/project/open') return 'Der Editor öffnet sich nur am Rechner.';
  if (p === '/api/schedules' && write) return 'Zeitpläne lassen sich nur am Rechner ändern.';
  if (p === '/api/skills' && write) return 'Skills lassen sich nur am Rechner ändern.';
  if (p === '/api/chats/worktree') return 'Eigene Kopien lassen sich nur am Rechner anlegen oder auflösen.';
  if (p === '/api/chats/rules/remove') return '„Immer erlauben“ lässt sich nur am Rechner zurücknehmen.';
  if (p === '/api/chats/undo' || p === '/api/chats/redo') return 'Änderungen im Arbeitsordner lassen sich nur am Rechner zurücknehmen.';
  if (p === '/api/flows/from-template') return 'Flows aus Vorlagen lassen sich nur am Rechner anlegen.';
  return null;
}

export type Verdict =
  | { ok: true; device?: DeviceRecord; caller?: Caller }
  | { ok: false; status: number; error: string; kind: 'pair' | 'forbidden' | 'login' };

export interface AuthRequest {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
  /** `encrypted`: the request came through the HTTPS access (a TLS socket; the main server never has one). */
  socket: { remoteAddress?: string; encrypted?: boolean };
}

/** The device key of `Authorization: Bearer <key>` (the Android app), or null. */
export function bearerOf(headers: IncomingHttpHeaders): string | null {
  const m = /^Bearer\s+([0-9a-f]{64})$/i.exec(String(headers.authorization ?? '').trim());
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * Decides for any request (HTTP or WebSocket handshake): this computer (which has to show the secret of this server
 * start, see `Auth`), a paired device (cookie, or the app's Bearer key over HTTPS), or nobody. Without `auth` (pure tests of the device rules) loopback passes.
 */
export function authorize(req: AuthRequest, store: DeviceStore, auth?: Auth): Verdict {
  if (clientIsLoopback(req)) {
    if (!auth) return { ok: true };
    const local = auth.checkLocal(req);
    if (local.ok) return { ok: true, caller: local.caller };
    return { ok: false, status: local.status, error: local.error, kind: local.login ? 'login' : 'forbidden' };
  }
  if (!store.enabled) return { ok: false, status: 403, error: 'Fernzugriff ist ausgeschaltet.', kind: 'forbidden' };
  const hostProblem = refusalReason(req as IncomingMessage, { checkOrigin: false });
  if (hostProblem) return { ok: false, status: 403, error: `Abgelehnt: ${hostProblem}`, kind: 'forbidden' };

  const method = (req.method ?? 'GET').toUpperCase();
  const url = req.url ?? '/';
  // The app's key counts like the cookie, but only through the HTTPS access: over plain http anyone in the network reads it.
  const bearer = bearerOf(req.headers);
  if (bearer && !req.socket.encrypted)
    return { ok: false, status: 401, error: 'Den Geräte-Schlüssel nimmt Aether nur über den verschlüsselten Zugang (https) an.', kind: 'forbidden' };
  const cookie = readCookie(req.headers, COOKIE);
  const device = store.find(cookie ?? bearer);
  // An app device's key travels only as the Bearer header over TLS, never as a cookie (that one a browser may send over http).
  if (device?.kind === 'app' && cookie !== null)
    return { ok: false, status: 401, error: 'Den Schlüssel der App nimmt Aether nur im Authorization-Header über https an.', kind: 'forbidden' };
  if (!device) {
    if (isPublic(method, pathOf(url))) return { ok: true };
    // A card's own files: its sandbox sends no cookie, the address carries a ticket instead.
    if (auth && method === 'GET' && auth.ticketPath(url)) return { ok: true, caller: { kind: 'ticket' } };
    return { ok: false, status: 401, error: 'Dieses Gerät ist nicht gekoppelt.', kind: 'pair' };
  }
  const no = deviceForbidden(method, url);
  if (no) return { ok: false, status: 403, error: no, kind: 'forbidden' };
  store.touch(device);
  return { ok: true, device, caller: { kind: 'device', id: device.id } };
}
