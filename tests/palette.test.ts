import { describe, expect, it } from 'vitest';
import { CUSTOM_PALETTE, PALETTES, contrast, groundFields, paletteTokens, type Theme, type Tokens } from '../web/src/lib/palette';

/** Composites the ground (as tokens.css draws it) at grid points of a few viewports and returns every colour seen. */
function groundSamples(tokens: Tokens): number[][] {
  const { bg, fields } = groundFields(tokens);
  const base = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  const out: number[][] = [];
  for (const [W, H] of [
    [1440, 900],
    [1024, 700],
    [390, 844],
  ] as const) {
    for (let i = 0; i <= 40; i++) {
      for (let j = 0; j <= 40; j++) {
        const x = (i / 40) * W;
        const y = (j / 40) * H;
        let c = [...base];
        // The first gradient is drawn on top, so composite from the last one up.
        for (const f of [...fields].reverse()) {
          const d = Math.hypot((x - f.at[0] * W) / (f.size[0] * W), (y - f.at[1] * H) / (f.size[1] * H));
          const a = f.rgba[3] * Math.max(0, 1 - d / f.stop);
          c = c.map((v, k) => a * f.rgba[k]! + (1 - a) * v);
        }
        out.push(c);
      }
    }
  }
  return out;
}

function worst(tokens: Tokens) {
  const ground = groundSamples(tokens);
  const text = ['--text', '--text-2', '--text-3'];
  return {
    onSurface: Math.min(...text.map((t) => contrast(tokens[t]!, tokens['--surface-2']!))),
    onGround: Math.min(...text.flatMap((t) => ground.map((g) => contrast(tokens[t]!, g)))),
    onAccent: contrast(tokens['--accent-ink']!, tokens['--accent']!),
  };
}

const THEMES: Theme[] = ['dark', 'light'];
const CASES: [string, Tokens, Theme][] = [];
for (const theme of THEMES) {
  for (const p of PALETTES.filter((x) => x.id !== CUSTOM_PALETTE)) CASES.push([`${p.id} ${theme}`, paletteTokens({ id: p.id }, theme), theme]);
  for (let hue = 0; hue < 360; hue += 10) {
    for (const chroma of [0.4, 1, 1.6]) CASES.push([`eigene ${hue}° ×${chroma} ${theme}`, paletteTokens({ id: CUSTOM_PALETTE, hue, chroma }, theme), theme]);
  }
}

describe('palette: readability', () => {
  it.each(CASES)('%s: text ≥ 4.5:1 on secondary surface and ground, ink ≥ 4.5:1 on accent', (_name, tokens) => {
    const w = worst(tokens);
    expect(w.onSurface).toBeGreaterThanOrEqual(4.5);
    expect(w.onGround).toBeGreaterThanOrEqual(4.5);
    expect(w.onAccent).toBeGreaterThanOrEqual(4.5);
  });

  it('reports the smallest contrast per theme', () => {
    for (const theme of THEMES) {
      const all = CASES.filter((c) => c[2] === theme).map((c) => worst(c[1]));
      const min = (k: keyof ReturnType<typeof worst>) => Math.min(...all.map((w) => w[k])).toFixed(2);
      console.log(`${theme}: surface ${min('onSurface')} · ground ${min('onGround')} · accent ${min('onAccent')}`);
    }
  });
});

describe('palette: values', () => {
  it('only resolved hex/rgba values, never oklch()', () => {
    for (const [, tokens] of CASES) for (const v of Object.values(tokens)) expect(v).not.toMatch(/oklch|var\(/);
  });

  it('falls back to schiefer for missing or unknown worlds', () => {
    expect(paletteTokens(undefined, 'dark')).toEqual(paletteTokens({ id: 'schiefer' }, 'dark'));
    expect(paletteTokens({ id: 'pflaume' }, 'dark')['--bg']).toBe('#121722');
  });
});
