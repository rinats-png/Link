import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { FocusFile } from '@shared/types';
import { registerCommand, formatShortcut } from '../lib/commands';
import { api } from '../lib/api';
import { dirname } from '../lib/paths';
import { useChats } from '../store/chats';
import { useTabs } from '../store/tabs';
import { useVault } from '../store/vault';
import { toast } from '../ui/overlays';
import { useModal } from '../ui/useModal';
import { activeFocus, activeFolder, controllers } from './state';

const G = 'Fokus';
const when = () => {
  const p = activeFocus();
  return !!p && controllers.has(p);
};
const withFocus = (fn: (c: NonNullable<ReturnType<typeof controllers.get>>) => void) => () => {
  const p = activeFocus();
  const c = p ? controllers.get(p) : undefined;
  if (c) fn(c);
};

registerCommand({ id: 'focus.tiles', title: 'Fokus als Kacheln', group: G, when, run: withFocus((c) => c.setLayout('tiles')) });
registerCommand({ id: 'focus.stage', title: 'Fokus als Bühne', group: G, when, run: withFocus((c) => c.setLayout('stage')) });
registerCommand({ id: 'focus.wall', title: 'Fokus als Wand', group: G, keywords: 'raster viele agenten', when, run: withFocus((c) => c.setLayout('strip')) });
registerCommand({ id: 'focus.next', title: 'Nächster wartender Chat', group: G, shortcut: 'Mod+ArrowRight', when, run: withFocus((c) => c.nextWaiting(1)) });
registerCommand({ id: 'focus.prev', title: 'Vorheriger wartender Chat', group: G, shortcut: 'Mod+ArrowLeft', when, run: withFocus((c) => c.nextWaiting(-1)) });
registerCommand({ id: 'focus.broadcast', title: 'An alle senden', group: G, keywords: 'broadcast alle chats', when, run: withFocus((c) => c.openBroadcast()) });
registerCommand({ id: 'focus.newChat', title: 'Neuer Chat im Fokus', group: G, when, run: withFocus((c) => c.newChat()) });
registerCommand({ id: 'focus.create', title: 'Neuer Fokus …', group: 'Neu', keywords: 'agenten mehrere chats parallel leer', run: () => openNewFocus() });

// ───────────── "Neuer Fokus …" ─────────────

function openNewFocus(): void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(
    <NewFocusDialog
      folder={activeFolder()}
      close={() => {
        root.unmount();
        host.remove();
      }}
    />,
  );
}

/** 0 = an empty focus (items are added later by dragging them in). */
const COUNTS = [0, 2, 3, 4, 6];

function NewFocusDialog({ folder, close }: { folder: string; close: () => void }) {
  const providers = useChats((s) => s.providers);
  const [count, setCount] = useState(3);
  const [provider, setProvider] = useState<string>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  useModal(ref, close, okRef);
  useEffect(() => void useChats.getState().loadProviders().catch(() => undefined), []);
  const usable = providers.filter((p) => p.available);
  const chosen = provider || usable[0]?.id || '';

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const vault = useVault.getState();
      const chats: string[] = [];
      for (let i = 1; i <= count; i++) {
        const entry = await vault.create(folder, 'chat', `Agent ${i}`);
        if (chosen) await api.chats.setMeta(entry.path, { provider: chosen }).catch(() => undefined);
        chats.push(entry.path);
      }
      const taken = new Set(Object.values(useVault.getState().index).filter((e) => e.kind === 'focus' && dirname(e.path) === folder).map((e) => e.name));
      let n = 1;
      while (taken.has(`Fokus ${n}`)) n++;
      const focus = await vault.create(folder, 'focus', `Fokus ${n}`);
      const file: FocusFile = { version: 1, items: chats, layout: 'tiles' };
      await vault.saveFile(focus.path, JSON.stringify(file, null, 2) + '\n');
      useTabs.getState().open(focus.path);
      close();
      if (chats.length && text.trim()) await api.chats.broadcast(chats, text.trim());
    } catch (err) {
      toast(`Fokus ging nicht: ${(err as Error).message}`);
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={ref}
        className="dialog new-focus"
        role="dialog"
        aria-modal="true"
        aria-label="Neuer Fokus"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), void create());
        }}
      >
        <h2>Neuer Fokus</h2>
        <p>
          {count ? 'Mehrere Agenten nebeneinander' : 'Ein leerer Fokus, in den du Chats und Dateien ziehst'}
          {folder ? ` in „${folder}“` : ''}.
        </p>
        <div className="nf-grid">
          <span className="nf-label">Agenten</span>
          <div className="segmented" role="group" aria-label="Anzahl Agenten">
            {COUNTS.map((c) => (
              <button key={c} aria-pressed={count === c} onClick={() => setCount(c)}>
                {c || 'leer'}
              </button>
            ))}
          </div>
          <label className="nf-label" htmlFor="nf-provider">
            KI
          </label>
          <select id="nf-provider" className="input" value={chosen} disabled={!count} onChange={(e) => setProvider(e.target.value)}>
            {(usable.length ? usable : providers).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <label className="nf-label" htmlFor="nf-text">
            Starttext
          </label>
          <textarea
            id="nf-text"
            className="input"
            rows={3}
            placeholder="Optional: geht gleich an alle"
            value={text}
            disabled={!count}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="dialog-actions">
          <span className="nf-hint">{formatShortcut('Mod+Enter')}</span>
          <button className="btn ghost" onClick={close}>
            Abbrechen
          </button>
          <button ref={okRef} className="btn primary" disabled={busy} onClick={() => void create()}>
            {busy ? 'Legt an …' : 'Anlegen'}
          </button>
        </div>
      </div>
    </div>
  );
}
