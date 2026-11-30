import { useMemo } from 'react';
import type { ActivityItem } from '@shared/types';
import { basename, dirname } from '../lib/paths';
import * as chatStore from '../store/chats';
import { useChats } from '../store/chats';
import { useVault } from '../store/vault';

/** One line saying what a waiting chat wants. */
export function waitingLine(item: ActivityItem): string {
  const r = item.request;
  if (r?.kind === 'permission') return r.summary;
  if (r?.kind === 'question') return r.questions[0]?.question ?? 'Hat eine Frage';
  return item.line ?? 'Wartet auf dich';
}

/** A status line as plain text: lists have no room for code spans, so the backticks go. */
export const plainLine = (line: string | undefined) => (line ?? '').replace(/`/g, '');

/** Paths of chats whose name appears more than once in `items`: they need their folder to be told apart. */
export function sameNames(items: ActivityItem[]): Set<string> {
  const byName = new Map<string, string[]>();
  for (const it of items) byName.set(it.name, [...(byName.get(it.name) ?? []), it.path]);
  return new Set([...byName.values()].filter((l) => l.length > 1).flat());
}

/** The folder a chat sits in, as its name ("" for the vault's top level). */
export const folderOf = (path: string) => basename(dirname(path));

/** Second line of a finished chat: "fertig · 1 Datei geändert", "Fehler · …", "gestoppt". `changed`: files its last turn changed, if known. */
export function finishedLine(item: ActivityItem, changed?: number): string {
  const line = plainLine(item.line);
  if (item.status === 'error') return line ? `Fehler · ${line}` : 'Fehler';
  if (item.status === 'stopped') return 'gestoppt';
  if (changed) return `fertig · ${changed} ${changed === 1 ? 'Datei' : 'Dateien'} geändert`;
  return line ? `fertig · ${line}` : 'fertig';
}

/** `useInbox()` may be added to the chat store later; use it when it exists, otherwise `activity` alone. */
const useInboxMaybe = (chatStore as Record<string, unknown>).useInbox as undefined | (() => unknown);
const useNothing = () => undefined;

interface InboxLike {
  path?: unknown;
  name?: unknown;
  provider?: unknown;
  since?: unknown;
  at?: unknown;
  line?: unknown;
  request?: ActivityItem['request'];
}

/** Everything the shell tracks per chat: activity items that exist in the vault. */
export function useShellActivity(): { all: ActivityItem[]; waiting: ActivityItem[]; working: ActivityItem[]; finished: ActivityItem[] } {
  const activity = useChats((s) => s.activity);
  const index = useVault((s) => s.index);
  const loaded = useVault((s) => s.tree !== null);
  const inbox = (useInboxMaybe ?? useNothing)();

  return useMemo(() => {
    const byPath = new Map<string, ActivityItem>();
    for (const it of activity) byPath.set(it.path, it);
    // Items the inbox knows as waiting but the activity list does not.
    if (Array.isArray(inbox)) {
      for (const raw of inbox as InboxLike[]) {
        if (!raw || typeof raw.path !== 'string' || byPath.get(raw.path)?.status === 'waiting') continue;
        const prev = byPath.get(raw.path);
        byPath.set(raw.path, {
          path: raw.path,
          name: typeof raw.name === 'string' ? raw.name : (prev?.name ?? raw.path.split('/').pop()!.replace(/\.chat$/, '')),
          provider: typeof raw.provider === 'string' ? raw.provider : (prev?.provider ?? ''),
          status: 'waiting',
          since: typeof raw.since === 'number' ? raw.since : typeof raw.at === 'number' ? raw.at : (prev?.since ?? Date.now()),
          line: typeof raw.line === 'string' ? raw.line : prev?.line,
          request: raw.request ?? prev?.request,
        });
      }
    }
    const all = [...byPath.values()].filter((it) => !loaded || index[it.path]);
    const waiting = all.filter((i) => i.status === 'waiting').sort((a, b) => a.since - b.since);
    const working = all.filter((i) => i.status === 'working').sort((a, b) => b.since - a.since);
    const finished = all.filter((i) => i.status === 'done' || i.status === 'error' || i.status === 'stopped').sort((a, b) => b.since - a.since);
    return { all, waiting, working, finished };
  }, [activity, inbox, index, loaded]);
}
