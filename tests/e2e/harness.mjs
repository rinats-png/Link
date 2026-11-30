// Shared base of the E2E scripts (plain Node + globally installed `playwright`, no @playwright/test).
//
//   await scenario('name', { demoSpeed: 4 }, async ({ app, browser, step, shot }) => { ... });
//
// scenario() starts an isolated server (temp vault, free port, built web client), launches Chromium, runs the body,
// and on failure prints WHICH test failed at WHICH step, saves a screenshot to test-results/ and exits with 1.
// The web client is built once per `npm run e2e` run (run.mjs) or once per process when a script runs alone.
//
// Environment: E2E_BASE_URL (+ E2E_VAULT) runs against a live instance instead · E2E_SKIP_BUILD=1 · E2E_TRACE=off
//   (silences the step lines) · E2E_TIMEOUT_S (per script, default 120) · E2E_ACTION_TIMEOUT_MS (per Playwright wait, default 15000)
//   · E2E_SHOTS=<dir> (screenshots of stations, default scratch dir or test-results/shots).
//
// The server answers only to who shows the secret of its start. An own server hands the window cookie to this
// process over the IPC channel it was spawned with; every browser context and `app.api`/`app.fetch` carry it.
// Against a live instance (E2E_BASE_URL) pass it as E2E_COOKIE ("name=value").
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const RESULTS = path.join(ROOT, 'test-results');
export const ACTION_TIMEOUT = Number(process.env.E2E_ACTION_TIMEOUT_MS) || 15_000;
/** Exit code a script uses to say "skipped" (no LAN address, …); run.mjs lists it separately. */
export const SKIPPED = 3;

const children = new Set();
process.on('exit', () => {
  for (const c of children) {
    try {
      c.kill('SIGKILL');
    } catch {}
  }
});

/** A temp directory that is removed when the process ends. */
export async function tempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  process.on('exit', () => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  });
  return dir;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });

async function waitForUrl(url, ms = 30_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error(`Server not reachable: ${url}`);
}

/** Polls `fn` until it returns truthy; throws "Timed out waiting for <label>" after `ms`. */
export async function eventually(fn, ms = 5000, label = 'condition') {
  const until = Date.now() + ms;
  let last;
  while (Date.now() < until) {
    try {
      if ((last = await fn())) return last;
    } catch (err) {
      last = err;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}${last instanceof Error ? `: ${last.message}` : ''}`);
}

let built = false;
function buildWeb() {
  if (built || process.env.E2E_SKIP_BUILD === '1') return;
  const b = spawnSync('npx', ['vite', 'build', '--config', 'vite.config.ts', '--logLevel', 'warn'], { cwd: ROOT, stdio: 'inherit' });
  if (b.status !== 0) throw new Error('vite build failed');
  built = true;
  process.env.E2E_SKIP_BUILD = '1';
}

const asText = (content) => (typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2));

/**
 * Starts an isolated Tessera server.
 * @param {{ demoSpeed?: number, port?: number, env?: Record<string,string>, seed?: Record<string, unknown> | ((app: object) => Promise<void>), vault?: string }} [opts]
 *   seed: files to put into the vault after the start (path → text | JSON value), or a function that does it.
 *   vault: reuse this vault directory (restart); the caller owns it.
 */
export async function startApp(opts = {}) {
  if (process.env.E2E_BASE_URL) {
    const vault = path.resolve(ROOT, process.env.E2E_VAULT ?? '.vault-dev');
    await waitForUrl(process.env.E2E_BASE_URL + '/manifest.webmanifest');
    return makeApp({ baseUrl: process.env.E2E_BASE_URL, cookie: process.env.E2E_COOKIE ?? '', vault, stop: async () => {}, restart: async () => { throw new Error('restart needs an own server'); } }, opts);
  }
  buildWeb();
  const tmp = opts.vault ? null : await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-e2e-'));
  const vault = opts.vault ?? path.join(tmp, 'Vault');
  const port = opts.port ?? (await freePort());
  // App data next to the vault's parent, never in the user's own app-data folder; a restart on the same vault finds it again.
  const dataDir = path.join(path.dirname(vault), 'data');
  const env = { ...process.env, TESSERA_VAULT: vault, AETHER_DATA_DIR: dataDir, PORT: String(port), TESSERA_DEV: '', TESSERA_DEMO_SPEED: String(opts.demoSpeed ?? 4), ...opts.env };
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  children.add(child);
  let exited = false;
  child.once('exit', () => (exited = true));
  const baseUrl = `http://127.0.0.1:${port}`;
  let cookie;
  try {
    // The server reports "ready" with its window cookie over the IPC channel (server/index.ts).
    cookie = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server not ready: ${baseUrl}`)), 30_000);
      child.on('message', (m) => {
        if (m?.type !== 'ready') return;
        clearTimeout(timer);
        resolve(m.cookie);
      });
      child.once('exit', (code) => (clearTimeout(timer), reject(new Error(`Server exited (${code}) before it was ready`))));
    });
  } catch (err) {
    child.kill('SIGKILL');
    throw err;
  }
  const stopServer = async () => {
    if (!exited) {
      child.kill('SIGTERM');
      const killer = setTimeout(() => child.kill('SIGKILL'), 8000);
      await new Promise((r) => (exited ? r() : child.once('exit', r)));
      clearTimeout(killer);
    }
    children.delete(child);
  };
  const app = makeApp(
    {
      baseUrl,
      cookie,
      vault,
      port,
      stop: async () => {
        await stopServer();
        if (tmp) await fs.rm(tmp, { recursive: true, force: true });
      },
      /** Stops the server and starts a new one on the same vault and port (so an open page can simply reload). The returned app replaces this one. */
      restart: async (more = {}) => {
        await stopServer();
        return startApp({ ...opts, ...more, env: { ...opts.env, ...more.env }, seed: undefined, vault, port });
      },
    },
    opts,
  );
  return app;
}

function makeApp(base, opts) {
  const abs = (rel) => path.join(base.vault, rel);
  /** fetch as the window at the computer (with the server's window cookie). `url`: a path or a full address of this server. */
  const appFetch = (url, init = {}) => fetch(url.startsWith('/') ? base.baseUrl + url : url, { ...init, headers: { cookie: base.cookie, ...init.headers } });
  const api = async (method, url, body) => {
    const res = await appFetch(url, { method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ok: res.ok, json: await res.json().catch(() => null) };
  };
  const apiOk = async (method, url, body) => {
    const r = await api(method, url, body);
    if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  };
  const inTree = (node, rel) => {
    if (node.path === rel) return true;
    return (node.children ?? []).some((c) => (rel === c.path || rel.startsWith(c.path + '/')) && inTree(c, rel));
  };
  const app = {
    ...base,
    abs,
    api,
    apiOk,
    fetch: appFetch,
    exists: (rel) => fs.access(abs(rel)).then(() => true, () => false),
    readText: (rel) => fs.readFile(abs(rel), 'utf8'),
    readJson: async (rel) => JSON.parse(await fs.readFile(abs(rel), 'utf8')),
    /** Waits until the server's tree lists `rel` (or no longer lists it with `present = false`). */
    waitTree: (rel, present = true, ms = 8000) =>
      eventually(async () => inTree((await apiOk('GET', '/api/vault/tree')), rel) === present, ms, `${rel} ${present ? 'in' : 'out of'} the vault tree`),
    /** Writes a file (object → JSON) into the vault and waits until the app's tree shows it. */
    async put(rel, content) {
      await fs.mkdir(path.dirname(abs(rel)), { recursive: true });
      await fs.writeFile(abs(rel), asText(content));
      await app.waitTree(rel);
      return rel;
    },
    /** Creates a folder through the API. */
    folder: (name, parent = '') => apiOk('POST', '/api/vault/create', { folder: parent, kind: 'folder', name }).then((e) => e.path),
    /** Creates a chat file through the API and sets provider `demo` (or `patch`). Returns its vault path. */
    async newChat(folder, name, patch = {}) {
      const entry = await apiOk('POST', '/api/vault/create', { folder, kind: 'chat', name });
      await apiOk('PATCH', '/api/chats/meta', { path: entry.path, provider: 'demo', ...patch });
      return entry.path;
    },
    /** Live state of a chat (runtime view, includes text not yet written). */
    chat: (rel) => apiOk('GET', `/api/chats/get?path=${encodeURIComponent(rel)}`),
    /** Waits until `pred(chat)` is truthy; returns the chat. */
    waitChat: (rel, pred, label = 'chat state', ms = 30_000) => eventually(async () => {
      const c = await app.chat(rel);
      return pred(c) ? c : null;
    }, ms, `${label} (${rel})`),
    /** Waits for the last assistant message to have `status` ('done' | 'waiting' | 'working' | 'error' | 'stopped'). */
    waitStatus: (rel, status, ms = 30_000) => app.waitChat(rel, (c) => c.messages.filter((m) => m.role === 'assistant').at(-1)?.status === status, `status ${status}`, ms),
    /** Sends a message and waits for the turn to end; returns the finished assistant message. */
    async sendAndWait(rel, text, ms = 30_000) {
      const { messageId } = await apiOk('POST', '/api/chats/send', { path: rel, text });
      const c = await app.waitChat(rel, (x) => ['done', 'error', 'stopped'].includes(x.messages.find((m) => m.id === messageId)?.status), 'turn finished', ms);
      return c.messages.find((m) => m.id === messageId);
    },
  };
  return app;
}

// ───────────────────────────── page helpers ─────────────────────────────

/** Row of the sidebar tree. */
export const treeRow = (page, rel) => page.getByRole('tree', { name: 'Dateien' }).locator(`[data-path="${rel}"]`);

/** Expands the ancestors of `rel` in the sidebar and clicks the row (opens it as a tab). */
export async function openTab(page, rel) {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folder = treeRow(page, parts.slice(0, i).join('/'));
    await folder.waitFor();
    if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click();
  }
  const row = treeRow(page, rel);
  await row.waitFor();
  await row.click();
}

/** Opens the command palette (Ctrl+K) and runs the command with this title. */
export async function runCommand(page, title) {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Befehlspalette' });
  await dialog.waitFor();
  await dialog.getByRole('combobox', { name: 'Suchen' }).fill(title);
  await dialog.getByRole('option', { name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click();
  await dialog.waitFor({ state: 'detached' });
}

/** For negative checks ("nothing happened"): lets pending requests and a couple of frames finish instead of sleeping a fixed time. */
export async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** Lets React and the browser finish pending work (a few animation frames); for client-only "nothing happened" checks. */
export const frames = (page, n = 3) =>
  page.evaluate((count) => new Promise((resolve) => { let i = 0; const tick = () => (++i >= count ? resolve() : requestAnimationFrame(tick)); requestAnimationFrame(tick); }), n);

/** Screenshot of a station (1440×900) into E2E_SHOTS (default test-results/shots). */
export async function shot(page, name) {
  const dir = process.env.E2E_SHOTS || path.join(RESULTS, 'shots');
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

// ───────────────────────────── scenario runner ─────────────────────────────

const quiet = () => process.env.E2E_TRACE === 'off';

/**
 * Runs one test script. `opts`: startApp options plus
 *   timeoutMs (whole script, default E2E_TIMEOUT_S or 120 s) · noApp (no server) · launch (chromium.launch options)
 *   failOnPageError (a page error in the app fails the script; default false, the errors are listed)
 * `body({ app, browser, step, shot, pageErrors })`: `step('label')` names the part that is running, so a failure says where.
 */
export async function scenario(name, optsOrBody, maybeBody) {
  const opts = typeof optsOrBody === 'function' ? {} : (optsOrBody ?? {});
  const body = typeof optsOrBody === 'function' ? optsOrBody : maybeBody;
  const timeoutMs = opts.timeoutMs ?? (Number(process.env.E2E_TIMEOUT_S) || 120) * 1000;
  const t0 = Date.now();
  const secs = () => ((Date.now() - t0) / 1000).toFixed(1);
  const state = { current: '(Start)', n: 0, app: null, browser: null, contexts: [], pageErrors: [] };
  const step = (label, fn) => {
    state.n += 1;
    state.current = `${state.n}. ${label}`;
    if (!quiet()) console.log(`  [${name}] ${secs().padStart(5)} s  ${state.current}`);
    return fn ? fn() : undefined;
  };

  const instrument = (context) => {
    state.contexts.push(context);
    context.setDefaultTimeout(ACTION_TIMEOUT);
    context.on('page', (page) => {
      page.on('pageerror', (err) => {
        state.pageErrors.push(String(err));
        console.error(`[pageerror ${name}]`, err);
      });
    });
  };
  /** Every context is a window at the computer: it holds the server's window cookie, as after opening the sign-in address. */
  const addWindowCookie = async (context) => {
    const cookie = state.app?.cookie;
    if (cookie) await context.addCookies([{ name: cookie.slice(0, cookie.indexOf('=')), value: cookie.slice(cookie.indexOf('=') + 1), url: state.app.baseUrl, httpOnly: true, sameSite: 'Strict' }]);
  };
  const wrapBrowser = (browser) => {
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (o) => {
      const context = await newContext(o);
      await addWindowCookie(context);
      instrument(context);
      return context;
    };
    // newPage() would make a context of its own, past the wrapper above.
    browser.newPage = async (o) => (await browser.newContext(o)).newPage();
    return browser;
  };

  const failShots = async () => {
    const files = [];
    let i = 0;
    for (const context of state.contexts) {
      for (const page of context.pages()) {
        if (page.isClosed()) continue;
        const file = path.join(RESULTS, `${name}-FAIL${i ? `-${i + 1}` : ''}.png`);
        await fs.mkdir(RESULTS, { recursive: true });
        if (await page.screenshot({ path: file }).then(() => true, () => false)) files.push(path.relative(ROOT, file));
        i++;
      }
    }
    return files;
  };

  let failure = null;
  let timer;
  const result = await Promise.race([
    (async () => {
      try {
        if (!opts.noApp) state.app = await startApp(opts);
        if (state.app && opts.seed) {
          if (typeof opts.seed === 'function') await opts.seed(state.app);
          else for (const [rel, content] of Object.entries(opts.seed)) await state.app.put(rel, content);
        }
        state.browser = wrapBrowser(await chromium.launch(opts.launch));
        await body({
          get app() {
            return state.app;
          },
          /** Swap in the app after a restart so cleanup stops the right server. */
          setApp: async (a) => {
            state.app = a;
            // A restarted server has a new secret: the open windows sign in again, as the user would with the new address.
            for (const context of state.contexts) await addWindowCookie(context).catch(() => undefined);
          },
          browser: state.browser,
          step,
          shot,
          pageErrors: state.pageErrors,
        });
        if (opts.failOnPageError && state.pageErrors.length) throw new Error(`${state.pageErrors.length} Seitenfehler in der App:\n  ${state.pageErrors.join('\n  ')}`);
        return 'ok';
      } catch (err) {
        failure = err;
        return 'failed';
      }
    })(),
    new Promise((resolve) => {
      timer = setTimeout(() => {
        failure = new Error(`Zeitlimit von ${timeoutMs / 1000} s für das ganze Skript überschritten`);
        resolve('timeout');
      }, timeoutMs);
    }),
  ]);
  clearTimeout(timer);

  let shots = [];
  if (result !== 'ok') shots = await failShots();
  await Promise.race([state.browser?.close().catch(() => undefined), sleep(8000)]);
  await Promise.race([state.app?.stop().catch(() => undefined), sleep(15_000)]);

  if (result === 'ok') {
    console.log(`${name}: ok (${secs()} s)`);
    if (state.pageErrors.length) console.log(`  Hinweis: ${state.pageErrors.length} Seitenfehler in der App (siehe oben)`);
    process.exit(0);
  }
  const msg = failure instanceof Error ? (failure.stack ?? failure.message).split('\n').slice(0, 14).join('\n') : String(failure);
  console.error(`\n✗ ${name} gescheitert nach ${secs()} s im Schritt „${state.current}“\n${msg}`);
  for (const f of shots) console.error(`  Bild: ${f}`);
  process.exit(1);
}
