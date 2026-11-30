import { create } from 'zustand';

/**
 * Command registry: every action a user can trigger by keyboard or from the command palette.
 * Any module registers its commands at import time; the shell renders them in the palette (Ctrl/⌘+K)
 * and binds the shortcuts.
 *
 *   registerCommand({ id: 'canvas.new', title: 'Neue Canvas', group: 'Neu', shortcut: 'Mod+Shift+N', run })
 *
 * Shortcut syntax: "Mod+K", "Mod+Shift+F", "Escape", "F2" — Mod is Ctrl (Windows/Linux) or ⌘ (macOS).
 */
export interface Command {
  id: string;
  title: string;
  /** Section heading in the palette, e.g. "Neu", "Ansicht", "Canvas". */
  group?: string;
  shortcut?: string;
  /** Extra words the palette search should match. */
  keywords?: string;
  /** Return false to hide the command right now (e.g. no canvas open). */
  when?: () => boolean;
  run: () => void | Promise<void>;
}

interface CommandStore {
  commands: Record<string, Command>;
}

export const useCommands = create<CommandStore>(() => ({ commands: {} }));

/** Registers (or replaces) a command. Returns a function that removes it. */
export function registerCommand(command: Command): () => void {
  useCommands.setState((s) => ({ commands: { ...s.commands, [command.id]: command } }));
  return () =>
    useCommands.setState((s) => {
      const { [command.id]: _removed, ...rest } = s.commands;
      return { commands: rest };
    });
}

export function listCommands(): Command[] {
  return Object.values(useCommands.getState().commands).filter((c) => !c.when || c.when());
}

export function runCommand(id: string): void {
  const c = useCommands.getState().commands[id];
  if (c && (!c.when || c.when())) void c.run();
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** True when the keyboard event matches a shortcut string like "Mod+Shift+K". */
export function matchesShortcut(e: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.split('+');
  const key = parts[parts.length - 1]!.toLowerCase();
  const want = { mod: parts.includes('Mod'), shift: parts.includes('Shift'), alt: parts.includes('Alt') };
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod !== want.mod || e.shiftKey !== want.shift || e.altKey !== want.alt) return false;
  const pressed = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  return pressed === key || e.code.toLowerCase() === `key${key}`;
}

/** "Mod+Shift+K" → "⌘⇧K" on macOS, "Strg+Umschalt+K" elsewhere. */
export function formatShortcut(shortcut: string): string {
  return shortcut
    .split('+')
    .map((p) => {
      if (p === 'Mod') return isMac ? '⌘' : 'Strg';
      if (p === 'Shift') return isMac ? '⇧' : 'Umschalt';
      if (p === 'Alt') return isMac ? '⌥' : 'Alt';
      if (p === 'Escape') return 'Esc';
      return p.length === 1 ? p.toUpperCase() : p;
    })
    .join(isMac ? '' : '+');
}
