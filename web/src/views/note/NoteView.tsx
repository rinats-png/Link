import { useEffect, useRef, useState } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { json } from '@codemirror/lang-json';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { LanguageDescription, indentUnit, type LanguageSupport } from '@codemirror/language';
import { Annotation, EditorState, Transaction } from '@codemirror/state';
import { EditorView, drawSelection, keymap, placeholder } from '@codemirror/view';
import type { ViewProps } from '../registry';
import { api } from '../../lib/api';
import { subscribe } from '../../lib/ws';
import { useFileText, useVault } from '../../store/vault';
import { noteCommands } from './commands';
import { linkClicks, livePreview } from './livePreview';
import { noteTheme } from './theme';
import './note.css';

const external = Annotation.define<boolean>();

const lang = (names: string[], support: () => LanguageSupport) =>
  LanguageDescription.of({ name: names[0], alias: names, load: async () => support() });
const codeLanguages = [
  lang(['javascript', 'js', 'jsx', 'mjs'], () => javascript()),
  lang(['typescript', 'ts', 'tsx'], () => javascript({ typescript: true, jsx: true })),
  lang(['json', 'jsonc'], () => json()),
  lang(['css'], () => css()),
  lang(['html', 'xml', 'svg'], () => html()),
  lang(['python', 'py'], () => python()),
];

const nf = new Intl.NumberFormat('de-DE');

// One shared subscription and one set of key listeners for all open notes (a board can show many).

const watchers = new Map<string, Set<() => void>>();
let unsubscribeWs: (() => void) | null = null;

/** Calls `fn` when the server reports a change of `path`. */
function onFileChanged(path: string, fn: () => void): () => void {
  let set = watchers.get(path);
  if (!set) watchers.set(path, (set = new Set()));
  set.add(fn);
  unsubscribeWs ??= subscribe((e) => {
    if (e.type !== 'vault.changed') return;
    for (const p of e.paths) watchers.get(p)?.forEach((f) => f());
  });
  return () => {
    set.delete(fn);
    if (!set.size) watchers.delete(path);
    if (!watchers.size && unsubscribeWs) (unsubscribeWs(), (unsubscribeWs = null));
  };
}

let modUsers = 0;
const setMod = (e: KeyboardEvent) => document.documentElement.classList.toggle('mod-down', e.ctrlKey || e.metaKey);
const clearMod = () => document.documentElement.classList.remove('mod-down');

/** Links show a pointer only while Ctrl/Cmd is held (that is what opens them): one listener set while notes are open. */
function trackModKey(): () => void {
  if (modUsers++ === 0) {
    window.addEventListener('keydown', setMod);
    window.addEventListener('keyup', setMod);
    window.addEventListener('blur', clearMod);
  }
  return () => {
    if (--modUsers > 0) return;
    window.removeEventListener('keydown', setMod);
    window.removeEventListener('keyup', setMod);
    window.removeEventListener('blur', clearMod);
    clearMod();
  };
}
const wordsOf = (s: string) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;

interface Counts {
  words: number;
  chars: number;
  selWords: number;
  selChars: number;
}

/** Replaces only the part of the document that differs, so cursor and scroll position stay where they are. */
function applyExternal(view: EditorView, next: string) {
  const cur = view.state.doc.toString();
  if (cur === next) return;
  let a = 0;
  while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
  let ea = cur.length;
  let eb = next.length;
  while (ea > a && eb > a && cur[ea - 1] === next[eb - 1]) (ea--, eb--);
  view.dispatch({
    changes: { from: a, to: ea, insert: next.slice(a, eb) },
    annotations: [external.of(true), Transaction.addToHistory.of(false)],
  });
}

export function NoteView({ path, mode, active }: ViewProps) {
  const { loaded, error, saveError, setText } = useFileText(path);
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const typed = useRef(false);
  const written = useRef<string[]>([]);
  const [counts, setCounts] = useState<Counts>({ words: 0, chars: 0, selWords: 0, selChars: 0 });
  const [conflict, setConflictState] = useState<string | null>(null);
  const conflictRef = useRef<string | null>(null);
  const setConflict = (disk: string | null) => {
    conflictRef.current = disk;
    setConflictState(disk);
  };
  const [wide, setWide] = useState(true);
  const setTextRef = useRef(setText);
  setTextRef.current = setText;

  const remember = (text: string) => {
    written.current = [...written.current.slice(-19), text];
  };

  useEffect(() => {
    if (!loaded || viewRef.current || !host.current) return;
    const initial = useVault.getState().files[path]?.content ?? '';
    let raf = 0;
    const updateCounts = (state: EditorState) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const text = state.doc.toString();
        const selText = state.selection.ranges.map((r) => state.sliceDoc(r.from, r.to)).join(' ');
        setCounts({ words: wordsOf(text), chars: text.length, selWords: wordsOf(selText), selChars: selText.length });
      });
    };
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          indentUnit.of('  '),
          markdown({ base: markdownLanguage, codeLanguages }),
          livePreview,
          linkClicks,
          noteTheme,
          noteCommands,
          placeholder('Schreib los …'),
          EditorView.contentAttributes.of({ 'aria-label': 'Notiz', spellcheck: 'true', lang: 'de' }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((t) => t.annotation(external))) {
              const text = u.state.doc.toString();
              typed.current = true;
              // While the user decides about an outside change, typing stays in the editor only.
              if (conflictRef.current === null) {
                remember(text);
                setTextRef.current(text);
              }
            }
            if (u.docChanged || u.selectionSet) updateCounts(u.state);
          }),
        ],
      }),
    });
    viewRef.current = view;
    updateCounts(view.state);
    return () => {
      cancelAnimationFrame(raf);
      view.destroy();
      viewRef.current = null;
    };
    // The editor lives as long as the note is shown; text flows in through applyExternal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, path]);

  // Focus: tabs and focus tiles take the keyboard; on a canvas the user clicks into the text.
  useEffect(() => {
    if (loaded && active && mode !== 'canvas') viewRef.current?.focus();
  }, [loaded, active, mode]);

  // Changes made by someone else (an agent, another editor): follow in place, or ask when the user has unsaved typing.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const check = async () => {
      const view = viewRef.current;
      if (!view) return;
      let disk: string;
      try {
        disk = (await api.vault.read(path)).content;
      } catch {
        return;
      }
      // Meanwhile the note may have been closed or its editor rebuilt.
      if (gone || viewRef.current !== view) return;
      const mine = view.state.doc.toString();
      if (disk === mine) {
        typed.current = false;
        setConflict(null);
        return;
      }
      if (written.current.includes(disk)) return;
      if (typed.current && useVault.getState().files[path]?.dirty) {
        // Re-aim the pending save at the outside text so it cannot overwrite it before the user has chosen.
        useVault.getState().saveFileDebounced(path, disk);
        remember(disk);
        setConflict(disk);
      } else {
        applyExternal(view, disk);
        typed.current = false;
        setConflict(null);
      }
    };
    const off = onFileChanged(path, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void check(), 0);
    });
    return () => {
      gone = true;
      off();
      clearTimeout(timer);
    };
  }, [path]);

  // Footer only when there is room for it.
  useEffect(() => {
    const el = root.current;
    if (!el || mode !== 'canvas') return;
    const ro = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 360 && entry.contentRect.height >= 200));
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  useEffect(trackModKey, []);

  // A save of ours met a newer version on disk (409): the store holds the disk text now; ask as for any outside change.
  const storeConflict = useVault((s) => (s.files[path]?.conflict ? s.files[path].content : null));
  useEffect(() => {
    if (storeConflict === null) return;
    useVault.getState().clearConflict(path);
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === storeConflict) return;
    remember(storeConflict);
    setConflict(storeConflict);
  }, [storeConflict, path]);

  // A selected canvas note scrolls itself instead of panning/zooming the canvas.
  useEffect(() => {
    const el = root.current;
    if (!el || mode !== 'canvas' || !active) return;
    const stop = (e: WheelEvent) => e.stopPropagation();
    el.addEventListener('wheel', stop, { passive: true });
    return () => el.removeEventListener('wheel', stop);
  }, [mode, active]);

  const keepMine = () => {
    const view = viewRef.current;
    if (!view) return;
    const mine = view.state.doc.toString();
    remember(mine);
    setConflict(null);
    void useVault.getState().saveFile(path, mine).catch(() => undefined); // a failure shows as saveError
  };
  const reload = async () => {
    const view = viewRef.current;
    if (!view || conflict === null) return;
    const disk = conflict;
    remember(disk);
    setConflict(null);
    typed.current = false;
    // Writing the disk text through the store drops the pending (older) save of the user's typing.
    await useVault.getState().saveFile(path, disk).catch(() => undefined);
    applyExternal(view, disk);
  };

  if (error) return <div className="view-empty">{error}</div>;
  if (!loaded) return <div className="view-empty">Lädt …</div>;

  const showFooter = mode !== 'canvas' || wide;
  const hasSel = counts.selChars > 0;
  return (
    <div ref={root} className={`note-view mode-${mode}${active ? ' is-active' : ''}`}>
      {conflict !== null ? (
        <div className="note-banner" role="status">
          <span>Die Datei wurde von außen geändert</span>
          <button className="btn sm ghost" onClick={keepMine}>
            Meine behalten
          </button>
          <button className="btn sm" onClick={() => void reload()}>
            Neu laden
          </button>
        </div>
      ) : null}
      {saveError && conflict === null ? (
        <div className="note-banner" role="alert">
          <span>Nicht gespeichert: {saveError}</span>
          <button className="btn sm" onClick={() => void useVault.getState().retrySave(path).catch(() => undefined)}>
            Erneut versuchen
          </button>
        </div>
      ) : null}
      <div ref={host} className="note-editor" />
      {showFooter ? (
        <div className="note-footer">
          {hasSel
            ? `${nf.format(counts.selWords)} von ${nf.format(counts.words)} ${counts.words === 1 ? 'Wort' : 'Wörtern'}`
            : `${nf.format(counts.words)} ${counts.words === 1 ? 'Wort' : 'Wörter'}`}
          {' · '}
          {nf.format(hasSel ? counts.selChars : counts.chars)}
          {hasSel ? ` von ${nf.format(counts.chars)}` : ''} Zeichen
        </div>
      ) : null}
    </div>
  );
}
