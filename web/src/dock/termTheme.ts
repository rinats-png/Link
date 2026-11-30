import type { ITheme } from '@xterm/xterm';

let probe: HTMLSpanElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;

/** Reads a CSS variable and converts it (also modern syntaxes such as color-mix) to `rgb()`/`rgba()` that xterm understands. */
function resolve(name: string, fallback: string): string {
  if (!probe) {
    probe = document.createElement('span');
    probe.style.display = 'none';
    document.body.appendChild(probe);
    ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  }
  probe.style.color = '';
  probe.style.color = `var(${name})`;
  const computed = getComputedStyle(probe).color;
  if (!ctx || !computed) return fallback;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = '#000';
  ctx.fillStyle = computed;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return a === 255 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${(a! / 255).toFixed(3)})`;
}

/** xterm colours taken from the design tokens, read at call time so light/dark and the accent follow. */
export function termTheme(): ITheme {
  const c = (n: string) => resolve(n, '#888');
  return {
    background: c('--surface'),
    foreground: c('--text'),
    cursor: c('--accent'),
    cursorAccent: c('--surface'),
    selectionBackground: c('--line-strong'),
    black: c('--surface-3'),
    red: c('--danger'),
    green: c('--ok'),
    yellow: c('--warn'),
    blue: c('--tone-codex'),
    magenta: c('--tone-demo'),
    cyan: c('--accent-2'),
    white: c('--text-2'),
    brightBlack: c('--text-3'),
    brightRed: c('--danger'),
    brightGreen: c('--ok'),
    brightYellow: c('--warn'),
    brightBlue: c('--tone-codex'),
    brightMagenta: c('--tone-demo'),
    brightCyan: c('--accent-2'),
    brightWhite: c('--text'),
  };
}

export function monoFont(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';
}
