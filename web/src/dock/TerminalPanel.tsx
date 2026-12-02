import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { api } from '../lib/api';
import { toast } from '../ui/overlays';
import type { Scope } from './scope';
import { useDock } from './store';
import { monoFont, termTheme } from './termTheme';

type Status = 'connecting' | 'live' | 'exited' | 'lost';

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

function TermView({ scope, id, visible, onSimple }: { scope: string; id: string; visible: boolean; onSimple(simple: boolean): void }) {
  const host = useRef<HTMLDivElement>(null);
  const api_ = useRef<{ fit(): void; focus(): void } | null>(null);
  const [status, setStatus] = useState<Status>('connecting');

  useEffect(() => {
    const el = host.current!;
    const term = new Terminal({
      fontFamily: monoFont(),
      fontSize: 12.5,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: termTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);

    const enc = new TextEncoder();
    let ws: WebSocket | null = null;
    let state: Status = 'connecting';
    let disposed = false;
    const set = (s: Status) => {
      state = s;
      setStatus(s);
    };

    const doFit = () => {
      if (el.clientWidth < 40 || el.clientHeight < 20) return;
      try {
        fit.fit();
      } catch {
        /* not measurable while hidden */
      }
    };

    const connect = () => {
      term.reset();
      set('connecting');
      const url = `${api.term.url({ folder: scope })}&id=${encodeURIComponent(id)}&cols=${term.cols}&rows=${term.rows}`;
      const sock = new WebSocket(url);
      ws = sock;
      sock.binaryType = 'arraybuffer';
      sock.onopen = () => {
        set('live');
        sock.send(JSON.stringify({ resize: [term.cols, term.rows] }));
        // Commands queued by a button ("Einrichten"): typed once, visibly, as if the user had entered them.
        const queued = useDock.getState().takeQueued(id);
        if (queued) setTimeout(() => sock.readyState === WebSocket.OPEN && sock.send(enc.encode(queued.join('\r') + '\r')), 700);
      };
      sock.onmessage = (m) => {
        if (typeof m.data !== 'string') return term.write(new Uint8Array(m.data as ArrayBuffer));
        try {
          const msg = JSON.parse(m.data) as { exit?: number; info?: string; error?: string };
          if (msg.info === 'simple') onSimple(true);
          if (msg.error) term.write(`\r\n\x1b[31m${msg.error}\x1b[0m\r\n`);
          if (typeof msg.exit === 'number') {
            set('exited');
            term.write(`\r\n${dim('Beendet · Enter startet neu')}\r\n`);
          }
        } catch {
          term.write(m.data);
        }
      };
      sock.onclose = () => {
        if (disposed || ws !== sock || state === 'exited') return;
        set('lost');
        term.write(`\r\n${dim('Verbindung getrennt · Enter verbindet neu')}\r\n`);
      };
    };

    term.onData((data) => {
      if (state === 'exited' && data === '\r') return useDock.getState().restartTerm(scope, id);
      if (state === 'lost' && data === '\r') return connect();
      if (ws?.readyState === WebSocket.OPEN && state === 'live') ws.send(enc.encode(data));
    });
    term.onResize(({ cols, rows }) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ resize: [cols, rows] })));

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && (k === 'j' || k === 'k') && !e.shiftKey) return false; // dock and palette shortcuts stay with the app
      if (mod && k === 'c' && (e.shiftKey || term.hasSelection())) {
        const text = term.getSelection();
        if (text) void navigator.clipboard.writeText(text).catch(() => toast('Kopieren wird vom Browser blockiert'));
        return false;
      }
      if (mod && k === 'v') return false; // the browser's paste event reaches xterm
      return true;
    });

    api_.current = { fit: doFit, focus: () => term.focus() };
    doFit();
    connect();

    const ro = new ResizeObserver(doFit);
    ro.observe(el);

    const retheme = () => {
      term.options.theme = termTheme();
      term.options.fontFamily = monoFont();
    };
    const mo = new MutationObserver(retheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', retheme);

    return () => {
      disposed = true;
      ro.disconnect();
      mo.disconnect();
      mq.removeEventListener('change', retheme);
      const stillWanted = useDock.getState().terms[scope]?.some((t) => t.id === id);
      if (!stillWanted && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ close: true }));
      ws?.close();
      term.dispose();
      api_.current = null;
    };
  }, [scope, id, onSimple]);

  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => {
      api_.current?.fit();
      api_.current?.focus();
    }, 30);
    return () => clearTimeout(t);
  }, [visible]);

  return <div className="dock-term" ref={host} hidden={!visible} data-status={status} />;
}

export function TerminalPanel({ scope, visible }: { scope: Scope; visible: boolean }) {
  const terms = useDock((s) => s.terms);
  const activeTerm = useDock((s) => s.activeTerm);
  const [simple, setSimple] = useState<Record<string, boolean>>({});
  // Terminals of every scope visited in this page session stay mounted, so shells keep their screen.
  const [seen, setSeen] = useState<string[]>([]);
  const { newTerm, closeTerm, setActiveTerm, ensureTerm } = useDock.getState();
  const key = scope.key;

  useEffect(() => {
    if (visible) ensureTerm(key);
  }, [visible, key, ensureTerm]);
  useEffect(() => {
    if (visible && !seen.includes(key)) setSeen((s) => [...s, key]);
  }, [visible, key, seen]);

  const list = terms[key] ?? [];
  const active = activeTerm[key] ?? list[0]?.id;

  return (
    <div className="dock-terminal">
      {/* Plain buttons, not a tablist: each terminal has a close button, which a tab may not contain. */}
      <div className="dock-termtabs" role="group" aria-label="Terminals">
        {list.map((t) => (
          <div key={t.id} className="dock-filetab" data-active={t.id === active || undefined}>
            <button className="dock-filetab-name" aria-pressed={t.id === active} onClick={() => setActiveTerm(key, t.id)}>
              Terminal {t.n}
            </button>
            <button className="icon-btn sm" aria-label={`Terminal ${t.n} beenden`} title="Beenden" onClick={() => closeTerm(key, t.id)}>
              <X size={12} strokeWidth={1.75} />
            </button>
          </div>
        ))}
        <button className="icon-btn sm" title="Neues Terminal" aria-label="Neues Terminal" onClick={() => newTerm(key)}>
          <Plus size={14} strokeWidth={1.75} />
        </button>
      </div>
      {active && simple[active] && <div className="dock-note muted">Einfaches Terminal (ohne PTY)</div>}
      <div className="dock-terms">
        {seen.flatMap((k) =>
          (terms[k] ?? []).map((t) => (
            <TermViewMemo
              key={t.id}
              scope={k}
              id={t.id}
              visible={visible && k === key && t.id === active}
              onSimple={(v) => setSimple((s) => (s[t.id] === v ? s : { ...s, [t.id]: v }))}
            />
          )),
        )}
        {list.length === 0 && <div className="dock-note muted">Kein Terminal. Mit „+“ startest du eines.</div>}
      </div>
    </div>
  );
}

/** onSimple changes identity on every render; the terminal must not reconnect because of that. */
function TermViewMemo(props: { scope: string; id: string; visible: boolean; onSimple(simple: boolean): void }) {
  const cb = useRef(props.onSimple);
  cb.current = props.onSimple;
  const stable = useRef((v: boolean) => cb.current(v)).current;
  return <TermView scope={props.scope} id={props.id} visible={props.visible} onSimple={stable} />;
}
