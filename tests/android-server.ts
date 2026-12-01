/**
 * A throwaway Aether server for the Android app's integration test (android/app/src/test/…/IntegrationTest.kt).
 *
 * Starts a server on a fresh vault and its own AETHER_DATA_DIR (both in a temp folder), switches remote access on,
 * sets the demo KI as default and prints one JSON line: `{ pid, pairUrl }`. The Kotlin test pairs with the code in
 * `pairUrl`, talks HTTPS + Bearer like the app, and ends the server by this PID (SIGTERM). The temp folder goes with it.
 *
 *   node_modules/.bin/tsx tests/android-server.ts
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'aether-android-it-')));
process.env.AETHER_DATA_DIR = path.join(base, 'data');
process.env.AETHER_DEMO_SPEED ??= '20';
const { createAether } = await import('../server/index');

const t = await createAether({ root: path.join(base, 'Vault'), port: 0, dev: true });
const port = await t.listen();
const cookie = t.ctx.auth.windowCookie();

const local = (method: string, url: string, body?: unknown) =>
  new Promise<any>((resolve, reject) => {
    const headers: Record<string, string> = { cookie };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = http.request(`http://127.0.0.1:${port}${url}`, { method, headers }, async (res) => {
      let text = '';
      for await (const c of res) text += c;
      if (res.statusCode !== 200) reject(new Error(`${method} ${url}: ${res.statusCode} ${text}`));
      else resolve(JSON.parse(text));
    });
    r.on('error', reject);
    r.end(body === undefined ? undefined : JSON.stringify(body));
  });

const stop = async () => {
  await t.close().catch(() => {});
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

try {
  await local('PUT', '/api/remote', { enabled: true });
  await local('PUT', '/api/settings', { defaultProvider: 'demo', defaultPermission: 'ask' });
  const info = await local('GET', '/api/remote');
  if (!info.appPairUrl) throw new Error(`no HTTPS access: ${JSON.stringify(info.problems ?? [])}`);
  console.log(JSON.stringify({ pid: process.pid, pairUrl: info.appPairUrl }));
} catch (err) {
  console.error(String(err));
  await t.close().catch(() => {});
  await fs.rm(base, { recursive: true, force: true }).catch(() => {});
  process.exit(1);
}
