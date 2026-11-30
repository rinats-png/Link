import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, X } from 'lucide-react';
import type { WebFile } from '@shared/types';
import type { ViewProps } from '../registry';
import { registerEntryActions } from '../actions';
import { api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { useFileJson } from '../../store/vault';
import { promptDialog, toast } from '../../ui/overlays';
import { embeddable, fromThisComputer, openExternal, safeHttpUrl as normalizeAddress } from '../../lib/urls';
import './web.css';
import { PRODUCT_NAME } from '../../lib/product';

const LOAD_HINT_MS = 5000;
const HINT_KEY = 'aether.web.hint-dismissed';

/** Address rules live in lib/urls.ts (shared with canvas links and notes). */
export { embeddable, safeHttpUrl as normalizeAddress } from '../../lib/urls';

const isLocalHost = (h: string) => h === 'localhost' || h === '[::1]' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /\.local(host)?$/.test(h);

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
          <button className="icon-btn" aria-label="Zurück" title="Zurück" disabled={stack.at <= 0} onClick={() => go(-1)}>
            <ArrowLeft size={14} strokeWidth={1.75} />
          </button>
          <button className="icon-btn" aria-label="Vor" title="Vor" disabled={stack.at >= stack.items.length - 1} onClick={() => go(1)}>
            <ArrowRight size={14} strokeWidth={1.75} />
          </button>
          <button className="icon-btn" aria-label="Neu laden" title="Neu laden" onClick={reload}>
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
            title="Im Browser öffnen"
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
            title="Hinweis ausblenden"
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
            <span>{PRODUCT_NAME} selbst und Adressen ohne http(s) werden nicht angezeigt.</span>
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
            {...(fromThisComputer(url) ? { credentialless: true } : {})}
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
