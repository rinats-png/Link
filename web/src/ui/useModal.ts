import { useEffect, type RefObject } from 'react';

/** Open modals, innermost last: only the top one reacts to Escape, Tab and focus moving away. */
const stack: object[] = [];

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
}

/**
 * Behaviour of a modal dialog: takes focus, keeps it inside (Tab wraps around; other views may try to grab it back),
 * closes on Escape, and returns focus to where it was. Stacked modals: only the innermost one is active.
 */
export function useModal(ref: RefObject<HTMLElement | null>, onClose: () => void, initial?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const token = {};
    stack.push(token);
    const top = () => stack[stack.length - 1] === token;
    const back = document.activeElement;
    const focusInitial = () => (initial?.current ?? ref.current)?.focus({ preventScroll: true });
    focusInitial();
    const onFocusIn = (e: FocusEvent) => {
      const el = ref.current;
      if (!top() || !el || !(e.target instanceof Node) || el.contains(e.target)) return;
      if ((e.target as HTMLElement).closest?.('.menu, .toasts')) return;
      focusInitial();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!top() || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      const el = ref.current;
      if (e.key !== 'Tab' || !el) return;
      const list = focusables(el);
      if (list.length === 0) {
        e.preventDefault();
        el.focus({ preventScroll: true });
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const a = document.activeElement;
      const inside = a instanceof Node && el.contains(a);
      if (e.shiftKey && (a === first || a === el || !inside)) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!e.shiftKey && (a === last || !inside)) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('keydown', onKey);
    return () => {
      stack.splice(stack.indexOf(token), 1);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('keydown', onKey);
      // Give the focus back a frame later — but only if nobody took it meanwhile (another dialog opened at once).
      if (back instanceof HTMLElement && document.contains(back))
        requestAnimationFrame(() => {
          const now = document.activeElement;
          if (!now || now === document.body) back.focus({ preventScroll: true });
        });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** True while any modal built on useModal is open. */
export const modalOpen = (): boolean => stack.length > 0;
