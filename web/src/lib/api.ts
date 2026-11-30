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
  AgentAnswer,
  FlowLogEntry,
  HealthReport,
  FlowStateInfo,
  FlowTemplate,
  FlowWaitingItem,
  ProjectFileEntry,
  RemoteInfo,
  ReviewComment,
  RoleOutcome,
  RoleSetup,
  Schedule,
  SearchHit,
  Skill,
  TurnChanges,
  TurnDiff,
  UndoResult,
  UsageReport,
  WaitingFlow,
  WorktreeApplyResult,
} from '@shared/types';

/** A flow in which a card has outgoing arrows (where its "Senden" goes). */
export interface CardRoute {
  canvas: string;
  groupId: string;
  nodeId: string;
  /** Name of the flow frame. */
  flow: string;
}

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
    // The server no longer knows this window (it was restarted, or the page was opened without the sign-in address).
    if (res.status === 401 && data && typeof data === 'object' && (data as { login?: unknown }).login === true && location.pathname !== '/auth') location.assign('/auth');
    const serverMsg = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : '';
    throw new ApiError(res.status, serverMsg || res.statusText || `HTTP ${res.status}`, data);
  }
  return data as T;
}

const q = (params: Record<string, string>) => '?' + new URLSearchParams(params).toString();

/** URL-encodes each segment of a vault path. */
export const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export type ChatVia = NonNullable<import('@shared/types').ChatMessage['via']>;
export type SendResult = { messageId: string; queued?: false } | { queued: true; messageId?: undefined };
export interface ChatMetaPatch {
  provider?: ProviderId;
  model?: string;
  permission?: PermissionMode;
  icon?: string;
  instructions?: string;
  effort?: ChatFile['effort'];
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
  /** Uploads a binary file (picture, attachment) into a vault folder; the name is made unique. */
  upload: async (folder: string, file: Blob, name: string): Promise<VaultEntry> => {
    const res = await fetch('/api/vault/upload' + q({ folder, name }), { method: 'POST', body: file });
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({})))?.error ?? res.statusText);
    return (await res.json()) as VaultEntry;
  },
  health: () => request<HealthReport>('GET', '/api/health'),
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
    /** Live state from the runtime (includes text not yet written to the file). */
    get: (path: string) => request<ChatFile>('GET', '/api/chats/get' + q({ path })),
    answer: (path: string, requestId: string, answer: AgentAnswer) => request<object>('POST', '/api/chats/answer', { path, requestId, answer }),
    clear: (path: string) => request<ChatFile>('POST', '/api/chats/clear', { path }),
    broadcast: (paths: string[], text: string) => request<{ sent: string[]; queued: string[] }>('POST', '/api/chats/broadcast', { paths, text }),
    branch: (path: string, messageId: string) => request<{ path: string }>('POST', '/api/chats/branch', { path, messageId }),
    removeQueued: (path: string, id: string) => request<object>('POST', '/api/chats/queue/remove', { path, id }),
    changes: (path: string, messageId?: string) => request<TurnDiff>('GET', '/api/chats/changes' + q(messageId ? { path, messageId } : { path })),
    undo: (path: string, messageId: string, file?: string) => request<UndoResult>('POST', '/api/chats/undo', { path, messageId, file }),
    redo: (path: string, messageId: string) => request<UndoResult>('POST', '/api/chats/redo', { path, messageId }),
    review: (path: string, messageId: string, comments: ReviewComment[], note?: string) =>
      request<{ messageId: string }>('POST', '/api/chats/review', { path, messageId, comments, note }),
    worktree: (path: string, action: 'create' | 'apply' | 'remove') =>
      request<ChatFile | WorktreeApplyResult>('POST', '/api/chats/worktree', { path, action }),
  },
  flows: {
    /** Throws ApiError 409 with body { running: true } when a run is active and `restart` is not set. */
    start: (canvas: string, groupId: string, text: string, restart?: boolean) =>
      request<{ runId: string }>('POST', '/api/flows/start', { canvas, groupId, text, restart }),
    state: (canvas: string, groupId: string) => request<FlowStateInfo>('GET', '/api/flows/state' + q({ canvas, groupId })),
    stop: (canvas: string, groupId: string) => request<object>('POST', '/api/flows/stop', { canvas, groupId }),
    pause: (canvas: string, groupId: string, paused: boolean) => request<object>('POST', '/api/flows/pause', { canvas, groupId, paused }),
    templates: () => request<FlowTemplate[]>('GET', '/api/flows/templates'),
    /** `roles`: the user's choice per role key; roles left out keep what the server cast. */
    fromTemplate: (canvas: string, templateId: string, x: number, y: number, roles?: Record<string, RoleSetup>) =>
      request<{ groupId: string; roles: RoleOutcome[] }>('POST', '/api/flows/from-template', { canvas, templateId, x, y, roles }),
    log: (canvas: string, groupId: string) => request<FlowLogEntry[]>('GET', '/api/flows/log' + q({ canvas, groupId })),
    waiting: (canvas: string, groupId: string) => request<FlowWaitingItem[]>('GET', '/api/flows/waiting' + q({ canvas, groupId })),
    waitingAll: () => request<WaitingFlow[]>('GET', '/api/flows/waiting/all'),
    decide: (canvas: string, groupId: string, itemId: string, decision: 'keep' | 'drop' | 'sendback' | 'accept', text?: string) =>
      request<object>('POST', '/api/flows/decide', { canvas, groupId, itemId, decision, text }),
    // TODO Vertrag: GET /api/flows/card-routes?path= and POST /api/flows/emit { canvas, groupId, nodeId, text } → { runId }.
    cardRoutes: (path: string) => request<CardRoute[]>('GET', '/api/flows/card-routes' + q({ path })),
    emit: (canvas: string, groupId: string, nodeId: string, text: string) => request<{ runId: string }>('POST', '/api/flows/emit', { canvas, groupId, nodeId, text }),
  },
  schedules: {
    list: () => request<Schedule[]>('GET', '/api/schedules'),
    create: (schedule: Omit<Schedule, 'id' | 'nextAt'>) => request<Schedule>('POST', '/api/schedules', schedule),
    remove: (id: string) => request<object>('DELETE', '/api/schedules' + q({ id })),
  },
  usage: (days = 30) => request<UsageReport>('GET', '/api/usage' + q({ days: String(days) })),
  search: (query: string, limit = 40) => request<SearchHit[]>('GET', '/api/search' + q({ q: query, limit: String(limit) })),
  project: {
    files: (folder: string, dir = '') => request<ProjectFileEntry[]>('GET', '/api/project/files' + q({ folder, dir })),
    read: (folder: string, path: string) => request<FileContent>('GET', '/api/project/file' + q({ folder, path })),
    write: (folder: string, path: string, content: string) => request<{ mtime: number }>('PUT', '/api/project/file', { folder, path, content }),
    git: (folder: string) => request<{ branch?: string; changed: number } | null>('GET', '/api/project/git' + q({ folder })),
    open: (folder: string, path?: string, editor?: string) => request<object>('POST', '/api/project/open', { folder, path, editor }),
  },
  remote: {
    get: () => request<RemoteInfo>('GET', '/api/remote'),
    set: (enabled: boolean) => request<RemoteInfo>('PUT', '/api/remote', { enabled }),
    pair: (code: string) => request<{ ok: true }>('POST', '/api/remote/pair', { code }),
  },
  skills: {
    list: () => request<Skill[]>('GET', '/api/skills'),
    save: (skill: Skill) => request<Skill>('PUT', '/api/skills', skill),
    remove: (name: string) => request<object>('DELETE', '/api/skills' + q({ name })),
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
