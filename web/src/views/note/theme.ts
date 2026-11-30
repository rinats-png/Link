import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/** CodeMirror theme built only from CSS variables, so it follows light/dark and the accent without a rebuild. */
const editorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'transparent', fontSize: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font)', lineHeight: '1.7', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--text)', padding: '0' },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '1.5px' },
  '.cm-selectionBackground': { backgroundColor: 'var(--accent-soft) !important' },
  '&.cm-focused .cm-selectionBackground': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 28%, transparent) !important',
  },
  '.cm-placeholder': { color: 'var(--text-3)' },
});

/** Colours for code blocks (any language) and for markdown markup that is still visible. */
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: 'var(--accent)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--accent-2)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--warn)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--text-3)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.propertyName], color: 'var(--tone-codex)' },
  { tag: [t.typeName, t.className, t.tagName, t.namespace], color: 'var(--tone-demo)' },
  { tag: [t.attributeName, t.labelName], color: 'var(--tone-claude)' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: 'var(--text-2)' },
  { tag: [t.processingInstruction, t.meta], color: 'var(--text-3)' },
]);

export const noteTheme: Extension = [editorTheme, syntaxHighlighting(highlight)];
