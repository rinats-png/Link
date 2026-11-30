import type {
  ActivityItem,
  ChatFile,
  EntryKind,
  FileContent,
  PermissionMode,
  ProjectLink,
  ProviderId,
  ProviderInfo,
  Settings,
  TrashItem,
  VaultEntry,
  VaultInfo,
} from '@shared/types';

/** Typed client for every REST route in shared/types.ts. Errors throw ApiError. */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const serverMsg = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : '';
    throw new ApiError(res.status, serverMsg || res.statusText || `HTTP ${res.status}`, data);
  }
  return data as T;
}

const q = (params: Record<string, string>) => '?' + new URLSearchParams(params).toString();

/** URL-encodes each segment of a vault path. */
export const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export type ChatVia = { kind: 'flow' | 'card'; from: string };
export type SendResult = { messageId: string; queued?: false } | { queued: true; messageId?: undefined };
export interface ChatMetaPatch {
  provider?: ProviderId;
  model?: string;
  permission?: PermissionMode;
}
export interface FsListing {
  path: string;
  parent: string | null;
  dirs: string[];
}
export interface PlaceRequest {
  canvas: string;
  file: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export const api = {
  vault: {
    info: () => request<VaultInfo>('GET', '/api/vault'),
    tree: () => request<VaultEntry>('GET', '/api/vault/tree'),
    read: (path: string) => request<FileContent>('GET', '/api/vault/file' + q({ path })),
    write: (path: string, content: string, ifMtime?: number) =>
      request<{ mtime: number }>('PUT', '/api/vault/file', { path, content, ifMtime }),
    create: (folder: string, kind: EntryKind, name?: string) => request<VaultEntry>('POST', '/api/vault/create', { folder, kind, name }),
    move: (from: string, to: string) => request<{ path: string }>('POST', '/api/vault/move', { from, to }),
    remove: (path: string) => request<{ trashId: string }>('DELETE', '/api/vault/file' + q({ path })),
    trash: () => request<TrashItem[]>('GET', '/api/vault/trash'),
    restore: (trashId: string) => request<{ path: string }>('POST', '/api/vault/restore', { trashId }),
    order: (folder: string, order: string[]) => request<object>('PUT', '/api/vault/order', { folder, order }),
    /** URL for raw bytes (images, card HTML). Append `?v=<mtime>` to bust caches. */
    rawUrl: (path: string) => '/vault-raw/' + encodePath(path),
  },
  projects: {
    list: () => request<ProjectLink[]>('GET', '/api/projects'),
    set: (link: ProjectLink) => request<ProjectLink>('PUT', '/api/projects', link),
    remove: (folder: string) => request<object>('DELETE', '/api/projects' + q({ folder })),
  },
  fs: {
    list: (path?: string) => request<FsListing>('GET', '/api/fs/list' + (path ? q({ path }) : '')),
  },
  providers: () => request<ProviderInfo[]>('GET', '/api/providers'),
  activity: () => request<ActivityItem[]>('GET', '/api/activity'),
  chats: {
    /** A chat that is already working queues the message (server answers 409 { queued: true }). */
    send: async (path: string, text: string, via?: ChatVia): Promise<SendResult> => {
      try {
        return await request<{ messageId: string }>('POST', '/api/chats/send', { path, text, via });
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && (err.body as { queued?: boolean })?.queued) return { queued: true };
        throw err;
      }
    },
    stop: (path: string) => request<object>('POST', '/api/chats/stop', { path }),
    setMeta: (path: string, patch: ChatMetaPatch) => request<ChatFile>('PATCH', '/api/chats/meta', { path, ...patch }),
  },
  flows: {
    start: (canvas: string, groupId: string, text: string) => request<{ runId: string }>('POST', '/api/flows/start', { canvas, groupId, text }),
    stop: (canvas: string, groupId: string) => request<object>('POST', '/api/flows/stop', { canvas, groupId }),
  },
  cards: {
    getData: (path: string) => request<{ data: unknown | null }>('GET', '/api/cards/data' + q({ path })),
    setData: (path: string, data: unknown) => request<object>('PUT', '/api/cards/data', { path, data }),
  },
  canvas: {
    place: (req: PlaceRequest) => request<{ nodeId: string }>('POST', '/api/canvas/place', req),
  },
  settings: {
    get: () => request<Settings>('GET', '/api/settings'),
    update: (patch: Partial<Settings>) => request<Settings>('PUT', '/api/settings', patch),
  },
  term: {
    /** WebSocket URL for a terminal in an absolute directory or a vault folder. */
    url: (target: { cwd: string } | { folder: string }) => wsUrl('/ws/term' + q(target as Record<string, string>)),
  },
};

export function wsUrl(pathAndQuery: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${pathAndQuery}`;
}
