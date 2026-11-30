import type { ChatFile } from '@shared/types';
import { request } from '../actions';
import { toast } from '../../ui/overlays';
import { useVault } from '../../store/vault';
import { displayName } from '../../lib/paths';
import { api } from '../../lib/api';

/** Token values handed to cards (CSS variable → field name in `tessera.theme.tokens`). */
const TOKEN_VARS = {
  bg: '--bg',
  surface: '--surface',
  surface2: '--surface-2',
  line: '--line',
  text: '--text',
  text2: '--text-2',
  accent: '--accent',
  accent2: '--accent-2',
  ok: '--ok',
  warn: '--warn',
  danger: '--danger',
  font: '--font',
  fontMono: '--font-mono',
  radius: '--r-md',
} as const;

export type CardTokens = Record<keyof typeof TOKEN_VARS, string>;

export function readTokens(): CardTokens {
  const cs = getComputedStyle(document.documentElement);
  const out = {} as Record<string, string>;
  for (const [key, v] of Object.entries(TOKEN_VARS)) out[key] = cs.getPropertyValue(v).trim();
  return out as CardTokens;
}

/** The assistant chat: `Assistent.chat` in the vault root, else the first chat whose file says `assistant: true`. */
export async function findAssistantChat(): Promise<string | null> {
  const { index, loadFile } = useVault.getState();
  if (index['Assistent.chat']?.kind === 'chat') return 'Assistent.chat';
  for (const e of Object.values(index)) {
    if (e.kind !== 'chat') continue;
    try {
      const file = await loadFile(e.path);
      if ((JSON.parse(file.content) as ChatFile).assistant === true) return e.path;
    } catch {
      /* unreadable chat: not the assistant */
    }
  }
  return null;
}

/**
 * Single place where text from a card reaches an agent. A card never sends by itself: `tessera.send` and
 * `tessera.fill` only put the text into the assistant's composer, and a toast offers "Senden" — that click is the
 * user's. A card with outgoing arrows in a flow (`flow: true`, i.e. `tessera.send`) sends along them instead,
 * behind the same click.
 */
export async function deliverFromCard(cardPath: string, text: string, flow = false): Promise<boolean> {
  const routes = flow ? await api.flows.cardRoutes(cardPath).catch(() => []) : [];
  if (routes.length) {
    const target = routes.length === 1 ? `den Flow ${routes[0]!.flow || ''}`.trimEnd() : `${routes.length} Flows`;
    toast(`${displayName(cardPath)} will an ${target} senden`, {
      action: {
        label: 'Senden',
        onSelect: () =>
          void Promise.all(routes.map((r) => api.flows.emit(r.canvas, r.groupId, r.nodeId, text))).catch((err: Error) => toast(`Nicht gesendet: ${err.message}`)),
      },
    });
    return true;
  }
  const chat = await findAssistantChat();
  if (!chat) {
    toast('Kein Assistent-Chat gefunden');
    return false;
  }
  const ok = request('fill-composer', { chat, text, send: false });
  if (!ok) {
    toast('Der Chat ist gerade nicht erreichbar');
    return false;
  }
  toast(`${displayName(cardPath)} hat eine Nachricht vorbereitet`, {
    action: { label: 'Senden', onSelect: () => void request('fill-composer', { chat, text, send: true }) },
  });
  return true;
}
