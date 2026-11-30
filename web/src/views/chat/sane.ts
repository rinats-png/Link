import type { ChatFile, ChatMessage } from '@shared/types';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The chat file is only cast from JSON: drops messages and open requests that are not even objects with an id,
 * and makes the fields every view reads safe (text as string). Returns the same object when nothing was wrong.
 */
export function saneChat(chat: ChatFile): ChatFile {
  const raw: unknown[] = Array.isArray(chat.messages) ? chat.messages : [];
  let changed = raw !== chat.messages;
  const messages: ChatMessage[] = [];
  for (const m of raw) {
    if (!isObj(m) || typeof m.id !== 'string' || (m.role !== 'user' && m.role !== 'assistant')) {
      changed = true;
      continue;
    }
    if (typeof m.text !== 'string') {
      changed = true;
      messages.push({ ...(m as unknown as ChatMessage), text: m.text == null ? '' : String(m.text) });
    } else messages.push(m as unknown as ChatMessage);
  }
  let pending = chat.pending;
  if (pending !== undefined) {
    const list: unknown[] = Array.isArray(pending) ? pending : [];
    const ok = list.filter((p) => isObj(p) && typeof p.id === 'string' && (p.kind === 'permission' || (p.kind === 'question' && Array.isArray(p.questions))));
    if (ok.length !== list.length || list !== pending) (changed = true), (pending = ok as ChatFile['pending']);
  }
  return changed ? { ...chat, messages, pending } : chat;
}
