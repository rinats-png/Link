import { ArrowLeft, ArrowRight, ChevronRight } from 'lucide-react';
import { activeTab, useTabs, type Pane, type PaneId } from '../store/tabs';
import { useVault } from '../store/vault';
import { displayName } from '../lib/paths';
import { revealInSidebar } from './shell';

/** Slim line under the tab bar: where the open file lives (clickable), plus back/forward through the history. */
export function PathBar({ paneId, pane }: { paneId: PaneId; pane: Pane }) {
  const tab = activeTab(pane);
  const vaultName = useVault((s) => s.info?.name);
  const entryName = useVault((s) => (tab ? s.index[tab.path]?.name : undefined));
  const nav = useTabs((s) => s.nav);
  const { back, forward } = useTabs.getState();

  const crumbs: { label: string; path: string }[] = [];
  if (tab) {
    const parts = tab.path.split('/');
    parts.slice(0, -1).forEach((_, i) => crumbs.push({ label: parts[i]!, path: parts.slice(0, i + 1).join('/') }));
    crumbs.push({ label: entryName ?? displayName(tab.path), path: tab.path });
  }

  if (!tab && nav.list.length < 2) return null;

  return (
    <nav className="pathbar" aria-label="Pfad">
      {paneId === 'main' && (
        <span className="pathbar-nav">
          <button className="icon-btn sm" aria-label="Zurück" title="Zurück" disabled={nav.index <= 0} onClick={back}>
            <ArrowLeft size={14} />
          </button>
          <button className="icon-btn sm" aria-label="Vor" title="Vor" disabled={nav.index >= nav.list.length - 1} onClick={forward}>
            <ArrowRight size={14} />
          </button>
        </span>
      )}
      <ol className="pathbar-crumbs">
        {tab && vaultName && (
          <li>
            <button className="crumb" onClick={() => revealInSidebar(tab.path)}>
              {vaultName}
            </button>
          </li>
        )}
        {crumbs.map((c, i) => (
          <li key={c.path}>
            <ChevronRight size={11} aria-hidden className="crumb-sep" />
            <button className={`crumb${i === crumbs.length - 1 ? ' is-last' : ''}`} onClick={() => revealInSidebar(c.path)}>
              {c.label}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
