import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensurePlainDir } from './vault/fsutil';

export interface Config {
  /** Absolute vault root. */
  root: string;
  /**
   * App data of this vault: settings, registers (chat rights, confirmed flows, own copies), devices, schedules, shadow
   * copies. Lies in the user's app-data folder, outside the vault and outside every folder an agent works in.
   */
  appDir: string;
  /** `<vault>/.aether` — what belongs to the vault's content and carries no authority: trash, order, card data. */
  vaultDir: string;
  port: number;
  host: string;
  dev: boolean;
  version: string;
  /** Repository root (where `seed/`, `dist/web` live). */
  appRoot: string;
  /** Built web client; served when it exists and we are not in dev mode. */
  webDist: string;
}

export const APP_DIR_NAME = '.aether';
// AETHER_APP_ROOT: set by the bundled server (dist/server/index.mjs) and the desktop app, where this file's own path says nothing.
export const APP_ROOT = path.resolve(process.env.AETHER_APP_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

export interface ConfigOverrides {
  root?: string;
  port?: number;
  dev?: boolean;
  /** Base of the app data (default: AETHER_DATA_DIR, else the user's app-data folder). */
  dataDir?: string;
}

const isInside = (root: string, target: string): boolean => {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * Where app data lives: AETHER_DATA_DIR (the desktop shell passes Electron's `userData`; tests and dev instances
 * pass their own), else `%APPDATA%\Aether`, `~/Library/Application Support/Aether` or `$XDG_CONFIG_HOME/Aether`.
 */
export function dataBaseDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.AETHER_DATA_DIR) return path.resolve(env.AETHER_DATA_DIR);
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Aether');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Aether');
  const xdg = env.XDG_CONFIG_HOME;
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(home, '.config'), 'Aether');
}

/** Folder name of a vault below `<data>/vaults/`: hash of its resolved path. */
export const vaultKey = (realRoot: string): string =>
  createHash('sha256').update(process.platform === 'win32' ? realRoot.toLowerCase() : realRoot).digest('hex').slice(0, 20);

/** App-data folder of the vault at `root` (which must exist). */
export function appDirFor(root: string, env: NodeJS.ProcessEnv = process.env): string {
  return path.join(realpathSync(dataBaseDir(env)), 'vaults', vaultKey(realpathSync(root)));
}

/** The main server only ever listens on loopback; other addresses are opened by remote access, behind its gate. */
export const LOOPBACK_HOST = '127.0.0.1';

export async function loadConfig(over: ConfigOverrides = {}): Promise<Config> {
  const env = process.env;
  const dev = over.dev ?? env.AETHER_DEV === '1';
  const root = path.resolve(
    over.root ?? env.AETHER_VAULT ?? (dev ? path.join(APP_ROOT, '.vault-dev') : path.join(os.homedir(), 'Aether Vault')),
  );
  const pkg = JSON.parse(await fs.readFile(path.join(APP_ROOT, 'package.json'), 'utf8')) as { version: string };
  // The key is the resolved path, so a vault reached through a link shares its app data.
  await fs.mkdir(root, { recursive: true });
  const realRoot = await fs.realpath(root);
  const base = path.resolve(over.dataDir ?? dataBaseDir(env));
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  const realBase = await fs.realpath(base);
  // App data inside the vault (or the vault inside it) would put the registers back where agents write.
  if (isInside(realRoot, realBase) || isInside(realBase, realRoot))
    throw new Error(`Der App-Daten-Ordner (${realBase}) und die Vault (${realRoot}) dürfen nicht ineinander liegen. Lege mit AETHER_DATA_DIR einen anderen Ordner fest.`);
  return {
    root,
    appDir: path.join(realBase, 'vaults', vaultKey(realRoot)),
    vaultDir: path.join(root, APP_DIR_NAME),
    port: over.port ?? Number(env.PORT ?? 4517),
    host: LOOPBACK_HOST,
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
  // Only real folders inside the vault; a link in their place is left alone (the vault reports it).
  if (await ensurePlainDir(config.root, config.vaultDir)) await ensurePlainDir(config.root, path.join(config.vaultDir, 'trash'));
  await fs.mkdir(config.appDir, { recursive: true, mode: 0o700 });
  // For people looking into the app-data folder: which vault this is.
  await fs.writeFile(path.join(config.appDir, 'vault.json'), JSON.stringify({ root: config.root }, null, 2) + '\n').catch(() => {});
  return seeded;
}
