import http from 'node:http';
import type { Duplex } from 'node:stream';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { loadConfig, prepareVault, type ConfigOverrides } from './config';
import { createContext, runCloseHandlers, type ServerContext } from './context';
import { errorMiddleware } from './errors';
import { registerAgents } from './agents';
import { registerCards } from './cards';
import { registerFlows } from './flows';
import { registerTerminal, TERM_WS_PATH } from './term';
import { registerChanges } from './changes';
import { registerProject } from './project';
import { registerSchedules } from './schedules';
import { registerUsage } from './usage';
import { registerSearch } from './search';
import { registerSkills } from './skills';
import { registerRemote } from './remote';
import { registerVaultRoutes } from './vault/routes';
import { watchVault } from './vault/watcher';
import { appHeaders, guard, guardUpgrades, rawRefusal } from './security';
import { registerHealth } from './health';
import { findExecutable } from './agents/providers/exec';

export interface Tessera {
  app: express.Express;
  server: http.Server;
  ctx: ServerContext;
  /** Resolves with the actual port (useful with port 0 in tests). */
  listen(): Promise<number>;
  close(): Promise<void>;
}

export async function createTessera(over: ConfigOverrides & { watch?: boolean } = {}): Promise<Tessera> {
  const config = await loadConfig(over);
  await prepareVault(config);
  const ctx = await createContext(config);
  // Git is not bundled (desktop app): without it there are no per-turn snapshots, diffs or undo.
  if (!findExecutable('git'))
    ctx.health.add('warn', 'Git wurde nicht gefunden. Ohne Git gibt es keine Schattenkopien, keine Diffs und kein Rückgängig für Agenten-Züge. Git installieren (https://git-scm.com) und die App neu starten.', 'git');
  await ctx.vault.cleanupTrash();

  const app = express();
  app.disable('x-powered-by');
  app.use(appHeaders);
  app.use('/api', guard({ checkOrigin: true }));
  app.use('/vault-raw', guard({ checkOrigin: false }));
  app.use('/vault-raw', (req, res, next) => {
    const reason = rawRefusal(req);
    if (reason) res.status(403).json({ error: `Abgelehnt: ${reason}` });
    else next();
  });
  app.use(express.json({ limit: '25mb' }));

  registerVaultRoutes(app, ctx);
  registerCards(app, ctx);
  registerAgents(app, ctx);
  registerFlows(app, ctx);
  registerChanges(app, ctx);
  registerProject(app, ctx);
  registerSchedules(app, ctx);
  registerUsage(app, ctx);
  registerSearch(app, ctx);
  registerSkills(app, ctx);
  registerRemote(app, ctx, () => server);
  registerHealth(app, ctx.health);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unbekannte Route' });
  });

  const serveWeb = !config.dev && fs.existsSync(path.join(config.webDist, 'index.html'));
  if (serveWeb) {
    app.use(express.static(config.webDist, { index: false }));
    app.get(['/', '/*splat'], (_req, res) => res.sendFile(path.join(config.webDist, 'index.html')));
  }
  app.use(errorMiddleware);

  const server = http.createServer(app);
  guardUpgrades(server);
  ctx.hub.attach(server);
  registerTerminal(server, ctx);
  // Last in the chain: a handshake no module took (unknown path) is closed instead of left hanging.
  server.on('upgrade', (req: http.IncomingMessage, socket: Duplex) => {
    const p = new URL(req.url ?? '/', 'http://x').pathname;
    if (p !== '/ws' && p !== TERM_WS_PATH) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
    }
  });
  const watcher =
    over.watch === false
      ? null
      : watchVault(config.root, ctx.hub, ctx.bus, (err) =>
          ctx.health.add('error', `Die Datei-Überwachung ist ausgefallen (${err.message}). Änderungen von außen erscheinen erst nach einem Neuladen.`, 'watcher'),
        );

  return {
    app,
    server,
    ctx,
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          const addr = server.address();
          // Agents get the real address in TESSERA_URL (port 0 in tests).
          if (typeof addr === 'object' && addr) config.port = addr.port;
          resolve(config.port);
        });
      }),
    close: async () => {
      await watcher?.close();
      await runCloseHandlers(ctx);
      ctx.hub.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // A stray rejection or exception is logged; the server (and the agents working overnight) keeps running.
  process.on('unhandledRejection', (reason) => console.error('[tessera] unhandled rejection:', reason));
  process.on('uncaughtException', (err) => console.error('[tessera] uncaught exception:', err));
  const t = await createTessera();
  const port = await t.listen();
  const { config } = t.ctx;
  console.log(`[tessera] http://localhost:${port}  vault: ${config.root}${config.dev ? '  (dev, web via vite :5173)' : ''}`);
  const stop = async () => {
    await t.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
