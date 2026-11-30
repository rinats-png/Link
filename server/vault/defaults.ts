import { nanoid } from 'nanoid';
import type { CanvasFile, ChatFile, EntryKind, FocusFile, Settings, WebFile } from '@shared/types';

/** File extension per creatable kind (folders have none). */
export const EXT_BY_KIND: Partial<Record<EntryKind, string>> = {
  chat: '.chat',
  note: '.md',
  canvas: '.canvas',
  card: '.html',
  focus: '.focus',
  web: '.url',
};

export const DEFAULT_NAME: Partial<Record<EntryKind, string>> = {
  folder: 'Ordner',
  chat: 'Chat',
  note: 'Notiz',
  canvas: 'Canvas',
  card: 'Karte',
  focus: 'Fokus',
  web: 'Webseite',
};

const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

export function newChat(settings: Settings, over: Partial<ChatFile> = {}): ChatFile {
  const now = Date.now();
  const chat: ChatFile = {
    version: 1,
    id: nanoid(12),
    provider: settings.defaultProvider,
    permission: settings.defaultPermission,
    messages: [],
    createdAt: now,
    updatedAt: now,
    ...over,
  };
  if (settings.defaultModel && !('model' in over)) chat.model = settings.defaultModel;
  return chat;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function cardSkeleton(title: string): string {
  return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: dark light; font-family: system-ui, sans-serif; }
    body { margin: 0; padding: 16px; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p>Diese Karte ist noch leer.</p>
</body>
</html>
`;
}

/** Initial file content for a newly created entry of `kind`. */
export function defaultContent(kind: EntryKind, name: string, settings: Settings): string {
  switch (kind) {
    case 'chat':
      return json(newChat(settings));
    case 'canvas':
      return json({ nodes: [], edges: [] } satisfies CanvasFile);
    case 'note':
      return '';
    case 'card':
      return cardSkeleton(name);
    case 'focus':
      return json({ version: 1, items: [], layout: 'tiles' } satisfies FocusFile);
    case 'web':
      return json({ url: '', title: name } satisfies WebFile);
    default:
      return '';
  }
}
