import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, X } from 'lucide-react';
import type { WebFile } from '@shared/types';
import type { ViewProps } from '../registry';
import { registerEntryActions } from '../actions';
import { api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { useFileJson } from '../../store/vault';
import { promptDialog, toast } from '../../ui/overlays';
import './web.css';

const LOAD_HINT_MS = 5000;
const HINT_KEY = 'tessera.web.hint-dismissed';

/** "example.com" → https, "localhost:3000" / IP addresses → http. Returns null for anything that is no web address. */
export function normalizeAddress(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  let url = s;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    if (!/^https?:\/\//i.test(s)) return null;
  } else if (/^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#]|$)/i.test(s) || /^[^/]+\.(local|localhost)(:\d+)?([/?#]|$)/i.test(s)) {
    url = 'http://' + s;
  } else {
    url = 'https://' + s;
  }
  try {
    const u = new URL(url);
    return u.hostname ? u.href : null;
  } catch {
    return null;
  }
}

const isLocalHost = (h: string) => h === 'localhost' || h === '[::1]' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /\.local(host)?$/.test(h);

/**
 * allow-same-origin is only safe for foreign origins. Never frame the app itself (also not via its loopback alias);
 * the one exception are vault files, whose responses carry a CSP sandbox that gives them an opaque origin again.
 */
export function embeddable(url: string): boolean {
  try {
    const u = new URL(url, location.href);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.origin === location.origin) return u.pathname.startsWith('/vault-raw/');
    const loop = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
    return !(loop(u.hostname) && loop(location.hostname) && u.port === location.port);
  } catch {
    return false;
  }
}

function openExternal(url: string) {
  if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
}

interface Controls {
  reload(): void;
}
const mounted = new Map<string, Set<Controls>>();

export function WebView({ path, mode, active }: ViewProps) {
  const { data, loaded, error, update } = useFileJson<WebFile>(path);
  const url = data?.url ?? '';
  const frame = useRef<HTMLIFrameElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [loadedFrame, setLoadedFrame] = useState(false);
  const [slow, setSlow] = useState(false);
  const [hintOff, setHintOff] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) === '1';
    } catch {
      return false;
    }
  });
  // Pages the user typed into the bar; navigation inside the page itself cannot be seen from outside.
  const [stack, setStack] = useState<{ items: string[]; at: number }>({ items: [], at: -1 });

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    const ctl: Controls = { reload };
    const set = mounted.get(path) ?? new Set();
    set.add(ctl);
    mounted.set(path, set);
    return () => {
      set.delete(ctl);
      if (!set.size) mounted.delete(path);
    };
  }, [path, reload]);

  useEffect(() => {
    if (!url) return;
    setStack((s) => (s.items[s.at] === url ? s : { items: [...s.items.slice(0, s.at + 1), url], at: s.at + 1 }));
  }, [url]);

  useEffect(() => {
    setLoadedFrame(false);
    setSlow(false);
    if (!url) return;
    const t = setTimeout(() => setSlow(true), LOAD_HINT_MS);
    return () => clearTimeout(t);
  }, [url, nonce]);

  const host = useMemo(() => {
    try {
      return new URL(url).hostname;
    } catch {
      return '';
    }
  }, [url]);

  const commit = (raw: string) => {
    const next = normalizeAddress(raw);
    setDraft(null);
    if (!next) return setInvalid(true);
    setInvalid(false);
    if (next === url) return reload();
    update((prev) => ({ ...(prev ?? { url: '' }), url: next }));
  };
  const go = (delta: number) => {
    const to = stack.at + delta;
    const target = stack.items[to];
    if (!target) return;
    setStack({ ...stack, at: to });
    update((prev) => ({ ...(prev ?? { url: '' }), url: target }));
  };

  if (error) return <div className="view-empty">{error}</div>;
  if (!loaded) return <div className="view-empty">Lädt …</div>;

  const showBar = mode !== 'canvas';
  const canEmbed = url !== '' && embeddable(url);
  const showHint = canEmbed && !hintOff && ((slow && !loadedFrame) || (!isLocalHost(host) && loadedFrame));
  const hint =
    slow && !loadedFrame
      ? 'Die Seite antwortet nicht oder lässt sich nicht einbetten.'
      : 'Manche Seiten lassen sich nicht einbetten.';

  return (
    <div className={`web-view mode-${mode}`}>
      {showBar ? (
        <div className="web-bar">
          <button className="icon-btn" aria-label="Zurück" disabled={stack.at <= 0} onClick={() => go(-1)}>
            <ArrowLeft size={14} strokeWidth={1.75} />
          </button>
          <button className="icon-btn" aria-label="Vor" disabled={stack.at >= stack.items.length - 1} onClick={() => go(1)}>
            <ArrowRight size={14} strokeWidth={1.75} />
          </button>
          <button className="icon-btn" aria-label="Neu laden" onClick={reload}>
            <RotateCw size={14} strokeWidth={1.75} />
          </button>
          <input
            className={`input web-address${invalid ? ' invalid' : ''}`}
            aria-label="Adresse"
            placeholder="Adresse eingeben, zum Beispiel localhost:3000"
            spellCheck={false}
            value={draft ?? url}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setDraft(e.target.value);
              setInvalid(false);
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit(e.currentTarget.value);
              if (e.key === 'Escape') (setDraft(null), setInvalid(false), e.currentTarget.blur());
            }}
          />
          <button
            className="icon-btn"
            aria-label="Im Browser öffnen"
            disabled={!url}
            onClick={() => openExternal(url)}
          >
            <ExternalLink size={14} strokeWidth={1.75} />
          </button>
        </div>
      ) : null}
      {showBar && invalid ? <div className="web-note">Das ist keine Webadresse. Beispiel: example.com oder localhost:3000</div> : null}
      {showBar && showHint ? (
        <div className="web-note">
          <span>{hint}</span>
          <button className="btn sm ghost" onClick={() => openExternal(url)}>
            Im Browser öffnen
          </button>
          <button
            className="icon-btn sm"
            aria-label="Hinweis ausblenden"
            onClick={() => {
              setHintOff(true);
              try {
                localStorage.setItem(HINT_KEY, '1');
              } catch {
                /* hint just comes back next time */
              }
            }}
          >
            <X size={12} strokeWidth={1.75} />
          </button>
        </div>
      ) : null}
      <div className="web-body">
        {!url ? (
          <div className="view-empty">
            <strong>Keine Adresse</strong>
            <span>{showBar ? 'Gib oben eine Adresse ein.' : 'Rechtsklick, „Adresse ändern“.'}</span>
          </div>
        ) : !canEmbed ? (
          <div className="view-empty">
            <strong>Diese Adresse lässt sich nicht einbetten</strong>
            <span>Tessera selbst und Adressen ohne http(s) werden nicht angezeigt.</span>
            <button className="btn sm" onClick={() => openExternal(url)}>
              Im Browser öffnen
            </button>
          </div>
        ) : (
          <iframe
            key={`${url}#${nonce}`}
            ref={frame}
            className="web-frame"
            title={data?.title ?? displayName(path)}
            src={url}
            sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
            referrerPolicy="no-referrer"
            onLoad={() => setLoadedFrame(true)}
            style={mode === 'canvas' && !active ? { pointerEvents: 'none' } : undefined}
          />
        )}
      </div>
    </div>
  );
}

registerEntryActions('web', (path) => {
  const open = async () => {
    try {
      const { url } = JSON.parse((await api.vault.read(path)).content) as WebFile;
      if (url) openExternal(url);
    } catch {
      toast('Keine Adresse hinterlegt');
    }
  };
  return [
    {
      label: 'Adresse ändern …',
      onSelect: async () => {
        let file: WebFile = { url: '' };
        try {
          file = JSON.parse((await api.vault.read(path)).content) as WebFile;
        } catch {
          /* empty or broken file: start over */
        }
        const raw = await promptDialog({ title: 'Adresse', value: file.url, placeholder: 'localhost:3000' });
        if (raw === null) return;
        const next = normalizeAddress(raw);
        if (!next) return toast('Das ist keine Webadresse');
        await api.vault.write(path, JSON.stringify({ ...file, url: next }, null, 2) + '\n');
      },
    },
    { label: 'Neu laden', icon: <RotateCw size={14} strokeWidth={1.75} />, onSelect: () => mounted.get(path)?.forEach((c) => c.reload()) },
    { label: 'Im Browser öffnen', icon: <ExternalLink size={14} strokeWidth={1.75} />, onSelect: () => void open() },
  ];
});
