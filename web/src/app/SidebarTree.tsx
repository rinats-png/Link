import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { ChevronRight, Link2, MoreHorizontal } from 'lucide-react';
import { create } from 'zustand';
import type { VaultEntry } from '@shared/types';
import { useVault } from '../store/vault';
import { activeTab, useActivePath, useTabs } from '../store/tabs';
import { useChats } from '../store/chats';
import { KIND_LABEL, basename, dirname, isSameOrBelow } from '../lib/paths';
import { openMenu } from '../ui/overlays';
import { KindIcon } from './KindIcon';
import { InlineRename } from './InlineRename';
import { entryMenu, rootMenu } from './entryMenus';
import { deleteEntries, moveEntries, renameEntry, reorderFolder } from './entryOps';
import { filterTree, flatten, type Row } from './treeUtils';
import { queryWords } from './fuzzy';
import { useShell } from './shell';

const EXPANDED_KEY = 'tessera.sidebar.expanded';
export const PATH_TYPE = 'application/x-tessera-path';
export const PATHS_TYPE = 'application/x-tessera-paths';
/** Kinds whose type is worth saying next to the name. */
const SHOW_KIND = new Set(['canvas', 'focus', 'web']);

function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Selection and keyboard focus of the tree; the head's "Neu" button reads it to know where to create. */
export const useTreeSel = create<{ sel: string[]; anchor: string | null; focus: string | null }>(() => ({ sel: [], anchor: null, focus: null }));

type DropPos = 'before' | 'after' | 'inside';
interface DropTarget {
  path: string;
  pos: DropPos;
}

interface RowHandlers {
  click(entry: VaultEntry, e: MouseEvent): void;
  dblclick(entry: VaultEntry): void;
  context(entry: VaultEntry, e: MouseEvent): void;
  more(entry: VaultEntry, e: MouseEvent): void;
  dragStart(entry: VaultEntry, e: DragEvent): void;
  dragOver(entry: VaultEntry, open: boolean, e: DragEvent): void;
  drop(entry: VaultEntry, e: DragEvent): void;
  dragEnd(): void;
  commitRename(entry: VaultEntry, value: string): Promise<boolean>;
  cancelRename(entry: VaultEntry): void;
}

interface RowProps {
  entry: VaultEntry;
  depth: number;
  open: boolean;
  active: boolean;
  selected: boolean;
  focused: boolean;
  renaming: boolean;
  drop: DropPos | null;
  dragging: boolean;
  status: 'working' | 'waiting' | null;
  h: React.RefObject<RowHandlers>;
}

const TreeRow = memo(function TreeRow({ entry, depth, open, active, selected, focused, renaming, drop, dragging, status, h }: RowProps) {
  const isFolder = entry.kind === 'folder';
  const cls = ['tree-row', active && 'is-active', selected && 'is-selected', dragging && 'is-dragging', drop && `drop-${drop}`].filter(Boolean).join(' ');
  return (
    <div
      className={cls}
      role="treeitem"
      aria-label={entry.name}
      aria-level={depth + 1}
      aria-selected={selected || active}
      aria-expanded={isFolder ? open : undefined}
      tabIndex={focused ? 0 : -1}
      data-path={entry.path}
      data-kind={entry.kind}
      draggable={!renaming}
      style={{ paddingLeft: `calc(${depth} * 14px + var(--s2))`, ['--depth' as string]: depth }}
      title={entry.project ? entry.project.workdir : entry.path}
      onClick={(e) => h.current.click(entry, e)}
      onDoubleClick={(e) => {
        e.preventDefault();
        h.current.dblclick(entry);
      }}
      onContextMenu={(e) => h.current.context(entry, e)}
      onDragStart={(e) => h.current.dragStart(entry, e)}
      onDragOver={(e) => h.current.dragOver(entry, open, e)}
      onDrop={(e) => h.current.drop(entry, e)}
      onDragEnd={() => h.current.dragEnd()}
    >
      <span className={`tree-chevron${open ? ' open' : ''}`} aria-hidden>
        {isFolder && <ChevronRight size={13} />}
      </span>
      <KindIcon kind={entry.kind} open={open} size={15} />
      {renaming ? (
        <InlineRename initial={entry.name} onCommit={(v) => h.current.commitRename(entry, v)} onCancel={() => h.current.cancelRename(entry)} />
      ) : (
        <span className="tree-name">{entry.name}</span>
      )}
      {entry.project && !renaming && <Link2 size={12} strokeWidth={1.75} className="tree-link" aria-label="Mit Arbeitsordner verknüpft" />}
      {status && !renaming && <span className="dot" data-status={status} title={status === 'working' ? 'Arbeitet' : 'Wartet auf dich'} />}
      {SHOW_KIND.has(entry.kind) && !renaming && <span className="tree-kind">{KIND_LABEL[entry.kind]}</span>}
      {!renaming && (
        <button className="icon-btn sm tree-more" aria-label="Mehr" title="Mehr" tabIndex={-1} onClick={(e) => h.current.more(entry, e)} onDoubleClick={(e) => e.stopPropagation()}>
          <MoreHorizontal size={14} />
        </button>
      )}
    </div>
  );
});

export function SidebarTree({ query }: { query: string }) {
  const tree = useVault((s) => s.tree);
  const index = useVault((s) => s.index);
  const loadError = useVault((s) => s.error);
  const activity = useChats((s) => s.activity);
  const focusedActive = useActivePath();
  const mainActive = useTabs((s) => activeTab(s.main)?.path ?? null);
  const splitActive = useTabs((s) => activeTab(s.split)?.path ?? null);
  const renameRequest = useShell((s) => s.renameRequest);
  const revealRequest = useShell((s) => s.revealRequest);
  const collapseTick = useShell((s) => s.collapseTick);
  const { sel, focus } = useTreeSel();

  const [expanded, setExpanded] = useState(loadExpanded);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropTarget | 'root' | null>(null);
  const [dragging, setDragging] = useState<string[]>([]);
  const dragRef = useRef<string[] | null>(null);
  /** Mirrors `drop` synchronously: `drop` events can fire before React has re-rendered. */
  const dropRef = useRef<DropTarget | 'root' | null>(null);
  const expandTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const treeRef = useRef<HTMLDivElement>(null);
  const scrollTo = useRef<string | null>(null);

  const words = useMemo(() => queryWords(query), [query]);
  const filtering = words.length > 0;
  const shown = useMemo(() => (tree && filtering ? filterTree(tree, words) : tree), [tree, filtering, words]);
  const isOpen = useCallback((p: string) => filtering || expanded.has(p), [filtering, expanded]);
  const rows: Row[] = useMemo(() => (shown ? flatten(shown, isOpen) : []), [shown, isOpen]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const status = useMemo(() => {
    const m = new Map<string, 'working' | 'waiting'>();
    for (const a of activity) if (a.status === 'working' || a.status === 'waiting') m.set(a.path, a.status);
    return m;
  }, [activity]);

  const setSel = (next: string[], anchor?: string | null, focusPath?: string | null) =>
    useTreeSel.setState((s) => ({ sel: next, anchor: anchor === undefined ? s.anchor : anchor, focus: focusPath === undefined ? s.focus : focusPath }));

  useEffect(() => {
    try {
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded]));
    } catch {
      /* ignore */
    }
  }, [expanded]);

  const expandParents = useCallback((path: string) => {
    const parents: string[] = [];
    for (let d = dirname(path); d; d = dirname(d)) parents.push(d);
    setExpanded((s) => (parents.some((p) => !s.has(p)) ? new Set([...s, ...parents]) : s));
  }, []);

  const toggle = useCallback((p: string, open?: boolean) => {
    setExpanded((s) => {
      const next = new Set(s);
      if (open ?? !next.has(p)) next.add(p);
      else next.delete(p);
      return next;
    });
  }, []);

  const focusRow = useCallback((p: string) => {
    useTreeSel.setState({ focus: p });
    const find = () => treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(p)}"]`);
    // Right away when the row exists (fast key repeat), else once it has been rendered.
    const el = find();
    if (el) el.focus();
    else requestAnimationFrame(() => find()?.focus());
  }, []);

  // Follow the active tab.
  useEffect(() => {
    if (!focusedActive) return;
    expandParents(focusedActive);
    setSel([focusedActive], focusedActive, focusedActive);
    scrollTo.current = focusedActive;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedActive]);

  // "Show in sidebar" requests (path bar, new entries, restored entries).
  useEffect(() => {
    if (!revealRequest) return;
    expandParents(revealRequest.path);
    setSel([revealRequest.path], revealRequest.path, revealRequest.path);
    scrollTo.current = revealRequest.path;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealRequest]);

  useEffect(() => {
    if (renameRequest) setRenaming(renameRequest.path);
  }, [renameRequest]);

  useEffect(() => {
    if (collapseTick) setExpanded(new Set());
  }, [collapseTick]);

  useLayoutEffect(() => {
    const p = scrollTo.current;
    if (!p) return;
    const el = treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(p)}"]`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
      scrollTo.current = null;
    }
  });

  const activate = useCallback(
    (e: VaultEntry) => {
      if (e.kind === 'folder') toggle(e.path);
      else useTabs.getState().open(e.path);
    },
    [toggle],
  );

  const selectRange = (to: string) => {
    const { anchor } = useTreeSel.getState();
    const list = rowsRef.current.map((r) => r.entry.path);
    const a = list.indexOf(anchor ?? to);
    const b = list.indexOf(to);
    if (a < 0 || b < 0) return setSel([to], to, to);
    setSel(list.slice(Math.min(a, b), Math.max(a, b) + 1), undefined, to);
  };

  /** Selected paths without entries that sit inside another selected folder, in display order. */
  const topSelection = (paths: string[]) => {
    const order = new Map(rowsRef.current.map((r, i) => [r.entry.path, i]));
    return paths.filter((p) => !paths.some((q) => q !== p && isSameOrBelow(p, q))).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  };

  const clearDrag = () => {
    clearTimeout(expandTimer.current);
    dragRef.current = null;
    dropRef.current = null;
    setDragging([]);
    setDrop(null);
  };

  const setDropTarget = (t: DropTarget | 'root' | null) => {
    dropRef.current = t;
    setDrop((cur) => {
      if (cur === t) return cur;
      if (cur && t && cur !== 'root' && t !== 'root' && cur.path === t.path && cur.pos === t.pos) return cur;
      return t;
    });
  };

  const performDrop = async (paths: string[], target: DropTarget) => {
    const { index: idx, childNames } = useVault.getState();
    const t = idx[target.path];
    if (!t) return;
    if (target.pos === 'inside') {
      await moveEntries(paths, target.path);
      toggle(target.path, true);
      return;
    }
    const folder = dirname(target.path);
    const moving = paths.map(basename);
    const sameFolder = paths.every((p) => dirname(p) === folder);
    const previous = childNames(folder);
    if (!sameFolder) await moveEntries(paths, folder);
    const current = useVault.getState().childNames(folder);
    const present = moving.filter((n) => current.includes(n));
    const rest = current.filter((n) => !present.includes(n));
    let at = rest.indexOf(basename(target.path));
    if (at < 0) at = rest.length;
    else if (target.pos === 'after') at += 1;
    const next = [...rest.slice(0, at), ...present, ...rest.slice(at)];
    if (sameFolder && next.join('\n') === previous.join('\n')) return;
    if (sameFolder) await reorderFolder(folder, next, previous);
    else await useVault.getState().setOrder(folder, next).catch(() => undefined);
  };

  const h = useRef<RowHandlers>(null as unknown as RowHandlers);
  h.current = {
    click(entry, e) {
      const path = entry.path;
      if (e.shiftKey) {
        e.preventDefault();
        selectRange(path);
      } else if (e.ctrlKey || e.metaKey) {
        const cur = useTreeSel.getState().sel;
        setSel(cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path], path, path);
      } else {
        setSel([path], path, path);
        activate(entry);
      }
    },
    dblclick(entry) {
      // Folders toggle on the first click; a double click renames files only, folders via F2 and the menu.
      if (entry.kind !== 'folder') setRenaming(entry.path);
    },
    context(entry, e) {
      e.stopPropagation();
      let cur = useTreeSel.getState().sel;
      if (!cur.includes(entry.path)) {
        cur = [entry.path];
        setSel(cur, entry.path, entry.path);
      }
      openMenu(e, entryMenu(entry, topSelection(cur)), e);
    },
    more(entry, e) {
      e.stopPropagation();
      let cur = useTreeSel.getState().sel;
      if (!cur.includes(entry.path)) {
        cur = [entry.path];
        setSel(cur, entry.path, entry.path);
      }
      openMenu((e.currentTarget as HTMLElement).getBoundingClientRect(), entryMenu(entry, topSelection(cur)));
    },
    dragStart(entry, e) {
      let cur = useTreeSel.getState().sel;
      if (!cur.includes(entry.path)) {
        cur = [entry.path];
        setSel(cur, entry.path, entry.path);
      }
      const paths = topSelection(cur);
      e.dataTransfer.setData(PATH_TYPE, paths[0]!);
      if (paths.length > 1) e.dataTransfer.setData(PATHS_TYPE, JSON.stringify(paths));
      e.dataTransfer.setData('text/plain', paths.join('\n'));
      e.dataTransfer.effectAllowed = 'copyMove';
      if (paths.length > 1) {
        const ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.textContent = `${paths.length} Einträge`;
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 12, 12);
        setTimeout(() => ghost.remove(), 0);
      }
      dragRef.current = paths;
      setDragging(paths);
    },
    dragOver(entry, open, e) {
      const paths = dragRef.current;
      if (!paths) return;
      e.stopPropagation();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      const isFolder = entry.kind === 'folder';
      let pos: DropPos;
      if (isFolder) pos = y < 0.25 ? 'before' : y > 0.75 && !open ? 'after' : 'inside';
      else pos = y < 0.5 ? 'before' : 'after';
      const parent = pos === 'inside' ? entry.path : dirname(entry.path);
      const invalid = paths.some((p) => isSameOrBelow(parent, p) || (pos !== 'inside' && p === entry.path) || (pos === 'inside' && dirname(p) === parent));
      if (invalid) {
        clearTimeout(expandTimer.current);
        setDropTarget(null);
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropTarget({ path: entry.path, pos });
      clearTimeout(expandTimer.current);
      if (pos === 'inside' && isFolder && !open) expandTimer.current = setTimeout(() => toggle(entry.path, true), 700);
    },
    drop(entry, e) {
      const paths = dragRef.current;
      const t = dropRef.current;
      const target = t && t !== 'root' && t.path === entry.path ? t : null;
      if (!paths || !target) return;
      e.preventDefault();
      e.stopPropagation();
      clearDrag();
      void performDrop(paths, target);
    },
    dragEnd: clearDrag,
    async commitRename(entry, value) {
      const name = value.trim();
      if (!name || name === entry.name) {
        setRenaming(null);
        focusRow(entry.path);
        return true;
      }
      const to = await renameEntry(entry.path, name);
      if (!to) return false;
      setRenaming(null);
      if (entry.kind === 'folder' && expanded.has(entry.path)) toggle(to, true);
      focusRow(to);
      return true;
    },
    cancelRename(entry) {
      setRenaming(null);
      focusRow(entry.path);
    },
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (renaming) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-path]');
    if (!el) return;
    const path = el.dataset.path!;
    const entry = index[path];
    if (!entry) return;
    const list = rowsRef.current;
    const i = list.findIndex((r) => r.entry.path === path);
    const move = (to: number) => {
      const target = list[to]?.entry.path;
      if (!target) return;
      e.preventDefault();
      if (e.shiftKey) selectRange(target);
      else setSel([target], target, target);
      focusRow(target);
    };
    switch (e.key) {
      case 'F2':
        e.preventDefault();
        setRenaming(path);
        break;
      case 'Delete':
      case 'Backspace': {
        if (e.key === 'Backspace' && !e.metaKey) break;
        e.preventDefault();
        const cur = useTreeSel.getState().sel;
        const paths = topSelection(cur.includes(path) ? cur : [path]);
        const next = list.find((r) => !paths.some((p) => isSameOrBelow(r.entry.path, p)) && list.indexOf(r) > i)?.entry.path ?? [...list].reverse().find((r) => !paths.some((p) => isSameOrBelow(r.entry.path, p)))?.entry.path;
        void deleteEntries(paths).then((ok) => ok && next && (setSel([next], next, next), focusRow(next)));
        break;
      }
      case 'Enter':
        e.preventDefault();
        activate(entry);
        break;
      case 'ArrowDown':
        move(i + 1);
        break;
      case 'ArrowUp':
        move(i - 1);
        break;
      case 'Home':
        move(0);
        break;
      case 'End':
        move(list.length - 1);
        break;
      case 'ArrowRight':
        if (entry.kind === 'folder') {
          e.preventDefault();
          if (!isOpen(path)) toggle(path, true);
          else move(i + 1);
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (entry.kind === 'folder' && isOpen(path) && !filtering) toggle(path, false);
        else if (dirname(path)) {
          setSel([dirname(path)], dirname(path), dirname(path));
          focusRow(dirname(path));
        }
        break;
    }
  };

  const onRootDragOver = (e: DragEvent) => {
    const paths = dragRef.current;
    if (!paths || e.target !== e.currentTarget) return;
    if (paths.every((p) => dirname(p) === '')) return setDropTarget(null);
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTarget('root');
  };

  const tabStop = focus && rows.some((r) => r.entry.path === focus) ? focus : rows[0]?.entry.path;

  return (
    <div
      className={`sidebar-tree${drop === 'root' ? ' drop-root' : ''}`}
      ref={treeRef}
      onKeyDown={onKeyDown}
      onClick={(e) => e.target === e.currentTarget && setSel([], null, undefined)}
      onContextMenu={(e) => openMenu(e, rootMenu(), e)}
      onDragOver={onRootDragOver}
      onDragLeave={(e) => e.target === e.currentTarget && dropRef.current === 'root' && setDropTarget(null)}
      onDrop={(e) => {
        const paths = dragRef.current;
        if (dropRef.current === 'root' && paths) {
          e.preventDefault();
          clearDrag();
          void moveEntries(paths, '');
        }
      }}
    >
      {loadError && !tree && <div className="sidebar-note">Vault nicht erreichbar: {loadError}</div>}
      {shown && (
        <div role="tree" aria-label="Dateien" aria-multiselectable="true">
          {rows.map(({ entry, depth }) => (
            <TreeRow
              key={entry.path}
              entry={entry}
              depth={depth}
              open={entry.kind === 'folder' && isOpen(entry.path)}
              active={entry.path === mainActive || entry.path === splitActive}
              selected={sel.includes(entry.path)}
              focused={entry.path === tabStop}
              renaming={entry.path === renaming}
              drop={drop && drop !== 'root' && drop.path === entry.path ? drop.pos : null}
              dragging={dragging.includes(entry.path)}
              status={status.get(entry.path) ?? null}
              h={h}
            />
          ))}
        </div>
      )}
      {shown && !filtering && rows.length === 0 && (
        <div className="sidebar-note">Noch nichts hier. Mit „Neu“ oben legst du die erste Datei an.</div>
      )}
      {shown && filtering && rows.length === 0 && <div className="sidebar-note">Keine Treffer</div>}
    </div>
  );
}
