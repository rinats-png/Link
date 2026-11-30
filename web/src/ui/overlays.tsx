import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';

/**
 * Shared overlays: context menus, confirm/prompt dialogs and toasts.
 * Imperative API so any module can use them without wiring state:
 *
 *   openMenu(event, [{ label: 'Umbenennen', icon: <Pencil size={14} />, hint: 'F2', onSelect }, 'sep', …])
 *   if (await confirmDialog({ title: 'Löschen?', danger: true })) …
 *   const name = await promptDialog({ title: 'Name', value: 'Board' })
 *   toast('In den Papierkorb gelegt', { action: { label: 'Rückgängig', onSelect } })
 *
 * <Overlays /> is mounted once in App.
 */

export type MenuItem =
  | 'sep'
  | { label: string; kind: 'label' }
  | {
      label: string;
      kind?: 'item';
      icon?: ReactNode;
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      onSelect?: () => void;
      /** Opens beside the item. */
      submenu?: MenuItem[];
    };

interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
}

interface DialogState {
  kind: 'confirm' | 'prompt';
  title: string;
  text?: string;
  value?: string;
  placeholder?: string;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (value: string | boolean | null) => void;
}

interface ToastState {
  id: number;
  text: string;
  action?: { label: string; onSelect: () => void };
}

interface OverlayStore {
  menu: MenuState | null;
  dialog: DialogState | null;
  toasts: ToastState[];
}

const useOverlays = create<OverlayStore>(() => ({ menu: null, dialog: null, toasts: [] }));

/** Opens a menu at the pointer (MouseEvent) or below an element (pass its DOMRect via `at`). */
export function openMenu(
  at: { clientX: number; clientY: number } | DOMRect,
  items: MenuItem[],
  event?: { preventDefault(): void },
): void {
  event?.preventDefault();
  const x = 'clientX' in at ? at.clientX : at.left;
  const y = 'clientY' in at ? at.clientY : at.bottom + 4;
  useOverlays.setState({ menu: { x, y, items: items.filter(Boolean) } });
}

export function closeMenu(): void {
  useOverlays.setState({ menu: null });
}

export function confirmDialog(opts: {
  title: string;
  text?: string;
  confirmLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    useOverlays.setState({ dialog: { kind: 'confirm', ...opts, resolve: (v) => resolve(v === true) } });
  });
}

export function promptDialog(opts: {
  title: string;
  text?: string;
  value?: string;
  placeholder?: string;
  confirmLabel?: string;
}): Promise<string | null> {
  return new Promise((resolve) => {
    useOverlays.setState({
      dialog: { kind: 'prompt', ...opts, resolve: (v) => resolve(typeof v === 'string' ? v : null) },
    });
  });
}

let toastId = 0;
export function toast(text: string, opts?: { action?: ToastState['action']; ms?: number }): void {
  const id = ++toastId;
  useOverlays.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, action: opts?.action }] }));
  setTimeout(
    () => useOverlays.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    opts?.ms ?? (opts?.action ? 7000 : 3500),
  );
}

function MenuList({ items, x, y, onClose }: { items: MenuItem[]; x: number; y: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sub, setSub] = useState<{ index: number; rect: DOMRect } | null>(null);

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);

  const focusItem = (dir: 1 | -1) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(i + dir + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div
      ref={ref}
      className="menu fixed"
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') (e.preventDefault(), focusItem(1));
        else if (e.key === 'ArrowUp') (e.preventDefault(), focusItem(-1));
        else if (e.key === 'Escape') (e.stopPropagation(), onClose());
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) => {
        if (item === 'sep') return <div key={i} className="menu-sep" />;
        if (item.kind === 'label')
          return (
            <div key={i} className="menu-label">
              {item.label}
            </div>
          );
        return (
          <button
            key={i}
            role="menuitem"
            className={`menu-item${item.danger ? ' danger' : ''}`}
            disabled={item.disabled}
            aria-checked={item.checked}
            onMouseEnter={(e) =>
              setSub(item.submenu ? { index: i, rect: e.currentTarget.getBoundingClientRect() } : null)
            }
            onClick={(e) => {
              if (item.submenu) {
                setSub({ index: i, rect: e.currentTarget.getBoundingClientRect() });
                return;
              }
              onClose();
              item.onSelect?.();
            }}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.checked ? <span className="menu-hint">✓</span> : null}
            {item.hint ? <span className="menu-hint">{item.hint}</span> : null}
            {item.submenu ? <span className="menu-hint">›</span> : null}
          </button>
        );
      })}
      {sub &&
        (() => {
          const item = items[sub.index];
          if (!item || item === 'sep' || item.kind === 'label' || !item.submenu) return null;
          return <MenuList items={item.submenu} x={sub.rect.right + 2} y={sub.rect.top - 4} onClose={onClose} />;
        })()}
    </div>
  );
}

function Menu({ menu }: { menu: MenuState }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeMenu();
    };
    // Capture phase: the canvas stops propagation of pointer events.
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('blur', closeMenu);
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('blur', closeMenu);
    };
  }, [menu]);
  return (
    <div ref={ref}>
      <MenuList items={menu.items} x={menu.x} y={menu.y} onClose={closeMenu} />
    </div>
  );
}

function Dialog({ dialog }: { dialog: DialogState }) {
  const [value, setValue] = useState(dialog.value ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const close = (result: string | boolean | null) => {
    useOverlays.setState({ dialog: null });
    dialog.resolve(result);
  };
  useEffect(() => {
    if (dialog.kind === 'prompt') inputRef.current?.select();
    else okRef.current?.focus();
  }, [dialog]);
  const submit = () => close(dialog.kind === 'prompt' ? value.trim() || null : true);
  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && close(null)}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={dialog.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.stopPropagation(), close(null));
          if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), submit());
        }}
      >
        <h2>{dialog.title}</h2>
        {dialog.text ? <p>{dialog.text}</p> : null}
        {dialog.kind === 'prompt' ? (
          <input
            ref={inputRef}
            className="input"
            value={value}
            placeholder={dialog.placeholder}
            onChange={(e) => setValue(e.target.value)}
          />
        ) : null}
        <div className="dialog-actions">
          <button className="btn ghost" onClick={() => close(null)}>
            Abbrechen
          </button>
          <button ref={okRef} className={`btn ${dialog.danger ? 'danger' : 'primary'}`} onClick={submit}>
            {dialog.confirmLabel ?? 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Mounted once at the root. */
export function Overlays() {
  const { menu, dialog, toasts } = useOverlays();
  return (
    <>
      {menu ? <Menu key={`${menu.x}:${menu.y}`} menu={menu} /> : null}
      {dialog ? <Dialog dialog={dialog} /> : null}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span>{t.text}</span>
            {t.action ? (
              <button
                onClick={() => {
                  t.action?.onSelect();
                  useOverlays.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) }));
                }}
              >
                {t.action.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </>
  );
}
