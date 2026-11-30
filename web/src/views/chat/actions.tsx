import { Copy, GitBranch, MessageSquarePlus, UserCog } from 'lucide-react';
import { displayName } from '../../lib/paths';
import { toast } from '../../ui/overlays';
import { onRequest, registerEntryActions } from '../actions';
import { useChats } from '../../store/chats';
import { useTabs } from '../../store/tabs';
import { openRoleDialog } from './RoleDialog';
import { chatToMarkdown, copyText } from './util';

const live = (path: string) => useChats.getState().byPath[path]?.chat ?? null;

export async function branchFromLast(path: string): Promise<void> {
  await useChats.getState().load(path);
  const last = [...(live(path)?.messages ?? [])].reverse().find((m) => m.role === 'assistant' && m.status !== 'working' && m.status !== 'waiting');
  if (!last) return void toast('Noch keine Antwort zum Abzweigen');
  try {
    useTabs.getState().open(await useChats.getState().branch(path, last.id));
  } catch (err) {
    toast(`Abzweigen geht gerade nicht: ${(err as Error).message}`);
  }
}

registerEntryActions('chat', (path) => [
  {
    label: 'Neues Gespräch',
    icon: <MessageSquarePlus size={14} strokeWidth={1.75} />,
    onSelect: () => void useChats.getState().clear(path).catch((e: Error) => toast(`Neues Gespräch geht gerade nicht: ${e.message}`)),
  },
  { label: 'Rolle …', icon: <UserCog size={14} strokeWidth={1.75} />, onSelect: () => void openRoleDialog(path) },
  { label: 'Abzweigen ab letzter Antwort', icon: <GitBranch size={14} strokeWidth={1.75} />, onSelect: () => void branchFromLast(path) },
  {
    label: 'Verlauf als Markdown kopieren',
    icon: <Copy size={14} strokeWidth={1.75} />,
    onSelect: async () => {
      await useChats.getState().load(path);
      const chat = live(path);
      toast(chat && (await copyText(chatToMarkdown(chat.messages, displayName(path)))) ? 'Verlauf kopiert' : 'Kopieren hat nicht geklappt');
    },
  },
]);

onRequest('fill-composer', ({ chat, text, send }) => useChats.getState().fillComposer(chat, text, send));
