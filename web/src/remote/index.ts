import { registerCommand } from '../lib/commands';
import { openSettings } from '../app/shell';

/** Registers what the remote-access module adds to the command palette. */
export function registerRemoteCommands(): void {
  registerCommand({
    id: 'remote.settings',
    title: 'Fernzugriff …',
    group: 'Ansicht',
    keywords: 'handy smartphone koppeln qr code netz',
    run: () => void openSettings('remote'),
  });
}
