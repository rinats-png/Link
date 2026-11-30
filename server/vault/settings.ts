import path from 'node:path';
import { DEFAULT_SETTINGS, type PermissionMode, type Settings } from '@shared/types';
import { HttpError } from '../errors';
import { corruptText, type Health } from '../health';
import { readJson, withLock, writeJson } from './fsutil';

const PERMISSIONS: PermissionMode[] = ['readonly', 'ask', 'edits', 'full'];
const THEMES: Settings['theme'][] = ['dark', 'light', 'system'];

/** `<vault>/.tessera/settings.json`, merged over DEFAULT_SETTINGS. */
export class SettingsStore {
  private current: Settings = { ...DEFAULT_SETTINGS };
  private file: string;

  constructor(
    appDir: string,
    private health?: Health,
  ) {
    this.file = path.join(appDir, 'settings.json');
  }

  async load(): Promise<Settings> {
    const stored = await readJson<Partial<Settings>>(this.file, {}, {
      onCorrupt: (backup) => this.health?.add('warn', corruptText('Einstellungen (settings.json)', backup, 'Es gelten die Standardwerte.')),
    });
    this.current = { ...DEFAULT_SETTINGS, ...sanitize(stored, false) };
    this.current.routing = { ...DEFAULT_SETTINGS.routing, ...this.current.routing };
    return this.get();
  }

  get(): Settings {
    return { ...this.current };
  }

  /** Takes the new settings over only once they are written. */
  update(patch: unknown): Promise<Settings> {
    const clean = sanitize(patch, true);
    return withLock(this.file, async () => {
      const next = { ...this.current, ...clean };
      await writeJson(this.file, next);
      this.current = next;
      return this.get();
    });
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
  if ('routing' in src) {
    const r = src.routing as Record<string, unknown> | null;
    const keys = ['planner', 'heavy', 'medium', 'light'] as const;
    if (r && typeof r === 'object' && keys.every((k) => r[k] === undefined || (typeof r[k] === 'string' && r[k]))) {
      out.routing = { ...DEFAULT_SETTINGS.routing, ...Object.fromEntries(keys.filter((k) => r[k]).map((k) => [k, r[k]])) } as Settings['routing'];
    } else bad('routing');
  }
  if ('notifications' in src) typeof src.notifications === 'boolean' ? (out.notifications = src.notifications) : bad('notifications');
  if ('editor' in src) {
    if (src.editor === undefined || src.editor === null || src.editor === '') out.editor = undefined;
    else if (typeof src.editor === 'string' && /^[\w.@/\\: -]{1,200}$/.test(src.editor)) out.editor = src.editor;
    else bad('editor');
  }
  if ('palette' in src) {
    const p = src.palette as Record<string, unknown> | null;
    const num = (v: unknown, max: number) => v === undefined || (typeof v === 'number' && v >= 0 && v <= max);
    if (p && typeof p === 'object' && typeof p.id === 'string' && /^[a-z0-9-]{1,40}$/.test(p.id) && num(p.hue, 360) && num(p.chroma, 2)) {
      out.palette = { id: p.id, ...(p.hue !== undefined && { hue: p.hue as number }), ...(p.chroma !== undefined && { chroma: p.chroma as number }) };
    } else bad('palette');
  }
  return out;
}
