import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { displayName } from '../../lib/paths';
import { toast } from '../../ui/overlays';
import { useChats } from '../../store/chats';

const firstGlyph = (v: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(v)][0]?.segment ?? '';

function RoleDialog({ path, onClose }: { path: string; onClose(): void }) {
  const chat = useChats.getState().byPath[path]?.chat;
  const [icon, setIcon] = useState(chat?.icon ?? '');
  const [instructions, setInstructions] = useState(chat?.instructions ?? '');
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.select(), []);

  const save = async () => {
    try {
      await useChats.getState().setMeta(path, { icon: icon.trim(), instructions: instructions.trim() });
      onClose();
    } catch (err) {
      toast(`Rolle nicht gespeichert: ${(err as Error).message}`);
    }
  };

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Rolle"
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.stopPropagation(), onClose());
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.preventDefault(), void save());
        }}
      >
        <h2>Rolle von „{displayName(path)}“</h2>
        <p>Die Dauer-Anweisungen gelten in jedem Gespräch dieses Chats, mit jeder KI.</p>
        <div className="field" style={{ marginTop: 'var(--s3)' }}>
          <label htmlFor="role-icon">Icon</label>
          <input
            id="role-icon"
            ref={first}
            className="input"
            style={{ width: 64, textAlign: 'center' }}
            value={icon}
            placeholder="🙂"
            onChange={(e) => setIcon(firstGlyph(e.target.value))}
          />
        </div>
        <div className="field" style={{ marginTop: 'var(--s3)' }}>
          <label htmlFor="role-text">Dauer-Anweisungen</label>
          <textarea
            id="role-text"
            className="input"
            rows={6}
            style={{ marginTop: 0 }}
            value={instructions}
            placeholder="Du prüfst Code für dieses Projekt. Sei knapp und direkt. Pushe nie."
            onChange={(e) => setInstructions(e.target.value)}
          />
        </div>
        <div className="dialog-actions">
          <button className="btn ghost" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn primary" onClick={() => void save()}>
            Speichern
          </button>
        </div>
      </div>
    </div>
  );
}

/** Opens the role dialog (icon + standing instructions) for a chat. */
export async function openRoleDialog(path: string): Promise<void> {
  await useChats.getState().load(path);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(
    <RoleDialog
      path={path}
      onClose={() => {
        root.unmount();
        host.remove();
      }}
    />,
  );
}
