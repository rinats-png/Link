import { useEffect, useRef } from 'react';
import type { EntryKind } from '@shared/types';
import { KindIcon } from './KindIcon';

const ITEMS: { kind: EntryKind; label: string }[] = [
  { kind: 'chat', label: 'Neuer Chat' },
  { kind: 'note', label: 'Neue Notiz' },
  { kind: 'canvas', label: 'Neue Canvas' },
  { kind: 'folder', label: 'Neuer Ordner' },
];

/** Dropdown under the sidebar "+" button. Closes on outside click and Escape. */
export function NewMenu({ onPick, onClose }: { onPick(kind: EntryKind): void; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div className="menu new-menu" role="menu" ref={ref}>
      {ITEMS.map((it) => (
        <button
          key={it.kind}
          className="menu-item"
          role="menuitem"
          onClick={() => onPick(it.kind)}
          onKeyDown={(e) => {
            const items = [...(ref.current?.querySelectorAll<HTMLElement>('.menu-item') ?? [])];
            const i = items.indexOf(e.currentTarget);
            if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
            if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
          }}
        >
          <KindIcon kind={it.kind} size={14} />
          {it.label}
        </button>
      ))}
    </div>
  );
}
