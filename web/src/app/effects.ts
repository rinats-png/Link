import { useEffect, useRef } from 'react';
import type { ActivityItem, CanvasFile, RunStatus } from '@shared/types';
import { onRequest, request } from '../views/actions';
import { revealInCanvas } from '../canvas/api';
import { useWaitingFlows } from '../canvas/flow/state';
import { useTabs } from '../store/tabs';
import { useVault } from '../store/vault';
import { useSettings } from '../store/settings';
import { useChats } from '../store/chats';
import { displayName } from '../lib/paths';
import { useShellActivity, waitingLine } from './inbox';
import { openLinkDialog, openSettings, revealInSidebar, type SettingsSection } from './shell';
import { PRODUCT_NAME } from '../lib/product';

/** Canvas tabs that currently show `path` as a file node (from the cached canvas files). */
function openCanvasesShowing(path: string): string[] {
  const { main, split } = useTabs.getState();
  const { files, index } = useVault.getState();
  const found: string[] = [];
  for (const tab of [...main.tabs, ...(split?.tabs ?? [])]) {
    if (index[tab.path]?.kind !== 'canvas' || found.includes(tab.path)) continue;
    const content = files[tab.path]?.content;
    if (!content) continue;
    try {
      const doc = JSON.parse(content) as CanvasFile;
      if (doc.nodes?.some((n) => n.type === 'file' && n.file === path)) found.push(tab.path);
    } catch {
      /* unreadable canvas: skip */
    }
  }
  return found;
}

function revealOnCanvas(canvas: string, path: string): void {
  useTabs.getState().open(canvas);
  // Waits inside the canvas engine until the canvas view is mounted and loaded.
  revealInCanvas(canvas, path);
}

/** Registers the shell's cross-module request handlers (`reveal`, `open-settings`, `link-folder`). */
export function registerShellHandlers(): void {
  onRequest('reveal', ({ path, canvas, messageId }) => {
    const target = canvas ?? (() => {
      const on = openCanvasesShowing(path);
      return on.length === 1 ? on[0] : undefined;
    })();
    if (target) revealOnCanvas(target, path);
    else useTabs.getState().open(path);
    revealInSidebar(path);
    if (messageId) window.dispatchEvent(new CustomEvent('tessera:reveal-message', { detail: { path, messageId } }));
  });
  onRequest('open-settings', ({ section }) => openSettings((section as SettingsSection | undefined) ?? 'look'));
  onRequest('link-folder', ({ folder }) => {
    revealInSidebar(folder);
    openLinkDialog(folder);
  });
}

// ───────────── notifications and window title ─────────────

const TITLE = typeof document !== 'undefined' ? document.title || PRODUCT_NAME : PRODUCT_NAME;

function notify(item: ActivityItem, status: RunStatus): void {
  const name = item.name || displayName(item.path);
  const [title, body] =
    status === 'waiting'
      ? [`${name} braucht dich`, waitingLine(item)]
      : status === 'done'
        ? [`${name} ist fertig`, item.line ?? '']
        : [`${name}: Fehler`, item.line ?? 'Der Zug ist fehlgeschlagen.'];
  try {
    const n = new Notification(title, { body, tag: item.path });
    n.onclick = () => {
      window.focus();
      request('reveal', { path: item.path });
      n.close();
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

/** Browser notifications for chats that start waiting or finish while the window is in the background, and "(2) Aether" (chats and flows that wait). */
export function useAttention(): void {
  const needs = useShellActivity().waiting.length + useWaitingFlows().length;
  const activity = useChats((s) => s.activity);
  const enabled = useSettings((s) => s.settings.notifications);
  const previous = useRef<Map<string, RunStatus> | null>(null);

  useEffect(() => {
    document.title = needs > 0 ? `(${needs}) ${TITLE}` : TITLE;
  }, [needs]);

  useEffect(() => {
    const next = new Map(activity.map((a) => [a.path, a.status]));
    const prev = previous.current;
    previous.current = next;
    if (!prev || !enabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (document.hasFocus() && !document.hidden) return;
    for (const item of activity) {
      const before = prev.get(item.path);
      if (before === item.status) continue;
      if (item.status === 'waiting' || item.status === 'error' || (item.status === 'done' && before === 'working')) notify(item, item.status);
    }
  }, [activity, enabled]);
}
