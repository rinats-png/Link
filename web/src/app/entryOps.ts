import type { EntryKind, ProjectLink } from '@shared/types';
import { api } from '../lib/api';
import { basename, dirname, displayName, isSameOrBelow } from '../lib/paths';
import { useVault } from '../store/vault';
import { useTabs, activeTab } from '../store/tabs';
import { useChats } from '../store/chats';
import { useSettings } from '../store/settings';
import { request } from '../views/actions';
import { promptDialog, toast } from '../ui/overlays';
import { openLinkDialog, requestRename, revealInSidebar } from './shell';

/** Everything the shell does to vault entries — shared by sidebar, tabs, palette and commands. */

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const NEW_LABEL: Partial<Record<EntryKind, { menu: string; short: string }>> = {
  chat: { menu: 'Neuer Chat', short: 'Chat' },
  note: { menu: 'Neue Notiz', short: 'Notiz' },
  canvas: { menu: 'Neue Canvas', short: 'Canvas' },
  card: { menu: 'Neue Karte', short: 'Karte' },
  folder: { menu: 'Neuer Ordner', short: 'Ordner' },
  web: { menu: 'Neue Web-Seite', short: 'Web-Seite' },
  focus: { menu: 'Neuer Fokus', short: 'Fokus' },
};

/** Folder for things made "here": the active tab's folder, else the vault root. */
export function activeFolder(): string {
  const s = useTabs.getState();
  const tab = activeTab(s.focused === 'split' && s.split ? s.split : s.main);
  return tab ? dirname(tab.path) : '';
}

/** Creates an entry; files open in a tab, folders go straight into rename mode. */
export async function createEntry(folder: string, kind: EntryKind): Promise<string | null> {
  try {
    const entry = await useVault.getState().create(folder, kind);
    revealInSidebar(entry.path);
    if (kind === 'folder') requestRename(entry.path);
    else useTabs.getState().open(entry.path);
    return entry.path;
  } catch (err) {
    toast(`Anlegen fehlgeschlagen: ${errMsg(err)}`);
    return null;
  }
}

/** Asks for a name, makes the folder at the vault top and offers to link a working folder. */
export async function newProject(): Promise<void> {
  const name = await promptDialog({ title: 'Neues Projekt', text: 'Gib dem Projekt einen Namen. Danach wählst du den Ordner auf deinem Rechner (den Arbeitsordner), in dem seine Agenten arbeiten.', placeholder: 'Name des Projekts', confirmLabel: 'Weiter' });
  if (!name) return;
  try {
    const entry = await useVault.getState().create('', 'folder', name);
    revealInSidebar(entry.path);
    openLinkDialog(entry.path);
  } catch (err) {
    toast(`Anlegen fehlgeschlagen: ${errMsg(err)}`);
  }
}

/** Names that cannot be used for a file or folder. */
const INVALID_CHAR = /[\\/:*?"<>|\u0000-\u001f]/;
export const stripInvalid = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '');

export function validName(name: string): boolean {
  const n = name.trim();
  return n !== '' && !INVALID_CHAR.test(n) && !n.startsWith('.');
}

/** Renames and reports. Resolves to the new path, or null if nothing changed or it failed. */
export async function renameEntry(path: string, name: string): Promise<string | null> {
  const clean = name.trim();
  const entry = useVault.getState().index[path];
  if (!entry || clean === entry.name) return null;
  if (!validName(clean)) {
    toast('Dieser Name ist nicht möglich.');
    return null;
  }
  try {
    return await useVault.getState().rename(path, clean);
  } catch (err) {
    toast(/409|existiert/i.test(errMsg(err)) ? `„${clean}“ gibt es hier schon.` : `Umbenennen fehlgeschlagen: ${errMsg(err)}`);
    return null;
  }
}

/** First chat that is working or waiting at or below `path`. */
function busyChatBelow(path: string): string | null {
  const { activity, byPath } = useChats.getState();
  const hit = activity.find((a) => (a.status === 'working' || a.status === 'waiting') && isSameOrBelow(a.path, path));
  if (hit) return hit.name || displayName(hit.path);
  for (const [p, c] of Object.entries(byPath)) if (c.status === 'working' && isSameOrBelow(p, path)) return displayName(p);
  return null;
}

/** Deletes without asking: into the trash, with an undo hint. */
export async function deleteEntries(paths: string[]): Promise<boolean> {
  const { index, remove, restore } = useVault.getState();
  const top = paths.filter((p) => index[p] && !paths.some((q) => q !== p && isSameOrBelow(p, q)));
  if (!top.length) return false;
  for (const p of top) {
    const busy = busyChatBelow(p);
    if (busy) {
      toast(`„${busy}“ arbeitet gerade. Stoppe den Chat, bevor du ihn löschst.`);
      return false;
    }
  }
  const label = top.length === 1 ? `„${index[top[0]!]!.name}“` : `${top.length} Einträge`;
  const ids: string[] = [];
  try {
    for (const p of top) ids.push(await remove(p));
  } catch (err) {
    toast(`Löschen fehlgeschlagen: ${errMsg(err)}`);
  }
  if (!ids.length) return false;
  toast(`${label} gelöscht`, {
    action: {
      label: 'Rückgängig',
      onSelect: () => {
        void Promise.all([...ids].reverse().map((id) => restore(id))).then(
          (paths) => paths[0] && revealInSidebar(paths[0]),
          (err) => toast(`Wiederherstellen fehlgeschlagen: ${errMsg(err)}`),
        );
      },
    },
  });
  return true;
}

/** Moves entries into a folder and offers undo. */
export async function moveEntries(paths: string[], folder: string): Promise<void> {
  const { index, moveMany, move } = useVault.getState();
  const names = paths.map((p) => index[p]?.name).filter(Boolean) as string[];
  const { moved, failed } = await moveMany(paths, folder);
  if (failed.length) {
    const f = failed[0]!;
    toast(/409|existiert/i.test(f.error) ? `„${displayName(f.path)}“ gibt es in diesem Ordner schon.` : `Verschieben fehlgeschlagen: ${f.error}`);
  }
  if (!moved.length) return;
  const where = folder ? `„${basename(folder)}“` : 'die Wurzel';
  toast(moved.length === 1 ? `„${names[0] ?? displayName(moved[0]!.to)}“ nach ${where} verschoben` : `${moved.length} Einträge nach ${where} verschoben`, {
    action: {
      label: 'Rückgängig',
      onSelect: () => {
        void (async () => {
          for (const m of [...moved].reverse()) await move(m.to, m.from).catch((err) => toast(`Zurückschieben fehlgeschlagen: ${errMsg(err)}`));
        })();
      },
    },
  });
  if (folder) revealInSidebar(moved[0]!.to);
}

/** Puts `paths` in the position given by `names` (the folder's full child-name order). */
export async function reorderFolder(folder: string, names: string[], previous: string[]): Promise<void> {
  try {
    await useVault.getState().setOrder(folder, names);
    toast('Reihenfolge geändert', {
      action: { label: 'Rückgängig', onSelect: () => void useVault.getState().setOrder(folder, previous).catch(() => undefined) },
    });
  } catch (err) {
    toast(`Sortieren fehlgeschlagen: ${errMsg(err)}`);
  }
}

export async function sortFolder(folder: string): Promise<void> {
  const previous = useVault.getState().childNames(folder);
  try {
    await useVault.getState().setOrder(folder, []);
    toast('Nach Name sortiert', { action: { label: 'Rückgängig', onSelect: () => void useVault.getState().setOrder(folder, previous).catch(() => undefined) } });
  } catch (err) {
    toast(`Sortieren fehlgeschlagen: ${errMsg(err)}`);
  }
}

export async function duplicateEntry(path: string): Promise<void> {
  try {
    const copy = await useVault.getState().duplicate(path);
    revealInSidebar(copy);
    useTabs.getState().open(copy);
  } catch (err) {
    toast(`Duplizieren fehlgeschlagen: ${errMsg(err)}`);
  }
}

export async function copyPath(path: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(path);
    toast('Pfad kopiert');
  } catch {
    toast('Kopieren ist hier nicht möglich.');
  }
}

export function openInBrowserTab(path: string): void {
  window.open(`${location.pathname}?open=${encodeURIComponent(path)}`, '_blank', 'noopener');
}

export async function unlinkProject(folder: string, link?: ProjectLink): Promise<void> {
  try {
    await api.projects.remove(folder);
    await useVault.getState().refresh();
    toast('Verknüpfung gelöst', link ? { action: { label: 'Rückgängig', onSelect: () => void api.projects.set(link).then(() => useVault.getState().refresh()) } } : undefined);
  } catch (err) {
    toast(`Lösen fehlgeschlagen: ${errMsg(err)}`);
  }
}

/** Shows the working folder in the file viewer if one is installed, else tells where it is. */
export function showWorkdir(folder: string, workdir: string): void {
  if (request('open-project-file', { folder, path: '' })) return;
  void navigator.clipboard?.writeText(workdir).catch(() => undefined);
  toast(`Arbeitsordner: ${workdir}`);
}

export async function openInEditor(folder: string): Promise<void> {
  try {
    await api.project.open(folder, undefined, useSettings.getState().settings.editor || undefined);
  } catch (err) {
    toast(`Editor lässt sich nicht öffnen: ${errMsg(err)}`);
  }
}
