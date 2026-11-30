/**
 * Which document in a card's frame speaks for the card. The frame's first document is the card; once the frame has
 * loaded another one (a link followed, the page replaced), what comes from that frame is no longer the card's.
 */
const loads = new WeakMap<object, number>();

/** Counts a load of `frame`. False once the frame no longer shows its first document. */
export function cardFrameLoaded(frame: object): boolean {
  const n = (loads.get(frame) ?? 0) + 1;
  loads.set(frame, n);
  return n === 1;
}

/** Whether `frame` still shows its first document (also before that one has finished loading). */
export const showsCard = (frame: object): boolean => (loads.get(frame) ?? 0) <= 1;
