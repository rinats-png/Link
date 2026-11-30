import path from 'node:path';
import { DEFAULT_SETTINGS, type PermissionMode, type Settings } from '@shared/types';
import { HttpError } from '../errors';
import { readJson, writeJson } from './fsutil';

const PERMISSIONS: PermissionMode[] = ['readonly', 'edits', 'full'];
const THEMES: Settings['theme'][] = ['dark', 'light', 'system'];

/** `<vault>/.tessera/settings.json`, merged over DEFAULT_SETTINGS. */
export class SettingsStore {
  private current: Settings = { ...DEFAULT_SETTINGS };
  private file: string;

  constructor(appDir: string) {
    this.file = path.join(appDir, 'settings.json');
  }

  async load(): Promise<Settings> {
    const stored = await readJson<Partial<Settings>>(this.file, {});
    this.current = { ...DEFAULT_SETTINGS, ...sanitize(stored, false) };
    return this.get();
  }

  get(): Settings {
    return { ...this.current };
  }

  async update(patch: unknown): Promise<Settings> {
    this.current = { ...this.current, ...sanitize(patch, true) };
    await writeJson(this.file, this.current);
    return this.get();
  }
}

function sanitize(input: unknown, strict: boolean): Partial<Settings> {
  if (!input || typeof input !== 'object') {
    if (strict) throw new HttpError(400, 'Einstellungen müssen ein Objekt sein');
    return {};
  }
  const src = input as Record<string, unknown>;
  const out: Partial<Settings> = {};
  const bad = (key: string) => {
    if (strict) throw new HttpError(400, `Ungültiger Wert für "${key}"`);
  };
  if ('theme' in src) THEMES.includes(src.theme as Settings['theme']) ? (out.theme = src.theme as Settings['theme']) : bad('theme');
  if ('accent' in src) typeof src.accent === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(src.accent) ? (out.accent = src.accent) : bad('accent');
  if ('defaultProvider' in src) typeof src.defaultProvider === 'string' && src.defaultProvider ? (out.defaultProvider = src.defaultProvider) : bad('defaultProvider');
  if ('defaultModel' in src) {
    if (src.defaultModel === undefined || src.defaultModel === null || src.defaultModel === '') out.defaultModel = undefined;
    else if (typeof src.defaultModel === 'string') out.defaultModel = src.defaultModel;
    else bad('defaultModel');
  }
  if ('defaultPermission' in src) PERMISSIONS.includes(src.defaultPermission as PermissionMode) ? (out.defaultPermission = src.defaultPermission as PermissionMode) : bad('defaultPermission');
  if ('maxConcurrentAgents' in src) {
    const n = src.maxConcurrentAgents;
    typeof n === 'number' && Number.isInteger(n) && n >= 0 ? (out.maxConcurrentAgents = n) : bad('maxConcurrentAgents');
  }
  return out;
}
