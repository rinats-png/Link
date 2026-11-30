import { useTabs, activeTab, type Pane, type PaneId } from '../store/tabs';
import { EntryView } from '../views/registry';
import { TabBar } from './TabBar';

/** Main pane plus optional split column; each pane = tab bar + active view. */
export function Workspace() {
  const main = useTabs((s) => s.main);
  const split = useTabs((s) => s.split);
  return (
    <main className={`workspace${split ? ' is-split' : ''}`}>
      <PaneView id="main" pane={main} />
      {split && <PaneView id="split" pane={split} />}
    </main>
  );
}

function PaneView({ id, pane }: { id: PaneId; pane: Pane }) {
  const focused = useTabs((s) => s.focused === id);
  const tab = activeTab(pane);
  return (
    <section className="pane" data-pane={id} onPointerDownCapture={() => useTabs.getState().setFocused(id)}>
      <TabBar paneId={id} pane={pane} />
      <div className="pane-body">
        {tab ? (
          <EntryView key={tab.path} path={tab.path} mode="tab" active={focused} />
        ) : (
          <div className="view-empty">
            <strong>Nichts geöffnet</strong>
            Wähle links eine Datei oder lege mit + etwas Neues an.
          </div>
        )}
      </div>
    </section>
  );
}
