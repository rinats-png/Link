import { memo, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Columns2, PanelLeftOpen, PanelRight, Plus, X } from 'lucide-react';
import { useDock } from '../dock';
import type { EntryKind } from '@shared/types';
import { useTabs, type Pane, type PaneId, type Tab } from '../store/tabs';
import { useVault } from '../store/vault';
import { useChats } from '../store/chats';
import { basename, dirname, displayName, kindOfPath } from '../lib/paths';
import { getEntryActions } from '../views/actions';
import { openMenu, type MenuItem } from '../ui/overlays';
import { KindIcon } from './KindIcon';
import { InlineRename } from './InlineRename';
import { activeFolder, renameEntry } from './entryOps';
import { newMenu } from './entryMenus';
import { revealInSidebar, useShell } from './shell';
import { PATHS_TYPE, PATH_TYPE } from './SidebarTree';

export const TAB_TYPE = 'application/x-tessera-tab';

type TabStatus = 'working' | 'waiting' | null;

/** Chats show their own status; canvases and focus views show the strongest status of the chats on them. */
function useTabStatus(path: string, kind: EntryKind): TabStatus {
  const activity = useChats((s) => s.activity);
  const content = useVault((s) => (kind === 'canvas' || kind === 'focus' ? s.files[path]?.content : undefined));
  return useMemo(() => {
    const state = new Map(activity.map((a) => [a.path, a.status]));
    let paths: string[] = [];
    if (kind === 'chat') paths = [path];
    else if (content) {
      try {
        const data = JSON.parse(content) as { nodes?: { type?: string; file?: string }[]; items?: string[] };
        paths = kind === 'canvas' ? (data.nodes ?? []).flatMap((n) => (n.type === 'file' && n.file ? [n.file] : [])) : (data.items ?? []);
      } catch {
        paths = [];
      }
    }
    let result: TabStatus = null;
    for (const p of paths) {
      const s = state.get(p);
      if (s === 'waiting') return 'waiting';
      if (s === 'working') result = 'working';
    }
    return result;
  }, [activity, content, kind, path]);
}

interface TabItemProps {
  tab: Tab;
  paneId: PaneId;
  pane: Pane;
  index: number;
  showDir: boolean;
  renaming: boolean;
  dropBefore: boolean;
  setDropAt(i: number | null): void;
  onDropAt(e: DragEvent, i: number): void;
  setRenaming(id: string | null): void;
}

const TabItem = memo(function TabItem({ tab, paneId, pane, index, showDir, renaming, dropBefore, setDropAt, onDropAt, setRenaming }: TabItemProps) {
  const entry = useVault((s) => s.index[tab.path]);
  const missing = useVault((s) => s.tree !== null && !s.index[tab.path]);
  const kind = entry?.kind ?? kindOfPath(tab.path);
  const status = useTabStatus(tab.path, kind);
  const { activate, close } = useTabs.getState();
  const isActive = tab.id === pane.activeId;
  const ref = useRef<HTMLDivElement>(null);
  // With many tabs the bar scrolls: the active one is always brought into view (instantly; tabs switch by keyboard).
  useEffect(() => {
    if (isActive) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [isActive]);
  const name = entry?.name ?? displayName(tab.path);

  const menu = (e: React.MouseEvent) => {
    const { closeOthers, closeRight, moveToOtherPane } = useTabs.getState();
    const items: MenuItem[] = [
      { label: 'Schließen', hint: 'Strg+W', onSelect: () => close(tab.id) },
      { label: 'Andere schließen', disabled: pane.tabs.length < 2, onSelect: () => closeOthers(tab.id) },
      { label: 'Rechts davon schließen', disabled: index >= pane.tabs.length - 1, onSelect: () => closeRight(tab.id) },
      'sep',
      { label: paneId === 'main' ? 'Nach rechts verschieben' : 'Zurück nach links', onSelect: () => moveToOtherPane(tab.id) },
      { label: 'Im Baum zeigen', onSelect: () => revealInSidebar(tab.path) },
      { label: 'Umbenennen', disabled: !entry, onSelect: () => setRenaming(tab.id) },
    ];
    const extra = getEntryActions(tab.path, 'tab', kind);
    if (extra.length) items.push('sep', ...extra);
    openMenu(e, items, e);
  };

  return (
    <div
      ref={ref}
      className={`tab${isActive ? ' is-active' : ''}${missing ? ' is-missing' : ''}${dropBefore ? ' drop-before' : ''}`}
      role="tab"
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      title={tab.path}
      data-tab-path={tab.path}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData(TAB_TYPE, tab.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(TAB_TYPE) || e.dataTransfer.types.includes(PATH_TYPE)) {
          e.preventDefault();
          e.stopPropagation();
          setDropAt(index);
        }
      }}
      onDrop={(e) => {
        e.stopPropagation();
        onDropAt(e, index);
      }}
      onClick={() => activate(tab.id)}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          close(tab.id);
        }
      }}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onContextMenu={menu}
      onDoubleClick={() => entry && setRenaming(tab.id)}
      onKeyDown={(e) => {
        if (e.key === 'Delete') close(tab.id);
        if (e.key === 'F2' && entry) setRenaming(tab.id);
      }}
    >
      <KindIcon kind={kind} size={14} />
      {renaming ? (
        <InlineRename
          initial={name}
          className="tab-rename"
          onCommit={async (v) => {
            if (!v.trim() || v.trim() === name) {
              setRenaming(null);
              return true;
            }
            const to = await renameEntry(tab.path, v);
            if (to) setRenaming(null);
            return !!to;
          }}
          onCancel={() => setRenaming(null)}
        />
      ) : (
        <span className="tab-name">
          {name}
          {showDir && dirname(tab.path) && <span className="tab-dir">{basename(dirname(tab.path))}</span>}
        </span>
      )}
      {status && <span className="dot" data-status={status} title={status === 'working' ? 'Arbeitet' : 'Wartet auf dich'} />}
      <button
        className="tab-close"
        aria-label="Tab schließen"
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          close(tab.id);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <X size={12} />
      </button>
    </div>
  );
});

/** Tabs of one pane. Click activates, middle click / × closes, drag reorders (also across panes). */
export function TabBar({ paneId, pane }: { paneId: PaneId; pane: Pane }) {
  const split = useTabs((s) => s.split);
  const focused = useTabs((s) => s.focused);
  const other = useTabs((s) => (paneId === 'main' ? s.split : s.main));
  const index = useVault((s) => s.index);
  const { moveTab, openSplit, closeSplit, open } = useTabs.getState();
  const sidebarOpen = useShell((s) => s.sidebarOpen);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  // Two tabs with the same name show their folder.
  const dupNames = useMemo(() => {
    const count = new Map<string, number>();
    for (const t of [...pane.tabs, ...(other?.tabs ?? [])]) {
      const n = index[t.path]?.name ?? displayName(t.path);
      count.set(n, (count.get(n) ?? 0) + 1);
    }
    return new Set([...count].filter(([, c]) => c > 1).map(([n]) => n));
  }, [pane.tabs, other, index]);

  const onDropAt = (e: DragEvent, at: number) => {
    setDropAt(null);
    const id = e.dataTransfer.getData(TAB_TYPE);
    if (id) {
      e.preventDefault();
      moveTab(id, at, paneId);
      return;
    }
    const many = e.dataTransfer.getData(PATHS_TYPE);
    const paths: string[] = many ? (JSON.parse(many) as string[]) : e.dataTransfer.getData(PATH_TYPE) ? [e.dataTransfer.getData(PATH_TYPE)] : [];
    const files = paths.filter((p) => index[p] && index[p]!.kind !== 'folder');
    if (files.length) {
      e.preventDefault();
      for (const p of files) open(p, paneId);
    }
  };

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(TAB_TYPE) || e.dataTransfer.types.includes(PATH_TYPE);

  return (
    <div
      className={`tabbar${focused === paneId ? ' is-focused' : ''}`}
      role="tablist"
      onDragOver={(e) => {
        if (accepts(e)) {
          e.preventDefault();
          setDropAt(pane.tabs.length);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDropAt(null)}
      onDrop={(e) => onDropAt(e, pane.tabs.length)}
    >
      {paneId === 'main' && !sidebarOpen && (
        <button className="icon-btn tabbar-sidebar" title="Seitenleiste einblenden" aria-label="Seitenleiste einblenden" onClick={() => useShell.getState().setSidebar(true)}>
          <PanelLeftOpen size={15} />
        </button>
      )}
      <div className="tabbar-tabs">
        {pane.tabs.map((tab, i) => (
          <TabItem
            key={tab.id}
            tab={tab}
            paneId={paneId}
            pane={pane}
            index={i}
            showDir={dupNames.has(index[tab.path]?.name ?? displayName(tab.path))}
            renaming={renaming === tab.id}
            dropBefore={dropAt === i}
            setDropAt={setDropAt}
            onDropAt={onDropAt}
            setRenaming={setRenaming}
          />
        ))}
        <button
          className={`icon-btn tabbar-new${dropAt === pane.tabs.length ? ' drop-before' : ''}`}
          title="Neu"
          aria-label="Neuer Tab"
          aria-haspopup="menu"
          onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), newMenu(activeFolder(), ['chat', 'note', 'canvas', 'focus'], false))}
        >
          <Plus size={15} />
        </button>
      </div>
      {paneId === 'main' && (
        <button
          className="icon-btn tabbar-split"
          title={split ? 'Geteilte Ansicht schließen' : 'Geteilte Ansicht'}
          aria-label={split ? 'Geteilte Ansicht schließen' : 'Geteilte Ansicht'}
          aria-pressed={!!split}
          onClick={() => (split ? closeSplit() : openSplit())}
        >
          <Columns2 size={15} />
        </button>
      )}
      {paneId === 'main' && <DockToggle />}
    </div>
  );
}

function DockToggle() {
  const open = useDock((d) => d.open);
  const label = open ? 'Dock schließen' : 'Dock: Dateien, Terminal, Betrachter';
  return (
    <button className="icon-btn tabbar-split" title={label} aria-label={label} aria-pressed={open} onClick={() => useDock.getState().toggle()}>
      <PanelRight size={15} />
    </button>
  );
}
