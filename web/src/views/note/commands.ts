import { indentLess, indentMore } from '@codemirror/commands';
import { EditorSelection, type Extension } from '@codemirror/state';
import { EditorView, keymap, type Command } from '@codemirror/view';

/** Wraps the selection in `mk` (or removes the marker again when it is already wrapped). */
const wrap =
  (mk: string): Command =>
  (view) => {
    const { state } = view;
    const n = mk.length;
    view.dispatch(
      state.changeByRange((r) => {
        if (r.empty) {
          return { changes: { from: r.from, insert: mk + mk }, range: EditorSelection.cursor(r.from + n) };
        }
        const before = state.sliceDoc(r.from - n, r.from);
        const after = state.sliceDoc(r.to, r.to + n);
        // A single "*" next to another "*" is part of bold, not of italic.
        const nested = mk === '*' && (state.sliceDoc(r.from - 2, r.from - 1) === '*' || state.sliceDoc(r.to + 1, r.to + 2) === '*');
        if (before === mk && after === mk && !nested) {
          return {
            changes: [
              { from: r.from - n, to: r.from },
              { from: r.to, to: r.to + n },
            ],
            range: EditorSelection.range(r.from - n, r.to - n),
          };
        }
        return {
          changes: [
            { from: r.from, insert: mk },
            { from: r.to, insert: mk },
          ],
          range: EditorSelection.range(r.from + n, r.to + n),
        };
      }),
      { userEvent: 'input.format', scrollIntoView: true },
    );
    return true;
  };

const link: Command = (view) => {
  const { state } = view;
  view.dispatch(
    state.changeByRange((r) => {
      const text = state.sliceDoc(r.from, r.to);
      if (r.empty) return { changes: { from: r.from, insert: '[]()' }, range: EditorSelection.cursor(r.from + 1) };
      if (/^(https?:\/\/|www\.)\S+$/i.test(text)) {
        return { changes: { from: r.from, to: r.to, insert: `[](${text})` }, range: EditorSelection.cursor(r.from + 1) };
      }
      const urlFrom = r.from + text.length + 3;
      return { changes: { from: r.from, to: r.to, insert: `[${text}]()` }, range: EditorSelection.cursor(urlFrom) };
    }),
    { userEvent: 'input.format', scrollIntoView: true },
  );
  return true;
};

const LIST = /^(\s*)(?:[-*+]|\d+[.)])\s+/;
const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/;

/** Ticks a task line, turns a list line into a task, or a plain line into a task item. */
const toggleTask: Command = (view) => {
  const { state } = view;
  const changes: { from: number; to?: number; insert: string }[] = [];
  const seen = new Set<number>();
  for (const r of state.selection.ranges) {
    for (let l = state.doc.lineAt(r.from).number; l <= state.doc.lineAt(r.to).number; l++) {
      if (seen.has(l)) continue;
      seen.add(l);
      const line = state.doc.line(l);
      const t = TASK.exec(line.text);
      if (t) {
        const at = line.from + t[1].length + 1;
        changes.push({ from: at, to: at + 1, insert: t[2] === ' ' ? 'x' : ' ' });
      } else {
        const m = LIST.exec(line.text);
        if (m) changes.push({ from: line.from + m[0].length, insert: '[ ] ' });
        else {
          const indent = /^\s*/.exec(line.text)![0].length;
          changes.push({ from: line.from + indent, insert: '- [ ] ' });
        }
      }
    }
  }
  view.dispatch({ changes, userEvent: 'input.format' });
  return true;
};

const tab: Command = (view) => {
  const { state } = view;
  const multi = state.selection.ranges.some((r) => state.doc.lineAt(r.from).number !== state.doc.lineAt(r.to).number);
  const inList = state.selection.ranges.every((r) => LIST.test(state.doc.lineAt(r.from).text));
  if (multi || inList) return indentMore(view);
  view.dispatch(state.replaceSelection('  '));
  return true;
};

const keys = keymap.of([
  { key: 'Mod-b', run: wrap('**'), preventDefault: true },
  { key: 'Mod-i', run: wrap('*'), preventDefault: true },
  // Mod-K belongs to the command palette everywhere.
  { key: 'Mod-Shift-k', run: link, preventDefault: true, stopPropagation: true },
  { key: 'Mod-l', run: toggleTask, preventDefault: true },
  { key: 'Tab', run: tab },
  { key: 'Shift-Tab', run: indentLess },
  {
    key: 'Escape',
    run: (view) => {
      view.contentDOM.blur();
      return false;
    },
  },
]);

/** Typing * ~ = or ` over a selection wraps it instead of replacing it. */
const wrapOnType = EditorView.inputHandler.of((view, from, to, text) => {
  if (from === to || text.length !== 1 || !'*~=`'.includes(text)) return false;
  if (!view.state.selection.ranges.some((r) => !r.empty)) return false;
  return wrap(text)(view);
});

export const noteCommands: Extension = [keys, wrapOnType];
