import { useEffect, useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, File as FileIcon, Folder, FolderOpen, FolderSymlink, GitBranch, MessageSquare, RefreshCw, Search } from 'lucide-react';
import type { ProjectFileEntry } from '@shared/types';
import { api } from '../lib/api';
import { basename, dirname, displayName } from '../lib/paths';
import { openMenu, toast } from '../ui/overlays';
import { request } from '../views/actions';
import { startProject } from '../app/starts';
import { useFiles, type Tree } from './files-store';
import type { Scope } from './scope';
import { fileKey, useDock } from './store';

const REFRESH_MS = 5000;
const GIT_TITLE: Record<string, string> = { M: 'Geändert', U: 'Neu', A: 'Hinzugefügt', D: 'Gelöscht', R: 'Umbenannt' };

/** Absolute path of a project file, in the separator style of the working folder. */
export function absolutePath(workdir: string, rel: string): string {
  const sep = workdir.includes('\\') && !workdir.includes('/') ? '\\' : '/';
  return workdir.replace(/[\\/]+$/, '') + sep + (sep === '/' ? rel : rel.replace(/\//g, sep));
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} kopiert`);
  } catch {
    toast('Kopieren wird vom Browser blockiert');
  }
}

function openInEditor(scope: Scope, path?: string) {
  api.project.open(scope.folder, path).catch((err: Error) => toast(err.message));
}

function entryMenu(e: React.MouseEvent, scope: Scope, entry: { path: string; dir: boolean }) {
  const abs = absolutePath(scope.link!.workdir, entry.path);
  openMenu(
    e,
    [
      ...(entry.dir ? [] : [{ label: 'Öffnen', onSelect: () => useDock.getState().openFile({ folder: scope.folder, path: entry.path }) }]),
      { label: 'Im Editor öffnen', onSelect: () => openInEditor(scope, entry.path) },
      'sep' as const,
      { label: 'Pfad kopieren', onSelect: () => void copy(abs, 'Pfad') },
      { label: 'Relativen Pfad kopieren', onSelect: () => void copy(entry.path, 'Pfad') },
    ],
    e,
  );
}

function GitMark({ entry }: { entry: ProjectFileEntry }) {
  if (!entry.git) return null;
  if (entry.dir) return <span className="dock-gitdot" data-git={entry.git} title="Enthält Änderungen" />;
  return (
    <span className="dock-git" data-git={entry.git} title={GIT_TITLE[entry.git]}>
      {entry.git}
    </span>
  );
}

function ChatLink({ chats }: { chats: string[] }) {
  return (
    <span className="dock-chats">
      {chats.slice(0, 2).map((c) => (
        <button
          key={c}
          className="dock-chat"
          title={`Zuletzt geändert von „${displayName(c)}“`}
          onClick={(e) => {
            e.stopPropagation();
            request('reveal', { path: c });
          }}
        >
          <MessageSquare size={11} strokeWidth={1.75} />
          {displayName(c)}
        </button>
      ))}
      {chats.length > 2 && <span className="muted">+{chats.length - 2}</span>}
    </span>
  );
}

interface Row {
  entry: ProjectFileEntry;
  depth: number;
}

function flatten(tree: Tree, dir: string, depth: number, out: Row[]): void {
  for (const entry of tree.dirs[dir] ?? []) {
    out.push({ entry, depth });
    if (entry.dir && tree.expanded[entry.path]) flatten(tree, entry.path, depth + 1, out);
  }
}

function dragFile(e: DragEvent, scope: Scope, entry: ProjectFileEntry) {
  e.dataTransfer.setData('application/x-tessera-project-file', JSON.stringify({ folder: scope.folder, path: entry.path }));
  if (scope.link) e.dataTransfer.setData('text/plain', absolutePath(scope.link.workdir, entry.path));
  e.dataTransfer.effectAllowed = 'copyLink';
}

export function FilesPanel({ scope, visible }: { scope: Scope; visible: boolean }) {
  const folder = scope.link ? scope.folder : null;
  const tree = useFiles((s) => (folder === null ? undefined : s.trees[folder]));
  const activeKey = useDock((s) => s.viewer.active);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (folder === null) return;
    const refresh = () => document.visibilityState === 'visible' && void useFiles.getState().refresh(folder);
    void useFiles.getState().refresh(folder);
    if (!visible) return;
    const t = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [folder, visible]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    if (tree) flatten(tree, '', 0, out);
    return out;
  }, [tree]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle || !tree) return null;
    const out: ProjectFileEntry[] = [];
    for (const list of Object.values(tree.dirs))
      for (const e of list ?? []) if (!e.dir && e.name.toLowerCase().includes(needle)) out.push(e);
    return out.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200);
  }, [query, tree]);

  if (!scope.link)
    return (
      <div className="view-empty">
        <strong>Kein Arbeitsordner</strong>
        <span>Ein Arbeitsordner ist ein Ordner auf deinem Rechner, etwa dein Code-Projekt. Verknüpfst du einen, siehst du seine Dateien hier und Agenten arbeiten darin.</span>
        <button className="btn sm" onClick={startProject}>
          <FolderSymlink size={14} aria-hidden />
          Ordner verknüpfen …
        </button>
      </div>
    );
  if (tree?.error && !tree.dirs[''])
    return (
      <div className="view-empty">
        <strong>{scope.name}</strong>
        <span>{tree.error}</span>
      </div>
    );

  const open = (entry: ProjectFileEntry) => useDock.getState().openFile({ folder: scope.folder, path: entry.path });
  const activate = (entry: ProjectFileEntry) => (entry.dir ? useFiles.getState().toggle(scope.folder, entry.path) : open(entry));
  const keys = (e: KeyboardEvent, entry: ProjectFileEntry) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate(entry);
    } else if (entry.dir && e.key === 'ArrowRight' && !tree?.expanded[entry.path]) useFiles.getState().toggle(scope.folder, entry.path);
    else if (entry.dir && e.key === 'ArrowLeft' && tree?.expanded[entry.path]) useFiles.getState().toggle(scope.folder, entry.path);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const list = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
      list[list.indexOf(e.currentTarget as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
      e.preventDefault();
    }
  };

  const renderRow = (entry: ProjectFileEntry, depth: number, flat = false) => {
    const expanded = !!tree?.expanded[entry.path];
    return (
      <div
        key={entry.path}
        data-row
        className="dock-row"
        role="treeitem"
        aria-expanded={entry.dir ? expanded : undefined}
        tabIndex={0}
        draggable
        data-active={!entry.dir && activeKey === fileKey({ folder: scope.folder, path: entry.path })}
        style={{ paddingLeft: `calc(var(--s2) + ${depth} * 14px)` }}
        onClick={() => activate(entry)}
        onKeyDown={(e) => keys(e, entry)}
        onContextMenu={(e) => entryMenu(e, scope, entry)}
        onDragStart={(e) => dragFile(e, scope, entry)}
      >
        <span className="dock-twist">{entry.dir && !flat ? expanded ? <ChevronDown size={13} strokeWidth={1.75} /> : <ChevronRight size={13} strokeWidth={1.75} /> : null}</span>
        {entry.dir ? expanded ? <FolderOpen size={14} strokeWidth={1.75} /> : <Folder size={14} strokeWidth={1.75} /> : <FileIcon size={14} strokeWidth={1.75} />}
        <span className="dock-name" title={entry.path}>
          {entry.name}
          {flat && dirname(entry.path) && <span className="dock-dir">{dirname(entry.path)}</span>}
        </span>
        {entry.touchedBy && entry.touchedBy.length > 0 && <span className="dock-touched" title="Von einem Agenten geändert" />}
        <GitMark entry={entry} />
      </div>
    );
  };

  const working = tree?.touched ?? [];

  return (
    <div className="dock-files">
      <div className="dock-head">
        <span className="dock-title" title={scope.link.workdir}>
          {scope.name}
        </span>
        {tree?.git && (
          <>
            {tree.git.branch && (
              <span className="chip" title="Aktueller Zweig">
                <GitBranch size={12} strokeWidth={1.75} />
                {tree.git.branch}
              </span>
            )}
            {tree.git.changed > 0 && <span className="dock-changes">{tree.git.changed} geändert</span>}
          </>
        )}
        <span className="dock-spacer" />
        <button className="icon-btn sm" title="Neu laden" aria-label="Neu laden" onClick={() => void useFiles.getState().refresh(scope.folder)}>
          <RefreshCw size={13} strokeWidth={1.75} />
        </button>
      </div>
      <label className="dock-search">
        <Search size={13} strokeWidth={1.75} />
        <input className="dock-search-input" placeholder="Dateien filtern" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Dateien filtern" />
      </label>
      <div className="dock-scroll" role="tree">
        {matches ? (
          matches.length ? (
            matches.map((e) => renderRow(e, 0, true))
          ) : (
            <div className="dock-note muted">Keine Datei mit diesem Namen in den geladenen Ordnern.</div>
          )
        ) : (
          <>
            {working.length > 0 && (
              <section className="dock-working">
                <div className="section-title">Gerade in Arbeit</div>
                {working.slice(0, 6).map((w) => (
                  <div
                    key={w.path}
                    className="dock-row"
                    role="treeitem"
                    tabIndex={0}
                    onClick={() => useDock.getState().openFile({ folder: scope.folder, path: w.path })}
                    onKeyDown={(e) => e.key === 'Enter' && useDock.getState().openFile({ folder: scope.folder, path: w.path })}
                    onContextMenu={(e) => entryMenu(e, scope, { path: w.path, dir: false })}
                  >
                    <span className="dock-twist" />
                    <FileIcon size={14} strokeWidth={1.75} />
                    <span className="dock-name" title={w.path}>
                      {basename(w.path)}
                    </span>
                    <ChatLink chats={w.chats} />
                  </div>
                ))}
              </section>
            )}
            {rows.map(({ entry, depth }) => renderRow(entry, depth))}
            {tree && tree.dirs[''] && rows.length === 0 && <div className="dock-note muted">Der Arbeitsordner ist leer.</div>}
          </>
        )}
      </div>
    </div>
  );
}
