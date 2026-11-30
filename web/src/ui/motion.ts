import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Motion helpers (rules in docs/DESIGN.md, "Bewegung"):
 * - What the keyboard opens appears without motion; what the pointer opens may move.
 * - Exits keep the element mounted until its CSS transition has finished.
 */

let lastPointer = -1;
let lastKey = -1;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (lastPointer = performance.now()), true);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta') lastKey = performance.now();
    },
    true,
  );
}

/** True when the latest input was a key press (shortcut, Enter on a button, Esc): show the result without motion. */
export const byKeyboard = (): boolean => lastKey > lastPointer;

export const prefersReducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Keeps the last non-null `value` rendered while the element animates out.
 * Render `shown`; put `ref` on the animated element and `data-state` / `data-instant` from the result on it.
 * CSS: the open state is the resting style, `@starting-style` is the entry, `[data-state='closed']` the exit.
 */
export function usePresence<T, E extends HTMLElement = HTMLElement>(value: T | null) {
  const [shown, setShown] = useState<T | null>(value);
  const [instant, setInstant] = useState(() => byKeyboard());
  const ref = useRef<E>(null);
  const leaving = value === null && shown !== null;

  if (value !== null && value !== shown) {
    // New or replaced content: render it right away (no exit for a swap).
    setShown(value);
    setInstant(byKeyboard());
  }

  useLayoutEffect(() => {
    if (!leaving) return;
    const el = ref.current;
    const fast = byKeyboard();
    if (fast) setInstant(true);
    // getAnimations() flushes styles, so the exit transition has started by now.
    const anims = !el || fast ? [] : el.getAnimations();
    if (!anims.length) return setShown(null);
    let done = false;
    const finish = () => !done && ((done = true), setShown(null));
    void Promise.all(anims.map((a) => a.finished)).then(finish, finish);
    const t = window.setTimeout(finish, 1500);
    return () => window.clearTimeout(t);
  }, [leaving]);

  return { shown, ref, state: leaving ? ('closed' as const) : ('open' as const), instant };
}

/** For surfaces that only animate in: true when the pointer opened them (read once, at mount). */
export function usePointerEntry(): true | undefined {
  const [pointer] = useState(() => !byKeyboard());
  return pointer || undefined;
}

/** While a drag is active, Esc cancels it (the handle restores where it started). */
export function useEscapeCancel(active: boolean, cancel: () => void): void {
  const fn = useRef(cancel);
  fn.current = cancel;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      fn.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);
}
