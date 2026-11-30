import { useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent } from 'react';
import { ChevronsDownUp, Plus, Search, X } from 'lucide-react';
import { useVault } from '../store/vault';
import { useTabs } from '../store/tabs';
import { onConnectionChange, isConnected } from '../lib/ws';
import { dirname } from '../lib/paths';
import { openMenu } from '../ui/overlays';
import { SidebarTree, useTreeSel } from './SidebarTree';
import { SidebarFoot } from './SidebarFoot';
import { newMenu } from './entryMenus';
import { filterTree, firstFile } from './treeUtils';
import { queryWords } from './fuzzy';
import { SIDEBAR_DEFAULT, collapseAll, useShell } from './shell';
import { useEscapeCancel } from '../ui/motion';
import { PRODUCT_NAME } from '../lib/product';
import { Logo } from './Logo';

/** Folder new entries go into: the selected folder, the folder of the selected file, else the root. */
function targetFolder(): string {
  const { sel, focus } = useTreeSel.getState();
  const path = sel[0] ?? focus;
  const entry = path ? useVault.getState().index[path] : undefined;
  if (!entry) return '';
  return entry.kind === 'folder' ? entry.path : dirname(entry.path);
}

export function Sidebar() {
  const info = useVault((s) => s.info);
  const online = useSyncExternalStore((cb) => onConnectionChange(cb), isConnected);
  const [query, setQuery] = useState('');

  const openFirstMatch = () => {
    const tree = useVault.getState().tree;
    const words = queryWords(query);
    if (!tree || !words.length) return;
    const hit = firstFile(filterTree(tree, words) ?? tree);
    if (hit) useTabs.getState().open(hit.path);
  };

  return (
    <aside className="sidebar" aria-label="Vault">
      <header className="sidebar-head">
        <Logo size={16} />
        <span className="sidebar-title" title={info?.root}>
          {info?.name ?? PRODUCT_NAME}
        </span>
        {!online && <span className="sidebar-offline" title="Keine Verbindung zum Server" />}
        <div className="sidebar-actions">
          <button className="icon-btn" title="Alle zuklappen" aria-label="Alle zuklappen" onClick={collapseAll}>
            <ChevronsDownUp size={15} />
          </button>
          <button
            className="icon-btn"
            title="Neu"
            aria-label="Neu"
            aria-haspopup="menu"
            onClick={(e: MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget.getBoundingClientRect(), newMenu(targetFolder()))}
          >
            <Plus size={16} />
          </button>
        </div>
      </header>

      <label className="sidebar-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          placeholder="Filtern"
          aria-label="Vault filtern"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('');
            else if (e.key === 'Enter') {
              e.preventDefault();
              openFirstMatch();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const first = document.querySelector<HTMLElement>('.sidebar-tree [role="treeitem"]');
              first?.focus();
            }
          }}
        />
        {query && (
          <button className="icon-btn sm" aria-label="Filter leeren" title="Filter leeren" onClick={() => setQuery('')}>
            <X size={13} />
          </button>
        )}
      </label>

      <SidebarTree query={query} />
      <SidebarFoot />
      <SidebarResizer />
    </aside>
  );
}

/** Drag the right edge to resize; double click resets. */
function SidebarResizer() {
  const setWidth = useShell((s) => s.setSidebarWidth);
  const startX = useRef(0);
  const startW = useRef(0);
  const [active, setActive] = useState(false);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    startX.current = e.clientX;
    startW.current = useShell.getState().sidebarWidth;
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(true);
  };
  useEscapeCancel(active, () => {
    setWidth(startW.current);
    setActive(false);
  });
  return (
    <div
      className={`sidebar-resizer${active ? ' is-active' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Breite der Seitenleiste"
      onPointerDown={onDown}
      onPointerMove={(e) => active && setWidth(startW.current + e.clientX - startX.current)}
      onPointerUp={() => setActive(false)}
      onPointerCancel={() => setActive(false)}
      onDoubleClick={() => setWidth(SIDEBAR_DEFAULT)}
    />
  );
}
