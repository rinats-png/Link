import {
  ArrowDownAZ,
  ChevronsDownUp,
  Copy,
  ExternalLink,
  FolderOpen,
  FolderSymlink,
  Link2,
  Link2Off,
  PanelRight,
  Pencil,
  Plus,
  SquareArrowOutUpRight,
  SquareTerminal,
  Trash2,
} from 'lucide-react';
import type { EntryKind, VaultEntry } from '@shared/types';
import type { MenuItem } from '../ui/overlays';
import { getEntryActions } from '../views/actions';
import { useTabs } from '../store/tabs';
import { KindIcon } from './KindIcon';
import {
  NEW_LABEL,
  copyPath,
  createEntry,
  deleteEntries,
  duplicateEntry,
  newProject,
  openInBrowserTab,
  openInEditor,
  showWorkdir,
  sortFolder,
  unlinkProject,
} from './entryOps';
import { collapseAll, openLinkDialog, requestRename } from './shell';

const SUB_KINDS: EntryKind[] = ['chat', 'note', 'canvas', 'card', 'folder', 'web'];
const DUPLICABLE: EntryKind[] = ['note', 'card', 'canvas'];

/** "Neu ▸" entries for a folder (short labels, they sit under a "Neu" heading). */
export function newSubmenu(folder: string): MenuItem[] {
  return SUB_KINDS.map((kind) => ({
    label: NEW_LABEL[kind]!.short,
    icon: <KindIcon kind={kind} size={14} />,
    onSelect: () => void createEntry(folder, kind),
  }));
}

/** Menu of the sidebar "Neu" button and the tab bar "+" (full labels). */
export function newMenu(folder: string, kinds: EntryKind[] = SUB_KINDS, withProject = true): MenuItem[] {
  const items: MenuItem[] = kinds.map((kind) => ({
    label: NEW_LABEL[kind]!.menu,
    icon: <KindIcon kind={kind} size={14} />,
    onSelect: () => void createEntry(folder, kind),
  }));
  if (withProject) items.push('sep', { label: 'Neues Projekt …', icon: <FolderSymlink size={14} />, onSelect: () => void newProject() });
  return items;
}

/** Context menu of the empty area: the vault root. */
export function rootMenu(): MenuItem[] {
  return [
    { label: 'Neu', icon: <Plus size={14} />, submenu: newSubmenu('') },
    { label: 'Neues Projekt …', icon: <FolderSymlink size={14} />, onSelect: () => void newProject() },
    'sep',
    { label: 'A–Z sortieren', icon: <ArrowDownAZ size={14} />, onSelect: () => void sortFolder('') },
    { label: 'Alle zuklappen', icon: <ChevronsDownUp size={14} />, onSelect: collapseAll },
  ];
}

/** Context menu of one row (or of a multi-selection). */
export function entryMenu(entry: VaultEntry, selection: string[]): MenuItem[] {
  if (selection.length > 1 && selection.includes(entry.path)) {
    return [
      { kind: 'label', label: `${selection.length} Einträge` },
      { label: 'Pfade kopieren', icon: <Copy size={14} />, onSelect: () => void copyPath(selection.join('\n')) },
      'sep',
      { label: 'Löschen', icon: <Trash2 size={14} />, hint: 'Entf', danger: true, onSelect: () => void deleteEntries(selection) },
    ];
  }

  const path = entry.path;
  const remove: MenuItem = { label: 'Löschen', icon: <Trash2 size={14} />, hint: 'Entf', danger: true, onSelect: () => void deleteEntries([path]) };
  const rename: MenuItem = { label: 'Umbenennen', icon: <Pencil size={14} />, hint: 'F2', onSelect: () => requestRename(path) };

  if (entry.kind === 'folder') {
    const link = entry.project;
    const items: MenuItem[] = [
      { label: 'Neu', icon: <Plus size={14} />, submenu: newSubmenu(path) },
      'sep',
    ];
    if (link) {
      items.push(
        { label: 'Arbeitsordner zeigen', icon: <FolderOpen size={14} />, onSelect: () => showWorkdir(path, link.workdir) },
        { label: 'Im Editor öffnen', icon: <SquareTerminal size={14} />, onSelect: () => void openInEditor(path) },
        { label: 'Anderen Arbeitsordner verknüpfen …', icon: <Link2 size={14} />, onSelect: () => openLinkDialog(path) },
        { label: 'Verknüpfung lösen', icon: <Link2Off size={14} />, onSelect: () => void unlinkProject(path, link) },
      );
    } else {
      items.push({ label: 'Arbeitsordner verknüpfen …', icon: <Link2 size={14} />, onSelect: () => openLinkDialog(path) });
    }
    items.push('sep', rename, { label: 'A–Z sortieren', icon: <ArrowDownAZ size={14} />, onSelect: () => void sortFolder(path) });
    const extra = getEntryActions(path, 'sidebar', 'folder');
    if (extra.length) items.push('sep', ...extra);
    items.push('sep', remove);
    return items;
  }

  const items: MenuItem[] = [
    { label: 'Öffnen', icon: <FolderOpen size={14} />, onSelect: () => useTabs.getState().open(path) },
    { label: 'Rechts daneben öffnen', icon: <PanelRight size={14} />, onSelect: () => useTabs.getState().openSplit(path) },
    { label: 'In neuem Browser-Tab öffnen', icon: <SquareArrowOutUpRight size={14} />, onSelect: () => openInBrowserTab(path) },
    'sep',
    rename,
  ];
  if (DUPLICABLE.includes(entry.kind)) items.push({ label: 'Duplizieren', icon: <Copy size={14} />, onSelect: () => void duplicateEntry(path) });
  items.push({ label: 'Pfad kopieren', icon: <ExternalLink size={14} />, onSelect: () => void copyPath(path) });
  const extra = getEntryActions(path, 'sidebar', entry.kind);
  if (extra.length) items.push('sep', ...extra);
  items.push('sep', remove);
  return items;
}
