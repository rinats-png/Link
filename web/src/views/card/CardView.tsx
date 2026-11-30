import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Code2, ExternalLink, RotateCw } from 'lucide-react';
import type { CardResponse } from '@shared/types';
import type { ViewProps } from '../registry';
import { registerEntryActions } from '../actions';
import { api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { resolvedTheme, useSettings } from '../../store/settings';
import { useEntry, useFileText } from '../../store/vault';
import { toast } from '../../ui/overlays';
import { deliverFromCard, readTokens, type CardTokens } from './bridge';
import { cardFrameLoaded, showsCard } from './frame-gate';
import './card.css';

export { deliverFromCard } from './bridge';

/** A card that has been out of sight this long is unloaded and starts fresh when it comes back. */
const SLEEP_AFTER_MS = 30_000;
const SEND_COOLDOWN_MS = 1500;

interface Controls {
  reload(): void;
  toggleSource(): void;
}
const mounted = new Map<string, Set<Controls>>();

export function CardView({ path, mode, active }: ViewProps) {
  const entry = useEntry(path);
  const { text, loaded } = useFileText(path);
  const settings = useSettings((s) => s.settings);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [nonce, setNonce] = useState(0);
  const [asleep, setAsleep] = useState(false);
  const [source, setSource] = useState(false);
  const lastSend = useRef(0);

  const title = useMemo(() => {
    if (!text) return displayName(path);
    const t = new DOMParser().parseFromString(text, 'text/html').title.trim();
    return t || displayName(path);
  }, [text, path]);

  const rawUrl = `${api.vault.rawUrl(path)}?v=${Math.round(entry?.mtime ?? 0)}&n=${nonce}`;
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // Entry actions (menu) reach this instance through the registry.
  useEffect(() => {
    const ctl: Controls = { reload, toggleSource: () => setSource((s) => !s) };
    const set = mounted.get(path) ?? new Set();
    set.add(ctl);
    mounted.set(path, set);
    return () => {
      set.delete(ctl);
      if (!set.size) mounted.delete(path);
    };
  }, [path, reload]);

  // ── theme ──
  const postTheme = useCallback(() => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    const tokens = readTokens();
    // The effective accent: the colour world's own unless the user picked one.
    const msg: CardResponse & { tokens: CardTokens } = { type: 'aether.theme', theme: resolvedTheme(settings), accent: tokens.accent, tokens };
    win.postMessage(msg, '*');
  }, [settings]);

  useEffect(() => {
    // Wait a frame: the new theme must be on <html> before the tokens are read.
    const id = requestAnimationFrame(postTheme);
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', postTheme);
    return () => {
      cancelAnimationFrame(id);
      mq.removeEventListener('change', postTheme);
    };
  }, [postTheme]);

  // ── bridge ──
  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      const el = frame.current;
      if (!el || e.source !== el.contentWindow || !showsCard(el)) return;
      // Only to the document that asked: not after the frame has moved on, and not to a frame built since.
      const reply = (msg: CardResponse) => frame.current === el && showsCard(el) && el.contentWindow?.postMessage(msg, '*');
      const m = e.data as { type?: unknown; requestId?: unknown; data?: unknown; text?: unknown } | null;
      if (!m || typeof m !== 'object' || typeof m.type !== 'string') return;
      const requestId = typeof m.requestId === 'string' ? m.requestId : undefined;
      const answer = (ok: boolean, extra: { data?: unknown; error?: string } = {}) => {
        if (requestId) reply({ type: 'aether.data.result', requestId, ok, ...extra });
      };
      try {
        if (m.type === 'aether.data.get') {
          answer(true, { data: (await api.cards.getData(path)).data });
        } else if (m.type === 'aether.data.set') {
          await api.cards.setData(path, m.data ?? null);
          answer(true);
        } else if ((m.type === 'aether.send' || m.type === 'aether.fill') && typeof m.text === 'string') {
          // Neither sends by itself: sending is the user's click on the toast (see deliverFromCard).
          const now = Date.now();
          if (now - lastSend.current < SEND_COOLDOWN_MS) return answer(false, { error: 'Zu viele Anfragen' });
          lastSend.current = now;
          answer(await deliverFromCard(path, m.text.slice(0, 20_000), m.type === 'aether.send'));
        } else if (m.type === 'aether.ready') {
          postTheme();
        }
      } catch (err) {
        answer(false, { error: (err as Error).message });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [path, postTheme]);

  // ── sleep when out of sight ──
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let inView = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const visible = inView && document.visibilityState === 'visible';
      clearTimeout(timer);
      if (visible) setAsleep(false);
      else timer = setTimeout(() => setAsleep(true), SLEEP_AFTER_MS);
    };
    const io = new IntersectionObserver(([i]) => {
      inView = i.isIntersecting;
      update();
    });
    io.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  const bar = mode !== 'canvas';
  const empty = loaded && text.trim() === '';
  return (
    <div ref={box} className={`card-view mode-${mode}`}>
      {bar ? (
        <div className="card-bar">
          <span className="card-title">{title}</span>
          <button className="icon-btn" aria-label="Neu laden" title="Neu laden" onClick={reload}>
            <RotateCw size={14} strokeWidth={1.75} />
          </button>
          <button className="icon-btn" aria-label="Quelltext" title="Quelltext" aria-pressed={source} onClick={() => setSource((s) => !s)}>
            <Code2 size={14} strokeWidth={1.75} />
          </button>
          <button className="icon-btn" aria-label="In neuem Tab öffnen" title="In neuem Tab öffnen" onClick={() => window.open(api.vault.rawUrl(path), '_blank', 'noopener')}>
            <ExternalLink size={14} strokeWidth={1.75} />
          </button>
        </div>
      ) : null}
      <div className="card-body">
        {empty ? (
          <div className="view-empty">
            <strong>Leere Karte</strong>
            <span>Sag dem Assistenten, was sie zeigen soll. Er schreibt es in diese Datei.</span>
          </div>
        ) : source ? (
          <pre className="card-source" aria-label="Quelltext">
            {text}
          </pre>
        ) : asleep ? (
          <div className="view-empty">
            <strong>{title}</strong>
            <span>Pausiert, bis du sie wieder siehst.</span>
          </div>
        ) : loaded ? (
          <iframe
            key={rawUrl}
            ref={frame}
            className="card-frame"
            title={title}
            src={rawUrl}
            sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
            onLoad={(e) => {
              // The frame left the card (a link, a reload by the card): start the card again.
              if (!cardFrameLoaded(e.currentTarget)) return reload();
              postTheme();
              setTimeout(postTheme, 300);
            }}
            style={mode === 'canvas' && !active ? { pointerEvents: 'none' } : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}

registerEntryActions('card', (path, place) => {
  const live = mounted.get(path);
  const each = (fn: (c: Controls) => void) => live?.forEach(fn);
  return [
    ...(live
      ? [
          { label: 'Neu laden', icon: <RotateCw size={14} strokeWidth={1.75} />, onSelect: () => each((c) => c.reload()) },
          { label: 'Quelltext zeigen', icon: <Code2 size={14} strokeWidth={1.75} />, onSelect: () => each((c) => c.toggleSource()) },
        ]
      : []),
    ...(place !== 'sidebar' || !live
      ? [
          {
            label: 'In neuem Tab öffnen',
            icon: <ExternalLink size={14} strokeWidth={1.75} />,
            onSelect: () => void window.open(api.vault.rawUrl(path), '_blank', 'noopener'),
          },
        ]
      : []),
    {
      label: 'Daten zurücksetzen',
      onSelect: async () => {
        try {
          const before = (await api.cards.getData(path)).data;
          await api.cards.setData(path, null);
          each((c) => c.reload());
          toast('Daten der Karte zurückgesetzt', {
            action: {
              label: 'Rückgängig',
              onSelect: () => void api.cards.setData(path, before).then(() => each((c) => c.reload())),
            },
          });
        } catch (err) {
          toast((err as Error).message);
        }
      },
    },
  ];
});
