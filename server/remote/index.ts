import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Socket } from 'node:net';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { RemoteInfo, RemotePairResult } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError } from '../errors';
import { addUpgradeCheck, callerOf, setCaller, setRemoteAccess } from '../security';
import {
  COOKIE,
  DeviceStore,
  PairingCode,
  authorize,
  clientAddress,
  clientIsLoopback,
  cookieHeader,
  deviceName,
  DEVICE_LOCKED_SETTINGS,
  permissionNotRaised,
  wsAllowedForDevice,
  publicDevice,
  type DeviceRecord,
  type RemoteDevice,
} from './access';
import { LanListeners, isTailscale } from './listeners';
import { loadOrCreateTls, type TlsMaterial } from './tls';
import { PAIR_CSP, pairPage } from './pairPage';

export { COOKIE };

/** `GET /api/remote` as this module answers it: the contract's RemoteInfo plus fields only the computer itself gets. */
export interface RemoteInfoPlus extends RemoteInfo {
  codeExpiresAt?: number;
  devices?: RemoteDevice[];
  /** e.g. an address whose port is taken. */
  problems?: string[];
}

const SYNC_EVERY_MS = 10_000;

/** What the app's QR code carries (docs/ANDROID-API.md): computer name, addresses in order, HTTPS port, fingerprint, code. */
export function appPairUrl(p: { name: string; hosts: string[]; port: number; fingerprint: string; code: string }): string {
  return `aether://pair?v=2&n=${encodeURIComponent(p.name)}&h=${p.hosts.join(',')}&p=${p.port}&fp=${p.fingerprint}&c=${p.code}`;
}

/**
 * Remote access for phones in the same network. Off until the user switches it on at this computer.
 * Rules and limits: docs/REMOTE.md. The decision itself lives in ./access.ts.
 *
 * `getServer` hands over the main HTTP server; LAN listeners and the WebSocket check hang off it.
 */
export function registerRemote(app: Express, ctx: ServerContext, getServer?: () => Server): void {
  const store = new DeviceStore(path.join(ctx.config.appDir, 'remote.json'));
  const codes = new PairingCode();
  const deviceSockets = new Map<string, Set<Socket>>();
  let main: Server | null = null;
  let listeners: LanListeners | null = null;
  let secure: LanListeners | null = null;
  let tls: TlsMaterial | null = null;
  let tlsProblem: string | null = null;
  let timer: NodeJS.Timeout | undefined;

  const dropDeviceSockets = (id?: string) => {
    for (const [dev, set] of deviceSockets) {
      if (id && dev !== id) continue;
      for (const s of set) s.destroy();
      deviceSockets.delete(dev);
    }
  };
  // Unpaired, expired or pushed out by a ninth device: whatever the reason, its open connections end with it, and so
  // does every ticket address handed out until now (open cards fetch a new one when they load again).
  store.onDrop = (id) => {
    dropDeviceSockets(id);
    ctx.auth.rotateTickets();
  };
  const tiny = express.json({ limit: 1024, inflate: false, type: () => true });

  const devices = new WeakMap<Request, DeviceRecord>();

  // ───── the gate: first in the stack, before every route and before express.static ─────
  const front = (req: Request, res: Response, next: NextFunction): void => {
    const verdict = authorize(req, store, ctx.auth);
    if (!verdict.ok) {
      const isPage = (req.method === 'GET' || req.method === 'HEAD') && !/^\/(api|vault-raw|ws)(\/|$)/i.test(req.path);
      if (verdict.kind === 'pair' && isPage) {
        res.redirect(302, '/pair');
        return;
      }
      res.status(verdict.status).json({ error: verdict.error, ...(verdict.kind === 'pair' ? { pair: true } : {}), ...(verdict.kind === 'login' ? { login: true } : {}) });
      return;
    }
    if (verdict.caller) setCaller(req, verdict.caller);
    // What an unpaired sender on the network may reach (the pairing call with its six digits, the pairing page and
    // icons, ticket addresses) needs no bigger body: at most 1 KiB is read, whatever the method or the spelling of the
    // path. It is read here, with its own limit and without unpacking, so neither chunked nor compressed bodies get past it.
    if (!verdict.device && !clientIsLoopback(req)) {
      tiny(req, res, (err?: unknown) => {
        if (!err) return next();
        const type = (err as { type?: string }).type;
        if (type === 'entity.too.large') res.status(413).json({ error: 'Anfrage zu groß' });
        else if (type === 'encoding.unsupported') res.status(415).json({ error: 'Komprimierte Anfragen werden nicht angenommen' });
        else res.status(400).json({ error: 'Ungültige Anfrage' });
      });
      return;
    }
    if (verdict.device) {
      devices.set(req, verdict.device);
      // Two requests carry something the gate must look at in the body: chat rights and settings.
      const p = req.path.replace(/\/+$/, '').toLowerCase();
      if ((req.method === 'PUT' && p === '/api/settings') || (req.method === 'PATCH' && p === '/api/chats/meta')) {
        express.json({ limit: '1mb', inflate: false })(req, res, (err?: unknown) => {
          if (err) return next(err);
          void checkDeviceBody(req, p).then((problem) => {
            if (problem) res.status(403).json({ error: problem });
            else next();
          }, next);
        });
        return;
      }
    }
    next();
  };

  /** What a paired phone may not do through an otherwise allowed route. Resolves to the reason, or null. */
  const checkDeviceBody = async (req: Request, p: string): Promise<string | null> => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (p === '/api/settings') {
      const now = ctx.settings.get() as unknown as Record<string, unknown>;
      for (const key of DEVICE_LOCKED_SETTINGS)
        if (key in body && JSON.stringify(body[key]) !== JSON.stringify(now[key])) return 'Diese Einstellung lässt sich nur am Rechner ändern.';
      return null;
    }
    if ('permission' in body || 'provider' in body) {
      if (typeof body.path !== 'string') return null; // the route answers 400
      const chat = await ctx.chats.read(body.path);
      if ('permission' in body && !permissionNotRaised(chat.permission, body.permission)) return 'Die Rechte eines Chats lassen sich vom Handy aus nur verringern.';
      // Another KI enforces the rights in another way: that choice stays at the computer, like the default one.
      if ('provider' in body && body.provider !== chat.provider) return 'Die KI eines Chats lässt sich nur am Rechner ändern.';
    }
    return null;
  };

  // Express keeps routes in registration order and index.ts registers the first ones before this module; the gate has
  // to sit before all of them, so it is moved to the front. Fail closed if Express ever changes that internal.
  app.use(front);
  const stack = (app as unknown as { router?: { stack?: unknown[] } }).router?.stack;
  const layer = stack?.pop();
  if (!stack || !layer) throw new Error('[remote] cannot place the access gate in front of the routes');
  stack.unshift(layer);

  // "The computer" is the window that showed this server's secret — not any local program, and not an agent's token.
  const isWindow = (req: Request) => callerOf(req)?.kind === 'window';
  const loopbackOnly = (req: Request) => {
    if (!isWindow(req)) throw new HttpError(403, 'Das geht nur am Rechner selbst.');
  };

  const info = (req: Request): RemoteInfoPlus => {
    const out: RemoteInfoPlus = { enabled: store.enabled, urls: store.enabled ? (listeners?.urls() ?? []) : [] };
    const hosts = secure?.ips() ?? [];
    if (store.enabled) {
      const ips = [...new Set([...(listeners?.ips() ?? []), ...hosts])];
      out.addresses = ips.map((ip) => ({ ip, tailscale: isTailscale(ip) }));
      if (tls && hosts.length) out.https = { port: store.httpsPort, urls: secure!.urls(), fingerprint: tls.fingerprint };
    }
    if (isWindow(req)) {
      if (store.enabled) {
        const c = codes.current();
        out.code = c.code;
        out.codeExpiresAt = c.expiresAt;
        if (out.https) out.appPairUrl = appPairUrl({ name: os.hostname(), hosts, port: out.https.port, fingerprint: out.https.fingerprint, code: c.code });
      }
      out.devices = store.list().map(publicDevice);
      const problems = [...(listeners?.problems ?? []), ...(secure?.problems.map((p) => `HTTPS: ${p}`) ?? []), ...(tlsProblem ? [tlsProblem] : [])];
      if (problems.length) out.problems = problems;
    }
    return out;
  };

  const start = async (): Promise<void> => {
    if (!main) throw new HttpError(500, 'Der Server ist noch nicht bereit.');
    listeners ??= new LanListeners(app, () => main!, () => ctx.config.port);
    setRemoteAccess(true);
    await listeners.sync();
    // The app's encrypted access; without it the browser access still works, the problem shows in the window.
    try {
      tls ??= await loadOrCreateTls(ctx.config.appDir);
      tlsProblem = null;
      secure ??= new LanListeners(app, () => main!, () => store.httpsPort, undefined, {
        material: () => tls!,
        onPort: (port) => {
          store.httpsPort = port;
          void store.save();
        },
      });
      await secure.sync();
    } catch (err) {
      tlsProblem = `Der verschlüsselte Zugang für die App ließ sich nicht einrichten: ${(err as Error).message}`;
      console.error('[remote] https:', err);
    }
    clearInterval(timer);
    // Notice a changed network (Wi-Fi switch, VPN or Tailscale up later) without switching remote access off and on.
    timer = setInterval(() => {
      store.expire();
      void listeners?.sync().catch(() => undefined);
      void secure?.sync().catch(() => undefined);
    }, SYNC_EVERY_MS);
    timer.unref();
  };

  const stop = async (): Promise<void> => {
    clearInterval(timer);
    setRemoteAccess(false);
    ctx.auth.rotateTickets();
    await Promise.all([listeners?.closeAll(), secure?.closeAll()]);
    dropDeviceSockets();
  };

  // ───── routes ─────
  app.get('/pair', (req, res) => {
    if (clientIsLoopback(req) || devices.has(req)) {
      res.redirect(302, '/');
      return;
    }
    res.setHeader('Content-Security-Policy', PAIR_CSP);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('html').send(pairPage(!(req.socket as { encrypted?: boolean }).encrypted));
  });

  app.get('/api/remote', (req, res) => {
    res.json(info(req));
  });

  app.put('/api/remote', async (req, res) => {
    loopbackOnly(req);
    const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
    if (typeof enabled !== 'boolean') throw new HttpError(400, '"enabled" fehlt');
    if (enabled && !store.enabled) {
      codes.reset();
      store.enabled = true;
      try {
        await start();
        if (!listeners?.urls().length) {
          throw new HttpError(
            500,
            listeners?.problems[0] ?? 'Keine Netzwerkadresse gefunden. Verbinde den Rechner mit WLAN oder Kabel und versuche es noch einmal.',
          );
        }
      } catch (err) {
        store.enabled = false;
        await stop();
        throw err;
      }
      await store.save();
    } else if (!enabled && store.enabled) {
      store.enabled = false;
      await stop();
      await store.save();
    }
    res.json(info(req));
  });

  app.post('/api/remote/pair', (req, res) => {
    if (!store.enabled) throw new HttpError(403, 'Fernzugriff ist ausgeschaltet.');
    const body = req.body as { code?: unknown; client?: unknown } | undefined;
    const code = body?.code;
    // The app gets its key in the answer; that answer must not cross the network unencrypted.
    const app_ = body?.client === 'android';
    const encrypted = (req.socket as { encrypted?: boolean }).encrypted === true;
    const result = codes.attempt(typeof code === 'string' ? code.trim() : '', clientAddress(req));
    // Over http the code went over the network in clear: a right one is spent by the attempt, and nobody pairs with it.
    if (app_ && !encrypted) throw new HttpError(400, 'Die App koppelt nur über den verschlüsselten Zugang (https). Der Code ist damit verbraucht; am Rechner steht ein neuer.');
    if (result === 'throttled') throw new HttpError(429, 'Zu viele Versuche. Warte eine Minute und versuch es noch einmal.');
    if (result === 'locked') throw new HttpError(429, 'Zu viele Fehlversuche in der letzten Stunde. Schalte den Fernzugriff am Rechner aus und wieder ein.');
    if (result === 'bad') throw new HttpError(401, 'Der Code stimmt nicht oder ist abgelaufen.');
    const token = randomBytes(32).toString('hex');
    store.add(token, app_ ? 'Android-App' : deviceName(req.headers['user-agent']), app_ ? 'app' : undefined);
    if (!app_) res.setHeader('Set-Cookie', cookieHeader(token, encrypted));
    const out: RemotePairResult = app_ ? { ok: true, key: token } : { ok: true };
    res.json(out);
  });

  app.delete('/api/remote/device', (req, res) => {
    loopbackOnly(req);
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    if (!store.remove(id)) throw new HttpError(404, 'Gerät nicht gefunden');
    res.json(info(req));
  });

  // A paired device (the app with its key, too) forgets itself: record, sockets and ticket addresses go (store.onDrop).
  app.delete('/api/remote/device/self', (req, res) => {
    const d = devices.get(req);
    if (!d) throw new HttpError(404, 'Nur ein gekoppeltes Gerät kann sich selbst abmelden.');
    store.remove(d.id);
    res.json({ ok: true });
  });

  // ───── WebSocket handshakes (also those forwarded from the LAN listeners) ─────
  const checkUpgrade = (req: IncomingMessage) => {
    // Anything but this computer may open the event channel and nothing else (no terminal, whatever the spelling).
    if (!clientIsLoopback(req) && !wsAllowedForDevice(req.url ?? '/')) return { status: 403, reason: 'Das gibt es nur am Rechner.' };
    const v = authorize(req, store, ctx.auth);
    if (!v.ok) return { status: v.status, reason: v.error };
    if (v.caller) setCaller(req, v.caller);
    if (v.device) {
      const set = deviceSockets.get(v.device.id) ?? new Set<Socket>();
      deviceSockets.set(v.device.id, set);
      set.add(req.socket);
      req.socket.once('close', () => set.delete(req.socket));
    }
    return null;
  };

  // ───── start up ─────
  // The handshake check stays until the server itself is gone: it still takes connections while closing.
  ctx.onClose(async () => {
    await stop();
    await store.save();
  });
  if (getServer) {
    // The handshake check hangs on the server before it listens; until remote.json is read, no device is known.
    const server = (main = getServer());
    addUpgradeCheck(server, checkUpgrade);
    void (async () => {
      try {
        await store.load();
      } catch (err) {
        console.error('[remote] could not read remote.json (remote access stays off):', err);
      }
      if (store.enabled) {
        const begin = () => void start().catch((err) => console.error('[remote] could not start:', err));
        if (server.listening) begin();
        else server.once('listening', begin);
      }
    })();
  }
}
