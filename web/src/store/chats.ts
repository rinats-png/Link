import { useEffect } from 'react';
import { create } from 'zustand';
import type { ActivityItem, ChatFile, ChatMessage, ProviderInfo, RunStatus, ServerEvent } from '@shared/types';
import { api, type ChatMetaPatch, type ChatVia, type SendResult } from '../lib/api';
import { subscribe } from '../lib/ws';
import { remapPath } from '../lib/paths';
import { onVaultEvent } from './vault';

export interface ChatLive {
  chat: ChatFile | null;
  status: RunStatus;
  /** Last error (load, send or from chat.status). */
  error?: string;
  loading: boolean;
}

interface ChatsState {
  byPath: Record<string, ChatLive>;
  providers: ProviderInfo[];
  providersLoaded: boolean;
  activity: ActivityItem[];

  /** Loads the .chat file once (force to reload). */
  load(path: string, force?: boolean): Promise<void>;
  send(path: string, text: string, via?: ChatVia): Promise<SendResult>;
  stop(path: string): Promise<void>;
  setMeta(path: string, patch: ChatMetaPatch): Promise<void>;
  loadProviders(force?: boolean): Promise<void>;
  loadActivity(): Promise<void>;
}

const EMPTY: ChatLive = { chat: null, status: 'idle', loading: false };

/** Status of a chat = status of its last assistant message, if it is still running. */
function statusOf(chat: ChatFile): RunStatus {
  const last = [...chat.messages].reverse().find((m) => m.role === 'assistant');
  return last?.status === 'working' ? 'working' : (last?.status ?? 'idle');
}

export const useChats = create<ChatsState>()((set, get) => {
  const patch = (path: string, fn: (c: ChatLive) => ChatLive) =>
    set((s) => ({ byPath: { ...s.byPath, [path]: fn(s.byPath[path] ?? EMPTY) } }));

  return {
    byPath: {},
    providers: [],
    providersLoaded: false,
    activity: [],

    async load(path, force = false) {
      const cur = get().byPath[path];
      if (cur && (cur.chat || cur.loading) && !force) return;
      patch(path, (c) => ({ ...c, loading: true }));
      try {
        const { content } = await api.vault.read(path);
        const chat = JSON.parse(content) as ChatFile;
        patch(path, (c) => ({ ...c, chat, status: c.status === 'working' ? c.status : statusOf(chat), loading: false, error: undefined }));
      } catch (err) {
        patch(path, (c) => ({ ...c, loading: false, error: (err as Error).message }));
      }
    },

    async send(path, text, via) {
      try {
        const res = await api.chats.send(path, text, via);
        patch(path, (c) => ({ ...c, error: undefined }));
        return res;
      } catch (err) {
        patch(path, (c) => ({ ...c, error: (err as Error).message }));
        throw err;
      }
    },

    async stop(path) {
      await api.chats.stop(path);
    },

    async setMeta(path, meta) {
      const chat = await api.chats.setMeta(path, meta);
      patch(path, (c) => ({ ...c, chat }));
    },

    async loadProviders(force = false) {
      if (get().providersLoaded && !force) return;
      const providers = await api.providers();
      set({ providers, providersLoaded: true });
    },

    async loadActivity() {
      set({ activity: await api.activity() });
    },
  };
});

function updateMessage(chat: ChatFile, messageId: string, fn: (m: ChatMessage) => ChatMessage): ChatFile {
  let found = false;
  const messages = chat.messages.map((m) => {
    if (m.id !== messageId) return m;
    found = true;
    return fn(m);
  });
  if (!found) messages.push(fn({ id: messageId, role: 'assistant', text: '', status: 'working', steps: [], startedAt: Date.now() }));
  return { ...chat, messages };
}

function apply(event: ServerEvent) {
  const st = useChats.getState();
  const set = (path: string, fn: (c: ChatLive) => ChatLive) =>
    useChats.setState((s) => ({ byPath: { ...s.byPath, [path]: fn(s.byPath[path] ?? EMPTY) } }));

  switch (event.type) {
    case 'chat.updated':
      set(event.path, (c) => ({ ...c, chat: event.chat, status: c.status === 'working' ? c.status : statusOf(event.chat) }));
      break;
    case 'chat.delta':
      if (!st.byPath[event.path]?.chat) return;
      set(event.path, (c) => ({
        ...c,
        status: 'working',
        chat: updateMessage(c.chat!, event.messageId, (m) => ({ ...m, text: m.text + event.text })),
      }));
      break;
    case 'chat.step':
      if (!st.byPath[event.path]?.chat) return;
      set(event.path, (c) => ({
        ...c,
        chat: updateMessage(c.chat!, event.messageId, (m) => ({
          ...m,
          steps: [...(m.steps ?? []).filter((s) => s.id !== event.step.id), event.step],
        })),
      }));
      break;
    case 'chat.status':
      set(event.path, (c) => ({
        ...c,
        status: event.status,
        error: event.error,
        chat:
          c.chat && event.messageId
            ? updateMessage(c.chat, event.messageId, (m) => ({
                ...m,
                status: event.status,
                error: event.error,
                endedAt: event.status === 'working' ? m.endedAt : (m.endedAt ?? Date.now()),
              }))
            : c.chat,
      }));
      break;
    case 'activity':
      useChats.setState({ activity: event.items });
      break;
    case 'vault.changed':
      // External edits of an idle chat file (e.g. by hand) — reload.
      for (const p of event.paths) {
        const c = st.byPath[p];
        if (c?.chat && c.status !== 'working') void st.load(p, true);
      }
      break;
    case 'hello':
      for (const p of Object.keys(st.byPath)) void st.load(p, true);
      void st.loadProviders(true).catch(() => undefined);
      void st.loadActivity().catch(() => undefined);
      break;
  }
}

subscribe(apply);

onVaultEvent((e) => {
  const { byPath } = useChats.getState();
  if (e.type === 'moved') {
    const next: Record<string, ChatLive> = {};
    for (const [p, c] of Object.entries(byPath)) next[remapPath(p, e.from, e.to) ?? p] = c;
    useChats.setState({ byPath: next });
  }
});

/** Live state of one chat; triggers loading on first use. */
export function useChat(path: string): ChatLive {
  const live = useChats((s) => s.byPath[path]);
  useEffect(() => {
    void useChats.getState().load(path);
  }, [path]);
  return live ?? EMPTY;
}
