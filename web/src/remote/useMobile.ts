import { useSyncExternalStore } from 'react';

/** Phone layout up to this width (px). Keep in sync with the media queries in mobile.css. */
export const MOBILE_MAX = 760;
const QUERY = `(max-width: ${MOBILE_MAX}px)`;

const subscribe = (cb: () => void) => {
  if (typeof matchMedia === 'undefined') return () => undefined;
  const mq = matchMedia(QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const snapshot = () => typeof matchMedia !== 'undefined' && matchMedia(QUERY).matches;

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
