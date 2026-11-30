import type { CanvasFile, FocusFile } from '@shared/types';
import { isSameOrBelow } from './paths';

/** Maps `p` to its new location if it equals `from` or lies below it; otherwise returns null. */
export function remapPath(p: string, from: string, to: string): string | null {
  if (!isSameOrBelow(p, from) || from === '') return null;
  return to + p.slice(from.length);
}

/** Rewrites file-node paths in a canvas. Returns true if anything changed (mutates `canvas`). */
export function rewriteCanvasRefs(canvas: CanvasFile, from: string, to: string): boolean {
  let changed = false;
  for (const node of canvas.nodes ?? []) {
    if (node.type !== 'file' || typeof node.file !== 'string') continue;
    const next = remapPath(node.file, from, to);
    if (next !== null && next !== node.file) {
      node.file = next;
      changed = true;
    }
  }
  return changed;
}

/** Rewrites item paths and the origin canvas of a focus view. Returns true if anything changed. */
export function rewriteFocusRefs(focus: FocusFile, from: string, to: string): boolean {
  let changed = false;
  if (Array.isArray(focus.items)) {
    focus.items = focus.items.map((item) => {
      const next = typeof item === 'string' ? remapPath(item, from, to) : null;
      if (next !== null && next !== item) {
        changed = true;
        return next;
      }
      return item;
    });
  }
  if (typeof focus.canvas === 'string') {
    const next = remapPath(focus.canvas, from, to);
    if (next !== null && next !== focus.canvas) {
      focus.canvas = next;
      changed = true;
    }
  }
  return changed;
}
