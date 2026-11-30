import type { EntryKind } from '@shared/types';
import type { MenuItem } from '../ui/overlays';
import { kindOfPath } from '../lib/paths';

/**
 * Kind-specific actions for a vault entry. A view module registers what can be done with its kind
 * (a chat: "Neues Gespräch", "Rolle …"; a card: "Neu laden"); containers that show an entry
 * (canvas node "⋯", sidebar row, tab, focus tile) append these to their own menu:
 *
 *   openMenu(e, [...containerItems, 'sep', ...getEntryActions(path, 'canvas')])
 */
export type ActionPlace = 'sidebar' | 'canvas' | 'tab' | 'focus';

type ActionProvider = (path: string, place: ActionPlace) => MenuItem[];

const providers = new Map<EntryKind, ActionProvider[]>();

export function registerEntryActions(kind: EntryKind, provider: ActionProvider): void {
  providers.set(kind, [...(providers.get(kind) ?? []), provider]);
}

export function getEntryActions(path: string, place: ActionPlace, kind?: EntryKind): MenuItem[] {
  const list = providers.get(kind ?? kindOfPath(path)) ?? [];
  return list.flatMap((p) => p(path, place));
}

/**
 * Cross-module requests that have no natural owner. The module that can fulfil a request registers a handler;
 * anyone may call it. Missing handler = no-op (returns false), so modules stay independent.
 *
 *   onRequest('open-diff', ({ chat, messageId }) => …)      // registered by the diff view
 *   request('open-diff', { chat: path, messageId })          // called from the chat view
 */
export interface Requests {
  /** Show what a turn changed (diff view). Without messageId: everything the chat changed. */
  'open-diff': { chat: string; messageId?: string };
  /** Put text into a chat's composer (and focus it). */
  'fill-composer': { chat: string; text: string; send?: boolean };
  /** Bring an entry into view: its canvas node if `canvas` is given, else its tab. */
  reveal: { path: string; canvas?: string; messageId?: string };
  /** Open a file of a project's working folder in the file viewer. */
  'open-project-file': { folder: string; path: string; line?: number };
  /** Open the settings dialog, optionally on a section. */
  'open-settings': { section?: string };
  /** Pick the working folder of a vault folder (the link dialog). */
  'link-folder': { folder: string };
}

const handlers: { [K in keyof Requests]?: (payload: Requests[K]) => void } = {};

export function onRequest<K extends keyof Requests>(name: K, handler: (payload: Requests[K]) => void): void {
  (handlers as Record<string, unknown>)[name] = handler;
}

export function request<K extends keyof Requests>(name: K, payload: Requests[K]): boolean {
  const h = handlers[name] as ((payload: Requests[K]) => void) | undefined;
  if (!h) return false;
  h(payload);
  return true;
}
