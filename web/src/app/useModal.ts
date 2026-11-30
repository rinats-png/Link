import { useEffect, type RefObject } from 'react';

/**
 * Behaviour of a modal dialog: takes focus, keeps it inside (other views may try to grab it back),
 * closes on Escape, and returns focus to where it was.
 */
export function useModal(ref: RefObject<HTMLElement | null>, onClose: () => void, initial?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const back = document.activeElement;
    const focusInitial = () => (initial?.current ?? ref.current)?.focus({ preventScroll: true });
    focusInitial();
    const onFocusIn = (e: FocusEvent) => {
      const el = ref.current;
      if (el && e.target instanceof Node && !el.contains(e.target) && !(e.target as HTMLElement).closest?.('.menu, .toasts')) focusInitial();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('keydown', onKey);
      if (back instanceof HTMLElement && document.contains(back)) requestAnimationFrame(() => back.focus({ preventScroll: true }));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
