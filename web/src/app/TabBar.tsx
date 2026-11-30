import { useState, type DragEvent } from 'react';
import { Columns2, X } from 'lucide-react';
import { useTabs, type Pane, type PaneId } from '../store/tabs';
import { useVault } from '../store/vault';
import { displayName, kindOfPath } from '../lib/paths';
import { KindIcon } from './KindIcon';

const DRAG_TYPE = 'application/x-tessera-tab';

/** Tabs of one pane. Click activates, middle click / × closes, drag reorders (also across panes). */
export function TabBar({ paneId, pane }: { paneId: PaneId; pane: Pane }) {
  const index = useVault((s) => s.index);
  const split = useTabs((s) => s.split);
  const focused = useTabs((s) => s.focused);
  const { activate, close, moveTab, openSplit, closeSplit } = useTabs.getState();
  const [dropAt, setDropAt] = useState<number | null>(null);

  const onDrop = (e: DragEvent, at: number) => {
    const id = e.dataTransfer.getData(DRAG_TYPE);
    setDropAt(null);
    if (id) {
      e.preventDefault();
      moveTab(id, at, paneId);
    }
  };

  return (
    <div
      className={`tabbar${focused === paneId ? ' is-focused' : ''}`}
      role="tablist"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG_TYPE)) {
          e.preventDefault();
          setDropAt(pane.tabs.length);
        }
      }}
      onDragLeave={() => setDropAt(null)}
      onDrop={(e) => onDrop(e, pane.tabs.length)}
    >
      <div className="tabbar-tabs">
        {pane.tabs.map((tab, i) => {
          const entry = index[tab.path];
          const missing = useVault.getState().tree !== null && !entry;
          const isActive = tab.id === pane.activeId;
          return (
            <div
              key={tab.id}
              className={`tab${isActive ? ' is-active' : ''}${missing ? ' is-missing' : ''}${dropAt === i ? ' drop-before' : ''}`}
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              title={tab.path}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, tab.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(DRAG_TYPE)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropAt(i);
                }
              }}
              onDrop={(e) => {
                e.stopPropagation();
                onDrop(e, i);
              }}
              onClick={() => activate(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) close(tab.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Delete') close(tab.id);
              }}
            >
              <KindIcon kind={entry?.kind ?? kindOfPath(tab.path)} size={14} />
              <span className="tab-name">{entry?.name ?? displayName(tab.path)}</span>
              <button
                className="tab-close"
                aria-label="Tab schließen"
                onClick={(e) => {
                  e.stopPropagation();
                  close(tab.id);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>
      {paneId === 'main' && (
        <button
          className="icon-btn tabbar-split"
          title={split ? 'Geteilte Ansicht schließen' : 'Geteilte Ansicht'}
          aria-pressed={!!split}
          onClick={() => (split ? closeSplit() : openSplit())}
        >
          <Columns2 size={15} />
        </button>
      )}
    </div>
  );
}
