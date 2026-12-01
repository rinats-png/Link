import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CUSTOM_PALETTE, GLASS_KEYS, PALETTES, contrast, groundSamples, opaqueTokens, paletteTokens, paletteWorld, shownPalette, type PaletteChoice, type Theme } from '../web/src/lib/palette';

type Rgb = [number, number, number];

const parseRgba = (v: string): [Rgb, number] => {
  const m = /^rgba\(([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\)$/.exec(v);
  if (!m) throw new Error(`not rgba: ${v}`);
  return [[Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4])];
};
const hexRgb = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const onto = ([c, a]: [Rgb, number], g: Rgb): Rgb => c.map((v, k) => v * a + g[k]! * (1 - a)) as Rgb;

/** Glass levels text lies on; pills for crumbs, frame names and arrow labels use level 1. */
const LEVELS = ['--glass-1-bg', '--glass-2-bg', '--glass-sheet-bg', '--glass-3-bg'] as const;

/** Smallest contrast of any text level over each glass level composited on every ground sample (3 window sizes, 41×41). */
function worst(choice: PaletteChoice, theme: Theme) {
  const tokens = paletteTokens(choice, theme);
  const ground = groundSamples(paletteWorld(choice, theme).ground, 40);
  const texts = [tokens['--text']!, tokens['--text-2']!, tokens['--text-3']!];
  const onGlass = Math.min(
    ...LEVELS.flatMap((level) => {
      const fill = parseRgba(tokens[level]!);
      return ground.flatMap((g) => texts.map((t) => contrast(t, onto(fill, g))));
    }),
  );
  const opaque = opaqueTokens(tokens);
  return {
    onGlass,
    onSurface: Math.min(...texts.map((t) => contrast(t, opaque['--glass-2-bg']!))),
    onAccent: contrast(tokens['--accent-ink']!, tokens['--accent']!),
  };
}

const WORLDS = PALETTES.filter((p) => p.id !== CUSTOM_PALETTE);
const CASES: [string, PaletteChoice, Theme][] = [];
for (const w of WORLDS) CASES.push([w.id, w.id === 'morgen' ? { id: 'nordlicht' } : { id: w.id }, w.theme ?? 'dark']);
for (const theme of ['dark', 'light'] as Theme[]) {
  for (let hue = 0; hue < 360; hue += 10) {
    for (const chroma of [0.4, 1, 1.6]) CASES.push([`eigene ${hue}° ×${chroma} ${theme}`, { id: CUSTOM_PALETTE, hue, chroma }, theme]);
  }
}

describe('palette: readability', () => {
  it.each(CASES)('%s: text ≥ 4.5:1 on every glass level over the ground, on the opaque surface, ink on accent', (_name, choice, theme) => {
    const w = worst(choice, theme);
    expect(w.onGlass).toBeGreaterThanOrEqual(4.5);
    expect(w.onSurface).toBeGreaterThanOrEqual(4.5);
    expect(w.onAccent).toBeGreaterThanOrEqual(4.5);
  });

  it('reports the smallest contrast per world', { timeout: 120_000 }, () => {
    const groups = new Map<string, ReturnType<typeof worst>[]>();
    for (const [name, choice, theme] of CASES) {
      const key = name.startsWith('eigene') ? `eigene ${theme}` : name;
      groups.set(key, [...(groups.get(key) ?? []), worst(choice, theme)]);
    }
    for (const [key, all] of groups) {
      const min = (k: keyof ReturnType<typeof worst>) => Math.min(...all.map((w) => w[k])).toFixed(2);
      console.log(`${key}: glass ${min('onGlass')} · surface ${min('onSurface')} · accent ${min('onAccent')}`);
    }
  });
});

describe('palette: worlds', () => {
  it('light theme shows Morgen, dark theme the chosen dark world; unknown or old ids fall back to Nordlicht', () => {
    expect(shownPalette({ id: 'glut' }, 'dark')).toBe('glut');
    expect(shownPalette({ id: 'glut' }, 'light')).toBe('morgen');
    expect(shownPalette({ id: 'schiefer' }, 'dark')).toBe('nordlicht');
    expect(shownPalette(undefined, 'dark')).toBe('nordlicht');
    expect(shownPalette({ id: CUSTOM_PALETTE, hue: 20 }, 'light')).toBe(CUSTOM_PALETTE);
    expect(paletteTokens({ id: 'pflaume' }, 'dark')).toEqual(paletteTokens({ id: 'nordlicht' }, 'dark'));
  });

  it('colours and ground are resolved values, never oklch() or var(); every world carries all glass values', () => {
    for (const [, choice, theme] of CASES) {
      const tokens = paletteTokens(choice, theme);
      for (const v of Object.values(tokens)) expect(v).not.toMatch(/oklch|var\(/);
      for (const k of GLASS_KEYS) expect(tokens[k]).toBeTruthy();
    }
  });

  it('opaque variant: calm ground and the world’s surfaces instead of glass', () => {
    const t = opaqueTokens(paletteTokens(undefined, 'dark'));
    expect(t['--ground']).toBe(t['--bg']);
    expect(t['--glass-sheet-bg']).toBe(t['--surface-2']);
  });
});

// ───────────── EGM 2026-12-01: tones that appear as text, no violet ─────────────

const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** OKLab of a hex colour. */
function oklab(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLin(v / 255)) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** Violet/purple: OKLCH hue between 275° and 335° with visible chroma (same band palette.ts keeps derived tones out of). */
const isViolet = (hex: string) => {
  const [, a, b] = oklab(hex);
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return Math.hypot(a, b) > 0.03 && h > 275 && h < 335;
};
const TONE_KEYS = ['--warn', '--danger', '--tone-codex', '--tone-other', '--c1', '--c3', '--c5', '--c6'];
const css = readFileSync(new URL('../web/src/styles/tokens.css', import.meta.url), 'utf8');
const block = (selector: string) => {
  const start = css.indexOf(selector);
  return css.slice(start, css.indexOf('\n}', start));
};
const valueIn = (text: string, key: string) => new RegExp(`\\n\\s*${key}: (#[0-9a-f]{6});`).exec(text)?.[1];

describe('palette: state, provider and canvas tones', () => {
  it.each(CASES)('%s: every tone keeps 4.5:1 on the surfaces and on each glass level over the ground', (_name, choice, theme) => {
    const tokens = paletteTokens(choice, theme);
    const ground = groundSamples(paletteWorld(choice, theme).ground, 40);
    const unders: Rgb[] = [
      ...['--bg', '--surface', '--surface-2', '--surface-3'].map((k) => onto([[0, 0, 0], 0], hexRgb(tokens[k]!))),
      ...LEVELS.flatMap((level) => ground.map((g) => onto(parseRgba(tokens[level]!), g))),
    ];
    for (const k of TONE_KEYS) {
      const min = Math.min(...unders.map((u) => contrast(tokens[k]!, u)));
      expect(min, `${k} ${tokens[k]}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('tokens.css carries the tones of Nordlicht (dark) and Morgen (both light blocks)', () => {
    const dark = paletteTokens({ id: 'nordlicht' }, 'dark');
    const light = paletteTokens({ id: 'nordlicht' }, 'light');
    for (const k of TONE_KEYS) {
      expect(valueIn(block(':root {'), k), k).toBe(dark[k]);
      expect(valueIn(block(":root[data-theme='light']"), k), k).toBe(light[k]);
      expect(valueIn(block(':root:not([data-theme])'), k), k).toBe(light[k]);
    }
  });

  it('no violet: canvas colour "6" is rosé, and no default or derived colour lies in the violet band', () => {
    for (const hex of css.match(/#[0-9a-fA-F]{6}\b/g) ?? []) expect(isViolet(hex), `tokens.css ${hex}`).toBe(false);
    for (const [name, choice, theme] of CASES) {
      const tokens = paletteTokens(choice, theme);
      // An own world's base hue is the user's choice; tones and accents derived from it are not.
      const keys = name.startsWith('eigene') ? [...TONE_KEYS, '--accent', '--accent-2', '--tone-demo'] : Object.keys(tokens);
      for (const k of keys) if (/^#[0-9a-f]{6}$/i.test(tokens[k] ?? '')) expect(isViolet(tokens[k]!), `${name} ${k} ${tokens[k]}`).toBe(false);
    }
  });

  it('canvas colours "2" (accent) and "3" (yellow) stay apart in every built-in world', () => {
    for (const [name, choice, theme] of CASES.filter(([n]) => !n.startsWith('eigene'))) {
      const t = paletteTokens(choice, theme);
      const [a, b] = [oklab(t['--c2']!), oklab(t['--c3']!)];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), name).toBeGreaterThan(0.08);
    }
  });
});
