// Aether desktop shell: starts the server
// (dist/electron/server-host.mjs), on a free port on 127.0.0.1, and shows its page in a window.
import { app, BrowserWindow, dialog, Menu, nativeImage, screen, session, shell, Tray, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { leavesVaultFile, otherPortOfWindowHost, windowHostName } from './frames';
import { extendPath } from './path-env';
import { clearStaleStatus } from './status';

app.setName('Aether');

// The installed app offers no debugging entry points: whoever can pass these switches could drive the window.
// (--inspect & co. are also switched off by an Electron fuse, see desktop/electron-builder.yml.)
const DEBUG_SWITCHES = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'inspect', 'inspect-brk', 'inspect-port'];
if (app.isPackaged && DEBUG_SWITCHES.some((s) => app.commandLine.hasSwitch(s))) {
  console.error('[desktop] debugging switches are not available in the installed app');
  app.exit(1);
}

/**
 * Repository root in development. Packaged: app.asar holds only the main process; the server, web client, seed,
 * bin/ and node_modules are unpacked into app.asar.unpacked (plain files for the server child and the agents).
 */
const APP_ROOT = app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked');
const ICONS = path.join(APP_ROOT, 'dist', 'icons');
const STATUS_FILE = process.env.AETHER_DESKTOP_STATUS || path.join(app.getPath('userData'), 'desktop-status.json');
const LOG_FILE = path.join(app.getPath('logs'), 'server.log');
const STATE_FILE = path.join(app.getPath('userData'), 'window-state.json');
const BACKGROUND = '#0b1415';

interface Server {
  child: ChildProcess;
  port: number;
  vault: string;
  version: string;
  /** Window cookie of this server start (`name=value`), handed over by the server host over IPC. */
  cookie: string;
  /** The window's own host name (`aether-….localhost`, Chromium resolves it to this computer): the cookie belongs to it. */
  host: string;
}

let server: Server | null = null;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

/** The window's address. Under its own host name, a page the window embeds from 127.0.0.1:<other port> never gets the cookie. */
const origin = () => `http://${server?.host ?? '127.0.0.1'}:${server?.port ?? 0}`;
/** The same server for this process's own requests (Node resolves only the plain loopback address everywhere). */
const apiOrigin = () => `http://127.0.0.1:${server?.port ?? 0}`;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.on('activate', () => showWindow());
  // Closing the last window is decided in the window's `close` handler (agents may keep working).
  app.on('window-all-closed', () => undefined);
  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    void quit();
  });
  app.on('web-contents-created', (_e, contents) => guardContents(contents));
  app.whenReady().then(start, (err) => fail(err));
}

async function start(): Promise<void> {
  await extendPath();
  Menu.setApplicationMenu(buildMenu());
  guardPermissions();
  guardWindowCookie();
  if ((await clearStaleStatus(STATUS_FILE)) === 'stale') logLine('stale status file from an earlier run removed');
  try {
    server = await startServer();
  } catch (err) {
    fail(err);
    return;
  }
  writeStatus();
  await setWindowCookie();
  showWindow();
}

/**
 * The server answers only to who shows the secret of its start. The window gets it as a cookie before the first
 * page loads; nothing else on this computer can read it from here.
 */
async function setWindowCookie(): Promise<void> {
  if (!server) return;
  const i = server.cookie.indexOf('=');
  await session.defaultSession.cookies.set({ url: origin(), name: server.cookie.slice(0, i), value: server.cookie.slice(i + 1), httpOnly: true, sameSite: 'strict' });
}

/** Problems of the shell itself go into the same log file as the server's output. */
function logLine(msg: string): void {
  console.error('[desktop]', msg);
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, `[desktop] ${new Date().toISOString()} ${msg}\n`);
  } catch {
    /* nowhere left to report */
  }
}

function fail(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  logLine(msg);
  dialog.showErrorBox('Aether konnte nicht starten', `${msg}\n\nProtokoll: ${LOG_FILE}`);
  app.exit(1);
}

// ───────────────────────────── Server ─────────────────────────────

function startServer(): Promise<Server> {
  const vault = process.env.AETHER_VAULT || path.join(app.getPath('documents'), 'Aether Vault');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    AETHER_APP_ROOT: APP_ROOT,
    AETHER_VAULT: vault,
    AETHER_CTL_COMMAND: writeCtlWrapper(),
    // Registers, settings and devices live in the app's own data folder, outside the vault and every working folder.
    AETHER_DATA_DIR: app.getPath('userData'),
    // Port 0: the system picks a free one, so a server started from the repository (4517) keeps running.
    PORT: '0',
  };
  delete env.AETHER_DEV;

  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) fs.rmSync(LOG_FILE);
  const log = fs.createWriteStream(LOG_FILE, { flags: 'a' });
  log.write(`\n── ${new Date().toISOString()} Aether ${app.getVersion()} (Electron ${process.versions.electron})\n`);

  const child = fork(path.join(APP_ROOT, 'dist', 'electron', 'server-host.mjs'), [], {
    execPath: process.execPath,
    env,
    cwd: app.getPath('home'),
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (d: Buffer) => {
      log.write(d);
      if (!app.isPackaged) process.stdout.write(d);
    });
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => settle(new Error('Der Server hat nicht innerhalb von 60 Sekunden geantwortet.')), 60_000);
    const settle = (result: Server | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result instanceof Error) {
        child.kill();
        reject(result);
      } else resolve(result);
    };
    child.on('message', (m: { type?: string; port?: number; vault?: string; version?: string; message?: string; cookie?: string; host?: string }) => {
      if (m?.type === 'ready' && m.port) {
        const host = windowHostName(m.host);
        settle(host ? { child, port: m.port, vault: m.vault ?? vault, version: m.version ?? app.getVersion(), cookie: m.cookie ?? '', host } : new Error('Der Server hat keinen gültigen Fensternamen gemeldet.'));
      } else if (m?.type === 'error') settle(new Error(m.message ?? 'Unbekannter Fehler'));
    });
    child.on('exit', (code, signal) => {
      log.write(`── server exited (${code ?? signal})\n`);
      if (!settled) settle(new Error(`Der Server wurde beendet (${code ?? signal}).`));
      else void serverExited(child, code ?? signal);
    });
  });
}

async function serverExited(child: ChildProcess, code: number | string | null): Promise<void> {
  if (quitting || server?.child !== child) return;
  server = null;
  removeStatus();
  const { response } = await dialog.showMessageBox({
    type: 'error',
    title: 'Aether',
    message: 'Der Aether-Server wurde unerwartet beendet.',
    detail: `Code ${code}. Protokoll: ${LOG_FILE}`,
    buttons: ['Neu starten', 'Beenden'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return void quit();
  try {
    server = await startServer();
  } catch (err) {
    return fail(err);
  }
  writeStatus();
  await setWindowCookie();
  if (win) void win.loadURL(`${origin()}/`);
  else showWindow();
}

async function stopServer(): Promise<void> {
  const s = server;
  server = null;
  if (!s || s.child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => s.child.once('exit', () => resolve()));
  // A message instead of a signal: Windows has no SIGTERM, and close() lets the server finish its writes.
  if (s.child.connected) s.child.send({ type: 'stop' });
  else s.child.kill();
  const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 8000));
  if ((await Promise.race([exited, timeout])) === 'timeout') s.child.kill('SIGKILL');
}

/**
 * Agents run `aether-ctl`, but a packaged app brings no `node` onto the user's PATH. This wrapper runs it with
 * Electron's Node (ELECTRON_RUN_AS_NODE). Returns its path (forward slashes on Windows: Git Bash and PowerShell
 * both take them, a backslash would be eaten by bash), which the server puts into the assistant prompt.
 */
function writeCtlWrapper(): string {
  const dir = path.join(app.getPath('userData'), 'bin');
  fs.mkdirSync(dir, { recursive: true });
  const exe = process.execPath;
  const ctl = path.join(APP_ROOT, 'bin', 'aether-ctl.mjs');
  if (process.platform === 'win32') {
    const file = path.join(dir, 'aether-ctl.cmd');
    const q = (p: string) => `"${p.replace(/%/g, '%%')}"`;
    fs.writeFileSync(file, ['@echo off', 'setlocal', 'set ELECTRON_RUN_AS_NODE=1', `${q(exe)} ${q(ctl)} %*`, 'exit /b %ERRORLEVEL%', ''].join('\r\n'));
    return file.replace(/\\/g, '/');
  }
  const file = path.join(dir, 'aether-ctl');
  const q = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`;
  fs.writeFileSync(file, ['#!/bin/sh', `ELECTRON_RUN_AS_NODE=1 exec ${q(exe)} ${q(ctl)} "$@"`, ''].join('\n'), { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  return file;
}

/** Where the app runs; read by scripts (the CI smoke test) to find the port. */
function writeStatus(): void {
  if (!server) return;
  const status = { pid: process.pid, serverPid: server.child.pid, port: server.port, url: `${apiOrigin()}/`, vault: server.vault, version: server.version, startedAt: new Date().toISOString() };
  try {
    fs.mkdirSync(path.dirname(STATUS_FILE), { recursive: true });
    fs.writeFileSync(STATUS_FILE, JSON.stringify(status, null, 2) + '\n');
  } catch (err) {
    console.error('[desktop] status file:', err);
  }
}

function removeStatus(): void {
  fs.rmSync(STATUS_FILE, { force: true });
}

async function quit(): Promise<void> {
  if (quitting) return;
  quitting = true;
  tray?.destroy();
  tray = null;
  await stopServer();
  removeStatus();
  app.exit(0);
}

/** Chats that are working or waiting for an answer. */
async function busyAgents(): Promise<number> {
  try {
    const res = await fetch(`${apiOrigin()}/api/activity`, { headers: { cookie: server?.cookie ?? '' }, signal: AbortSignal.timeout(3000) });
    const items = (await res.json()) as { status?: string }[];
    return items.filter((i) => i.status === 'working' || i.status === 'waiting').length;
  } catch {
    return 0;
  }
}

// ───────────────────────────── Window ─────────────────────────────

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

function loadWindowState(): WindowState {
  const fallback: WindowState = { width: 1440, height: 900 };
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as WindowState;
    if (!(s.width >= 400 && s.height >= 300)) return fallback;
    // Only where a screen still is (a monitor may have been unplugged since).
    const visible =
      s.x === undefined ||
      s.y === undefined ||
      screen.getAllDisplays().some(({ workArea: a }) => s.x! < a.x + a.width - 50 && s.x! + s.width > a.x + 50 && s.y! < a.y + a.height - 50 && s.y! + s.height > a.y);
    return visible ? s : { width: s.width, height: s.height, maximized: s.maximized };
  } catch {
    return fallback;
  }
}

function saveWindowState(w: BrowserWindow): void {
  if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
  const b = w.getNormalBounds();
  const state: WindowState = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: w.isMaximized() };
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state));
  } catch {
    /* not worth bothering the user */
  }
}

const SECURE_PREFS = { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, spellcheck: false, devTools: !app.isPackaged } as const;

function showWindow(): void {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  if (!server) return;
  tray?.destroy();
  tray = null;
  const state = loadWindowState();
  const w = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 720,
    minHeight: 480,
    title: 'Aether',
    icon: path.join(ICONS, process.platform === 'win32' ? 'icon.ico' : '512x512.png'),
    backgroundColor: BACKGROUND,
    show: false,
    autoHideMenuBar: true,
    webPreferences: SECURE_PREFS,
  });
  win = w;
  if (state.maximized) w.maximize();
  w.once('ready-to-show', () => w.show());
  // A renderer that never reports its first paint must not leave an invisible app behind.
  setTimeout(() => {
    if (!w.isDestroyed() && !w.isVisible()) {
      logLine('window shown without ready-to-show');
      w.show();
    }
  }, 5000);
  w.webContents.on('render-process-gone', (_e, d) => logLine(`renderer gone: ${d.reason} (${d.exitCode})`));
  w.webContents.on('did-fail-load', (_e, code, desc, url) => logLine(`load failed: ${code} ${desc} ${url}`));
  let saveTimer: NodeJS.Timeout | undefined;
  const saveSoon = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowState(w), 500);
  };
  w.on('resize', saveSoon);
  w.on('move', saveSoon);
  w.on('close', (e) => {
    saveWindowState(w);
    if (quitting || BrowserWindow.getAllWindows().length > 1) return;
    e.preventDefault();
    void closeLastWindow(w);
  });
  w.on('closed', () => {
    if (win === w) win = null;
  });
  void w.loadURL(`${origin()}/`);
}

/** The last window closes: quit, unless agents are still working and the user lets them go on in the background. */
async function closeLastWindow(w: BrowserWindow): Promise<void> {
  const n = await busyAgents();
  if (n === 0) return quit();
  const { response } = await dialog.showMessageBox(w, {
    type: 'question',
    title: 'Aether',
    message: n === 1 ? '1 Agent arbeitet noch.' : `${n} Agenten arbeiten noch.`,
    detail: 'Im Hintergrund arbeiten sie weiter; Aether bleibt über das Symbol im Infobereich erreichbar. Beim Beenden werden sie abgebrochen.',
    buttons: ['Im Hintergrund weiterlaufen lassen', 'Beenden', 'Abbrechen'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response === 1) return quit();
  if (response === 2) return;
  showTray();
  w.destroy();
}

function showTray(): void {
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(ICONS, process.platform === 'darwin' ? '16x16.png' : '32x32.png'));
  tray = new Tray(icon);
  tray.setToolTip('Aether – Agenten arbeiten im Hintergrund');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Öffnen', click: () => showWindow() },
      { type: 'separator' },
      { label: 'Beenden', click: () => void quit() },
    ]),
  );
  tray.on('click', () => showWindow());
}

function buildMenu(): Menu {
  if (process.platform === 'darwin') {
    return Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]);
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Aether',
      submenu: [
        { label: 'Neu laden', accelerator: 'CmdOrCtrl+R', click: (_i, w) => (w as BrowserWindow | undefined)?.webContents.reload() },
        { label: 'Vollbild', role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ label: 'Entwicklerwerkzeuge', role: 'toggleDevTools' } as const]),
        { type: 'separator' },
        { label: 'Beenden', accelerator: 'CmdOrCtrl+Q', click: () => void quit() },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

// ───────────────────────────── Security ─────────────────────────────

function sameOrigin(url: string): boolean {
  try {
    return new URL(url).origin === origin();
  } catch {
    return false;
  }
}

/** Only web and mail addresses leave the app, and only into the user's own browser or mail program. */
function openExternal(url: string): void {
  try {
    if (['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)) void shell.openExternal(url);
  } catch {
    /* not a URL */
  }
}

function guardContents(contents: WebContents): void {
  contents.on('will-attach-webview', (e) => e.preventDefault());
  // A new app page (e.g. a file opened "in a new tab") gets a window with the same locked-down settings; files
  // from /vault-raw (cards) and everything foreign open in the browser, never in a window of this app.
  contents.setWindowOpenHandler(({ url }) => {
    if (sameOrigin(url) && !new URL(url).pathname.startsWith('/vault-raw')) {
      return { action: 'allow', overrideBrowserWindowOptions: { backgroundColor: BACKGROUND, autoHideMenuBar: true, webPreferences: SECURE_PREFS } };
    }
    if (sameOrigin(url)) void openVaultFile(url);
    else openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => {
    if (sameOrigin(url)) return;
    e.preventDefault();
    openExternal(url);
  });
  // Frames inside the page (web view, link nodes, cards): never onto the window's host name on another port, and a
  // card's frame keeps showing vault files only.
  contents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || !server) return;
    if (otherPortOfWindowHost(e.url, server.host, server.port)) return e.preventDefault();
    if (!leavesVaultFile(e.frame?.url ?? '', e.url, origin())) return;
    e.preventDefault();
    openExternal(e.url);
  });
  contents.on('will-redirect', (e) => {
    if (server && otherPortOfWindowHost(e.url, server.host, server.port)) e.preventDefault();
  });
}

/** The window cookie goes to the app's own port only, whatever a page in the window asks for. */
function guardWindowCookie(): void {
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    if (server && otherPortOfWindowHost(details.url, server.host, server.port)) {
      for (const name of Object.keys(headers)) if (name.toLowerCase() === 'cookie') delete headers[name];
    }
    callback({ requestHeaders: headers });
  });
}

/**
 * A vault file opens in the user's browser, which has no window cookie. The server answers the window's request
 * with an address that carries a ticket for that file (a card: for its folder); that address is what the browser gets.
 */
async function openVaultFile(url: string): Promise<void> {
  try {
    const page = new URL(url);
    const u = new URL(page.pathname + page.search, apiOrigin());
    u.searchParams.set('ticket', '1');
    const res = await fetch(u, { redirect: 'manual', headers: { cookie: server?.cookie ?? '' }, signal: AbortSignal.timeout(5000) });
    const to = res.headers.get('location');
    // The ticket is in the address; the user's browser needs no cookie and no special host name for it.
    if (res.status === 302 && to?.startsWith('/vault-raw/~')) openExternal(apiOrigin() + to);
  } catch (err) {
    logLine(`vault file could not be opened: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function guardPermissions(): void {
  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(allowed.has(permission) && sameOrigin(details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => allowed.has(permission) && sameOrigin(requestingOrigin));
}
