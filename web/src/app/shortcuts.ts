import { formatShortcut, listCommands, matchesShortcut, registerCommand, runCommand } from '../lib/commands';
import { useTabs } from '../store/tabs';
import { toggleTheme } from '../store/settings';
import { activeFolder, createEntry, newProject } from './entryOps';
import { closePalette, collapseAll, openPalette, openSettings, useShell } from './shell';

/** Shortcut text for the UI: arrows as arrows, "Strg+Alt+←". */
export function prettyShortcut(shortcut: string): string {
  return formatShortcut(shortcut).replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓');
}

/** Second bindings for commands (the browser may swallow the first one, e.g. Ctrl+Tab and Ctrl+W). */
const ALTERNATIVES: Record<string, string[]> = {
  'shell.tab.next': ['Alt+ArrowRight'],
  'shell.tab.prev': ['Alt+ArrowLeft'],
  'shell.tab.close': ['Alt+W'],
};

function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return !['checkbox', 'radio', 'button', 'range'].includes((el as HTMLInputElement).type);
  return !!el.closest('.cm-editor, [contenteditable="true"]');
}

/** One listener for every shortcut in the command registry. */
function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;
  const editable = isEditable(e.target);
  for (const c of listCommands()) {
    const bindings = [c.shortcut, ...(ALTERNATIVES[c.id] ?? [])].filter(Boolean) as string[];
    for (const shortcut of bindings) {
      // Typing in a field: only shortcuts with the Mod key apply.
      if (editable && !shortcut.includes('Mod+')) continue;
      if (!matchesShortcut(e, shortcut)) continue;
      e.preventDefault();
      e.stopPropagation();
      void c.run();
      return;
    }
  }
}

let installed = false;
export function installShortcuts(): void {
  if (installed) return;
  installed = true;
  // Capture phase: views may stop propagation of key events inside their own area.
  window.addEventListener('keydown', onKeyDown, true);
}

const hasTab = () => {
  const s = useTabs.getState();
  return !!(s.main.activeId || s.split?.activeId);
};
const hasTabs = () => {
  const s = useTabs.getState();
  return s.main.tabs.length + (s.split?.tabs.length ?? 0) > 1;
};

/** Registers the commands the shell owns. */
export function registerShellCommands(): void {
  const cmd = registerCommand;

  cmd({ id: 'shell.palette', title: 'Suchen und Befehle', group: 'Ansicht', shortcut: 'Mod+K', keywords: 'palette datei öffnen', run: () => void (useShell.getState().palette ? closePalette() : openPalette()) });

  cmd({ id: 'shell.new.chat', title: 'Neuer Chat', group: 'Neu', keywords: 'agent ki', run: () => void createEntry(activeFolder(), 'chat') });
  cmd({ id: 'shell.new.note', title: 'Neue Notiz', group: 'Neu', run: () => void createEntry(activeFolder(), 'note') });
  cmd({ id: 'shell.new.canvas', title: 'Neue Canvas', group: 'Neu', run: () => void createEntry(activeFolder(), 'canvas') });
  cmd({ id: 'shell.new.focus', title: 'Neuer Fokus', group: 'Neu', run: () => void createEntry(activeFolder(), 'focus') });
  cmd({ id: 'shell.new.card', title: 'Neue Karte', group: 'Neu', run: () => void createEntry(activeFolder(), 'card') });
  cmd({ id: 'shell.new.web', title: 'Neue Web-Seite', group: 'Neu', run: () => void createEntry(activeFolder(), 'web') });
  cmd({ id: 'shell.new.folder', title: 'Neuer Ordner', group: 'Neu', run: () => void createEntry(activeFolder(), 'folder') });
  cmd({ id: 'shell.new.project', title: 'Neues Projekt', group: 'Neu', keywords: 'arbeitsordner verknüpfen', run: () => void newProject() });

  cmd({ id: 'shell.sidebar', title: 'Seitenleiste ein- oder ausblenden', group: 'Ansicht', shortcut: 'Mod+B', run: () => useShell.getState().toggleSidebar() });
  cmd({ id: 'shell.collapse', title: 'Alle Ordner zuklappen', group: 'Ansicht', run: () => {
      useShell.getState().setSidebar(true);
      collapseAll();
    },
  });
  cmd({
    id: 'shell.split',
    title: 'Geteilte Ansicht ein- oder ausschalten',
    group: 'Ansicht',
    shortcut: 'Mod+\\',
    run: () => {
      const { split, openSplit, closeSplit } = useTabs.getState();
      if (split) closeSplit();
      else openSplit();
    },
  });
  cmd({ id: 'shell.theme', title: 'Hell oder Dunkel wechseln', group: 'Ansicht', keywords: 'thema modus', run: toggleTheme });

  cmd({ id: 'shell.tab.close', title: 'Tab schließen', group: 'Tabs', shortcut: 'Mod+W', when: hasTab, run: () => useTabs.getState().closeActive() });
  cmd({ id: 'shell.tab.next', title: 'Nächster Tab', group: 'Tabs', shortcut: 'Mod+Tab', when: hasTabs, run: () => useTabs.getState().cycle(1) });
  cmd({ id: 'shell.tab.prev', title: 'Vorheriger Tab', group: 'Tabs', shortcut: 'Mod+Shift+Tab', when: hasTabs, run: () => useTabs.getState().cycle(-1) });
  cmd({ id: 'shell.back', title: 'Zurück', group: 'Tabs', shortcut: 'Mod+Alt+ArrowLeft', keywords: 'verlauf', when: () => useTabs.getState().nav.index > 0, run: () => useTabs.getState().back() });
  cmd({
    id: 'shell.forward',
    title: 'Vor',
    group: 'Tabs',
    shortcut: 'Mod+Alt+ArrowRight',
    keywords: 'verlauf',
    when: () => {
      const { nav } = useTabs.getState();
      return nav.index < nav.list.length - 1;
    },
    run: () => useTabs.getState().forward(),
  });

  cmd({ id: 'shell.settings', title: 'Einstellungen', group: 'Tessera', shortcut: 'Mod+,', run: () => void openSettings() });
  cmd({ id: 'shell.trash', title: 'Papierkorb zeigen', group: 'Tessera', keywords: 'wiederherstellen gelöscht', run: () => void openPalette('trash') });
  cmd({ id: 'shell.shortcuts', title: 'Tastenkürzel zeigen', group: 'Tessera', keywords: 'hilfe', run: () => void openPalette('shortcuts') });
}

export { runCommand };
