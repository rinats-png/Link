import { create } from 'zustand';
import { api } from '../../lib/api';
import { basename, dirname, joinPath } from '../../lib/paths';
import { toast } from '../../ui/overlays';
import { isImagePath } from './util';

/** A file waiting above the composer. `path` is a vault path once the upload finished (or right away for sidebar drops). */
export interface Att {
  id: string;
  name: string;
  path?: string;
  image: boolean;
  uploading?: boolean;
}

interface AttState {
  byChat: Record<string, Att[]>;
  attachFiles(chat: string, files: File[]): void;
  attachVault(chat: string, paths: string[]): void;
  remove(chat: string, id: string): void;
  clear(chat: string): void;
}

let n = 0;
const nextId = () => `att${++n}`;
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

export const useAttachments = create<AttState>()((set) => {
  const edit = (chat: string, fn: (l: Att[]) => Att[]) => set((s) => ({ byChat: { ...s.byChat, [chat]: fn(s.byChat[chat] ?? []) } }));
  return {
    byChat: {},
    attachFiles(chat, files) {
      const folder = joinPath(dirname(chat), 'Anhänge');
      for (const f of files) {
        const ext = EXT[f.type] ?? 'bin';
        const name = f.name && /\.[^.]+$/.test(f.name) ? f.name : `Bild ${new Date().toLocaleTimeString('de-DE').replace(/:/g, '-')}.${ext}`;
        const att: Att = { id: nextId(), name, image: f.type.startsWith('image/'), uploading: true };
        edit(chat, (l) => [...l, att]);
        api
          .upload(folder, f, name)
          .then((entry) => edit(chat, (l) => l.map((a) => (a.id === att.id ? { ...a, path: entry.path, name: basename(entry.path), uploading: false } : a))))
          .catch((err: Error) => {
            edit(chat, (l) => l.filter((a) => a.id !== att.id));
            toast(`„${name}“ konnte nicht angehängt werden: ${err.message}`);
          });
      }
    },
    attachVault(chat, paths) {
      edit(chat, (l) => [
        ...l,
        ...paths.filter((p) => !l.some((a) => a.path === p)).map((p) => ({ id: nextId(), name: basename(p), path: p, image: isImagePath(p) })),
      ]);
    },
    remove: (chat, id) => edit(chat, (l) => l.filter((a) => a.id !== id)),
    clear: (chat) => edit(chat, () => []),
  };
});

