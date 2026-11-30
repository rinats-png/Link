// Shared setup for E2E scripts (plain Node + globally installed `playwright`, no @playwright/test).
// Default: builds the web client and starts an isolated server on a free port with a temp vault.
// Against a running instance instead: E2E_BASE_URL=http://localhost:5173 E2E_VAULT=./.vault-dev
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });

async function waitFor(url, ms = 20000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server not reachable: ${url}`);
}

/** @returns {Promise<{ baseUrl: string, vault: string, stop: () => Promise<void> }>} */
export async function startApp() {
  if (process.env.E2E_BASE_URL) {
    const vault = path.resolve(ROOT, process.env.E2E_VAULT ?? '.vault-dev');
    await waitFor(process.env.E2E_BASE_URL + '/api/vault');
    return { baseUrl: process.env.E2E_BASE_URL, vault, stop: async () => {} };
  }
  if (process.env.E2E_SKIP_BUILD !== '1') {
    const b = spawnSync('npx', ['vite', 'build', '--config', 'vite.config.ts', '--logLevel', 'warn'], { cwd: ROOT, stdio: 'inherit' });
    if (b.status !== 0) throw new Error('vite build failed');
  }
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-e2e-'));
  const vault = path.join(tmp, 'Vault');
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, TESSERA_VAULT: vault, PORT: String(port), TESSERA_DEV: '' },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitFor(baseUrl + '/api/vault');
  return {
    baseUrl,
    vault,
    stop: async () => {
      child.kill('SIGTERM');
      await new Promise((r) => child.once('exit', r));
      await fs.rm(tmp, { recursive: true, force: true });
    },
  };
}

/** Polls `fn` until it returns truthy or throws after `ms`. */
export async function eventually(fn, ms = 5000, label = 'condition') {
  const until = Date.now() + ms;
  let last;
  while (Date.now() < until) {
    try {
      if ((last = await fn())) return last;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${label}${last instanceof Error ? `: ${last.message}` : ''}`);
}
