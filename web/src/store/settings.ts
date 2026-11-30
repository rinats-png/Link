import { create } from 'zustand';
import { DEFAULT_SETTINGS, type Settings } from '@shared/types';
import { api } from '../lib/api';
import { opaqueTokens, paletteTokens, type PaletteChoice } from '../lib/palette';
import { subscribe } from '../lib/ws';

interface SettingsState {
  settings: Settings;
  loaded: boolean;
  load(): Promise<void>;
  /** Applies at once (optimistic); rolls back and throws when the server refuses. */
  update(patch: Partial<Settings>): Promise<void>;
}

/**
 * Muted accent suggestions. `light` is the variant used on the light theme (more contrast on white).
 * The default accent value (DEFAULT_SETTINGS.accent) means "the colour world's own accent", so it is no preset here.
 */
export const ACCENTS: { id: string; name: string; dark: string; light: string }[] = [
  { id: 'sea', name: 'Seegrün', dark: '#62b59c', light: '#2f8670' },
  { id: 'sand', name: 'Sand', dark: '#d4b483', light: '#a07a35' },
  { id: 'rose', name: 'Altrosa', dark: '#d28b98', light: '#b0566a' },
  { id: 'slate', name: 'Schieferblau', dark: '#7f9fc9', light: '#4a6f9f' },
  { id: 'sage', name: 'Salbei', dark: '#a0b98a', light: '#6b8a55' },
];

/**
 * Fields the server may not store yet (older server builds ignore them silently).
 * They are mirrored in localStorage so they survive a reload either way.
 */
const EXTRA_KEY = 'tessera.settings.extra';
type Extra = Pick<Settings, 'routing' | 'notifications' | 'editor'>;
const EXTRA_KEYS: (keyof Extra)[] = ['routing', 'notifications', 'editor'];

function readExtra(): Partial<Extra> {
  try {
    const raw = JSON.parse(localStorage.getItem(EXTRA_KEY) ?? '{}') as Partial<Extra>;
    const out: Partial<Extra> = {};
    if (raw.routing && typeof raw.routing === 'object') out.routing = { ...DEFAULT_SETTINGS.routing, ...raw.routing };
    if (typeof raw.notifications === 'boolean') out.notifications = raw.notifications;
    if (typeof raw.editor === 'string') out.editor = raw.editor;
    return out;
  } catch {
    return {};
  }
}

function writeExtra(s: Settings): void {
  try {
    const extra: Partial<Extra> = {};
    for (const k of EXTRA_KEYS) (extra as Record<string, unknown>)[k] = s[k];
    localStorage.setItem(EXTRA_KEY, JSON.stringify(extra));
  } catch {
    /* private mode: server value only */
  }
}

const withExtra = (server: Settings): Settings => ({ ...server, ...readExtra() });

// ───────────── applying ─────────────

const norm = (c: string) => c.trim().toLowerCase();

/** Effective theme ("system" resolved), e.g. for the card bridge's `tessera.theme`. */
export function resolvedTheme(s: Pick<Settings, 'theme'>): 'dark' | 'light' {
  if (s.theme !== 'system') return s.theme;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** Readable text colour on an accent surface. */
function inkFor(hex: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(hex.trim());
  if (!m) return '#ffffff';
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.36 ? '#1d0f06' : '#ffffff';
}

/** True while the user has not picked an accent of their own: the colour world brings its accent. */
export const usesPaletteAccent = (s: Pick<Settings, 'accent'>) => norm(s.accent) === norm(DEFAULT_SETTINGS.accent);

/**
 * Applies theme, colour world and accent to <html>. "system" removes data-theme; the colour world follows the
 * resolved theme (re-applied when the OS switches, see below). Values are resolved hex/rgba (card bridge, terminal).
 */
export function applySettings(s: Settings): void {
  const html = document.documentElement;
  if (s.theme === 'system') html.removeAttribute('data-theme');
  else html.setAttribute('data-theme', s.theme);

  for (const [name, value] of Object.entries(displayTokens(s, s.palette))) html.style.setProperty(name, value);
}

/** No backdrop blur, or the system asks for less transparency. */
const opaque = () =>
  (!CSS.supports('backdrop-filter', 'blur(1px)') && !CSS.supports('-webkit-backdrop-filter', 'blur(1px)')) || matchMedia('(prefers-reduced-transparency: reduce)').matches;

/** Tokens as the app shows them: the world (opaque where transparency is off) plus the user's own accent. */
export function displayTokens(s: Settings, palette: PaletteChoice | undefined, theme: 'dark' | 'light' = resolvedTheme(s)): Record<string, string> {
  const world = paletteTokens(palette, theme);
  return { ...(opaque() ? opaqueTokens(world) : world), ...accentTokens(s, theme) };
}

/** The user's own accent (preset variant for the theme) as tokens; empty while the colour world's accent applies. */
export function accentTokens(s: Pick<Settings, 'accent'>, theme: 'dark' | 'light'): Record<string, string> {
  if (usesPaletteAccent(s)) return {};
  const preset = ACCENTS.find((a) => norm(a.dark) === norm(s.accent));
  const color = preset && theme === 'light' ? preset.light : s.accent;
  return { '--accent': color, '--accent-ink': inkFor(color) };
}

export const useSettings = create<SettingsState>()((set, get) => ({
  settings: withExtra(DEFAULT_SETTINGS),
  loaded: false,

  async load() {
    const settings = withExtra(await api.settings.get());
    applySettings(settings);
    set({ settings, loaded: true });
  },

  async update(patch) {
    const before = get().settings;
    const optimistic = { ...before, ...patch };
    applySettings(optimistic);
    set({ settings: optimistic });
    writeExtra(optimistic);
    try {
      const settings = withExtra(await api.settings.update(patch));
      applySettings(settings);
      set({ settings });
    } catch (err) {
      applySettings(before);
      set({ settings: before });
      writeExtra(before);
      throw err;
    }
  },
}));

/** Dark ↔ light (resolves "system" first). */
export function toggleTheme(): void {
  const next = resolvedTheme(useSettings.getState().settings) === 'dark' ? 'light' : 'dark';
  void useSettings.getState().update({ theme: next }).catch(() => undefined);
}

subscribe((e) => {
  if (e.type === 'settings.changed') {
    const settings = withExtra(e.settings);
    applySettings(settings);
    useSettings.setState({ settings, loaded: true });
  } else if (e.type === 'hello') {
    void useSettings.getState().load().catch(() => undefined);
  }
});

// Follow the OS while the theme is "system" (re-picks the colour world's variant and the preset variant of the accent).
if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    const { settings } = useSettings.getState();
    if (settings.theme === 'system') applySettings(settings);
  });
  window.matchMedia('(prefers-reduced-transparency: reduce)').addEventListener('change', () => applySettings(useSettings.getState().settings));
}
