import type { ActivityItem, ChatMessage, RunStatus } from '@shared/types';
import { useChats } from '../store/chats';
import { activeTab, useTabs } from '../store/tabs';
import { dirname } from '../lib/paths';

/** What the commands of the active focus call into (registered by the mounted view). */
export interface FocusController {
  setLayout(layout: 'tiles' | 'stage' | 'strip'): void;
  nextWaiting(dir: 1 | -1): void;
  openBroadcast(): void;
  newChat(): void;
}
export const controllers = new Map<string, FocusController>();

export function activePath(): string | null {
  const s = useTabs.getState();
  return activeTab(s.focused === 'split' && s.split ? s.split : s.main)?.path ?? null;
}
export const activeFolder = () => {
  const p = activePath();
  return p ? dirname(p) : '';
};
export const activeFocus = (): string | null => {
  const p = activePath();
  return p && p.endsWith('.focus') ? p : null;
};

export const isChat = (p: string) => p.endsWith('.chat');

export function chatStatus(path: string): RunStatus {
  const s = useChats.getState();
  return s.byPath[path]?.status ?? s.activity.find((a) => a.path === path)?.status ?? 'idle';
}

/** Live status of a chat (idle for anything else). */
export function useStatus(path: string): RunStatus {
  return useChats((s) => (isChat(path) ? (s.byPath[path]?.status ?? s.activity.find((a) => a.path === path)?.status ?? 'idle') : 'idle'));
}

export const lastAnswer = (messages: ChatMessage[] | undefined): ChatMessage | undefined =>
  [...(messages ?? [])].reverse().find((m) => m.role === 'assistant' && m.text.trim());

/** One line about what a chat asks for. */
export function requestLine(a: ActivityItem | undefined): string | null {
  const r = a?.request;
  if (!r) return null;
  return r.kind === 'permission' ? `Fragt: ${r.summary}` : `Fragt: ${r.questions[0]?.question ?? 'eine Frage'}`;
}

export const STATUS_LABEL: Record<RunStatus, string> = {
  idle: 'bereit',
  working: 'arbeitet',
  waiting: 'wartet auf dich',
  done: 'fertig',
  error: 'Fehler',
  stopped: 'gestoppt',
};

/** Plain text of markdown, for one- to three-line previews. */
export const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
