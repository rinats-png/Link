import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type {
  ActivityItem,
  AgentAnswer,
  ChatFile,
  ChatMessage,
  ChatStep,
  ProviderInfo,
  RunStatus,
  ServerEvent,
  TurnChanges,
  UndoResult,
} from '@shared/types';
import { api, ApiError, type ChatMetaPatch, type ChatVia, type SendResult } from '../lib/api';
import { saneChat } from '../views/chat/sane';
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

/** Text a module (command palette, other views) wants in a chat's composer. Consumed by the mounted composer. */
export interface FillRequest {
  text: string;
  send?: boolean;
  nonce: number;
}

interface ChatsState {
  byPath: Record<string, ChatLive>;
  providers: ProviderInfo[];
  providersLoaded: boolean;
  activity: ActivityItem[];
  /** Quiet "switched to …" notes: shown under the last message until the next message arrives. */
  switched: Record<string, { to: string; messageCount: number }>;
  fills: Record<string, FillRequest>;

  /** Loads the .chat file once (force to reload). */
  load(path: string, force?: boolean): Promise<void>;
  send(path: string, text: string, via?: ChatVia): Promise<SendResult>;
  stop(path: string): Promise<void>;
  setMeta(path: string, patch: ChatMetaPatch): Promise<void>;
  answer(path: string, requestId: string, answer: AgentAnswer): Promise<void>;
  /** New conversation in the same chat. */
  clear(path: string): Promise<void>;
  /** Branch from a turn; resolves to the new chat's path. */
  branch(path: string, messageId: string): Promise<string>;
  removeQueued(path: string, id: string): Promise<void>;
  broadcast(paths: string[], text: string): Promise<{ sent: string[]; queued: string[] }>;
  /** Resolves to the server's answer (`kept`: files changed since the turn, left as they are). */
  undo(path: string, messageId: string, file?: string): Promise<UndoResult>;
  redo(path: string, messageId: string): Promise<UndoResult>;
  fillComposer(path: string, text: string, send?: boolean): void;
  takeFill(path: string): FillRequest | undefined;
  loadProviders(force?: boolean): Promise<void>;
  loadActivity(): Promise<void>;
}

const EMPTY: ChatLive = { chat: null, status: 'idle', loading: false };

/** Status shown for a chat: open requests win, then the last assistant message, else what the live events said. */
function deriveStatus(chat: ChatFile, live: RunStatus): RunStatus {
  if (Array.isArray(chat.pending) && chat.pending.length) return 'waiting';
  const last = Array.isArray(chat.messages) ? chat.messages.at(-1) : undefined;
  if (last?.role === 'assistant' && last.status) return last.status === 'waiting' ? 'working' : last.status;
  return live === 'working' ? 'working' : 'idle';
}

let nonce = 0;

/**
 * Per path: `live` counts every live event (updated, delta, step, status), `full` only `chat.updated`, `load`
 * the load calls. A load answer that is older than events which arrived meanwhile is dropped or fetched again.
 */
const seq = { live: new Map<string, number>(), full: new Map<string, number>(), load: new Map<string, number>() };
const bump = (m: Map<string, number>, path: string) => {
  const n = (m.get(path) ?? 0) + 1;
  m.set(path, n);
  return n;
};
const LOAD_TRIES = 3;

export const useChats = create<ChatsState>()((set, get) => {
  const patch = (path: string, fn: (c: ChatLive) => ChatLive) =>
    set((s) => ({ byPath: { ...s.byPath, [path]: fn(s.byPath[path] ?? EMPTY) } }));
  const setChat = (path: string, raw: ChatFile) => {
    const chat = saneChat(raw);
    patch(path, (c) => ({ ...c, chat, status: deriveStatus(chat, c.status) }));
  };

  return {
    byPath: {},
    providers: [],
    providersLoaded: false,
    activity: [],
    switched: {},
    fills: {},

    async load(path, force = false) {
      const cur = get().byPath[path];
      if (cur && (cur.chat || cur.loading) && !force) return;
      const mine = bump(seq.load, path);
      patch(path, (c) => ({ ...c, loading: true }));
      try {
        for (let attempt = 1; ; attempt++) {
          const live = seq.live.get(path) ?? 0;
          const full = seq.full.get(path) ?? 0;
          const chat = await fetchChat(path);
          if (seq.load.get(path) !== mine) return; // a newer load owns the result
          // A complete state arrived while we waited: it is newer than this answer.
          if ((seq.full.get(path) ?? 0) !== full && get().byPath[path]?.chat) return patch(path, (c) => ({ ...c, loading: false }));
          // Deltas or steps arrived: this answer may lack them (or they were dropped while nothing was loaded).
          if ((seq.live.get(path) ?? 0) !== live && attempt < LOAD_TRIES) continue;
          patch(path, (c) => ({ ...c, chat, status: deriveStatus(chat, c.status), loading: false, error: undefined }));
          return;
        }
      } catch (err) {
        if (seq.load.get(path) === mine) patch(path, (c) => ({ ...c, loading: false, error: (err as Error).message }));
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
      const before = get().byPath[path]?.chat;
      const chat = await api.chats.setMeta(path, meta);
      setChat(path, chat);
      if (meta.provider && before && before.provider !== chat.provider && chat.messages.length > 0) {
        const name = get().providers.find((p) => p.id === chat.provider)?.name ?? chat.provider;
        set((s) => ({ switched: { ...s.switched, [path]: { to: name, messageCount: chat.messages.length } } }));
      }
    },

    async answer(path, requestId, answer) {
      await api.chats.answer(path, requestId, answer);
      // The server confirms with chat.updated; drop the card right away so it does not linger.
      patch(path, (c) => {
        if (!c.chat) return c;
        const pending = (c.chat.pending ?? []).filter((r) => r.id !== requestId);
        const chat = { ...c.chat, pending };
        return { ...c, chat, status: pending.length ? 'waiting' : 'working' };
      });
    },

    async clear(path) {
      const chat = await api.chats.clear(path);
      setChat(path, chat);
    },

    async branch(path, messageId) {
      return (await api.chats.branch(path, messageId)).path;
    },

    async removeQueued(path, id) {
      await api.chats.removeQueued(path, id);
      patch(path, (c) => (c.chat ? { ...c, chat: { ...c.chat, queue: (c.chat.queue ?? []).filter((q) => q.id !== id) } } : c));
    },

    broadcast: (paths, text) => api.chats.broadcast(paths, text),

    async undo(path, messageId, file) {
      const res = await api.chats.undo(path, messageId, file);
      setChanges(path, messageId, res);
      return res;
    },
    async redo(path, messageId) {
      const res = await api.chats.redo(path, messageId);
      setChanges(path, messageId, res);
      return res;
    },

    fillComposer(path, text, send) {
      set((s) => ({ fills: { ...s.fills, [path]: { text, send, nonce: ++nonce } } }));
    },
    takeFill(path) {
      const f = get().fills[path];
      if (f) set((s) => ({ fills: Object.fromEntries(Object.entries(s.fills).filter(([k]) => k !== path)) }));
      return f;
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

/**
 * The chat as the server holds it right now, including text and steps not yet written to the file
 * (GET /api/chats/get; falls back to the file for servers without that route).
 */
export async function fetchChat(path: string): Promise<ChatFile> {
  try {
    return saneChat(await api.chats.get(path));
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 404) throw err;
  }
  const { content } = await api.vault.read(path);
  return saneChat(JSON.parse(content) as ChatFile);
}

function setChanges(path: string, messageId: string, result: UndoResult) {
  const { kept: _kept, undoneFiles: _undone, ...changes } = result;
  useChats.setState((s) => {
    const c = s.byPath[path];
    if (!c?.chat) return s;
    const messages = c.chat.messages.map((m) => (m.id === messageId ? { ...m, changes: changes as TurnChanges } : m));
    return { byPath: { ...s.byPath, [path]: { ...c, chat: { ...c.chat, messages } } } };
  });
}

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

/** Replaces the step with the same id in place, else appends it. */
function upsertStep(steps: ChatStep[] | undefined, step: ChatStep): ChatStep[] {
  const list = steps ?? [];
  return list.some((s) => s.id === step.id) ? list.map((s) => (s.id === step.id ? step : s)) : [...list, step];
}

function moveLive(from: string, to: string) {
  const { byPath, activity, switched, fills } = useChats.getState();
  const remapKeys = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([p, v]) => [remapPath(p, from, to) ?? p, v]));
  useChats.setState({
    byPath: remapKeys(byPath),
    switched: remapKeys(switched),
    fills: remapKeys(fills),
    activity: activity.map((a) => ({ ...a, path: remapPath(a.path, from, to) ?? a.path })),
  });
}

/** Applies one server event to the live chat state. Also used by the WebSocket subscriber (and by tests). */
export function applyServerEvent(event: ServerEvent): void {
  const st = useChats.getState();
  const set = (path: string, fn: (c: ChatLive) => ChatLive) =>
    useChats.setState((s) => ({ byPath: { ...s.byPath, [path]: fn(s.byPath[path] ?? EMPTY) } }));

  if (event.type === 'chat.updated' || event.type === 'chat.delta' || event.type === 'chat.step' || event.type === 'chat.step.update' || event.type === 'chat.status') {
    bump(seq.live, event.path);
    if (event.type === 'chat.updated') bump(seq.full, event.path);
  }

  switch (event.type) {
    case 'chat.updated': {
      const chat = saneChat(event.chat);
      set(event.path, (c) => ({ ...c, chat, status: deriveStatus(chat, c.status), loading: false, error: undefined }));
      break;
    }
    case 'chat.delta':
      if (!st.byPath[event.path]?.chat) return;
      set(event.path, (c) => ({
        ...c,
        status: c.status === 'waiting' ? 'working' : c.status === 'idle' ? 'working' : c.status,
        chat: updateMessage(c.chat!, event.messageId, (m) => ({ ...m, text: m.text + event.text })),
      }));
      break;
    case 'chat.step':
    case 'chat.step.update':
      if (!st.byPath[event.path]?.chat) return;
      set(event.path, (c) => ({
        ...c,
        chat: updateMessage(c.chat!, event.messageId, (m) => ({ ...m, steps: upsertStep(m.steps, event.step) })),
      }));
      break;
    case 'chat.status': {
      const finished = event.status === 'done' || event.status === 'error' || event.status === 'stopped';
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
                endedAt: finished ? (m.endedAt ?? Date.now()) : m.endedAt,
              }))
            : c.chat,
      }));
      break;
    }
    case 'activity':
      useChats.setState({ activity: event.items });
      break;
    case 'vault.moved':
      moveLive(event.from, event.to);
      break;
    case 'vault.changed':
      // External edits of an idle chat file (e.g. by hand) — reload.
      for (const p of event.paths) {
        const c = st.byPath[p];
        if (c?.chat && c.status !== 'working' && c.status !== 'waiting') void st.load(p, true);
      }
      break;
    case 'hello':
      for (const p of Object.keys(st.byPath)) void st.load(p, true);
      void st.loadProviders(true).catch(() => undefined);
      void st.loadActivity().catch(() => undefined);
      break;
  }
}

subscribe(applyServerEvent);
onVaultEvent((e) => {
  if (e.type === 'moved') moveLive(e.from, e.to);
});

// Test hook: Playwright plays whole turns through applyServerEvent. Enabled in dev builds, or with localStorage "tessera.debug".
try {
  if (import.meta.env.DEV || localStorage.getItem('tessera.debug')) {
    (window as unknown as Record<string, unknown>).__tesseraChats = { applyServerEvent, store: useChats };
  }
} catch {
  /* storage blocked */
}

/** Live state of one chat; triggers loading on first use. */
export function useChat(path: string): ChatLive {
  const live = useChats((s) => s.byPath[path]);
  useEffect(() => {
    void useChats.getState().load(path);
  }, [path]);
  return live ?? EMPTY;
}

/** Chats that wait for the user (feeds "Braucht dich" in the shell). */
export function useInbox(): ActivityItem[] {
  const activity = useChats((s) => s.activity);
  return useMemo(() => activity.filter((a) => a.status === 'waiting'), [activity]);
}
