import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { File as FileIcon } from 'lucide-react';
import { dirname } from '../lib/paths';
import { useFiles } from './files-store';
import type { Scope } from './scope';
import { useDock } from './store';

/** Small search over the file names of the loaded levels of the current project ("Datei im Projekt öffnen …"). */
export function FilePicker({ scope }: { scope: Scope }) {
  const open = useDock((s) => s.picker);
  const tree = useFiles((s) => s.trees[scope.folder]);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setIndex(0);
    if (scope.link) void useFiles.getState().refresh(scope.folder);
    setTimeout(() => input.current?.focus(), 0);
  }, [open, scope.folder, scope.link]);

  const hits = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const all = Object.values(tree?.dirs ?? {}).flatMap((l) => (l ?? []).filter((e) => !e.dir));
    const scored = all
      .map((e) => ({ e, at: needle ? e.path.toLowerCase().indexOf(needle) : 0 }))
      .filter((x) => x.at >= 0)
      .sort((a, b) => Number(!a.e.name.toLowerCase().includes(needle)) - Number(!b.e.name.toLowerCase().includes(needle)) || a.e.path.length - b.e.path.length);
    return scored.slice(0, 30).map((x) => x.e);
  }, [query, tree]);

  if (!open) return null;
  const close = () => useDock.getState().setPicker(false);
  const pick = (path: string) => {
    close();
    useDock.getState().openFile({ folder: scope.folder, path });
  };

  return createPortal(
    <div className="dock-picker-scrim" onMouseDown={close}>
      <div className="dock-picker" role="dialog" aria-label="Datei im Projekt öffnen" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="dock-picker-input"
          placeholder={scope.link ? `Datei in „${scope.name}“ öffnen` : 'Kein Arbeitsordner verknüpft'}
          value={query}
          disabled={!scope.link}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            else if (e.key === 'ArrowDown') (setIndex((i) => Math.min(i + 1, hits.length - 1)), e.preventDefault());
            else if (e.key === 'ArrowUp') (setIndex((i) => Math.max(i - 1, 0)), e.preventDefault());
            else if (e.key === 'Enter' && hits[index]) pick(hits[index]!.path);
          }}
        />
        <div className="dock-picker-list">
          {hits.map((h, i) => (
            <button key={h.path} className="menu-item dock-picker-item" aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => pick(h.path)}>
              <FileIcon size={14} strokeWidth={1.75} />
              <span>{h.name}</span>
              <span className="dock-dir">{dirname(h.path)}</span>
            </button>
          ))}
          {scope.link && hits.length === 0 && <div className="dock-note muted">Nichts gefunden. Gesucht wird nur in Ordnern, die du schon aufgeklappt hast.</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
