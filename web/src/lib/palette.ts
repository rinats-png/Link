/**
 * Colour worlds ("Farbwelten"). Every world resolves to plain hex/rgba values for the CSS variables on <html>,
 * because the card bridge and the terminal read computed colours from there (an `oklch()` string would reach
 * them unresolved).
 *
 * A custom world is derived from one hue (+ a narrow chroma factor) at fixed OKLCH lightness steps, so its
 * contrast does not depend on the hue. The light variant of every world uses the same derivation with light steps.
 */

export interface PaletteChoice {
  id: string;
  hue?: number;
  chroma?: number;
}
export type Theme = 'dark' | 'light';
export type Tokens = Record<string, string>;

export const DEFAULT_PALETTE = 'schiefer';
export const CUSTOM_PALETTE = 'eigene';
export const CHROMA_RANGE = [0.4, 1.6] as const;

type Rgba = [number, number, number, number];

/** Curated dark worlds (hand-tuned values); their light variant is derived from `hue`/`chroma` of the secondary surface. */
interface Curated {
  id: string;
  name: string;
  sub: string;
  bg: string;
  dot: string;
  s1: string;
  s2: string;
  s3: string;
  line: string;
  line2: string;
  t1: string;
  t2: string;
  t3: string;
  acc: string;
  acc2: string;
  ink: string;
  /** The ground's light fields: main field, upper-right field, accent glow (rgba, 0..255 + alpha). */
  g: [Rgba, Rgba, Rgba];
}

const CURATED: Curated[] = [
  {
    id: 'schiefer', name: 'Schiefer & Pfirsich', sub: 'Schieferblau, Blattgrün, Pfirsich',
    bg: '#121722', dot: '#252d3d', s1: '#171d2a', s2: '#222a3a', s3: '#2e384b', line: '#2e384b', line2: '#434f66',
    t1: '#ebe8e2', t2: '#b0b7c4', t3: '#9ca5b5', acc: '#f0a583', acc2: '#7fcba4', ink: '#24100a',
    g: [[64, 112, 186, 0.34], [64, 112, 186, 0], [240, 165, 131, 0.12]],
  },
  {
    id: 'moos', name: 'Moos & Honig', sub: 'Waldgrün, Blattgrün, Honig',
    bg: '#0d130f', dot: '#202c24', s1: '#131b16', s2: '#1c2820', s3: '#27362c', line: '#27362c', line2: '#3b4f41',
    t1: '#e9e7da', t2: '#aab5a8', t3: '#98a596', acc: '#e2b05a', acc2: '#9cc79a', ink: '#1f1505',
    g: [[60, 120, 80, 0.38], [210, 170, 90, 0.16], [70, 130, 130, 0.18]],
  },
  {
    id: 'kaminabend', name: 'Kaminabend', sub: 'Espresso, Bernstein, Salbei',
    bg: '#14100d', dot: '#2a221b', s1: '#1b1612', s2: '#272019', s3: '#352b22', line: '#352b22', line2: '#4d3f33',
    t1: '#efe6d8', t2: '#b8ab9a', t3: '#a59887', acc: '#e2a45c', acc2: '#9db59a', ink: '#201305',
    g: [[150, 96, 52, 0.36], [170, 98, 90, 0.2], [120, 150, 120, 0.16]],
  },
  {
    id: 'tinte', name: 'Tinte & Sand', sub: 'Tintenblau, Himmel, Sandgold',
    bg: '#0c111a', dot: '#1f2838', s1: '#121925', s2: '#1b2433', s3: '#263245', line: '#263245', line2: '#3a4960',
    t1: '#e8e6df', t2: '#a9b1bf', t3: '#97a2b2', acc: '#e3b77a', acc2: '#8fb7d9', ink: '#201607',
    g: [[52, 92, 160, 0.38], [90, 150, 170, 0.18], [220, 170, 110, 0.18]],
  },
  {
    id: 'graphit', name: 'Graphit & Koralle', sub: 'Warmes Grau, Mint, Koralle',
    bg: '#131211', dot: '#2a2826', s1: '#1a1918', s2: '#252321', s3: '#32302d', line: '#32302d', line2: '#494642',
    t1: '#ece9e3', t2: '#b1ada6', t3: '#9e9a93', acc: '#e8826b', acc2: '#8fbfb0', ink: '#240d07',
    g: [[150, 125, 100, 0.28], [200, 105, 85, 0.2], [100, 150, 140, 0.14]],
  },
  {
    id: 'petrol', name: 'Petrol & Kupfer', sub: 'Petrol, Seegrün, Kupfer',
    bg: '#0b1415', dot: '#1c2c2e', s1: '#111d1f', s2: '#192a2d', s3: '#23383b', line: '#24383b', line2: '#36504f',
    t1: '#e9e5db', t2: '#a8b4b1', t3: '#96a6a3', acc: '#e0956a', acc2: '#86c5b1', ink: '#1d0f06',
    g: [[48, 132, 134, 0.38], [134, 197, 177, 0.22], [224, 149, 106, 0.24]],
  },
];

export const PALETTES: { id: string; name: string; sub: string }[] = [
  ...CURATED.map(({ id, name, sub }) => ({ id, name, sub })),
  { id: CUSTOM_PALETTE, name: 'Eigene', sub: 'Aus einem Farbton abgeleitet' },
];

// ───────────── colour maths (OKLab, sRGB, WCAG) ─────────────

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function oklchToLinear(L: number, C: number, h: number): [number, number, number] {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH → sRGB 0..255; chroma is reduced until the colour fits the gamut (keeps lightness and hue). */
function oklch(L: number, C: number, h: number): [number, number, number] {
  let lo = 0;
  let hi = C;
  let rgb = oklchToLinear(L, C, h);
  const inGamut = (c: number[]) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  if (!inGamut(rgb)) {
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(L, mid, h))) lo = mid;
      else hi = mid;
    }
    rgb = oklchToLinear(L, lo, h);
  }
  return rgb.map((v) => Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255)) as [number, number, number];
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const hex = (c: [number, number, number]) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const rgba = (c: readonly number[], a: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

/** Hue and chroma of a hex colour in OKLCH. */
function hueChroma(hexColor: string): { h: number; c: number } {
  const [r, g, b] = hexToRgb(hexColor).map((v) => toLinear(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360, c: Math.hypot(A, B) };
}

/** WCAG relative luminance of a hex or rgb triple. */
export function luminance(color: string | readonly number[]): number {
  const [r, g, b] = (typeof color === 'string' ? hexToRgb(color) : color).map((v) => toLinear(v / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string | readonly number[], b: string | readonly number[]): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

// ───────────── derivation ─────────────

/**
 * Fixed OKLCH steps: [lightness, chroma at factor 1]. Chroma of the neutral steps scales with the user's factor;
 * text keeps a faint tint only. Accents keep their own chroma.
 */
const STEPS = {
  dark: {
    bg: [0.19, 0.022], dot: [0.3, 0.03], s1: [0.22, 0.026], s2: [0.275, 0.031], s3: [0.33, 0.035], line2: [0.42, 0.04],
    t1: [0.93, 0.01], t2: [0.775, 0.02], t3: [0.72, 0.024],
    field: [0.52, 0.1], accent: 0.78, accent2: 0.78, ink: [0.2, 0.035],
  },
  light: {
    bg: [0.955, 0.01], dot: [0.86, 0.018], s1: [0.972, 0.008], s2: [0.995, 0.004], s3: [0.92, 0.014], line2: [0.83, 0.02],
    t1: [0.24, 0.015], t2: [0.42, 0.022], t3: [0.47, 0.022],
    field: [0.84, 0.07], accent: 0.55, accent2: 0.53, ink: [1, 0],
  },
} as const;

/** The derived accent is always warm (peach … honey), whatever the base hue, so no derived accent turns violet. */
const accentHueFor = (h: number) => 50 + 20 * Math.cos(((h - 160) * Math.PI) / 180);
const ACCENT_CHROMA = 0.115;
const ACCENT2 = { h: 160, c: 0.085 };

interface DeriveOptions {
  accent?: { h: number; c: number };
  accent2?: { h: number; c: number };
}

/** All colour tokens of a world from one hue at fixed lightness steps. */
export function derive(hue: number, chroma: number, theme: Theme, opts: DeriveOptions = {}): Tokens {
  const S = STEPS[theme];
  const k = Math.min(CHROMA_RANGE[1], Math.max(0, chroma));
  const n = ([L, C]: readonly [number, number], f = k) => oklch(L, C * f, hue);
  const acc = opts.accent ?? { h: accentHueFor(hue), c: ACCENT_CHROMA };
  const acc2 = opts.accent2 ?? ACCENT2;
  const bg = n(S.bg);
  const accent = oklch(S.accent, acc.c, acc.h);
  const t1 = n(S.t1, 1);
  const base = {
    bg: hex(bg), dot: hex(n(S.dot)), s1: hex(n(S.s1)), s2: hex(n(S.s2)), s3: hex(n(S.s3)), line2: hex(n(S.line2)),
    t1: hex(t1), t2: hex(n(S.t2, 1)), t3: hex(n(S.t3, 1)),
    acc: hex(accent), acc2: hex(oklch(S.accent2, acc2.c, acc2.h)), ink: hex(oklch(S.ink[0], S.ink[1], acc.h)),
  };
  const field = n(S.field);
  const ground: Rgba[] =
    theme === 'dark'
      ? [[...field, 0.34], [...field, 0], [...accent, 0.12]]
      : [[...field, 0.42], [...field, 0], [...oklch(0.84, 0.07, acc.h), 0.3]];
  return toTokens({ ...base, line: base.s3 }, ground, theme, hue);
}

function toTokens(c: Omit<Curated, 'id' | 'name' | 'sub' | 'g'>, g: Rgba[], theme: Theme, hue: number): Tokens {
  const dark = theme === 'dark';
  return {
    '--bg': c.bg,
    '--bg-dot': c.dot,
    '--surface': c.s1,
    '--surface-2': c.s2,
    '--surface-3': c.s3,
    '--surface-3-solid': c.s3,
    '--line': c.line,
    '--line-strong': c.line2,
    '--text': c.t1,
    '--text-2': c.t2,
    '--text-3': c.t3,
    '--accent': c.acc,
    '--accent-2': c.acc2,
    '--accent-ink': c.ink,
    '--ok': c.acc2,
    '--ground': [
      `radial-gradient(60% 70% at 30% 18%, ${rgba(g[0]!, g[0]![3])}, transparent 72%)`,
      `radial-gradient(45% 55% at 96% 6%, ${rgba(g[1]!, g[1]![3])}, transparent 70%)`,
      `radial-gradient(55% 60% at 82% 104%, ${rgba(g[2]!, g[2]![3])}, transparent 72%)`,
      c.bg,
    ].join(', '),
    '--glass-hover': rgba(hexToRgb(c.t1), dark ? 0.075 : 0.06),
    '--glass-inset': dark ? rgba(oklch(0.12, 0.015, hue), 0.34) : 'rgba(255, 255, 255, 0.5)',
    '--canvas-dot': rgba(oklch(dark ? 0.68 : 0.5, 0.03, hue), dark ? 0.13 : 0.16),
    '--overlay': dark ? rgba(oklch(0.1, 0.01, hue), 0.66) : rgba(oklch(0.25, 0.02, hue), 0.3),
  };
}

/** The ground's light fields of a world (for the contrast check: text must hold over the brightest spot). */
export function groundFields(tokens: Tokens): { bg: string; fields: { rgba: Rgba; size: [number, number]; at: [number, number]; stop: number }[] } {
  const parts = [...tokens['--ground']!.matchAll(/radial-gradient\((\d+)% (\d+)% at (\d+)% (\d+)%, rgba\(([^)]+)\), transparent (\d+)%\)/g)];
  return {
    bg: tokens['--bg']!,
    fields: parts.map((p) => ({
      size: [Number(p[1]) / 100, Number(p[2]) / 100],
      at: [Number(p[3]) / 100, Number(p[4]) / 100],
      rgba: p[5]!.split(',').map(Number) as Rgba,
      stop: Number(p[6]) / 100,
    })),
  };
}

/** Resolved tokens for a stored choice; unknown or missing → the default world. */
export function paletteTokens(choice: PaletteChoice | undefined, theme: Theme): Tokens {
  if (choice?.id === CUSTOM_PALETTE) return derive(choice.hue ?? 220, choice.chroma ?? 1, theme);
  const p = CURATED.find((x) => x.id === choice?.id) ?? CURATED[0]!;
  if (theme === 'dark') return toTokens(p, p.g, 'dark', hueChroma(p.s2).h);
  const { h, c } = hueChroma(p.s2);
  return derive(h, c / STEPS.dark.s2[1], 'light', { accent: hueChroma(p.acc), accent2: hueChroma(p.acc2) });
}

/** Base hue of a world, so the slider starts from the world the user already has. */
export function paletteHue(choice: PaletteChoice | undefined): number {
  if (choice?.id === CUSTOM_PALETTE) return choice.hue ?? 220;
  const p = CURATED.find((x) => x.id === choice?.id) ?? CURATED[0]!;
  return Math.round(hueChroma(p.s2).h);
}

/** Background of the hue slider: the hue circle at a calm, even lightness. */
export const HUE_TRACK = `linear-gradient(to right, ${Array.from({ length: 13 }, (_, i) => hex(oklch(0.66, 0.1, i * 30))).join(', ')})`;
