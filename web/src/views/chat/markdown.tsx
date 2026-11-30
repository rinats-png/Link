import { memo, useDeferredValue, useMemo, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { Marked, type Token, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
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
import { autoLoadImage, imageHtml, safeHttpUrl } from '../../lib/urls';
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
      return `<div class="md-code"><div class="md-code-bar"><span>${esc(l)}</span><button type="button" class="md-copy">Kopieren</button></div><pre><code class="hljs">${html}</code></pre></div>`;
    },
    image({ href, title, text }: Tokens.Image) {
      const url = safeHttpUrl(href ?? '');
      if (url && allowedImages.has(url)) return `<img src="${esc(url)}" alt="${esc(text ?? '')}"${title ? ` title="${esc(title)}"` : ''}>`;
      return imageHtml(href ?? '', title, text ?? '');
    },
  },
});

// Own instance so the link hook below stays private to the chat.
const purify = DOMPurify(window);
purify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
  if (node.tagName === 'INPUT') node.setAttribute('disabled', '');
  // Raw <img> in the text: an outside image does not load by itself (see imageHtml).
  if (node.tagName === 'IMG') {
    const src = node.getAttribute('src') ?? '';
    const allowed = safeHttpUrl(src);
    if (!autoLoadImage(src) && !(allowed && allowedImages.has(allowed))) {
      node.removeAttribute('src');
      node.removeAttribute('srcset');
      const url = safeHttpUrl(src);
      if (url && /^https?:\/\//i.test(src.trim())) {
        node.setAttribute('data-src', url);
        node.setAttribute('class', 'md-img-blocked');
        node.setAttribute('title', `Bild von ${new URL(url).host} laden`);
      }
    }
  }
});

/** One sanitized HTML string per top-level block, so blocks that did not change are not touched while text streams in. */
export function renderBlocks(text: string): string[] {
  const tokens = md.lexer(text);
  const blocks = (tokens as Token[]).filter((t) => t.type !== 'space');
  return renderCached(blocks, tokens.links, blockCache, (t) =>
    purify.sanitize(md.parser(Object.assign([t], { links: tokens.links })), { ADD_ATTR: ['target'] }),
  );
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
  const pending = (e.target as HTMLElement).closest<HTMLElement>('.md-img-load, .md-img-blocked');
  if (pending) {
    e.preventDefault();
    allowImage(pending.dataset.src);
    return;
  }
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.md-copy');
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
