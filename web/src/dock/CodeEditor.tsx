import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, type LanguageSupport } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { extname } from '../lib/paths';
import { codeTheme } from './codeTheme';

export interface EditorHandle {
  getText(): string;
  /** Replaces the whole text, keeping the caret and scroll where they were as far as the change allows. */
  setText(text: string): void;
  gotoLine(line: number): void;
  focus(): void;
}

const external = Annotation.define<boolean>();
const flash = StateEffect.define<number | null>();
const flashField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(flash)) deco = e.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: 'cm-flash' }).range(e.value)]);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function languageFor(path: string): LanguageSupport | null {
  switch (extname(path).toLowerCase()) {
    case '.js':
    case '.mjs':
    case '.cjs':
      return javascript();
    case '.jsx':
      return javascript({ jsx: true });
    case '.ts':
    case '.mts':
    case '.cts':
      return javascript({ typescript: true });
    case '.tsx':
      return javascript({ typescript: true, jsx: true });
    case '.json':
    case '.jsonc':
    case '.canvas':
      return json();
    case '.css':
      return css();
    case '.html':
    case '.htm':
    case '.svg':
    case '.xml':
      return html();
    case '.md':
    case '.mdx':
      return markdown();
    case '.py':
      return python();
    default:
      return null;
  }
}

/** Text editor with line numbers and highlighting for project files. Mounted once per open file. */
export function CodeEditor({
  path,
  initial,
  onChange,
  onSave,
  handle,
}: {
  path: string;
  initial: string;
  onChange(text: string): void;
  onSave(): void;
  handle: Ref<EditorHandle>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef({ onChange, onSave });
  cb.current = { onChange, onSave };
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const lang = languageFor(path);
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      foldGutter(),
      history(),
      drawSelection(),
      EditorView.lineWrapping,
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      flashField,
      keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (cb.current.onSave(), true) }, ...searchKeymap, ...foldKeymap, ...historyKeymap, ...defaultKeymap]),
      codeTheme,
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(external))) cb.current.onChange(u.state.doc.toString());
      }),
      ...(lang ? [lang] : []),
    ];
    const v = new EditorView({ parent: host.current!, state: EditorState.create({ doc: initial, extensions }) });
    view.current = v;
    return () => {
      clearTimeout(flashTimer.current);
      v.destroy();
      view.current = null;
    };
    // The editor is created once per file; later text arrives through the handle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useImperativeHandle(
    handle,
    () => ({
      getText: () => view.current?.state.doc.toString() ?? '',
      setText(text) {
        const v = view.current;
        if (!v) return;
        const old = v.state.doc.toString();
        if (old === text) return;
        let from = 0;
        while (from < old.length && from < text.length && old[from] === text[from]) from++;
        let endOld = old.length;
        let endNew = text.length;
        while (endOld > from && endNew > from && old[endOld - 1] === text[endNew - 1]) {
          endOld--;
          endNew--;
        }
        v.dispatch({ changes: { from, to: endOld, insert: text.slice(from, endNew) }, annotations: external.of(true) });
      },
      gotoLine(line) {
        const v = view.current;
        if (!v) return;
        const n = Math.min(Math.max(1, Math.floor(line)), v.state.doc.lines);
        const l = v.state.doc.line(n);
        v.dispatch({ selection: { anchor: l.from }, effects: [EditorView.scrollIntoView(l.from, { y: 'center' }), flash.of(l.from)] });
        clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => view.current?.dispatch({ effects: flash.of(null) }), 1800);
      },
      focus: () => view.current?.focus(),
    }),
    [],
  );

  return <div className="dock-editor" ref={host} />;
}
