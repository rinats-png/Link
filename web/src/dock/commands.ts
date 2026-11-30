import { registerCommand } from '../lib/commands';
import { onRequest } from '../views/actions';
import { currentScope, projectOf } from './scope';
import { useDock } from './store';
import { useVault } from '../store/vault';

/** Command-palette entries and the cross-module request "open-project-file". Runs once, at import. */
export function registerDockCommands(): void {
  const dock = () => useDock.getState();
  registerCommand({
    id: 'dock.toggle',
    title: 'Dock ein- oder ausblenden',
    group: 'Dock',
    shortcut: 'Mod+J',
    keywords: 'seitenleiste terminal dateien betrachter rechts',
    run: () => dock().toggle(),
  });
  registerCommand({ id: 'dock.terminal', title: 'Terminal zeigen', group: 'Dock', keywords: 'konsole shell', run: () => dock().show('terminal') });
  registerCommand({ id: 'dock.files', title: 'Dateien zeigen', group: 'Dock', keywords: 'projektdateien git', run: () => dock().show('files') });
  registerCommand({
    id: 'dock.new-terminal',
    title: 'Neues Terminal',
    group: 'Dock',
    keywords: 'konsole shell',
    run: () => {
      const key = currentScope().key;
      const had = (dock().terms[key]?.length ?? 0) > 0;
      dock().show('terminal');
      if (had) dock().newTerm(key); // without one, the panel starts the first terminal itself
    },
  });
  registerCommand({ id: 'dock.open-file', title: 'Datei im Projekt öffnen …', group: 'Dock', keywords: 'suchen datei projekt', run: () => (dock().show('files'), dock().setPicker(true)) });

  onRequest('open-project-file', ({ folder, path, line }) => {
    // `folder` may be any vault folder below the project; the viewer keys files by the project folder.
    const link = projectOf(useVault.getState().index, folder);
    dock().openFile({ folder: link?.folder ?? folder, path }, line);
  });
}
