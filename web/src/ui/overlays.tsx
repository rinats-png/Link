import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { create } from 'zustand';
import { useModal } from './useModal';
import { byKeyboard, prefersReducedMotion } from './motion';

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
  /** Element that had focus when the menu opened; gets it back when the menu closes. */
  returnTo: HTMLElement | null;
}

interface DialogState {
  id: number;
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
  /** Fading out; removed from the list once its exit transition has finished. */
  leaving?: boolean;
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
  const prev = useOverlays.getState().menu;
  const active = document.activeElement;
  const returnTo = prev?.returnTo ?? (active instanceof HTMLElement && active !== document.body && !active.closest('.menu') ? active : null);
  useOverlays.setState({ menu: { x, y, items: items.filter(Boolean), returnTo } });
}

/** Closes the menu; focus goes back to where it was unless the user has moved it elsewhere meanwhile. */
export function closeMenu(): void {
  const menu = useOverlays.getState().menu;
  if (!menu) return;
  const active = document.activeElement;
  const lost = !active || active === document.body || !!(active as HTMLElement).closest?.('.menu');
  useOverlays.setState({ menu: null });
  if (lost && menu.returnTo && document.contains(menu.returnTo)) menu.returnTo.focus({ preventScroll: true });
}

let dialogId = 0;
function showDialog(d: Omit<DialogState, 'id'>): void {
  // A second dialog replaces the first one: the first promise settles as "cancelled" instead of hanging.
  useOverlays.getState().dialog?.resolve(null);
  useOverlays.setState({ dialog: { ...d, id: ++dialogId } });
}

export function confirmDialog(opts: {
  title: string;
  text?: string;
  confirmLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => showDialog({ kind: 'confirm', ...opts, resolve: (v) => resolve(v === true) }));
}

export function promptDialog(opts: {
  title: string;
  text?: string;
  value?: string;
  placeholder?: string;
  confirmLabel?: string;
}): Promise<string | null> {
  return new Promise((resolve) => showDialog({ kind: 'prompt', ...opts, resolve: (v) => resolve(typeof v === 'string' ? v : null) }));
}

let toastId = 0;
export function toast(text: string, opts?: { action?: ToastState['action']; ms?: number }): void {
  const id = ++toastId;
  useOverlays.setState((s) => {
    // At most four: the oldest one leaves (with its exit) to make room.
    const live = s.toasts.filter((t) => !t.leaving);
    const drop = new Set(live.slice(0, Math.max(0, live.length - 3)).map((t) => t.id));
    return { toasts: [...s.toasts.map((t) => (drop.has(t.id) ? { ...t, leaving: true } : t)), { id, text, action: opts?.action }] };
  });
  setTimeout(() => dismissToast(id), opts?.ms ?? (opts?.action ? 7000 : 3500));
}

function dismissToast(id: number): void {
  useOverlays.setState((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
}
const removeToast = (id: number) => useOverlays.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

type ItemDef = Exclude<MenuItem, 'sep' | { kind: 'label' }>;
const isItem = (i: MenuItem | undefined): i is ItemDef => !!i && i !== 'sep' && i.kind !== 'label';

function MenuList({
  items,
  x,
  y,
  onClose,
  onBack,
  autoFocus,
}: {
  items: MenuItem[];
  x: number;
  y: number;
  onClose: () => void;
  /** Submenus: close this level and return to the parent item. */
  onBack?: () => void;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  // Opened with the pointer: grows out of the click point. Opened by keyboard (Shift+F10, menu key, arrows): no motion.
  const [animate] = useState(() => !byKeyboard());
  const [sub, setSub] = useState<{ index: number; rect: DOMRect; focus: boolean } | null>(null);

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Layout size, not getBoundingClientRect(): the entry scale would make the menu look smaller than it is.
    const r = { width: el.offsetWidth, height: el.offsetHeight };
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    if (autoFocus) ref.current?.querySelector<HTMLButtonElement>(':scope > button:not(:disabled)')?.focus({ preventScroll: true });
  }, [autoFocus]);

  const buttons = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)') ?? [])];
  const focusItem = (dir: 1 | -1) => {
    const list = buttons();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(i + dir + list.length) % list.length]?.focus();
  };
  const openSub = (btn: HTMLButtonElement, focus: boolean) => {
    const index = Number(btn.dataset.index);
    if (!isItem(items[index]) || !items[index].submenu) return false;
    setSub({ index, rect: btn.getBoundingClientRect(), focus });
    return true;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Events from an open submenu bubble through here in the React tree; that level handled them already.
    if (e.target instanceof Node && !ref.current?.contains(e.target)) return;
    const own = (e.target as HTMLElement).parentElement === ref.current;
    if (!own) return;
    const handled = () => (e.preventDefault(), e.stopPropagation());
    const list = buttons();
    if (e.key === 'ArrowDown') return handled(), focusItem(1);
    if (e.key === 'ArrowUp') return handled(), focusItem(-1);
    if (e.key === 'Home') return handled(), list[0]?.focus();
    if (e.key === 'End') return handled(), list.at(-1)?.focus();
    if (e.key === 'ArrowRight') {
      handled();
      if (e.target instanceof HTMLButtonElement) openSub(e.target, true);
      return;
    }
    if (e.key === 'ArrowLeft' && onBack) return handled(), onBack();
    if (e.key === 'Escape') return handled(), (onBack ?? onClose)();
    if (e.key === 'Tab') return handled(), closeMenu();
    if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Type-ahead: next item whose label starts with the letter.
      const k = e.key.toLowerCase();
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      const order = [...list.slice(i + 1), ...list.slice(0, i + 1)];
      const hit = order.find((b) => (b.querySelector('.menu-text')?.textContent ?? '').trim().toLowerCase().startsWith(k));
      if (hit) handled(), hit.focus();
    }
  };

  return (
    <div
      ref={ref}
      className="menu fixed"
      role="menu"
      data-enter={animate || undefined}
      style={{ left: pos.x, top: pos.y, transformOrigin: `${x - pos.x}px ${y - pos.y}px` }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) => {
        if (item === 'sep') return <div key={i} className="menu-sep" role="separator" />;
        if (item.kind === 'label')
          return (
            <div key={i} className="menu-label" role="presentation">
              {item.label}
            </div>
          );
        const checkable = item.checked !== undefined;
        return (
          <button
            key={i}
            data-index={i}
            role={checkable ? 'menuitemcheckbox' : 'menuitem'}
            className={`menu-item${item.danger ? ' danger' : ''}`}
            disabled={item.disabled}
            aria-checked={checkable ? !!item.checked : undefined}
            aria-haspopup={item.submenu ? 'menu' : undefined}
            aria-expanded={item.submenu ? sub?.index === i : undefined}
            onMouseEnter={(e) => {
              if (!openSub(e.currentTarget, false)) setSub(null);
            }}
            onClick={(e) => {
              if (item.submenu) {
                openSub(e.currentTarget, e.detail === 0);
                return;
              }
              closeMenu();
              item.onSelect?.();
            }}
          >
            {item.icon}
            <span className="menu-text">{item.label}</span>
            {item.checked ? (
              <span className="menu-hint" aria-hidden>
                ✓
              </span>
            ) : null}
            {item.hint ? <span className="menu-hint">{item.hint}</span> : null}
            {item.submenu ? <span className="menu-hint">›</span> : null}
          </button>
        );
      })}
      {sub &&
        (() => {
          const item = items[sub.index];
          if (!isItem(item) || !item.submenu) return null;
          return (
            <MenuList
              key={sub.index}
              items={item.submenu}
              x={sub.rect.right + 2}
              y={sub.rect.top - 4}
              onClose={onClose}
              autoFocus={sub.focus}
              onBack={() => {
                const index = sub.index;
                setSub(null);
                ref.current?.querySelector<HTMLButtonElement>(`:scope > button[data-index="${index}"]`)?.focus();
              }}
            />
          );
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
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('blur', closeMenu);
    };
  }, [menu]);
  return (
    <div ref={ref}>
      <MenuList items={menu.items} x={menu.x} y={menu.y} onClose={closeMenu} autoFocus />
    </div>
  );
}

function Dialog({ dialog }: { dialog: DialogState }) {
  const [value, setValue] = useState(dialog.value ?? '');
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const close = (result: string | boolean | null) => {
    if (useOverlays.getState().dialog?.id === dialog.id) useOverlays.setState({ dialog: null });
    dialog.resolve(result);
  };
  // Destructive confirmations start on "Abbrechen": a stray Enter must not delete anything.
  useModal(ref, () => close(null), dialog.kind === 'prompt' ? inputRef : dialog.danger ? cancelRef : okRef);
  useEffect(() => {
    if (dialog.kind === 'prompt') inputRef.current?.select();
  }, [dialog]);
  const submit = () => close(dialog.kind === 'prompt' ? value.trim() || null : true);
  // Enters with a short scale + fade when the pointer asked for it; leaves at once (the decision is made).
  const [animate] = useState(() => !byKeyboard());
  return (
    <div className="overlay" data-enter={animate || undefined} onPointerDown={(e) => e.target === e.currentTarget && close(null)}>
      <div ref={ref} className="dialog" data-enter={animate || undefined} role="dialog" aria-modal="true" aria-label={dialog.title} tabIndex={-1}>
        <h2>{dialog.title}</h2>
        {dialog.text ? <p>{dialog.text}</p> : null}
        {dialog.kind === 'prompt' ? (
          <input
            ref={inputRef}
            className="input"
            value={value}
            placeholder={dialog.placeholder}
            aria-label={dialog.title}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.preventDefault(), submit());
            }}
          />
        ) : null}
        <div className="dialog-actions">
          <button ref={cancelRef} className="btn ghost" onClick={() => close(null)}>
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
      {dialog ? <Dialog key={dialog.id} dialog={dialog} /> : null}
      <Toasts toasts={toasts} />
    </>
  );
}

/** Bottom stack: new toasts rise from the edge, leaving ones sink back, the others slide to their new place (FLIP). */
function Toasts({ toasts }: { toasts: ToastState[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(':scope > .toast') ?? [])];
    const next = new Map<string, number>();
    for (const el of items) {
      const id = el.dataset.id!;
      const top = el.getBoundingClientRect().top;
      next.set(id, top);
      const before = tops.current.get(id);
      if (before !== undefined && before !== top && !prefersReducedMotion())
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', composite: 'add' });
    }
    tops.current = next;
  }, [toasts]);
  // Above the sidebar's bottom bar and within the sidebar's width (see .toasts); without a sidebar the CSS places it.
  const [place, setPlace] = useState<CSSProperties>();
  const some = toasts.length > 0;
  useLayoutEffect(() => {
    if (!some) return;
    const bar = document.querySelector('.sidebar .foot-bar')?.getBoundingClientRect();
    setPlace(bar?.width ? { left: bar.left, bottom: window.innerHeight - bar.top + 8, maxWidth: bar.width } : undefined);
  }, [some]);
  return (
    <div ref={ref} className="toasts" style={place} aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>
  );
}

function ToastItem({ t }: { t: ToastState }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!t.leaving) return;
    const anims = ref.current?.getAnimations().filter((a) => a instanceof CSSTransition) ?? [];
    if (!anims.length) return removeToast(t.id);
    let done = false;
    const finish = () => !done && ((done = true), removeToast(t.id));
    void Promise.all(anims.map((a) => a.finished)).then(finish, finish);
    const timer = window.setTimeout(finish, 1500);
    return () => window.clearTimeout(timer);
  }, [t.leaving, t.id]);
  return (
    <div ref={ref} className="toast" data-id={t.id} data-state={t.leaving ? 'closed' : 'open'} role={t.leaving ? 'presentation' : undefined}>
      <span>{t.text}</span>
      {t.action ? (
        <button
          disabled={t.leaving}
          onClick={() => {
            t.action?.onSelect();
            dismissToast(t.id);
          }}
        >
          {t.action.label}
        </button>
      ) : null}
    </div>
  );
}

// Test hook (dev builds or localStorage "tessera.debug"), like window.__tesseraChats.
try {
  if (import.meta.env.DEV || localStorage.getItem('tessera.debug'))
    (window as unknown as Record<string, unknown>).__tesseraOverlays = { confirmDialog, promptDialog, openMenu, closeMenu, toast };
} catch {
  /* storage blocked */
}
