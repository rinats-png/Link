import { syntaxTree } from '@codemirror/language';
import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { openExternal } from '../../lib/urls';

/**
 * Live preview for markdown: styles the text in place and hides the markup characters on every line the
 * selection does not touch. Tables turn into a real table widget while the cursor is outside of them.
 * Everything is derived from the syntax tree, so the document text is never changed by the preview.
 */

const CODE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode']);

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-bullet';
    return el;
  }
}

class CheckWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-task-box' + (this.checked ? ' checked' : '');
    el.setAttribute('role', 'checkbox');
    el.setAttribute('aria-checked', String(this.checked));
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(el);
      const now = view.state.sliceDoc(pos + 1, pos + 2);
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: now === ' ' ? 'x' : ' ' } });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** Minimal inline renderer for table cells (bold, italic, strike, mark, code, links). Text only, never HTML. */
/** Longer cells stay plain text: the inline pattern is quadratic on input like 60,000 "[" (seconds of blocking). */
export const MAX_INLINE_CHARS = 2000;

/** Inline markup matches of a table cell; none for cells over MAX_INLINE_CHARS. */
export function inlineMatches(text: string): RegExpExecArray[] {
  if (text.length > MAX_INLINE_CHARS) return [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|~~[^~]+~~|==[^=]+==|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  return [...text.matchAll(re)] as RegExpExecArray[];
}

function renderInline(parent: HTMLElement, text: string) {
  let last = 0;
  for (const m of inlineMatches(text)) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const t = m[0];
    let el: HTMLElement;
    if (t.startsWith('**') || t.startsWith('__')) (el = document.createElement('strong')).textContent = t.slice(2, -2);
    else if (t.startsWith('~~')) (el = document.createElement('s')).textContent = t.slice(2, -2);
    else if (t.startsWith('==')) (el = document.createElement('mark')).textContent = t.slice(2, -2);
    else if (t.startsWith('`')) (el = document.createElement('code')).textContent = t.slice(1, -1);
    else if (t.startsWith('[')) {
      const [, label, href] = /\[([^\]]+)\]\(([^)\s]+)\)/.exec(t)!;
      el = document.createElement('span');
      el.className = 'cm-link';
      el.dataset.href = href;
      el.textContent = label;
    } else (el = document.createElement('em')).textContent = t.slice(1, -1);
    parent.append(el);
    last = m.index + t.length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

class TableWidget extends WidgetType {
  constructor(readonly src: string) {
    super();
  }
  eq(other: TableWidget) {
    return other.src === this.src;
  }
  toDOM(view: EditorView) {
    const lines = this.src.split('\n');
    const align = splitRow(lines[1] ?? '').map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
    const wrap = document.createElement('div');
    wrap.className = 'cm-table-wrap';
    const table = document.createElement('table');
    table.className = 'cm-table';
    const fill = (tr: HTMLTableRowElement, cells: string[], tag: 'th' | 'td') => {
      cells.forEach((c, i) => {
        const cell = document.createElement(tag);
        if (align[i]) cell.style.textAlign = align[i];
        renderInline(cell, c);
        tr.append(cell);
      });
    };
    const head = table.createTHead().insertRow();
    fill(head, splitRow(lines[0] ?? ''), 'th');
    const body = table.createTBody();
    for (const l of lines.slice(2)) fill(body.insertRow(), splitRow(l), 'td');
    wrap.append(table);
    wrap.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('.cm-link') && (e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      // Put the cursor at the end of the clicked row, which turns the widget back into source text.
      const tr = (e.target as HTMLElement).closest('tr');
      const rows = [...table.rows];
      const idx = tr ? rows.indexOf(tr) : 0;
      const start = view.state.doc.lineAt(view.posAtDOM(wrap));
      const line = view.state.doc.line(Math.min(view.state.doc.lines, start.number + (idx === 0 ? 0 : idx + 1)));
      view.dispatch({ selection: { anchor: line.to }, scrollIntoView: true });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

/** Markup stays hidden everywhere while the editor has no focus (like a read-only page). */
const focusEffect = StateEffect.define<boolean>();
const focused = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(focusEffect)) return e.value;
    return value;
  },
});

const bullet = Decoration.replace({ widget: new BulletWidget() });
const hidden = Decoration.replace({});
const dim = Decoration.mark({ class: 'cm-syntax' });
const lineDeco = (cls: string, style?: string) => Decoration.line({ attributes: style ? { class: cls, style } : { class: cls } });

function build(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  const doc = state.doc;
  const sel = state.selection.ranges;
  const hasFocus = state.field(focused);
  const touches = (from: number, to: number) => {
    if (!hasFocus) return false;
    const a = doc.lineAt(from).from;
    const b = doc.lineAt(to).to;
    return sel.some((r) => r.from <= b && r.to >= a);
  };
  /** Hides markup outside the cursor lines, dims it inside them. */
  const mark = (from: number, to: number, active: boolean) => {
    if (to <= from) return;
    out.push(active ? dim.range(from, to) : hidden.range(from, to));
  };
  const spaceAfter = (pos: number) => (doc.sliceString(pos, pos + 1) === ' ' ? pos + 1 : pos);
  const skip: [number, number][] = [];
  const listLines = new Map<number, { depth: number; first: boolean }>();

  syntaxTree(state).iterate({
    enter(n) {
      const name = n.name;
      const { from, to } = n;
      if (CODE_NODES.has(name)) skip.push([from, to]);
      let m: RegExpExecArray | null;

      if ((m = /^ATXHeading([1-6])$/.exec(name))) {
        out.push(lineDeco(`cm-h cm-h${m[1]}`).range(doc.lineAt(from).from));
      } else if ((m = /^SetextHeading([12])$/.exec(name))) {
        out.push(lineDeco(`cm-h cm-h${m[1]}`).range(doc.lineAt(from).from));
      } else if (name === 'HeaderMark') {
        if (n.node.parent?.name.startsWith('ATX')) {
          const end = spaceAfter(to);
          mark(from, end, end === to || touches(from, to));
        } else out.push(dim.range(from, to));
      } else if (name === 'StrongEmphasis') out.push(Decoration.mark({ class: 'cm-strong' }).range(from, to));
      else if (name === 'Emphasis') out.push(Decoration.mark({ class: 'cm-em' }).range(from, to));
      else if (name === 'Strikethrough') out.push(Decoration.mark({ class: 'cm-strike' }).range(from, to));
      else if (name === 'InlineCode') out.push(Decoration.mark({ class: 'cm-icode' }).range(from, to));
      else if (name === 'EmphasisMark' || name === 'StrikethroughMark' || (name === 'CodeMark' && n.node.parent?.name === 'InlineCode')) {
        mark(from, to, touches(from, to));
      } else if (name === 'FencedCode') {
        const first = doc.lineAt(from);
        const last = doc.lineAt(to);
        const active = touches(from, to);
        for (let l = first.number; l <= last.number; l++) {
          const line = doc.line(l);
          const edge = l === first.number ? ' cm-code-first' : l === last.number ? ' cm-code-last' : '';
          const isFence = l === first.number || (l === last.number && /^\s*(```|~~~)/.test(line.text));
          out.push(lineDeco('cm-codeblock' + edge + (isFence ? (active ? ' cm-fence-open' : ' cm-fence') : '')).range(line.from));
          if (isFence && !active && line.length) out.push(hidden.range(line.from, line.to));
          else if (isFence && line.length) out.push(dim.range(line.from, line.to));
        }
      } else if (name === 'CodeBlock') {
        const first = doc.lineAt(from).number;
        const last = doc.lineAt(to).number;
        for (let l = first; l <= last; l++)
          out.push(lineDeco('cm-codeblock' + (l === first ? ' cm-code-first' : '') + (l === last ? ' cm-code-last' : '')).range(doc.line(l).from));
      } else if (name === 'Blockquote') {
        for (let l = doc.lineAt(from).number; l <= doc.lineAt(to).number; l++) out.push(lineDeco('cm-quote').range(doc.line(l).from));
      } else if (name === 'QuoteMark') {
        const end = spaceAfter(to);
        mark(from, end, touches(from, to));
      } else if (name === 'ListItem') {
        let depth = 0;
        for (let p = n.node.parent; p; p = p.parent) if (p.name === 'ListItem') depth++;
        const first = doc.lineAt(from).number;
        for (let l = first; l <= doc.lineAt(to).number; l++) listLines.set(l, { depth, first: l === first });
      } else if (name === 'ListMark') {
        const isTask = n.node.nextSibling?.name === 'Task';
        const bulletMark = /^[-*+]$/.test(doc.sliceString(from, to));
        const end = spaceAfter(to);
        const ls = doc.lineAt(from).from;
        if (from > ls && !doc.sliceString(ls, from).trim()) out.push(Decoration.mark({ class: 'cm-indent' }).range(ls, from));
        if (isTask) out.push(hidden.range(from, end));
        else if (bulletMark && !touches(from, to)) out.push(bullet.range(from, end));
        else out.push(Decoration.mark({ class: 'cm-lmark' + (bulletMark ? '' : ' cm-lnum') }).range(from, end));
      } else if (name === 'TaskMarker') {
        const checked = /\[[xX]\]/.test(doc.sliceString(from, to));
        out.push(Decoration.replace({ widget: new CheckWidget(checked) }).range(from, to));
        if (checked && n.node.parent) out.push(Decoration.mark({ class: 'cm-task-done' }).range(to, n.node.parent.to));
      } else if (name === 'HorizontalRule') {
        const active = touches(from, to);
        out.push(lineDeco('cm-hr' + (active ? ' cm-hr-open' : '')).range(doc.lineAt(from).from));
        if (!active) out.push(hidden.range(from, to));
        else out.push(dim.range(from, to));
      } else if (name === 'Link' || name === 'Autolink') {
        const marks: { from: number; to: number }[] = [];
        let url: string | null = null;
        for (let c = n.node.firstChild; c; c = c.nextSibling) {
          if (c.name === 'LinkMark') marks.push({ from: c.from, to: c.to });
          else if (c.name === 'URL') url = doc.sliceString(c.from, c.to).replace(/^<|>$/g, '');
        }
        if (url && marks.length >= 2) {
          const active = touches(from, to);
          const textFrom = marks[0].to;
          const textTo = name === 'Link' ? marks[1].from : marks[marks.length - 1].from;
          if (textTo > textFrom) {
            out.push(Decoration.mark({ class: 'cm-link', attributes: { 'data-href': url } }).range(textFrom, textTo));
            mark(marks[0].from, marks[0].to, active);
            mark(textTo, to, active);
          }
        }
        return name === 'Autolink' ? false : undefined;
      } else if (name === 'URL' && n.node.parent?.name === 'Paragraph') {
        out.push(Decoration.mark({ class: 'cm-link', attributes: { 'data-href': doc.sliceString(from, to) } }).range(from, to));
      } else if (name === 'Image') {
        out.push(Decoration.mark({ class: 'cm-syntax' }).range(from, to));
        return false;
      } else if (name === 'Table') {
        skip.push([from, to]);
        if (!touches(from, to)) {
          out.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(from, to)), block: true }).range(from, to));
        } else {
          for (let l = doc.lineAt(from).number; l <= doc.lineAt(to).number; l++) out.push(lineDeco('cm-table-src').range(doc.line(l).from));
        }
        return false;
      }
      return undefined;
    },
  });

  for (const [l, info] of listLines) {
    const pad = `${(info.depth * 1.6 + 1.5).toFixed(2)}em`;
    out.push(lineDeco('cm-li', `padding-left:${pad};${info.first ? 'text-indent:-1.5em' : ''}`).range(doc.line(l).from));
  }

  // ==highlight== is not part of the markdown grammar: find it per line, outside of code.
  for (let l = 1; l <= doc.lines; l++) {
    const line = doc.line(l);
    if (!line.text.includes('==')) continue;
    for (const m of line.text.matchAll(/==(?=\S)(.+?)(?<=\S)==/g)) {
      const a = line.from + m.index;
      const b = a + m[0].length;
      if (skip.some(([f, t]) => a >= f && b <= t)) continue;
      const active = touches(a, b);
      mark(a, a + 2, active);
      out.push(Decoration.mark({ class: 'cm-hl' }).range(a + 2, b - 2));
      mark(b - 2, b, active);
    }
  }
  return Decoration.set(out, true);
}

const decorations = StateField.define<DecorationSet>({
  create: (state) => build(state),
  update(value, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.effects.some((e) => e.is(focusEffect)) ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState)
    )
      return build(tr.state);
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export const livePreview = [focused, decorations, EditorView.focusChangeEffect.of((_s, f) => focusEffect.of(f))];

/** Ctrl/Cmd+click on a link opens it in a new tab. */
export const linkClicks = EditorView.domEventHandlers({
  mousedown(e) {
    const el = (e.target as HTMLElement).closest?.('.cm-link') as HTMLElement | null;
    const href = el?.dataset.href;
    if (!el || !href || !(e.ctrlKey || e.metaKey)) return false;
    if (/^mailto:/i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
    else openExternal(href);
    e.preventDefault();
    return true;
  },
});
