import { create } from 'zustand';
import { DEFAULT_SETTINGS, type Settings } from '@shared/types';
import { api } from '../lib/api';
import { subscribe } from '../lib/ws';

interface SettingsState {
  settings: Settings;
  loaded: boolean;
  load(): Promise<void>;
  update(patch: Partial<Settings>): Promise<void>;
}

/** Applies theme and accent to <html>. "system" removes data-theme so tokens.css follows the OS. */
export function applySettings(s: Settings): void {
  const html = document.documentElement;
  if (s.theme === 'system') html.removeAttribute('data-theme');
  else html.setAttribute('data-theme', s.theme);
  html.style.setProperty('--accent', s.accent);
}

/** Effective theme ("system" resolved), e.g. for the card bridge's `tessera.theme`. */
export function resolvedTheme(s: Settings): 'dark' | 'light' {
  if (s.theme !== 'system') return s.theme;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export const useSettings = create<SettingsState>()((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,

  async load() {
    const settings = await api.settings.get();
    applySettings(settings);
    set({ settings, loaded: true });
  },

  async update(patch) {
    const optimistic = { ...get().settings, ...patch };
    applySettings(optimistic);
    set({ settings: optimistic });
    const settings = await api.settings.update(patch);
    applySettings(settings);
    set({ settings });
  },
}));

subscribe((e) => {
  if (e.type === 'settings.changed') {
    applySettings(e.settings);
    useSettings.setState({ settings: e.settings, loaded: true });
  } else if (e.type === 'hello') {
    void useSettings.getState().load().catch(() => undefined);
  }
});
