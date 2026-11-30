import { create } from 'zustand';
import type { HealthNotice } from '@shared/types';
import { api } from '../lib/api';
import { subscribe } from '../lib/ws';

const POLL_MS = 60_000;

interface HealthState {
  notices: HealthNotice[];
  load(): Promise<void>;
}

/** Notices from GET /api/health (broken files set aside, a dead file watcher …): on start, on every `hello`, every minute. */
export const useHealth = create<HealthState>()((set, get) => ({
  notices: [],
  async load() {
    try {
      const { notices } = await api.health();
      const list = Array.isArray(notices) ? notices : [];
      // Same list as before: keep the old array so nothing re-renders.
      if (JSON.stringify(list) !== JSON.stringify(get().notices)) set({ notices: list });
    } catch {
      /* server away: the connection indicator says so; keep what we know */
    }
  },
}));

/** The name of a file that was set aside (`….corrupt-<stamp>`), if the notice mentions one. */
export function backupName(text: string): string | undefined {
  return /([^\s„“"]+\.corrupt-[\w-]+)/.exec(text)?.[1];
}

if (typeof window !== 'undefined') {
  void useHealth.getState().load();
  subscribe((e) => {
    if (e.type === 'hello') void useHealth.getState().load();
  });
  setInterval(() => void useHealth.getState().load(), POLL_MS);
}
