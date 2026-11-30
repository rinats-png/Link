import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  /** Absolute vault root. */
  root: string;
  /** `<vault>/.tessera` — app data, never shown in the tree. */
  appDir: string;
  port: number;
  host: string;
  dev: boolean;
  version: string;
  /** Repository root (where `seed/`, `dist/web` live). */
  appRoot: string;
  /** Built web client; served when it exists and we are not in dev mode. */
  webDist: string;
}

export const APP_DIR_NAME = '.tessera';
// TESSERA_APP_ROOT: set by the bundled server (dist/server/index.mjs) and the desktop app, where this file's own path says nothing.
export const APP_ROOT = path.resolve(process.env.TESSERA_APP_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

export interface ConfigOverrides {
  root?: string;
  port?: number;
  host?: string;
  dev?: boolean;
}

export async function loadConfig(over: ConfigOverrides = {}): Promise<Config> {
  const env = process.env;
  const dev = over.dev ?? env.TESSERA_DEV === '1';
  const root = path.resolve(
    over.root ?? env.TESSERA_VAULT ?? (dev ? path.join(APP_ROOT, '.vault-dev') : path.join(os.homedir(), 'Tessera Vault')),
  );
  const pkg = JSON.parse(await fs.readFile(path.join(APP_ROOT, 'package.json'), 'utf8')) as { version: string };
  return {
    root,
    appDir: path.join(root, APP_DIR_NAME),
    port: over.port ?? Number(env.PORT ?? 4517),
    host: over.host ?? env.HOST ?? '127.0.0.1',
    dev,
    version: pkg.version,
    appRoot: APP_ROOT,
    webDist: path.join(APP_ROOT, 'dist', 'web'),
  };
}

/** Creates the vault if needed and fills it from `seed/` when it has no visible content yet. */
export async function prepareVault(config: Config, seedDir = path.join(APP_ROOT, 'seed')): Promise<boolean> {
  await fs.mkdir(config.root, { recursive: true });
  const visible = (await fs.readdir(config.root)).filter((n) => !n.startsWith('.'));
  let seeded = false;
  if (visible.length === 0) {
    try {
      await fs.cp(seedDir, config.root, { recursive: true, errorOnExist: false, force: false });
      seeded = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  await fs.mkdir(path.join(config.appDir, 'trash'), { recursive: true });
  return seeded;
}
