// TESTSEITE: montiert das Dock allein, damit es ohne die Shell geprüft werden kann (web/dock-test.html).
// Nicht Teil der App. Parameter: ?tab=<Vault-Pfad> öffnet diesen Eintrag als aktiven Tab, ?theme=light.
import { createRoot } from 'react-dom/client';
import '../styles/base.css';
import '../styles/ui.css';
import { listCommands, matchesShortcut } from '../lib/commands';
import { connect } from '../lib/ws';
import { useTabs } from '../store/tabs';
import { useVault } from '../store/vault';
import { Overlays } from '../ui/overlays';
import { request } from '../views/actions';
import { Dock, useDock } from './index';

const params = new URLSearchParams(location.search);
if (params.get('theme')) document.documentElement.dataset.theme = params.get('theme')!;
connect();
void useVault.getState().refresh();
if (params.get('tab')) useTabs.getState().open(params.get('tab')!);

(window as unknown as { __request: typeof request }).__request = request; // for the E2E test

window.addEventListener('keydown', (e) => {
  for (const c of listCommands())
    if (c.shortcut && matchesShortcut(e, c.shortcut)) {
      e.preventDefault();
      void c.run();
      return;
    }
});

function Page() {
  const open = useDock((s) => s.open);
  return (
    <div style={{ display: 'flex', height: '100%' }}>
      <main className="view-empty" style={{ flex: 1 }}>
        <strong>Testseite für das Dock</strong>
        <span>Aktiver Tab: {useTabs.getState().main.tabs.find((t) => t.id === useTabs.getState().main.activeId)?.path ?? 'keiner'}</span>
        {!open && (
          <button className="btn" onClick={() => useDock.getState().setOpen(true)}>
            Dock öffnen
          </button>
        )}
      </main>
      <Dock />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <>
    <Page />
    <Overlays />
  </>,
);
