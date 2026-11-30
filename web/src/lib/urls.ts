/**
 * The one check for web addresses that come from file content (canvas links, web files, notes, agent text).
 * Only http(s) ever reaches an iframe `src`, an `href` or `window.open`; `javascript:`, `data:`, `file:` … never do.
 */

interface Here {
  origin: string;
  hostname: string;
  port: string;
}

/**
 * "https://x.y/…" stays, "example.com" → https, "localhost:3000" / IP addresses / *.local → http.
 * Returns null for anything that is not an http(s) address with a host.
 */
export function safeHttpUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (!s || /[\s\u0000-\u001f]/.test(s)) return null;
  let url: string;
  const scheme = /^([a-z][a-z0-9+.-]*):(.*)$/i.exec(s);
  if (scheme && !/^\d/.test(scheme[2]!)) {
    // A scheme (not "host:port"): only http and https.
    if (!/^https?$/i.test(scheme[1]!) || !scheme[2]!.startsWith('//')) return null;
    url = s;
  } else if (/^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#]|$)/i.test(s) || /^[^/]+\.(local|localhost)(:\d+)?([/?#]|$)/i.test(s)) {
    url = 'http://' + s;
  } else {
    url = 'https://' + s;
  }
  try {
    const u = new URL(url);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
    return u.href;
  } catch {
    return null;
  }
}

const isLoop = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
/** The window's own host name (`windowHostFor`, server/security.ts). Under it the sign-in cookie of the app is sent, whatever the port. */
const WINDOW_HOST = /^aether-[0-9a-f]{16}\.localhost$/;
const bare = (h: string) => h.toLowerCase().replace(/\.$/, '');

/**
 * May `url` be framed with `allow-same-origin`? Never the app itself (also not via its loopback alias), because
 * a page of our own origin with scripts and same-origin is no sandbox at all. The one exception are vault files
 * (`/vault-raw/…`), whose responses carry a CSP sandbox that gives them an opaque origin again.
 * Also not the window's host name on another port (a page there would get the window cookie) and not any loopback
 * name on the app's own port.
 */
export function embeddable(url: string, here: Here = (globalThis as unknown as { location: Here }).location): boolean {
  try {
    const u = new URL(url, here.origin);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.origin === here.origin) return u.pathname.startsWith('/vault-raw/');
    const host = bare(u.hostname);
    if (WINDOW_HOST.test(host) || (host.endsWith('.localhost') && host === bare(here.hostname))) return false;
    return !(isLoop(host) && u.port === here.port);
  } catch {
    return false;
  }
}

/**
 * Pages served by this computer are framed `credentialless`: neither they nor any address they lead their frame to
 * (redirects included) get the browser's cookies — the window cookie is bound to a host name, not to a port.
 */
export function fromThisComputer(url: string): boolean {
  try {
    const host = bare(new URL(url).hostname);
    return isLoop(host) || /^127\./.test(host) || host === '0.0.0.0' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

/** Opens an address from file content in a new tab, if it is http(s). Returns false when it was refused. */
export function openExternal(input: unknown): boolean {
  const url = safeHttpUrl(input);
  if (!url) return false;
  (globalThis as unknown as { open(u: string, t: string, f: string): unknown }).open(url, '_blank', 'noopener,noreferrer');
  return true;
}

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Images that load by themselves in rendered Markdown: vault files and inline data. */
export function autoLoadImage(src: string): boolean {
  const s = src.trim();
  return s.startsWith('/vault-raw/') || /^data:image\//i.test(s) || /^blob:/i.test(s);
}

/**
 * HTML for a Markdown image. Vault and data images load directly; an image from elsewhere would tell its server
 * that (and when) the text was read, so it becomes a button "Bild von <host> laden" (lib: markdown.tsx loads it on click).
 */
export function imageHtml(href: string, title: string | null | undefined, alt: string): string {
  const t = title ? ` title="${escAttr(title)}"` : '';
  if (autoLoadImage(href)) return `<img src="${escAttr(href.trim())}" alt="${escAttr(alt)}"${t}>`;
  const url = safeHttpUrl(href);
  if (!url || !/^https?:\/\//i.test(href.trim())) return escAttr(alt);
  return `<button type="button" class="md-img-load" data-src="${escAttr(url)}" data-alt="${escAttr(alt)}"${t}>Bild von ${escAttr(new URL(url).host)} laden</button>`;
}
