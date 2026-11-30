import { create } from 'zustand';
import type { ReviewComment, TurnChanges, TurnDiff } from '@shared/types';
import { api, ApiError } from '../../lib/api';
import { useChats } from '../../store/chats';
import { toast } from '../../ui/overlays';
import { parsePatch, type ParsedPatch } from './parse';

/** Fields the change module sends beyond the contract (see the module report). */
export type DiffData = Omit<TurnDiff, 'patches'> & {
  /** `hidden`: secret file (e.g. `.env`) — the server never sends its content. */
  patches: (TurnDiff['patches'][number] & { truncated?: boolean; hidden?: boolean })[];
  concurrent?: string[];
  undone?: boolean;
  undoneFiles?: string[];
  worktree?: boolean;
};
type UndoResult = TurnChanges & { kept?: string[]; undoneFiles?: string[] };

export interface DraftComment extends ReviewComment {
  id: string;
}
export interface Anchor {
  file: string;
  side: 'new' | 'old';
  line: number;
  quote?: string;
}

interface DiffState {
  open: boolean;
  chat: string;
  /** Turn the panel was opened for (undefined: opened for the whole chat). */
  messageId?: string;
  scope: 'turn' | 'chat';
  data: DiffData | null;
  loading: boolean;
  error?: string;
  selected?: string;
  /** Whole-file patches, loaded when the user expands unchanged lines. */
  full: Record<string, ParsedPatch | 'loading' | 'failed'>;
  expanded: Record<string, number[]>;
  comments: DraftComment[];
  note: string;
  /** Open comment editor: a new comment at an anchor, or an existing one by id. */
  editing: (Anchor & { id?: string }) | null;
  busy: boolean;
  applyResult: { applied: string[]; conflicts: string[] } | null;
}

const KEY = 'tessera.review.';
const draftKey = (s: Pick<DiffState, 'chat' | 'messageId' | 'scope'>) => `${KEY}${s.chat}::${s.scope === 'turn' ? s.messageId : 'chat'}`;

function loadDraft(key: string): { comments: DraftComment[]; note: string } {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (raw && Array.isArray(raw.comments)) return { comments: raw.comments, note: typeof raw.note === 'string' ? raw.note : '' };
  } catch {
    /* storage blocked */
  }
  return { comments: [], note: '' };
}

function saveDraft(s: DiffState): void {
  try {
    const key = draftKey(s);
    if (!s.comments.length && !s.note.trim()) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ comments: s.comments, note: s.note }));
  } catch {
    /* storage blocked */
  }
}

async function fetchDiff(chat: string, messageId?: string, file?: string): Promise<DiffData> {
  if (!file) return (await api.chats.changes(chat, messageId)) as DiffData;
  const params = new URLSearchParams({ path: chat, file });
  if (messageId) params.set('messageId', messageId);
  const res = await fetch(`/api/chats/changes?${params}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText, body);
  return body as DiffData;
}

const biggestFirst = (d: DiffData): DiffData => ({ ...d, files: [...d.files].sort((a, b) => b.added + b.removed - (a.added + a.removed) || a.path.localeCompare(b.path)) });

let loadSeq = 0;

export const useDiff = create<DiffState>()(() => ({
  open: false,
  chat: '',
  scope: 'turn',
  data: null,
  loading: false,
  full: {},
  expanded: {},
  comments: [],
  note: '',
  editing: null,
  busy: false,
  applyResult: null,
}));

export const diffActions = {
  open(chat: string, messageId?: string) {
    const scope = messageId ? 'turn' : 'chat';
    const draft = loadDraft(draftKey({ chat, messageId, scope }));
    useDiff.setState({ open: true, chat, messageId, scope, data: null, selected: undefined, error: undefined, full: {}, expanded: {}, editing: null, ...draft });
    void diffActions.load();
  },

  close() {
    useDiff.setState({ open: false, editing: null });
  },

  setScope(scope: 'turn' | 'chat') {
    const s = useDiff.getState();
    if (scope === s.scope || (scope === 'turn' && !s.messageId)) return;
    const draft = loadDraft(draftKey({ ...s, scope }));
    useDiff.setState({ scope, data: null, selected: undefined, full: {}, expanded: {}, editing: null, ...draft });
    void diffActions.load();
  },

  async load() {
    const s = useDiff.getState();
    const seq = ++loadSeq;
    useDiff.setState({ loading: true, error: undefined });
    try {
      const data = biggestFirst(await fetchDiff(s.chat, s.scope === 'turn' ? s.messageId : undefined));
      if (seq !== loadSeq) return;
      const keep = s.selected && data.files.some((f) => f.path === s.selected) ? s.selected : data.files[0]?.path;
      useDiff.setState({ data, loading: false, selected: keep, full: {} });
    } catch (err) {
      if (seq !== loadSeq) return;
      useDiff.setState({ loading: false, error: (err as Error).message });
    }
  },

  select(file: string) {
    useDiff.setState({ selected: file, editing: null });
  },

  /** Expands a run of unchanged lines; loads the whole file first when needed. */
  async expand(file: string, key: number) {
    const s = useDiff.getState();
    useDiff.setState({ expanded: { ...s.expanded, [file]: [...(s.expanded[file] ?? []), key] } });
    if (s.full[file]) return;
    useDiff.setState({ full: { ...useDiff.getState().full, [file]: 'loading' } });
    try {
      const d = await fetchDiff(s.chat, s.scope === 'turn' ? s.messageId : undefined, file);
      const p = d.patches.find((x) => x.path === file);
      const parsed = p?.patch && !p.truncated ? parsePatch(p.patch) : 'failed';
      useDiff.setState({ full: { ...useDiff.getState().full, [file]: parsed } });
    } catch {
      useDiff.setState({ full: { ...useDiff.getState().full, [file]: 'failed' } });
    }
  },

  startComment(anchor: Anchor) {
    useDiff.setState({ editing: anchor });
  },
  editComment(id: string) {
    const c = useDiff.getState().comments.find((x) => x.id === id);
    if (c) useDiff.setState({ editing: { file: c.file, side: c.side, line: c.line, quote: c.quote, id } });
  },
  cancelEdit() {
    useDiff.setState({ editing: null });
  },
  saveComment(text: string) {
    const s = useDiff.getState();
    const e = s.editing;
    if (!e) return;
    const body = text.trim();
    let comments = s.comments;
    if (e.id) comments = body ? comments.map((c) => (c.id === e.id ? { ...c, text: body } : c)) : comments.filter((c) => c.id !== e.id);
    else if (body) comments = [...comments, { id: Math.random().toString(36).slice(2, 10), file: e.file, side: e.side, line: e.line, quote: e.quote, text: body }];
    useDiff.setState({ editing: null });
    setComments(comments);
  },
  removeComment(id: string) {
    setComments(useDiff.getState().comments.filter((c) => c.id !== id));
  },
  setNote(note: string) {
    useDiff.setState({ note });
    saveDraft(useDiff.getState());
  },

  /** The turn the review refers to: the opened one, else the chat's latest finished turn. */
  reviewTarget(): string | undefined {
    const s = useDiff.getState();
    if (s.scope === 'turn' && s.messageId) return s.messageId;
    const chat = useChats.getState().byPath[s.chat]?.chat;
    return [...(chat?.messages ?? [])].reverse().find((m) => m.role === 'assistant')?.id ?? s.messageId;
  },

  async send() {
    const s = useDiff.getState();
    const target = diffActions.reviewTarget();
    if (s.busy || !target || (!s.comments.length && !s.note.trim())) return;
    useDiff.setState({ busy: true });
    try {
      const comments: ReviewComment[] = s.comments.map(({ id: _id, ...c }) => c);
      const res = (await api.chats.review(s.chat, target, comments, s.note.trim() || undefined)) as { messageId?: string; queued?: boolean };
      useDiff.setState({ comments: [], note: '', busy: false });
      saveDraft(useDiff.getState());
      toast(res?.queued ? 'Anmerkungen eingereiht, der Chat arbeitet noch' : 'Anmerkungen gesendet');
      diffActions.close();
    } catch (err) {
      useDiff.setState({ busy: false });
      toast(`Senden geht gerade nicht: ${(err as Error).message}`);
    }
  },

  async undo(file?: string) {
    await undoRedo('undo', file);
  },
  async redo() {
    await undoRedo('redo');
  },
};

function setComments(comments: DraftComment[]): void {
  useDiff.setState({ comments });
  saveDraft(useDiff.getState());
}

const list = (files: string[]) => (files.length > 3 ? `${files.slice(0, 3).join(', ')} und ${files.length - 3} weitere` : files.join(', '));

async function undoRedo(kind: 'undo' | 'redo', file?: string): Promise<void> {
  const s = useDiff.getState();
  if (!s.messageId || s.busy) return;
  useDiff.setState({ busy: true });
  try {
    const r = (kind === 'undo' ? await api.chats.undo(s.chat, s.messageId, file) : await api.chats.redo(s.chat, s.messageId)) as UndoResult;
    const kept = r.kept ?? [];
    const what = kind === 'redo' ? 'Wiederhergestellt' : file ? `${file.split('/').pop()} zurückgesetzt` : 'Zug rückgängig gemacht';
    toast(kept.length ? `${what}. Unberührt, weil seitdem geändert: ${list(kept)}` : what, kept.length ? { ms: 9000 } : undefined);
    await diffActions.load();
  } catch (err) {
    toast(`${kind === 'undo' ? 'Rückgängig' : 'Wiederherstellen'} geht gerade nicht: ${(err as Error).message}`);
  } finally {
    useDiff.setState({ busy: false });
  }
}
