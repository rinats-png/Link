import { describe, expect, it } from 'vitest';
import { CUSTOM_PALETTE, GLASS_KEYS, PALETTES, contrast, groundSamples, opaqueTokens, paletteTokens, paletteWorld, shownPalette, type PaletteChoice, type Theme } from '../web/src/lib/palette';

type Rgb = [number, number, number];

const parseRgba = (v: string): [Rgb, number] => {
  const m = /^rgba\(([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\)$/.exec(v);
  if (!m) throw new Error(`not rgba: ${v}`);
  return [[Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4])];
};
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
