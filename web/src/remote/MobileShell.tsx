import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronLeft, MoreHorizontal } from 'lucide-react';
import { EntryView } from '../views/registry';
import { getEntryActions } from '../views/actions';
import { activeTab, useTabs } from '../store/tabs';
import { useChats } from '../store/chats';
import { useVault } from '../store/vault';
import { isConnected, onConnectionChange } from '../lib/ws';
import { displayName, kindOfPath } from '../lib/paths';
import { openMenu } from '../ui/overlays';
import { KindIcon } from '../app/KindIcon';
import { MobileHome } from './MobileHome';
import './mobile.css';

/** "No connection" shows only after a moment, so a page load or a short hiccup does not flash it. */
function useOffline(delay = 1500): boolean {
  const online = useSyncExternalStore((cb) => onConnectionChange(cb), isConnected);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (online) {
      setOffline(false);
      return;
    }
    const id = setTimeout(() => setOffline(true), delay);
    return () => clearTimeout(id);
  }, [online, delay]);
  return offline;
}

/** Phone layout: the home list, or one open file filling the screen with a slim back bar. */
export function MobileShell() {
  const offline = useOffline();
  const pane = useTabs((s) => (s.focused === 'split' && s.split ? s.split : s.main));
  const tab = activeTab(pane);

  // The phone's back button/gesture closes the open file instead of leaving Tessera.
  const pushed = useRef(false);
  useEffect(() => {
    if (tab && !pushed.current) {
      history.pushState({ tessera: 'open' }, '');
      pushed.current = true;
    }
    if (!tab) pushed.current = false;
  }, [tab]);
  useEffect(() => {
    const onPop = () => {
      pushed.current = false;
      const s = useTabs.getState();
      const p = s.focused === 'split' && s.split ? s.split : s.main;
      if (p.activeId) s.close(p.activeId);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return (
    <div className="m-app">
      {offline && (
        <div className="m-offline" role="status">
          <span className="dot" data-status="error" aria-hidden />
          Keine Verbindung zum Rechner · versucht es erneut
        </div>
      )}
      {tab ? <OpenFile key={tab.id} id={tab.id} path={tab.path} pushed={pushed} /> : <MobileHome />}
    </div>
  );
}

function OpenFile({ id, path, pushed }: { id: string; path: string; pushed: React.RefObject<boolean> }) {
  const kind = kindOfPath(path);
  const status = useChats((s) => (kind === 'chat' ? s.byPath[path]?.status : undefined));
  const name = useVault((s) => s.index[path]?.name) ?? displayName(path);

  const back = () => {
    if (pushed.current && history.state?.tessera === 'open') history.back();
    else useTabs.getState().close(id);
  };

  return (
    <>
      <header className="m-bar">
        <button className="m-icon" aria-label="Zurück" onClick={back}>
          <ChevronLeft size={22} strokeWidth={1.75} />
        </button>
        <span className="m-bar-title">
          {kind === 'chat' ? <span className="dot" data-status={status ?? 'idle'} /> : <KindIcon kind={kind} size={15} />}
          <span className="m-bar-name">{name}</span>
        </span>
        <button
          className="m-icon"
          aria-label="Mehr"
          aria-haspopup="menu"
          onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), getEntryActions(path, 'tab'))}
        >
          <MoreHorizontal size={20} strokeWidth={1.75} />
        </button>
      </header>
      <div className="m-view">
        <EntryView path={path} mode="tab" active />
      </div>
    </>
  );
}
