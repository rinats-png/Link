import { createElement } from 'react';
import { FileDiff, FolderGit2, GitMerge, Trash2 } from 'lucide-react';
import type { ChatFile, WorktreeApplyResult } from '@shared/types';
import { api } from '../../lib/api';
import { useChats } from '../../store/chats';
import { confirmDialog, toast } from '../../ui/overlays';
import { onRequest, registerEntryActions } from '../actions';
import { diffActions, useDiff } from './store';

/**
 * Change view: side-effect registrations. Import once centrally and mount <DiffHost /> once in the app.
 *   request('open-diff', { chat, messageId })   → opens the panel for a turn (without messageId: the whole chat)
 */
export { DiffHost } from './DiffHost';

onRequest('open-diff', ({ chat, messageId }) => diffActions.open(chat, messageId));

const icon = (C: typeof FileDiff) => createElement(C, { size: 14, strokeWidth: 1.75 });
const chatOf = (path: string): ChatFile | null => useChats.getState().byPath[path]?.chat ?? null;
const failed = (what: string) => (err: Error) => toast(`${what} geht gerade nicht: ${err.message}`);

async function createCopy(path: string): Promise<void> {
  try {
    const chat = (await api.chats.worktree(path, 'create')) as ChatFile;
    toast(`Arbeitet jetzt in einer eigenen Kopie auf ${chat.worktree?.branch ?? 'eigenem Zweig'}, in einem neuen Gespräch`, { ms: 6000 });
    void useChats.getState().load(path, true);
  } catch (err) {
    failed('Eine eigene Kopie')(err as Error);
  }
}

async function applyCopy(path: string): Promise<void> {
  try {
    const r = (await api.chats.worktree(path, 'apply')) as WorktreeApplyResult;
    if (!r.applied.length && !r.conflicts.length) toast('Nichts Neues zu übernehmen');
    else if (!r.conflicts.length && r.applied.length <= 3)
      toast(`${r.applied.length === 1 ? '1 Datei' : `${r.applied.length} Dateien`} übernommen, nicht gestagt: ${r.applied.join(', ')}`, { ms: 6000 });
    else useDiff.setState({ applyResult: r });
  } catch (err) {
    failed('Übernehmen')(err as Error);
  }
}

async function removeCopy(path: string): Promise<void> {
  const branch = chatOf(path)?.worktree?.branch;
  const ok = await confirmDialog({
    title: 'Kopie auflösen?',
    text: 'Die eigene Kopie wird gelöscht; was du daraus nicht übernommen hast, ist dann weg. Commits auf dem Zweig bleiben erhalten. Der Chat arbeitet danach wieder in deinem Ordner, in einem neuen Gespräch.',
    confirmLabel: 'Kopie auflösen',
    danger: true,
  });
  if (!ok) return;
  try {
    const r = (await api.chats.worktree(path, 'remove')) as ChatFile & { keptBranch?: string };
    toast(r.keptBranch ? `Kopie aufgelöst. Der Zweig ${r.keptBranch} bleibt, er hat Commits, die nicht übernommen sind.` : `Kopie aufgelöst${branch ? `, Zweig ${branch} entfernt` : ''}`, {
      ms: 6000,
    });
    void useChats.getState().load(path, true);
  } catch (err) {
    failed('Auflösen')(err as Error);
  }
}

registerEntryActions('chat', (path) => {
  const chat = chatOf(path);
  if (!chat) void useChats.getState().load(path);
  const busy = useChats.getState().byPath[path]?.status === 'working';
  const items = [
    { label: 'Änderungen dieses Chats', icon: icon(FileDiff), onSelect: () => diffActions.open(path) },
  ];
  if (!chat?.worktree) {
    return [...items, { label: 'In eigener Kopie arbeiten', icon: icon(FolderGit2), disabled: busy, onSelect: () => void createCopy(path) }];
  }
  return [
    { label: 'Änderungen der Kopie ansehen', icon: icon(FileDiff), onSelect: () => diffActions.open(path) },
    { label: 'Änderungen übernehmen', icon: icon(GitMerge), onSelect: () => void applyCopy(path) },
    { label: 'Kopie auflösen …', icon: icon(Trash2), danger: true, disabled: busy, onSelect: () => void removeCopy(path) },
  ];
});

/** Test hook (E2E): opens the panel without going through a chat view. */
(window as unknown as { __tesseraDiff?: unknown }).__tesseraDiff = { open: diffActions.open, state: () => useDiff.getState() };
