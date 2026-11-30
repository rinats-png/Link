// The window's cookie is bound to a host name of its own (`aether-….localhost`): browsers keep cookies per host name,
// not per port, so a cookie of 127.0.0.1 or localhost reaches every other server on this computer that the browser
// opens — or that the app's web view embeds.
import http from 'node:http';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refusalReason, windowHostFor } from '../server/security';
import { fromThisComputer } from '../web/src/lib/urls';
import { startServer, type TestServer } from './harness';
import { tmpDir } from './helpers';

const req = (host: string, headers: Record<string, string> = {}) => ({ headers: { host, ...headers }, socket: { remoteAddress: '127.0.0.1' } }) as never;

describe('the window host name', () => {
  it('is a random name below .localhost, kept in the app data', async () => {
    const dir = await tmpDir();
    const host = await windowHostFor(dir);
    expect(host).toMatch(/^aether-[0-9a-f]{16}\.localhost$/);
    expect(await windowHostFor(dir)).toBe(host);
    expect(await windowHostFor(await tmpDir())).not.toBe(host);
  });

  it('passes the host check like 127.0.0.1; other names still do not', () => {
    expect(refusalReason(req('aether-0123456789abcdef.localhost:4517'), { checkOrigin: true })).toBeNull();
    expect(refusalReason(req('aether-0123456789abcdef.localhost:4517', { origin: 'http://aether-0123456789abcdef.localhost:4517' }), { checkOrigin: true })).toBeNull();
    // A page under the same name on another port is another origin (and "same-site").
    expect(refusalReason(req('aether-0123456789abcdef.localhost:4517', { origin: 'http://aether-0123456789abcdef.localhost:3000' }), { checkOrigin: true })).toBe('Fremde Herkunft');
    for (const host of ['localhost.evil.example', 'evil.example', 'a.b.localhost', '-x.localhost', 'x_y.localhost']) expect(refusalReason(req(host), { checkOrigin: false }), host).toBe('Unbekannter Host');
  });
});

let playwright: any;
try {
  playwright = createRequire(import.meta.url)('playwright');
} catch {
  /* no browser here: the browser test is skipped */
}

describe.skipIf(!playwright)('in a real browser (Chromium, as in the desktop shell)', () => {
  let s: TestServer;
  let other: http.Server;
  let otherPort: number;
  const seen: string[] = [];
  let browser: any;

  beforeAll(async () => {
    s = await startServer();
    other = http.createServer((r, res) => {
      seen.push(String(r.headers.cookie ?? ''));
      // Leads the frame on to the window's host name on this server's own port.
      if (r.url === '/weiter') return void res.writeHead(302, { location: `http://${s.ctx.auth.windowHost}:${otherPort}/ziel` }).end();
      res.end('<p>fremder Server</p>');
    });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', () => resolve()));
    otherPort = (other.address() as { port: number }).port;
    browser = await playwright.chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
    other?.close();
    await s?.close();
  });

  it('the sign-in address sets the cookie for the window host only; no other server on 127.0.0.1 or localhost receives it', async () => {
    const login = new URL(s.t.loginUrl());
    const host = s.ctx.auth.windowHost;
    expect(login.hostname).toBe(host);
    // Test servers run in dev mode (the address names Vite's port); the same address on the server's own port.
    login.port = new URL(s.base).port;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(login.href);
    expect(new URL(page.url()).hostname).toBe(host);
    const cookies = await ctx.cookies();
    expect(cookies.map((c: any) => [c.name, c.domain])).toEqual([[s.ctx.auth.cookieName, host]]);
    // The window works under its name (dev mode serves no page at "/": a route of the API is the page here) …
    expect((await page.goto(`http://${host}:${login.port}/api/activity`)).status()).toBe(200);
    expect(await page.evaluate(() => fetch('/api/activity').then((r) => r.status))).toBe(200);
    // … and embeds another local server (the web view) without handing it the cookie.
    await page.evaluate((u: string) => {
      const doc = (globalThis as any).document;
      const f = doc.createElement('iframe');
      f.src = u;
      doc.body.append(f);
      return new Promise((r) => (f.onload = r));
    }, `http://127.0.0.1:${otherPort}/eingebettet`);
    for (const u of [`http://127.0.0.1:${otherPort}/`, `http://localhost:${otherPort}/`]) await page.goto(u);
    expect(seen.length).toBe(3);
    expect(seen.join('\n')).not.toContain(s.ctx.auth.cookieName);
    await ctx.close();
  });

  it('a page of this computer in the web view cannot take the cookie along to the window host on its own port', async () => {
    const login = new URL(s.t.loginUrl());
    login.port = new URL(s.base).port;
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(login.href);
    await page.goto(`http://${s.ctx.auth.windowHost}:${login.port}/api/activity`);
    // The frame as the web view and link nodes build it (WebView.tsx, NodeView.tsx).
    const frame = (src: string, credentialless: boolean) =>
      page.evaluate(([u, cl]: [string, boolean]) => {
        const doc = (globalThis as any).document;
        const f = doc.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts allow-forms allow-same-origin allow-popups');
        f.referrerPolicy = 'no-referrer';
        if (cl) f.setAttribute('credentialless', '');
        f.src = u;
        doc.body.append(f);
        return new Promise((r) => (f.onload = r));
      }, [src, credentialless] as [string, boolean]);
    const src = `http://127.0.0.1:${otherPort}/weiter`;
    expect(fromThisComputer(src)).toBe(true);
    seen.length = 0;
    await frame(src, fromThisComputer(src));
    expect(seen).toHaveLength(2);
    expect(seen.join('\n')).not.toContain(s.ctx.auth.cookieName);
    // Without `credentialless` the browser sends it along (same host name, same site).
    seen.length = 0;
    await frame(src, false);
    expect(seen.join('\n')).toContain(s.ctx.auth.cookieName);
    await ctx.close();
  });

  it('what the host name prevents: a cookie set under 127.0.0.1 goes to every port of 127.0.0.1', async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${s.base}/auth?token=${new URL(s.t.loginUrl()).searchParams.get('token')}`);
    expect((await page.goto(`${s.base}/api/activity`)).status()).toBe(200);
    seen.length = 0;
    await page.goto(`http://127.0.0.1:${otherPort}/`);
    expect(seen.join('\n')).toContain(s.ctx.auth.cookieName);
    await ctx.close();
  });
});
