import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react';
import { ChevronRight, Plus, Search, X } from 'lucide-react';
import type { EntryKind, VaultEntry } from '@shared/types';
import { useVault } from '../store/vault';
import { useActivePath, useTabs } from '../store/tabs';
import { KIND_LABEL, dirname } from '../lib/paths';
import { onConnectionChange, isConnected } from '../lib/ws';
import { KindIcon } from './KindIcon';
import { NewMenu } from './NewMenu';

const EXPANDED_KEY = 'tessera.sidebar.expanded';

function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Keeps entries whose name matches or that contain a match. */
function filterTree(entry: VaultEntry, q: string): VaultEntry | null {
  const kids = (entry.children ?? []).map((c) => filterTree(c, q)).filter((c): c is VaultEntry => c !== null);
  if (entry.path !== '' && entry.name.toLowerCase().includes(q)) return entry;
  if (kids.length || entry.path === '') return { ...entry, children: kids };
  return null;
}

/** Visible rows in display order (for arrow-key navigation). */
function flatten(entry: VaultEntry, isOpen: (p: string) => boolean, out: VaultEntry[] = []): VaultEntry[] {
  for (const c of entry.children ?? []) {
    out.push(c);
    if (c.kind === 'folder' && isOpen(c.path)) flatten(c, isOpen, out);
  }
  return out;
}

export function Sidebar() {
  const tree = useVault((s) => s.tree);
  const info = useVault((s) => s.info);
  const loadError = useVault((s) => s.error);
  const activePath = useActivePath();
  const [expanded, setExpanded] = useState(loadExpanded);
  const [selected, setSelected] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const online = useSyncExternalStore((cb) => onConnectionChange(cb), isConnected);
  const treeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded]));
    } catch {}
  }, [expanded]);

  // Reveal the active file.
  useEffect(() => {
    if (!activePath) return;
    setSelected(activePath);
    const parents: string[] = [];
    for (let d = dirname(activePath); d; d = dirname(d)) parents.push(d);
    if (parents.some((p) => !expanded.has(p))) setExpanded((s) => new Set([...s, ...parents]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => (tree && q ? filterTree(tree, q) : tree), [tree, q]);
  const isOpen = (p: string) => q !== '' || expanded.has(p);
  const rows = useMemo(() => (shown ? flatten(shown, isOpen) : []), [shown, expanded, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (p: string, open?: boolean) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (open ?? !next.has(p)) next.add(p);
      else next.delete(p);
      return next;
    });

  const activate = (e: VaultEntry) => {
    setSelected(e.path);
    if (e.kind === 'folder') toggle(e.path);
    else useTabs.getState().open(e.path);
  };

  const targetFolder = (): string => {
    const sel = selected ? useVault.getState().index[selected] : undefined;
    if (!sel) return '';
    return sel.kind === 'folder' ? sel.path : dirname(sel.path);
  };

  const createNew = async (kind: EntryKind) => {
    setMenuOpen(false);
    const folder = targetFolder();
    const entry = await useVault.getState().create(folder, kind);
    if (folder) toggle(folder, true);
    setSelected(entry.path);
    if (kind === 'folder') setRenaming(entry.path);
    else useTabs.getState().open(entry.path);
  };

  const commitRename = async (entry: VaultEntry, value: string) => {
    setRenaming(null);
    const name = value.trim();
    if (!name || name === entry.name) return focusRow(entry.path);
    try {
      const to = await useVault.getState().rename(entry.path, name);
      if (entry.kind === 'folder' && expanded.has(entry.path)) toggle(to, true);
      focusRow(to);
    } catch (err) {
      window.alert(`Umbenennen fehlgeschlagen: ${(err as Error).message}`);
      focusRow(entry.path);
    }
  };

  const focusRow = (p: string) => {
    setSelected(p);
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(p)}"]`)?.focus());
  };

  const onRowKey = (e: KeyboardEvent, entry: VaultEntry) => {
    if (renaming) return;
    const i = rows.findIndex((r) => r.path === entry.path);
    switch (e.key) {
      case 'F2':
        e.preventDefault();
        setRenaming(entry.path);
        break;
      case 'Delete':
        e.preventDefault();
        void useVault
          .getState()
          .remove(entry.path)
          .then(() => {
            const next = rows[i + 1] ?? rows[i - 1];
            if (next) focusRow(next.path);
          });
        break;
      case 'Enter':
        e.preventDefault();
        activate(entry);
        break;
      case 'ArrowDown':
        e.preventDefault();
        if (rows[i + 1]) focusRow(rows[i + 1].path);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (rows[i - 1]) focusRow(rows[i - 1].path);
        break;
      case 'ArrowRight':
        if (entry.kind === 'folder') {
          e.preventDefault();
          toggle(entry.path, true);
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (entry.kind === 'folder' && isOpen(entry.path)) toggle(entry.path, false);
        else if (dirname(entry.path)) focusRow(dirname(entry.path));
        break;
    }
  };

  const renderEntry = (entry: VaultEntry, depth: number) => {
    const open = entry.kind === 'folder' && isOpen(entry.path);
    return (
      <li key={entry.path} role="none">
        <TreeRow
          entry={entry}
          depth={depth}
          open={open}
          active={entry.path === activePath}
          selected={entry.path === selected}
          renaming={entry.path === renaming}
          onClick={() => activate(entry)}
          onDoubleClick={() => setRenaming(entry.path)}
          onKeyDown={(e) => onRowKey(e, entry)}
          onRename={(v) => void commitRename(entry, v)}
          onCancelRename={() => {
            setRenaming(null);
            focusRow(entry.path);
          }}
        />
        {open && entry.children && entry.children.length > 0 && (
          <ul role="group">{entry.children.map((c) => renderEntry(c, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return (
    <aside className="sidebar" aria-label="Vault">
      <header className="sidebar-head">
        <span className="sidebar-title" title={info?.root}>
          {info?.name ?? 'Tessera'}
        </span>
        {!online && <span className="sidebar-offline" title="Keine Verbindung zum Server" />}
        <div className="sidebar-actions">
          <button
            className="icon-btn"
            title="Neu"
            aria-label="Neu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
          >
            <Plus size={16} />
          </button>
          {menuOpen && <NewMenu onPick={(k) => void createNew(k)} onClose={() => setMenuOpen(false)} />}
        </div>
      </header>

      <label className="sidebar-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          placeholder="Suchen"
          aria-label="Vault durchsuchen"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('');
            if (e.key === 'ArrowDown' && rows[0]) {
              e.preventDefault();
              focusRow(rows[0].path);
            }
          }}
        />
        {query && (
          <button className="icon-btn" aria-label="Suche leeren" onClick={() => setQuery('')}>
            <X size={13} />
          </button>
        )}
      </label>

      <div className="sidebar-tree" ref={treeRef}>
        {loadError && !tree && <div className="sidebar-note">Vault nicht erreichbar: {loadError}</div>}
        {shown && (
          <ul role="tree" aria-label="Dateien">
            {(shown.children ?? []).map((c) => renderEntry(c, 0))}
          </ul>
        )}
        {shown && q && rows.length === 0 && <div className="sidebar-note">Keine Treffer</div>}
      </div>
    </aside>
  );
}

interface RowProps {
  entry: VaultEntry;
  depth: number;
  open: boolean;
  active: boolean;
  selected: boolean;
  renaming: boolean;
  onClick(): void;
  onDoubleClick(): void;
  onKeyDown(e: KeyboardEvent): void;
  onRename(value: string): void;
  onCancelRename(): void;
}

function TreeRow({ entry, depth, open, active, selected, renaming, onClick, onDoubleClick, onKeyDown, onRename, onCancelRename }: RowProps) {
  const isFolder = entry.kind === 'folder';
  return (
    <div
      className={`tree-row${active ? ' is-active' : ''}${selected ? ' is-selected' : ''}`}
      role="treeitem"
      aria-selected={active}
      aria-expanded={isFolder ? open : undefined}
      tabIndex={selected ? 0 : -1}
      data-path={entry.path}
      style={{ paddingLeft: `calc(${depth} * 14px + var(--s2))` }}
      onClick={onClick}
      onDoubleClick={(e) => {
        e.preventDefault();
        onDoubleClick();
      }}
      onKeyDown={onKeyDown}
      title={entry.project ? `${entry.path} → ${entry.project.workdir}` : entry.path}
    >
      <span className={`tree-chevron${open ? ' open' : ''}`} aria-hidden>
        {isFolder && <ChevronRight size={13} />}
      </span>
      <KindIcon kind={entry.kind} open={open} project={!!entry.project} size={15} />
      {renaming ? (
        <RenameInput initial={entry.name} onCommit={onRename} onCancel={onCancelRename} />
      ) : (
        <span className="tree-name">{entry.name}</span>
      )}
      {!isFolder && !renaming && <span className="tree-kind">{KIND_LABEL[entry.kind]}</span>}
    </div>
  );
}

function RenameInput({ initial, onCommit, onCancel }: { initial: string; onCommit(v: string): void; onCancel(): void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      className="tree-rename"
      defaultValue={initial}
      aria-label="Neuer Name"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          done.current = true;
          onCommit(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          done.current = true;
          onCancel();
        }
      }}
      onBlur={(e) => {
        if (!done.current) onCommit(e.currentTarget.value);
      }}
    />
  );
}
