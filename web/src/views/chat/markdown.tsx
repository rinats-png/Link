import { memo, useDeferredValue, useMemo, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { Marked, type Token, type Tokens } from 'marked';
import DOMPurify, { type Config } from 'dompurify';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { copyText } from './util';
import { safeHttpUrl } from '../../lib/urls';
import { Lru, renderCached } from './blockCache';

const LANGS = { bash, c, cpp, csharp, css, diff, go, java, javascript, json, markdown, php, python, ruby, rust, sql, typescript, xml, yaml };
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const md = new Marked({ gfm: true });
md.use({
  renderer: {
    code({ text, lang }: Tokens.Code) {
      const l = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      const html = l && hljs.getLanguage(l) ? hljs.highlight(text, { language: l, ignoreIllegals: true }).value : esc(text);
      // The copy button is added after sanitizing (see sanitize): content cannot bring buttons along.
      return `<div class="md-code"><div class="md-code-bar"><span>${esc(l)}</span></div><pre><code class="hljs">${html}</code></pre></div>`;
    },
  },
});

/**
 * Agent and note text is shown, never obeyed: what stays after sanitizing asks no foreign address by being displayed
 * and sends nothing anywhere. So the lists are closed (what Markdown needs, nothing that loads or submits: no media,
 * SVG, forms, buttons, `style`, `srcset`, `data-*`), and the only elements that react to a click — the copy button
 * and "Bild von … laden" — are created here, after sanitizing, as <button>, which content cannot contain.
 */
const SANITIZE = {
  ALLOWED_TAGS: [
    'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em',
    'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q',
    's', 'samp', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'var', 'wbr',
  ],
  ALLOWED_ATTR: ['href', 'title', 'alt', 'src', 'class', 'align', 'colspan', 'rowspan', 'start', 'type', 'checked', 'disabled', 'open', 'width', 'height', 'lang', 'dir'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true as const,
} satisfies Config;

/** Classes of this renderer and of highlight.js; any other class from the content could dress it up as part of the app. */
const OWN_CLASS = /^(hljs(-[\w-]+)?|language-[\w-]+|[a-z]+_|md-code|md-code-bar)$/;

/**
 * The address under which an image loads by itself, or null: a vault file (`/vault-raw/…`, normalized, and still
 * below that folder afterwards — no `..`, however it is spelled), inline image data, or a blob of this page.
 */
function selfLoadingImage(src: string): string | null {
  if (/^data:image\//i.test(src) || /^blob:/i.test(src)) return src;
  if (!src.startsWith('/vault-raw/')) return null;
  try {
    const u = new URL(src, location.origin);
    if (!u.pathname.startsWith('/vault-raw/') || /\\|(^|\/)\.\.(\/|$)/.test(decodeURIComponent(u.pathname))) return null;
    return u.pathname + u.search;
  } catch {
    return null;
  }
}

/** Images of the block being sanitized that may not load: element → outside address to offer (null: none). */
const blockedImages = new WeakMap<Element, string | null>();

// Own instance so the hooks below stay private to the chat.
const purify = DOMPurify(window);
purify.addHook('uponSanitizeAttribute', (node, data) => {
  // DOMPurify's address rule knows no blob:; whether the image loads is decided below.
  if (node.tagName === 'IMG' && data.attrName === 'src' && /^blob:/i.test(data.attrValue.trim())) data.forceKeepAttr = true;
});
purify.addHook('afterSanitizeAttributes', (node) => {
  const own = (node.getAttribute('class') ?? '').split(/\s+/).filter((c) => OWN_CLASS.test(c)).join(' ');
  if (own) node.setAttribute('class', own);
  else node.removeAttribute('class');
  if (node.tagName === 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
  // Task lists only: any other input (type=image loads its src) goes.
  if (node.tagName === 'INPUT') {
    if (node.getAttribute('type') === 'checkbox') node.setAttribute('disabled', '');
    else node.remove();
  }
  if (node.tagName !== 'IMG') {
    node.removeAttribute('src');
    return;
  }
  // An image from elsewhere would tell its server that (and when) the text was read: it loads only after a click.
  const raw = (node.getAttribute('src') ?? '').trim();
  const outside = /^https?:\/\//i.test(raw) ? safeHttpUrl(raw) : null;
  const src = selfLoadingImage(raw) ?? (outside && allowedImages.has(outside) ? outside : null);
  if (src) {
    node.setAttribute('src', src);
  } else {
    node.removeAttribute('src');
    blockedImages.set(node, outside);
  }
});

function sanitize(html: string): string {
  const frag = purify.sanitize(html, SANITIZE);
  const doc = frag.ownerDocument;
  const button = (cls: string, label: string) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    return b;
  };
  for (const bar of frag.querySelectorAll('.md-code > .md-code-bar')) bar.append(button('md-copy', 'Kopieren'));
  for (const img of frag.querySelectorAll('img')) {
    const outside = blockedImages.get(img);
    if (outside === undefined) continue;
    if (outside === null) {
      img.replaceWith(img.getAttribute('alt') ?? '');
      continue;
    }
    const load = button('md-img-load', `Bild von ${new URL(outside).host} laden`);
    load.dataset.src = outside;
    const title = img.getAttribute('title');
    if (title) load.title = title;
    img.replaceWith(load);
  }
  const box = doc.createElement('div');
  box.append(frag);
  return box.innerHTML;
}

/** One sanitized HTML string per top-level block, so blocks that did not change are not touched while text streams in. */
export function renderBlocks(text: string): string[] {
  const tokens = md.lexer(text);
  const blocks = (tokens as Token[]).filter((t) => t.type !== 'space');
  return renderCached(blocks, tokens.links, blockCache, (t) => sanitize(md.parser(Object.assign([t], { links: tokens.links }))));
}

/** Rendered blocks by source; shared by all messages (an unchanged block is not rendered again on the next delta). */
const blockCache = new Lru<string>(800);

/** Drops the rendered blocks, e.g. when a rendering rule changes. */
export const clearBlockCache = () => blockCache.clear();

const Block = memo(function Block({ html }: { html: string }) {
  return <div className="md-block" dangerouslySetInnerHTML={{ __html: html }} />;
});

/**
 * Outside images the user chose to load ("Bild von … laden"), for this page session. The rendered HTML depends on
 * this set, so a change empties the block cache and re-renders every message: the image stays when the message
 * is rendered again (scrolling, another tab, the next delta), not only in the clicked DOM node.
 */
const allowedImages = new Set<string>();
let imageVersion = 0;
const imageListeners = new Set<() => void>();
const subscribeImages = (fn: () => void) => (imageListeners.add(fn), () => void imageListeners.delete(fn));

export function allowImage(raw: string | undefined): void {
  const url = safeHttpUrl(raw);
  if (!url || allowedImages.has(url)) return;
  allowedImages.add(url);
  clearBlockCache();
  imageVersion++;
  imageListeners.forEach((fn) => fn());
}

function onClick(e: MouseEvent<HTMLDivElement>) {
  // Only <button>: the sanitizer lets none through, so these are the ones made in sanitize().
  const target = e.target as HTMLElement;
  const load = target.closest<HTMLButtonElement>('button.md-img-load');
  if (load) {
    // the image may sit inside a link: loading it must not follow that link
    e.preventDefault();
    allowImage(load.dataset.src);
    return;
  }
  const btn = target.closest<HTMLButtonElement>('button.md-copy');
  if (!btn) return;
  const code = btn.closest('.md-code')?.querySelector('code')?.textContent ?? '';
  void copyText(code).then(() => {
    btn.textContent = 'Kopiert';
    setTimeout(() => (btn.textContent = 'Kopieren'), 1200);
  });
}

/** One line with its `code` spans set as code instead of showing the backticks (step labels, search snippets, card titles). */
export function inlineCode(text: string): ReactNode {
  const parts = text.split('`');
  if (parts.length < 3 || parts.length % 2 === 0) return text;
  return parts.map((part, i) => (i % 2 ? <code key={i} className="ic">{part}</code> : part));
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const deferred = useDeferredValue(text);
  const images = useSyncExternalStore(subscribeImages, () => imageVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `images` invalidates the rendering (see allowImage)
  const blocks = useMemo(() => renderBlocks(deferred), [deferred, images]);
  return (
    <div className="md" onClick={onClick}>
      {blocks.map((html, i) => (
        <Block key={i} html={html} />
      ))}
    </div>
  );
});
