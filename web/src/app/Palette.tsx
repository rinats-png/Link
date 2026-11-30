import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppWindow, ArchiveRestore, CornerDownLeft, PanelTop, Plus, Search, Settings, SquareTerminal, Terminal, type LucideIcon } from 'lucide-react';
import type { EntryKind, SearchHit, TrashItem, VaultEntry } from '@shared/types';
import { api, ApiError } from '../lib/api';
import { listCommands, runCommand, type Command } from '../lib/commands';
import { basename, dirname, displayName } from '../lib/paths';
import { request } from '../views/actions';
import { useVault } from '../store/vault';
import { useTabs } from '../store/tabs';
import { toast } from '../ui/overlays';
import { KindIcon } from './KindIcon';
import { closePalette, revealInSidebar, useShell } from './shell';
import { queryWords, scoreWords } from './fuzzy';
import { prettyShortcut } from './shortcuts';
import { useModal } from '../ui/useModal';
import { hiddenOnPhone, useIsMobile } from '../remote/useMobile';

type Item =
  | { id: string; group: string; kind: 'file'; entry: VaultEntry; hint: string }
  | { id: string; group: string; kind: 'command'; command: Command }
  | { id: string; group: string; kind: 'restore'; item: TrashItem }
  | { id: string; group: string; kind: 'search' }
  | { id: string; group: string; kind: 'hit'; hit: SearchHit };

const MAX_FILES = 30;
const MAX_COMMANDS = 20;

function folderHint(path: string): string {
  const d = dirname(path);
  return d;
}

/** Same title in the same group (registered twice by different modules): keep the one with a shortcut. */
function uniqueCommands(list: Command[]): Command[] {
  const seen = new Map<string, Command>();
  for (const c of list) {
    const key = `${c.group ?? ''}\0${c.title}`;
    const prev = seen.get(key);
    if (!prev || (!prev.shortcut && c.shortcut)) seen.set(key, c);
  }
  return [...seen.values()];
}

function highlight(text: string, words: string[]): ReactNode {
  if (!words.length) return text;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(re).map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>));
}

/** One icon per command group, so the list is not a wall of the same sign. */
const GROUP_ICON: Record<string, LucideIcon> = { Neu: Plus, Dock: SquareTerminal, Ansicht: AppWindow, Tabs: PanelTop, Allgemein: Settings };

/** A search snippet: `code` spans as code, the query words marked. */
function snippet(text: string, words: string[]): ReactNode {
  const parts = text.split('`');
  if (parts.length < 3 || parts.length % 2 === 0) return highlight(text, words);
  return parts.map((part, i) => (i % 2 ? <code key={i} className="ic">{highlight(part, words)}</code> : <Fragment key={i}>{highlight(part, words)}</Fragment>));
}

const HIT_GROUP: Record<string, string> = { chat: 'Chats', note: 'Notizen', 'project-file': 'Projektdateien' };

export function Palette() {
  const state = useShell((s) => s.palette);
  if (!state) return null;
  return <PaletteInner key={`${state.mode}`} mode={state.mode} initial={state.query} />;
}

function PaletteInner({ mode, initial }: { mode: 'all' | 'trash' | 'shortcuts'; initial: string }) {
  const index = useVault((s) => s.index);
  const recent = useTabs((s) => s.recent);
  const phone = useIsMobile();
  const [query, setQuery] = useState(initial);
  const [active, setActive] = useState(0);
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [search, setSearch] = useState<{ q: string; loading: boolean; hits: SearchHit[]; error: string | null } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchSeq = useRef(0);
  useModal(dialogRef, closePalette, inputRef);

  useEffect(() => {
    let live = true;
    api.vault
      .trash()
      .then((t) => live && setTrash(t))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const q = query.trim();
  const words = useMemo(() => queryWords(q), [q]);
  // Typing again leaves the full-text results; the "search everywhere" row is back.
  const searching = search && search.q === q ? search : null;

  const files = useMemo(() => Object.values(index).filter((e) => e.path !== '' && e.kind !== 'folder'), [index]);

  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    const commands = uniqueCommands(listCommands().filter((c) => !phone || !hiddenOnPhone(c.id)));
    const fileItem = (e: VaultEntry, group: string): Item => ({ id: `f:${e.path}`, group, kind: 'file', entry: e, hint: folderHint(e.path) });

    if (searching) {
      out.push({ id: 'search', group: 'Suche', kind: 'search' });
      for (const hit of searching.hits) out.push({ id: `h:${hit.kind}:${hit.path}:${hit.messageId ?? ''}:${hit.line ?? ''}`, group: HIT_GROUP[hit.kind] ?? 'Weitere Treffer', kind: 'hit', hit });
      return out;
    }

    if (mode === 'trash') {
      for (const item of trash) {
        if (words.length && scoreWords(displayName(item.path).toLowerCase(), words) < 0) continue;
        out.push({ id: `r:${item.trashId}`, group: 'Papierkorb', kind: 'restore', item });
      }
      return out;
    }

    if (mode === 'shortcuts') {
      const match = (c: Command) => !words.length || scoreWords(`${c.title} ${c.group ?? ''} ${c.keywords ?? ''}`.toLowerCase(), words) >= 0;
      return commands
        .filter((c) => c.shortcut && match(c))
        .sort((a, b) => (a.group ?? '').localeCompare(b.group ?? '', 'de') || a.title.localeCompare(b.title, 'de'))
        .map((c) => ({ id: `c:${c.id}`, group: c.group ?? 'Befehle', kind: 'command' as const, command: c }));
    }

    if (!words.length) {
      const seen = new Set<string>();
      for (const p of recent) {
        const e = index[p];
        if (!e || e.kind === 'folder' || seen.has(p) || seen.size >= 8) continue;
        seen.add(p);
        out.push(fileItem(e, 'Zuletzt geöffnet'));
      }
      const groups = new Map<string, Command[]>();
      for (const c of commands) groups.set(c.group ?? 'Befehle', [...(groups.get(c.group ?? 'Befehle') ?? []), c]);
      for (const [group, list] of groups) for (const c of list) out.push({ id: `c:${c.id}`, group, kind: 'command', command: c });
      return out;
    }

    const recentRank = new Map(recent.map((p, i) => [p, i]));
    const scored: { e: VaultEntry; s: number }[] = [];
    for (const e of files) {
      const byName = scoreWords(e.name.toLowerCase(), words);
      const byPath = byName < 0 ? scoreWords(e.path.toLowerCase(), words) : -1;
      const s = byName >= 0 ? byName * 2 : byPath;
      if (s >= 0) scored.push({ e, s: s - (recentRank.get(e.path) ?? 50) * 0.01 });
    }
    scored.sort((a, b) => b.s - a.s);
    for (const { e } of scored.slice(0, MAX_FILES)) out.push(fileItem(e, 'Dateien'));

    const cmds = commands
      .map((c) => ({ c, s: scoreWords(`${c.title} ${c.group ?? ''} ${c.keywords ?? ''}`.toLowerCase(), words) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, MAX_COMMANDS);
    for (const { c } of cmds) out.push({ id: `c:${c.id}`, group: 'Befehle', kind: 'command', command: c });

    for (const item of trash) {
      if (scoreWords(displayName(item.path).toLowerCase(), words) >= 0) out.push({ id: `r:${item.trashId}`, group: 'Papierkorb', kind: 'restore', item });
    }
    out.push({ id: 'search', group: 'Suche', kind: 'search' });
    return out;
  }, [mode, words, files, index, recent, trash, searching, phone]);

  // With full-text hits the first hit is the active row (the "search everywhere" row stays above it).
  useEffect(() => setActive(searching?.hits.length ? 1 : 0), [q, mode, searching?.hits.length]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const runSearch = async () => {
    if (!q) return;
    const seq = ++searchSeq.current;
    setSearch({ q, loading: true, hits: [], error: null });
    try {
      const hits = await api.search(q, 40);
      if (seq === searchSeq.current) setSearch({ q, loading: false, hits: Array.isArray(hits) ? hits : [], error: null });
    } catch (err) {
      if (seq !== searchSeq.current) return;
      const missing = err instanceof ApiError && (err.status === 404 || err.status === 501);
      setSearch({ q, loading: false, hits: [], error: missing ? 'Die Volltextsuche ist noch nicht verfügbar.' : `Suche fehlgeschlagen: ${(err as Error).message}` });
    }
  };

  // Nothing but the "search everywhere" row: search right away, so an empty list is not mistaken for "nothing there".
  const onlySearchRow = mode === 'all' && !searching && items.length === 1 && items[0]!.kind === 'search';
  useEffect(() => {
    if (!onlySearchRow) return;
    const t = setTimeout(() => void runSearch(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlySearchRow, q]);

  const choose = (item: Item) => {
    switch (item.kind) {
      case 'search':
        void runSearch();
        return;
      case 'file':
        closePalette();
        useTabs.getState().open(item.entry.path);
        return;
      case 'command':
        closePalette();
        // After the dialog is gone, so commands that open dialogs or take focus work.
        setTimeout(() => runCommand(item.command.id), 0);
        return;
      case 'restore':
        closePalette();
        void useVault
          .getState()
          .restore(item.item.trashId)
          .then((path) => {
            toast(`„${displayName(item.item.path)}“ wiederhergestellt`);
            revealInSidebar(path);
            if (item.item.kind !== 'folder') useTabs.getState().open(path);
          })
          .catch((err: Error) => toast(`Wiederherstellen fehlgeschlagen: ${err.message}`));
        return;
      case 'hit': {
        const { hit } = item;
        closePalette();
        if (hit.kind === 'project-file') {
          if (hit.folder && !request('open-project-file', { folder: hit.folder, path: hit.path, line: hit.line })) toast('Der Datei-Betrachter ist noch nicht verfügbar.');
        } else request('reveal', { path: hit.path, messageId: hit.messageId });
        return;
      }
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePalette();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) void runSearch();
      else if (items[active]) choose(items[active]!);
      else if (q && mode === 'all') void runSearch();
    } else if (e.key === 'k' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      closePalette();
    }
  };

  const placeholder = mode === 'trash' ? 'Gelöschtes wiederherstellen …' : mode === 'shortcuts' ? 'Tastenkürzel durchsuchen …' : 'Datei öffnen oder Befehl ausführen …';

  let lastGroup = '';
  return (
    <div className="overlay palette-overlay" onPointerDown={(e) => e.target === e.currentTarget && closePalette()}>
      <div className="palette" ref={dialogRef} role="dialog" aria-modal="true" aria-label="Befehlspalette" onKeyDown={onKey}>
        <div className="palette-input">
          <Search size={15} aria-hidden />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[active] ? `pal-${active}` : undefined}
            aria-label="Suchen"
            placeholder={placeholder}
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {items.map((item, i) => {
            const head = item.group !== lastGroup ? ((lastGroup = item.group), <div key={`g:${item.group}:${i}`} className="palette-group">{item.group}</div>) : null;
            return (
              <Fragment key={item.id}>
                {head}
                <PaletteRow item={item} i={i} active={i === active} q={q} words={words} searchState={searching} onHover={() => setActive(i)} onChoose={() => choose(item)} />
              </Fragment>
            );
          })}
          {searching?.loading && <div className="palette-note">Suche läuft …</div>}
          {searching && !searching.loading && searching.error && <div className="palette-note">{searching.error}</div>}
          {searching && !searching.loading && !searching.error && searching.hits.length === 0 && <div className="palette-note">Nichts gefunden für „{searching.q}“.</div>}
          {!searching && items.length === 0 && (
            <div className="palette-note">{mode === 'trash' ? 'Der Papierkorb ist leer.' : q ? 'Nichts gefunden.' : 'Keine Einträge.'}</div>
          )}
        </div>

        <div className="palette-foot" aria-hidden>
          <span><span className="kbd">↑↓</span> wählen</span>
          <span><span className="kbd">↵</span> öffnen</span>
          {mode === 'all' && <span><span className="kbd">Umschalt ↵</span> überall suchen</span>}
          <span><span className="kbd">Esc</span> schließen</span>
        </div>
      </div>
    </div>
  );
}

function PaletteRow({
  item,
  i,
  active,
  q,
  words,
  searchState,
  onHover,
  onChoose,
}: {
  item: Item;
  i: number;
  active: boolean;
  q: string;
  words: string[];
  searchState: { loading: boolean } | null;
  onHover(): void;
  onChoose(): void;
}) {
  let icon: ReactNode;
  let title: ReactNode;
  let detail: ReactNode = null;
  let right: ReactNode = null;
  let sub: ReactNode = null;

  switch (item.kind) {
    case 'file':
      icon = <KindIcon kind={item.entry.kind} size={14} />;
      title = highlight(item.entry.name, words);
      detail = item.hint;
      break;
    case 'command': {
      const GroupIcon = GROUP_ICON[item.command.group ?? ''] ?? Terminal;
      icon = <GroupIcon size={14} aria-hidden />;
      title = item.command.title;
      detail = item.command.group && item.group !== item.command.group ? item.command.group : null;
      right = item.command.shortcut ? <span className="kbd">{prettyShortcut(item.command.shortcut)}</span> : null;
      break;
    }
    case 'restore':
      icon = <ArchiveRestore size={14} aria-hidden />;
      title = <>Wiederherstellen „{displayName(item.item.path)}“</>;
      detail = dirname(item.item.path);
      break;
    case 'search':
      icon = <Search size={14} aria-hidden />;
      title = <>Überall suchen nach „{q}“</>;
      right = searchState?.loading ? null : <span className="kbd">Umschalt ↵</span>;
      break;
    case 'hit': {
      const { hit } = item;
      const kind: EntryKind = hit.kind === 'project-file' ? 'other' : hit.kind;
      icon = <KindIcon kind={kind} size={14} />;
      title = hit.kind === 'project-file' ? basename(hit.path) : displayName(hit.path);
      detail = hit.kind === 'project-file' ? `${dirname(hit.path) || hit.folder || ''}${hit.line ? `:${hit.line}` : ''}` : dirname(hit.path);
      sub = <span className="palette-snippet">{snippet(hit.snippet, words)}</span>;
      break;
    }
  }

  return (
    <div id={`pal-${i}`} data-i={i} role="option" aria-selected={active} className={`palette-row${active ? ' is-active' : ''}${sub ? ' has-sub' : ''}`} onMouseMove={onHover} onClick={onChoose}>
      <span className="palette-icon">{icon}</span>
      <span className="palette-main">
        <span className="palette-title">
          <span className="palette-name">{title}</span>
          {detail ? <span className="palette-detail">{detail}</span> : null}
        </span>
        {sub}
      </span>
      {right}
      {active && !right && <CornerDownLeft size={12} aria-hidden className="palette-enter" />}
    </div>
  );
}
