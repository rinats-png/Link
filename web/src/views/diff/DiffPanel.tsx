import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Ellipsis, FileDiff, MessageSquare, Pencil, Plus, Redo2, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import type { FileChange } from '@shared/types';
import { displayName } from '../../lib/paths';
import { openMenu, type MenuItem } from '../../ui/overlays';
import { useChats } from '../../store/chats';
import { highlightLine, languageFor, withWords } from './highlight';
import { displayRows, parsePatch, type GapRow, type LineRow, type Row } from './parse';
import { diffActions, useDiff, type Anchor, type DraftComment } from './store';
import { usePointerEntry } from '../../ui/motion';
import { noUndoText } from '../chat/util';
import { request } from '../actions';

const STATUS: Record<FileChange['status'], { letter: string; label: string }> = {
  added: { letter: 'A', label: 'neu' },
  modified: { letter: 'M', label: 'geändert' },
  deleted: { letter: 'D', label: 'gelöscht' },
  renamed: { letter: 'R', label: 'umbenannt' },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "3 Zeilen hinzugefügt · 1 entfernt" */
const linesText = (added: number, removed: number) =>
  [added ? `${plural(added, 'Zeile', 'Zeilen')} hinzugefügt` : '', removed ? (added ? `${removed} entfernt` : `${plural(removed, 'Zeile', 'Zeilen')} entfernt`) : ''].filter(Boolean).join(' · ');

function Stat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="dv-stat">
      <span className="plus">+{added}</span>
      <span className="minus">−{removed}</span>
    </span>
  );
}

function PathLabel({ path }: { path: string }) {
  const i = path.lastIndexOf('/');
  return (
    <span className="dv-path" title={path}>
      {i >= 0 ? <span className="dir">{path.slice(0, i + 1)}</span> : null}
      <span className="name">{path.slice(i + 1)}</span>
    </span>
  );
}

function fileMenu(file: FileChange): MenuItem[] {
  const s = useDiff.getState();
  // Secret files are not in the shadow copy: nothing to put back.
  const hidden = s.data?.patches.find((p) => p.path === file.path)?.hidden;
  const canUndo = s.scope === 'turn' && !!s.messageId && s.data?.exact && !s.data.undone && !s.data.undoneFiles?.includes(file.path) && !hidden;
  return [
    {
      label: 'Diese Datei zurücksetzen',
      icon: <RotateCcw size={14} strokeWidth={1.75} />,
      disabled: !canUndo,
      onSelect: () => void diffActions.undo(file.path),
    },
    {
      label: 'Pfad kopieren',
      onSelect: () => void navigator.clipboard?.writeText(file.path).catch(() => undefined),
    },
  ];
}

// ───────────── file list ─────────────

function FileList() {
  const files = useDiff((s) => s.data?.files ?? []);
  const patches = useDiff((s) => s.data?.patches);
  const selected = useDiff((s) => s.selected);
  const undoneFiles = useDiff((s) => s.data?.undoneFiles);
  const comments = useDiff((s) => s.comments);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of comments) m.set(c.file, (m.get(c.file) ?? 0) + 1);
    return m;
  }, [comments]);
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = files.findIndex((f) => f.path === selected);
    const next = files[Math.max(0, Math.min(files.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) {
      diffActions.select(next.path);
      (e.currentTarget.querySelector(`[data-path="${CSS.escape(next.path)}"]`) as HTMLElement | null)?.focus();
    }
  };
  return (
    <ul className="dv-files" role="listbox" aria-label="Dateien" onKeyDown={onKey}>
      {files.map((f) => {
        const st = STATUS[f.status];
        const undone = undoneFiles?.includes(f.path);
        const p = patches?.find((x) => x.path === f.path);
        return (
          <li key={f.path}>
            <button
              className="dv-file"
              role="option"
              data-path={f.path}
              aria-selected={f.path === selected}
              data-undone={undone || undefined}
              onClick={() => diffActions.select(f.path)}
              onContextMenu={(e) => openMenu(e, fileMenu(f), e)}
            >
              <span className="dv-letter" data-status={f.status} title={st.label} role="img" aria-label={st.label}>
                {st.letter}
              </span>
              <PathLabel path={f.path} />
              {p?.hidden ? (
                <span className="dv-mark" title="Geheimnis-Datei: Inhalt wird nicht gezeigt">
                  verborgen
                </span>
              ) : p?.truncated ? (
                <span className="dv-mark" title="Der Vergleich ist zu groß und wurde gekürzt">
                  gekürzt
                </span>
              ) : null}
              {counts.get(f.path) ? (
                <span className="dv-ccount" title="Anmerkungen">
                  <MessageSquare size={11} strokeWidth={1.75} />
                  {counts.get(f.path)}
                </span>
              ) : null}
              {f.added || f.removed ? <Stat added={f.added} removed={f.removed} /> : null}
            </button>
            <button className="icon-btn sm dv-file-more" aria-label="Datei-Menü" title="Datei-Menü" onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), fileMenu(f))}>
              <Ellipsis size={14} strokeWidth={1.75} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ───────────── comments ─────────────

function CommentEditor({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Only scroll vertically: the note is sticky, a horizontal jump would hide the code.
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    const box = el.closest('.dv-note')?.getBoundingClientRect();
    const sc = el.closest('.dv-scroll');
    if (box && sc) {
      const view = sc.getBoundingClientRect();
      if (box.bottom > view.bottom - 8) sc.scrollTop += box.bottom - view.bottom + 24;
      else if (box.top < view.top) sc.scrollTop -= view.top - box.top + 24;
    }
  }, []);
  return (
    <div className="dv-note dv-editor">
      <textarea
        ref={ref}
        className="input"
        rows={3}
        value={text}
        placeholder="Was soll der Agent hier ändern?"
        aria-label="Anmerkung"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            diffActions.cancelEdit();
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            diffActions.saveComment(text);
          }
        }}
      />
      <div className="dv-editor-actions">
        <span className="muted dv-hint">Strg+Enter speichert</span>
        <button className="btn ghost sm" onClick={() => diffActions.cancelEdit()}>
          Abbrechen
        </button>
        <button className="btn sm" disabled={!text.trim()} onClick={() => diffActions.saveComment(text)}>
          Anmerkung speichern
        </button>
      </div>
    </div>
  );
}

function CommentNote({ c }: { c: DraftComment }) {
  return (
    <div className="dv-note" data-comment={c.id}>
      <MessageSquare size={13} strokeWidth={1.75} className="dv-note-icon" />
      <p>{c.text}</p>
      <span className="dv-note-actions">
        <button className="icon-btn sm" aria-label="Anmerkung bearbeiten" title="Anmerkung bearbeiten" onClick={() => diffActions.editComment(c.id)}>
          <Pencil size={13} strokeWidth={1.75} />
        </button>
        <button className="icon-btn sm" aria-label="Anmerkung löschen" title="Anmerkung löschen" onClick={() => diffActions.removeComment(c.id)}>
          <Trash2 size={13} strokeWidth={1.75} />
        </button>
      </span>
    </div>
  );
}

// ───────────── diff rows ─────────────

const Code = memo(function Code({ row, lang }: { row: LineRow; lang?: string }) {
  const parts = useMemo(() => withWords(highlightLine(row.text, lang), row.words), [row, lang]);
  return (
    <code className="dv-code">
      {parts.map((p, i) => (
        <span key={i} className={[p.cls, 'word' in p && p.word ? 'dv-word' : ''].filter(Boolean).join(' ') || undefined}>
          {p.text}
        </span>
      ))}
      {row.text === '' ? ' ' : null}
      {row.noEol ? <span className="dv-noeol" title="Kein Zeilenumbruch am Dateiende">⏎̸</span> : null}
    </code>
  );
});

const anchorOf = (file: string, r: LineRow): Anchor =>
  r.kind === 'del' ? { file, side: 'old', line: r.old!, quote: r.text } : { file, side: 'new', line: r.new!, quote: r.text };

const sameAnchor = (a: { side: string; line: number }, b: { side: string; line: number }) => a.side === b.side && a.line === b.line;

function Line({ file, row, lang }: { file: string; row: LineRow; lang?: string }) {
  return (
    <div className="dv-row" data-kind={row.kind}>
      <span className="dv-nums">
        <span className="dv-num">{row.old ?? ''}</span>
        <span className="dv-num">{row.new ?? ''}</span>
        <button className="dv-add" aria-label={`Anmerkung zu Zeile ${row.new ?? row.old}`} tabIndex={-1}
          // Focusing a button in the sticky gutter would scroll the diff sideways.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => diffActions.startComment(anchorOf(file, row))}
        >
          <Plus size={12} strokeWidth={2.25} />
        </button>
      </span>
      <span className="dv-sign" aria-hidden>
        {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
      </span>
      <Code row={row} lang={lang} />
    </div>
  );
}

function Gap({ file, gap }: { file: string; gap: GapRow }) {
  const loading = useDiff((s) => s.full[file] === 'loading');
  const failed = useDiff((s) => s.full[file] === 'failed');
  return (
    <div className="dv-row dv-gaprow">
      <button className="dv-gap" disabled={loading || failed} onClick={() => void diffActions.expand(file, gap.key)}>
        <span className="dv-gap-line" />
        <span>{failed ? 'Die übrigen Zeilen lassen sich hier nicht laden' : loading ? 'Lädt …' : `… ${plural(gap.count, 'unveränderte Zeile', 'unveränderte Zeilen')}`}</span>
        <span className="dv-gap-line" />
      </button>
    </div>
  );
}

function FileView() {
  const data = useDiff((s) => s.data);
  const selected = useDiff((s) => s.selected);
  const fullEntry = useDiff((s) => (selected ? s.full[selected] : undefined));
  const expandedList = useDiff((s) => (selected ? s.expanded[selected] : undefined));
  const comments = useDiff((s) => s.comments);
  const editing = useDiff((s) => s.editing);
  const file = data?.files.find((f) => f.path === selected);
  const patch = data?.patches.find((p) => p.path === selected);
  const parsed = useMemo(() => (patch?.patch ? parsePatch(patch.patch) : null), [patch]);
  const rows: Row[] = useMemo(() => {
    const full = typeof fullEntry === 'object' ? fullEntry : null;
    const expanded = new Set(expandedList ?? []);
    if (full) return displayRows(full, true, expanded);
    return parsed ? displayRows(parsed, false, expanded) : [];
  }, [parsed, fullEntry, expandedList]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0, left: 0 });
  }, [selected]);

  if (!file) return <div className="view-empty">Wähle links eine Datei.</div>;
  const lang = languageFor(file.path);
  const mine = comments.filter((c) => c.file === file.path);
  const undone = data?.undoneFiles?.includes(file.path);

  let body;
  if (patch?.hidden)
    body = <p className="dv-empty">Inhalt verborgen: Geheimnis-Datei. Sie wurde geändert; ihr Inhalt wird weder gesichert noch gezeigt, „Rückgängig“ lässt sie unberührt.</p>;
  else if (patch?.binary) body = <p className="dv-empty">Binärdatei, kein Textvergleich.</p>;
  else if (patch?.truncated && !patch.patch) body = <p className="dv-empty">Der Vergleich ist zu groß, um ihn hier zu zeigen.</p>;
  else if (!patch?.patch) body = <p className="dv-empty">{data?.exact ? 'Für diese Datei gibt es keinen Textvergleich.' : 'Ohne Sicherung gibt es hier keinen Textvergleich.'}</p>;
  else if (!rows.length) body = <p className="dv-empty">{file.status === 'renamed' ? 'Nur umbenannt, Inhalt unverändert.' : 'Keine Textänderung (nur Rechte oder leere Datei).'}</p>;
  else {
    body = (
      <div className="dv-scroll" ref={scroller}>
        <div className="dv-table">
          {rows.map((r, i) => {
            if (r.kind === 'gap') return <Gap key={`g${r.key}`} file={file.path} gap={r} />;
            const a = anchorOf(file.path, r);
            const notes = mine.filter((c) => sameAnchor(c, a));
            const editHere = editing && editing.file === file.path && sameAnchor(editing, a);
            return (
              <Fragment key={i}>
                <Line file={file.path} row={r} lang={lang} />
                {notes.map((c) => (editHere && editing.id === c.id ? <CommentEditor key={c.id} initial={c.text} /> : <CommentNote key={c.id} c={c} />))}
                {editHere && !editing.id ? <CommentEditor key="new" initial="" /> : null}
              </Fragment>
            );
          })}
        </div>
        {patch.truncated ? <p className="dv-empty">Der Vergleich ist sehr lang und wurde hier gekürzt.</p> : null}
      </div>
    );
  }

  return (
    <section className="dv-fileview" aria-label={file.path}>
      <header className="dv-filehead">
        <PathLabel path={file.path} />
        <span className="chip dv-status" data-status={file.status}>
          {STATUS[file.status].label}
        </span>
        {parsed?.oldPath && file.status === 'renamed' ? <span className="muted dv-from">aus {parsed.oldPath}</span> : null}
        {undone ? <span className="chip">zurückgesetzt</span> : null}
        <span className="dv-grow" />
        {file.added || file.removed ? <span className="muted dv-lines">{linesText(file.added, file.removed)}</span> : null}
        <button className="icon-btn" aria-label="Datei-Menü" title="Datei-Menü" onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), fileMenu(file))}>
          <Ellipsis size={15} strokeWidth={1.75} />
        </button>
      </header>
      {body}
    </section>
  );
}

// ───────────── panel ─────────────

function Hints() {
  const data = useDiff((s) => s.data);
  const scope = useDiff((s) => s.scope);
  const chat = useDiff((s) => s.chat);
  const messageId = useDiff((s) => s.messageId);
  // Why the turn has no shadow copy (stored with the turn's changes in the chat).
  const skipped = useChats((s) => (scope === 'turn' && messageId ? s.byPath[chat]?.chat?.messages.find((m) => m.id === messageId)?.changes?.skipped : undefined));
  if (!data) return null;
  const lines: string[] = [];
  // No backup of this turn: say what that means and what helps, in plain words.
  const noUndo = data.exact ? null : noUndoText(chat, skipped);
  if (noUndo) lines.push(`${noUndo.text} Gezeigt wird, was der Agent gemeldet hat.`);
  if (data.undone && scope === 'turn') lines.push('Dieser Zug ist rückgängig gemacht. „Wiederherstellen“ bringt seine Änderungen zurück.');
  if (data.worktree) lines.push('Alles, was die eigene Kopie seit dem Anlegen bzw. der letzten Übernahme geändert hat.');
  if (data.concurrent?.length)
    lines.push(
      `Währenddessen arbeiteten auch: ${data.concurrent.map((c) => `„${displayName(c)}“`).join(', ')} – ihre Änderungen können hier enthalten sein.`,
    );
  if (!lines.length) return null;
  return (
    <div className="dv-hints">
      {lines.map((l, i) => (
        <p key={l}>
          {l}
          {i === 0 && noUndo?.link ? (
            <button
              className="btn sm"
              onClick={() => {
                diffActions.close();
                request('link-folder', { folder: noUndo.link! });
              }}
            >
              Ordner verknüpfen …
            </button>
          ) : null}
        </p>
      ))}
    </div>
  );
}

function Footer() {
  const comments = useDiff((s) => s.comments);
  const note = useDiff((s) => s.note);
  const busy = useDiff((s) => s.busy);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
  }, [note]);
  const can = (comments.length > 0 || note.trim().length > 0) && !busy;
  return (
    <footer className="dv-foot">
      <textarea
        ref={ref}
        className="input dv-noteinput"
        rows={1}
        value={note}
        placeholder={comments.length ? 'Notiz zu allen Anmerkungen (optional)' : 'Notiz an den Agenten, oder Zeilen im Diff anmerken'}
        aria-label="Notiz an den Agenten"
        onChange={(e) => diffActions.setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && can) {
            e.preventDefault();
            void diffActions.send();
          }
        }}
      />
      <button className="btn primary" disabled={!can} onClick={() => void diffActions.send()}>
        An den Agenten senden
      </button>
    </footer>
  );
}

export function DiffPanel() {
  const chat = useDiff((s) => s.chat);
  const messageId = useDiff((s) => s.messageId);
  const scope = useDiff((s) => s.scope);
  const data = useDiff((s) => s.data);
  const loading = useDiff((s) => s.loading);
  const error = useDiff((s) => s.error);
  const busy = useDiff((s) => s.busy);
  const count = useDiff((s) => s.comments.length);
  const worktree = useChats((s) => s.byPath[chat]?.chat?.worktree);
  const panel = useRef<HTMLDivElement>(null);
  const enter = usePointerEntry();
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);

  const total = useMemo(() => (data?.files ?? []).reduce((a, f) => [a[0] + f.added, a[1] + f.removed], [0, 0]), [data]);
  const turnActions = scope === 'turn' && messageId && data?.exact && data.files.length > 0;

  return (
    <div className="dv-backdrop" data-enter={enter} onPointerDown={(e) => e.target === e.currentTarget && diffActions.close()}>
      <div ref={panel} className="dv-panel" data-enter={enter} role="dialog" aria-modal="true" aria-label="Änderungen" tabIndex={-1}>
        <header className="dv-head">
          <FileDiff size={16} strokeWidth={1.75} className="dv-head-icon" />
          <div className="dv-title">
            <h2>Änderungen</h2>
            <span className="muted">{displayName(chat)}</span>
          </div>
          <div className="segmented" role="group" aria-label="Umfang">
            <button aria-pressed={scope === 'turn'} disabled={!messageId} onClick={() => diffActions.setScope('turn')}>
              Dieser Zug
            </button>
            <button aria-pressed={scope === 'chat'} onClick={() => diffActions.setScope('chat')}>
              {worktree ? 'Eigene Kopie' : 'Alles in diesem Chat'}
            </button>
          </div>
          <span className="dv-grow" />
          {count ? <span className="dv-count">{plural(count, 'Anmerkung', 'Anmerkungen')}</span> : null}
          {turnActions ? (
            data.undone ? (
              <button className="btn ghost sm" disabled={busy} onClick={() => void diffActions.redo()}>
                <Redo2 size={14} strokeWidth={1.75} /> Wiederherstellen
              </button>
            ) : (
              <button className="btn ghost sm" disabled={busy} onClick={() => void diffActions.undo()}>
                <Undo2 size={14} strokeWidth={1.75} /> Zug rückgängig
              </button>
            )
          ) : null}
          <button className="icon-btn" aria-label="Schließen (Esc)" title="Schließen (Esc)" onClick={() => diffActions.close()}>
            <X size={16} strokeWidth={1.75} />
          </button>
        </header>
        <Hints />
        {error ? (
          <div className="view-empty">
            <strong>Die Änderungen lassen sich gerade nicht laden</strong>
            <span>{error}</span>
          </div>
        ) : !data ? (
          <div className="view-empty">{loading ? 'Lädt …' : null}</div>
        ) : data.files.length === 0 ? (
          <div className="view-empty">
            <strong>Keine Änderungen</strong>
            <span>{scope === 'turn' ? 'Diese Antwort hat im Arbeitsordner nichts verändert.' : 'Dieser Chat hat im Arbeitsordner bisher nichts verändert.'}</span>
            <button className="btn sm" onClick={() => diffActions.close()}>
              Zurück zum Chat
            </button>
          </div>
        ) : (
          <div className="dv-body">
            <nav className="dv-side">
              <div className="dv-side-head">
                <span>{plural(data.files.length, 'Datei', 'Dateien')}</span>
                {total[0] || total[1] ? <Stat added={total[0]} removed={total[1]} /> : null}
              </div>
              <FileList />
            </nav>
            <FileView />
          </div>
        )}
        <Footer />
      </div>
    </div>
  );
}
