// Runs the bundled Tessera server inside Electron's own Node (started by main.ts with ELECTRON_RUN_AS_NODE=1)
// and talks to the main process over the IPC channel of child_process.fork:
//   → { type: 'ready', port, vault, version, cookie, host } · { type: 'error', message }      ← { type: 'stop' }
// `cookie` is the window cookie of this server start (name=value): only the shell gets it, over this channel.
// `host` is the window's own host name (`aether-….localhost`); the cookie belongs to it.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

interface TesseraServer {
  ctx: { config: { root: string; version: string }; auth: { windowCookie(): string; windowHost: string } };
  listen(): Promise<number>;
  close(): Promise<void>;
}

// Agents, git and the terminal inherit this environment; another Electron app they start (VS Code …) must run normally.
delete process.env.ELECTRON_RUN_AS_NODE;

process.on('unhandledRejection', (reason) => console.error('[tessera] unhandled rejection:', reason));
process.on('uncaughtException', (err) => console.error('[tessera] uncaught exception:', err));

let server: TesseraServer | undefined;
let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    await server?.close();
  } catch (err) {
    console.error('[tessera] close failed:', err);
  }
  process.exit(0);
}
process.on('message', (msg: { type?: string }) => {
  if (msg?.type === 'stop') void stop();
});
// The app is gone (crash, killed from the task manager): do not stay behind as an orphan.
process.on('disconnect', () => void stop());

try {
  const root = process.env.TESSERA_APP_ROOT;
  if (!root) throw new Error('TESSERA_APP_ROOT fehlt');
  const bundle = pathToFileURL(path.join(root, 'dist', 'server', 'index.mjs')).href;
  const { createTessera } = (await import(bundle)) as { createTessera(): Promise<TesseraServer> };
  server = await createTessera();
  const port = await server.listen();
  const { config } = server.ctx;
  console.log(`[aether] Server auf Port ${port}  Vault: ${config.root}`);
  process.send?.({ type: 'ready', port, vault: config.root, version: config.version, cookie: server.ctx.auth.windowCookie(), host: server.ctx.auth.windowHost });
} catch (err) {
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error('[tessera] start failed:', message);
  stopping = true;
  const msg = { type: 'error', message: err instanceof Error ? err.message : String(err) };
  // Exit only once the message is out, or the app would only see the exit code.
  await new Promise<void>((resolve) => (process.send ? process.send(msg, () => resolve()) : resolve()));
  process.exit(1);
}
