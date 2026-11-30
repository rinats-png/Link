import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/** CodeMirror theme from CSS variables only, so light/dark and the accent follow without a rebuild. */
const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'transparent', fontSize: 'var(--fs-sm)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6', overflow: 'auto', fontVariantLigatures: 'none' },
  '.cm-content': { caretColor: 'var(--text)', padding: 'var(--s2) 0' },
  '.cm-line': { padding: '0 var(--s3) 0 var(--s2)' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--text-3)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 var(--s2) 0 var(--s3)', minWidth: '3ch' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in oklab, var(--surface-3) 45%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-2)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '1.5px' },
  '.cm-selectionBackground': { backgroundColor: 'var(--accent-soft) !important' },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'color-mix(in oklab, var(--accent) 28%, transparent) !important' },
  '.cm-matchingBracket': { backgroundColor: 'var(--surface-3)', outline: '1px solid var(--line-strong)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface-3)', border: 'none', color: 'var(--text-2)' },
  '.cm-flash': { backgroundColor: 'color-mix(in oklab, var(--accent) 22%, transparent)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in oklab, var(--warn) 28%, transparent)', outline: 'none' },
  '.cm-searchMatch-selected': { backgroundColor: 'color-mix(in oklab, var(--accent) 40%, transparent)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in oklab, var(--accent-2) 20%, transparent)' },
  // search panel (Ctrl+F)
  '.cm-panels': { backgroundColor: 'var(--surface-2)', color: 'var(--text-2)', border: 'none' },
  '.cm-panels-top': { borderBottom: '1px solid var(--line)' },
  '.cm-panel.cm-search': { padding: 'var(--s2) var(--s3)', fontSize: 'var(--fs-sm)', fontFamily: 'var(--font)' },
  '.cm-panel.cm-search input.cm-textfield': {
    height: '24px',
    margin: '0 var(--s1) 0 0',
    padding: '0 var(--s2)',
    border: '1px solid var(--line)',
    borderRadius: 'var(--r-sm)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontFamily: 'var(--font)',
  },
  '.cm-panel.cm-search input.cm-textfield:focus': { borderColor: 'var(--accent-line)', outline: 'none' },
  '.cm-panel.cm-search button.cm-button': {
    height: '24px',
    margin: '0 var(--s1) 0 0',
    padding: '0 var(--s2)',
    border: 'none',
    borderRadius: 'var(--r-sm)',
    backgroundImage: 'none',
    backgroundColor: 'var(--surface-3)',
    color: 'var(--text-2)',
    cursor: 'pointer',
  },
  '.cm-panel.cm-search button.cm-button:hover': { backgroundColor: 'var(--line-strong)', color: 'var(--text)' },
  '.cm-panel.cm-search label': { color: 'var(--text-2)', marginRight: 'var(--s2)' },
  '.cm-panel.cm-search [name=close]': { color: 'var(--text-3)', backgroundColor: 'transparent', fontSize: '16px' },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: 'var(--accent)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--accent-2)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--warn)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--text-3)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.propertyName], color: 'var(--tone-codex)' },
  { tag: [t.typeName, t.className, t.tagName, t.namespace], color: 'var(--tone-demo)' },
  { tag: [t.attributeName, t.labelName], color: 'var(--tone-claude)' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: 'var(--text-2)' },
  { tag: [t.heading], color: 'var(--text)', fontWeight: '600' },
  { tag: [t.link, t.url], color: 'var(--tone-codex)' },
  { tag: [t.processingInstruction, t.meta], color: 'var(--text-3)' },
]);

export const codeTheme: Extension = [theme, syntaxHighlighting(highlight)];
