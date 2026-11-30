import { mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '@shared/types';
import { Bus } from '../server/bus';
import { appDirFor } from '../server/config';
import { Vault } from '../server/vault/vault';

export async function tmpDir(prefix = 'tessera-test-'): Promise<string> {
  return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
}

export async function makeVault(): Promise<{ vault: Vault; root: string; bus: Bus; cleanup: () => Promise<void> }> {
  const root = await tmpDir();
  const appDir = path.join(root, '.tessera');
  await fs.mkdir(path.join(appDir, 'trash'), { recursive: true });
  const bus = new Bus();
  const vault = new Vault({ root, appDir, bus, settings: () => ({ ...DEFAULT_SETTINGS, defaultModel: 'sonnet' }) });
  return { vault, root, bus, cleanup: () => fs.rm(root, { recursive: true, force: true }) };
}

export async function write(root: string, rel: string, content: string): Promise<void> {
  const abs = path.join(root, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content);
}

export const readJsonFile = async <T = any>(root: string, rel: string): Promise<T> =>
  JSON.parse(await fs.readFile(path.join(root, rel), 'utf8')) as T;

/** App-data folder of a test vault (outside the vault; the base comes from AETHER_DATA_DIR, see vitest.config.ts). */
export function appDirOf(root: string): string {
  mkdirSync(root, { recursive: true });
  mkdirSync(process.env.AETHER_DATA_DIR!, { recursive: true });
  return appDirFor(root);
}
