/**
 * Touch for the canvas without touching the canvas engine: the engine pans and zooms on `wheel` events (a trackpad
 * pinch arrives as a wheel event with ctrlKey). So on the empty background one finger becomes a pan and two fingers a
 * pinch, both handed over as wheel events. Touches on a node keep their normal behaviour (select, drag, tap).
 */
const ZOOM_PER_DELTA = 0.0022; // the engine's factor: zoom = exp(-deltaY * 0.0022)

export function attachCanvasTouch(host: HTMLElement): () => void {
  // The listeners sit on the host, which exists before the canvas view mounts inside it: a touch that arrives
  // right after the canvas appears is already handled. The canvas is looked up when a gesture needs it.
  const inCanvas = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('.canvas-view');
  const onBackground = (t: EventTarget | null) => {
    const el = t as Element | null;
    return inCanvas(t) && !el!.closest('.canvas-node, .canvas-hud, .canvas-search, .canvas-toolbar, .canvas-edge-label');
  };
  const wheel = (init: WheelEventInit & { clientX: number; clientY: number }) =>
    host.querySelector('.canvas-view')?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaMode: 0, ...init }));

  let last: { x: number; y: number; d: number } | null = null;
  const center = (e: TouchEvent) => {
    const [a, b] = [e.touches[0]!, e.touches[1]];
    return b
      ? { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }
      : { x: a.clientX, y: a.clientY, d: 0 };
  };

  // The engine would start a rubber band on a touch that begins on the background.
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && onBackground(e.target)) e.stopPropagation();
  };
  const onStart = (e: TouchEvent) => {
    if (e.touches.length === 0 || !inCanvas(e.target) || (e.touches.length === 1 && !onBackground(e.target))) return void (last = null);
    last = center(e);
  };
  const onMove = (e: TouchEvent) => {
    if (!last || e.touches.length === 0) return;
    e.preventDefault();
    const now = center(e);
    if (e.touches.length >= 2 && last.d > 0 && now.d > 0) {
      wheel({ ctrlKey: true, deltaY: -Math.log(now.d / last.d) / ZOOM_PER_DELTA, clientX: now.x, clientY: now.y });
    }
    wheel({ deltaX: last.x - now.x, deltaY: last.y - now.y, clientX: now.x, clientY: now.y });
    last = now;
  };
  const onEnd = (e: TouchEvent) => {
    last = e.touches.length ? center(e) : null;
  };

  host.addEventListener('pointerdown', onPointerDown, true);
  host.addEventListener('touchstart', onStart, { passive: true });
  host.addEventListener('touchmove', onMove, { passive: false });
  host.addEventListener('touchend', onEnd);
  host.addEventListener('touchcancel', onEnd);
  return () => {
    host.removeEventListener('pointerdown', onPointerDown, true);
    host.removeEventListener('touchstart', onStart);
    host.removeEventListener('touchmove', onMove);
    host.removeEventListener('touchend', onEnd);
    host.removeEventListener('touchcancel', onEnd);
  };
}
