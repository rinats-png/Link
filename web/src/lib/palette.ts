/**
 * Colour worlds ("Farbwelten"). A world carries its colours, its ground (soft light fields over a vertical base
 * gradient) and its glass values; everything resolves to plain hex/rgba/CSS values for the variables on <html>,
 * because the card bridge and the terminal read computed colours from there (an `oklch()` string would reach them
 * unresolved).
 *
 * Three dark worlds and one light one (Morgen). The light theme shows Morgen, the dark theme the last chosen dark
 * world. "Eigene" derives dark and light from one hue at fixed OKLCH lightness steps.
 *
 * Glass tint is solved, not guessed: each glass level gets the least tint at which every text level keeps 4.5:1 over
 * the brightest spot of the ground (light sheen and dark tint for dark worlds, white for light ones).
 */

export interface PaletteChoice {
  id: string;
  hue?: number;
  chroma?: number;
}
export type Theme = 'dark' | 'light';
export type Tokens = Record<string, string>;
type Rgb = [number, number, number];

/** A colour stop of a light field: colour, opacity, position along the ray (%). */
export interface FieldStop {
  rgb: Rgb;
  alpha: number;
  pos: number;
}
/** One soft light field: an ellipse (`size` in % of the viewport) around `at` (%), transparent from `fade` %. */
export interface LightField {
  at: [number, number];
  size: [number, number];
  stops: FieldStop[];
  fade: number;
}
/** The ground: light fields (first is drawn on top) over a vertical base gradient (hex, position %). */
export interface Ground {
  fields: LightField[];
  base: [string, number][];
}

export const GLASS_KEYS = [
  '--glass-1-bg',
  '--glass-2-bg',
  '--glass-3-bg',
  '--glass-sheet-bg',
  '--glass-border',
  '--glass-highlight',
  '--glass-shadow',
  '--float-shadow',
  '--node-shadow',
  '--glass-inset',
  '--glass-hover',
] as const;
export type Glass = Record<(typeof GLASS_KEYS)[number], string>;

interface Colors {
  bg: string;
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
}

interface WorldDef {
  id: string;
  name: string;
  sub: string;
  theme: Theme;
  colors: Colors;
  /** Provider tone of the demo AI (the Claude tone follows the accent). */
  demo: string;
  ground: Ground;
  /** Tint colour the glass levels darken (dark worlds) or lighten (light world) with. */
  tint: Rgb;
  glass?: Partial<Glass>;
}

export const DEFAULT_PALETTE = 'nordlicht';
export const LIGHT_PALETTE = 'morgen';
export const CUSTOM_PALETTE = 'eigene';
export const CHROMA_RANGE = [0.4, 1.6] as const;

const one = (at: [number, number], size: [number, number], rgb: Rgb, alpha: number, fade = 70): LightField => ({ at, size, fade, stops: [{ rgb, alpha, pos: 0 }] });

const WORLDS: WorldDef[] = [
  {
    id: 'nordlicht', name: 'Nordlicht', sub: 'Polarnacht, Grün und Blau, warmer Schein', theme: 'dark',
    colors: {
      bg: '#07110f', s1: '#0f1b19', s2: '#182825', s3: '#243733', line: 'rgba(255, 255, 255, 0.1)', line2: 'rgba(255, 255, 255, 0.22)',
      t1: '#eef0e6', t2: '#c4cfc8', t3: '#adbbb3', acc: '#ecc170', acc2: '#7fdcb6', ink: '#221704',
    },
    demo: '#9fc0c9',
    tint: [6, 16, 15],
    ground: {
      fields: [
        one([18, 10], [60, 46], [44, 196, 164], 0.55),
        one([80, 28], [56, 50], [44, 128, 206], 0.52, 72),
        one([52, 106], [62, 50], [96, 206, 154], 0.4),
        one([97, 96], [40, 40], [244, 196, 116], 0.3),
      ],
      base: [['#06100f', 0], ['#0a1620', 100]],
    },
  },
  {
    id: 'horizont', name: 'Horizont', sub: 'Nachtblau über warmem Horizont', theme: 'dark',
    colors: {
      bg: '#0a1220', s1: '#121a2a', s2: '#1c2638', s3: '#28344a', line: 'rgba(255, 255, 255, 0.1)', line2: 'rgba(255, 255, 255, 0.22)',
      t1: '#f1ede6', t2: '#c8ccd5', t3: '#b1b7c3', acc: '#f3a988', acc2: '#84d3ae', ink: '#2a120a',
    },
    demo: '#9fb6c9',
    tint: [10, 16, 28],
    ground: {
      fields: [
        {
          at: [58, 112], size: [130, 78], fade: 70,
          stops: [
            { rgb: [255, 182, 124], alpha: 0.92, pos: 0 },
            { rgb: [232, 128, 90], alpha: 0.66, pos: 26 },
            { rgb: [150, 84, 74], alpha: 0.34, pos: 48 },
          ],
        },
        one([10, 0], [70, 60], [44, 128, 170], 0.6),
        one([96, 8], [50, 50], [34, 90, 150], 0.5),
      ],
      base: [['#0a1322', 0], ['#0d1830', 55], ['#171a2a', 100]],
    },
  },
  {
    id: 'glut', name: 'Glut', sub: 'Glimmende Kohle, Bernstein, Salbei', theme: 'dark',
    colors: {
      bg: '#140d0a', s1: '#1c1410', s2: '#2a1f18', s3: '#3a2c22', line: 'rgba(255, 255, 255, 0.1)', line2: 'rgba(255, 255, 255, 0.22)',
      t1: '#f4ebdd', t2: '#d2c5b4', t3: '#bdae9b', acc: '#f0b060', acc2: '#a9c7a2', ink: '#241505',
    },
    demo: '#c9b79f',
    tint: [18, 11, 8],
    ground: {
      fields: [
        one([16, 8], [60, 50], [234, 146, 74], 0.55),
        one([88, 18], [55, 55], [186, 84, 62], 0.46, 72),
        one([60, 112], [72, 55], [244, 194, 112], 0.46),
      ],
      base: [['#140d0a', 0], ['#1b110c', 100]],
    },
  },
  {
    id: 'morgen', name: 'Morgen', sub: 'Helles Glas, Himmel, Pfirsich, Minze', theme: 'light',
    colors: {
      bg: '#eef3f2', s1: '#f5f8f8', s2: '#fbfcfc', s3: '#e3eaeb', line: 'rgba(20, 40, 50, 0.1)', line2: 'rgba(20, 40, 50, 0.2)',
      t1: '#17222a', t2: '#3c4c56', t3: '#4f5f6a', acc: '#b5502f', acc2: '#2a8069', ink: '#ffffff',
    },
    demo: '#4d7f96',
    tint: [255, 255, 255],
    ground: {
      fields: [
        one([14, 8], [60, 50], [142, 204, 238], 0.95),
        one([88, 14], [55, 50], [255, 204, 174], 0.95, 72),
        one([55, 112], [72, 55], [172, 228, 204], 0.9),
      ],
      base: [['#eef3f2', 0]],
    },
  },
];

export const PALETTES: { id: string; name: string; sub: string; theme?: Theme }[] = [
  ...WORLDS.map(({ id, name, sub, theme }) => ({ id, name, sub, theme })),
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
function oklch(L: number, C: number, h: number): Rgb {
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
  return rgb.map((v) => Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255)) as Rgb;
}

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const hex = (c: Rgb) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const rgba = (c: readonly number[], a: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

/** Lightness, hue and chroma of a hex colour in OKLCH. */
function hueChroma(hexColor: string): { l: number; h: number; c: number } {
  const [r, g, b] = hexToRgb(hexColor).map((v) => toLinear(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  return { l: L, h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360, c: Math.hypot(A, B) };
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

// ───────────── ground ─────────────

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Premultiplied colour of a light field at distance `d` (1 = ellipse edge). */
function fieldAt(f: LightField, d: number): [number, number, number, number] {
  const p = d * 100;
  const stops = [...f.stops, { rgb: [0, 0, 0] as Rgb, alpha: 0, pos: f.fade }];
  if (p <= stops[0]!.pos) return [...stops[0]!.rgb.map((c) => c * stops[0]!.alpha), stops[0]!.alpha] as [number, number, number, number];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1]!;
    const b = stops[i]!;
    if (p <= b.pos) {
      const t = (p - a.pos) / (b.pos - a.pos || 1);
      return [0, 1, 2].map((k) => lerp(a.rgb[k]! * a.alpha, b.rgb[k]! * b.alpha, t)).concat(lerp(a.alpha, b.alpha, t)) as [number, number, number, number];
    }
  }
  return [0, 0, 0, 0];
}

/** The ground's colour at (x, y) in a W×H window (browser compositing in sRGB). */
export function groundAt(g: Ground, x: number, y: number, W: number, H: number): Rgb {
  const yp = (y / H) * 100;
  const base = g.base.map(([h, pos]) => [hexToRgb(h), pos] as const);
  let c: number[] = [...base[0]![0]];
  for (let i = 1; i < base.length; i++) {
    const [a, pa] = base[i - 1]!;
    const [b, pb] = base[i]!;
    if (yp >= pa) c = yp >= pb ? [...b] : a.map((v, k) => lerp(v, b[k]!, (yp - pa) / (pb - pa)));
  }
  for (const f of [...g.fields].reverse()) {
    const d = Math.hypot((x - (f.at[0] / 100) * W) / ((f.size[0] / 100) * W), (y - (f.at[1] / 100) * H) / ((f.size[1] / 100) * H));
    const [r, gg, b, a] = fieldAt(f, d);
    c = [r, gg, b].map((v, k) => v + (1 - a) * c[k]!);
  }
  return c as Rgb;
}

/** Window sizes the readability check covers (desktop, small laptop, phone). */
export const CHECK_SIZES: [number, number][] = [
  [1440, 900],
  [1024, 700],
  [390, 844],
];

/** Ground colours on an n×n grid of each checked window size. */
export function groundSamples(g: Ground, n: number): Rgb[] {
  const out: Rgb[] = [];
  for (const [W, H] of CHECK_SIZES) for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) out.push(groundAt(g, (i / n) * W, (j / n) * H, W, H));
  return out;
}

const groundCss = (g: Ground) =>
  [
    ...g.fields.map(
      (f) =>
        `radial-gradient(${f.size[0]}% ${f.size[1]}% at ${f.at[0]}% ${f.at[1]}%, ${f.stops.map((s) => `${rgba(s.rgb, s.alpha)} ${s.pos}%`).join(', ')}, transparent ${f.fade}%)`,
    ),
    g.base.length > 1 ? `linear-gradient(180deg, ${g.base.map(([h, p]) => `${h} ${p}%`).join(', ')})` : g.base[0]![0],
  ].join(', ');

// ───────────── glass ─────────────

/** `over` on top of `under`, both straight rgba. */
function over(top: [Rgb, number], under: [Rgb, number]): [Rgb, number] {
  const a = top[1] + under[1] * (1 - top[1]);
  if (a === 0) return [[0, 0, 0], 0];
  return [[0, 1, 2].map((k) => (top[0][k]! * top[1] + under[0][k]! * under[1] * (1 - top[1])) / a) as Rgb, a];
}
const flat = (c: [Rgb, number], on: Rgb): Rgb => c[0].map((v, k) => v * c[1] + on[k]! * (1 - c[1])) as Rgb;

/** Least tint alpha (≥ floor) at which all texts keep `target`:1 on (sheen over tint) over every ground sample. */
function solveTint(tint: Rgb, sheen: number, texts: string[], worst: Rgb[], floor: number, target = 4.75): number {
  const ok = (a: number) => {
    const fill = over([[255, 255, 255], sheen], [tint, a]);
    return worst.every((g) => texts.every((t) => contrast(t, flat(fill, g)) >= target));
  };
  if (ok(floor)) return floor;
  let lo = floor;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi * 100) / 100;
}

const fillCss = (tint: Rgb, sheen: number, a: number) => {
  const [c, alpha] = over([[255, 255, 255], sheen], [tint, a]);
  return rgba(c.map(Math.round), Math.round(alpha * 1000) / 1000);
};

const glassCache = new Map<string, Glass>();

/** Glass of a world: tint per level solved for readability, the rest as in the chosen glass design. */
function glassFor(w: Pick<WorldDef, 'theme' | 'colors' | 'ground' | 'tint' | 'glass'>, key: string): Glass {
  const cached = glassCache.get(key);
  if (cached) return cached;
  const texts = [w.colors.t1, w.colors.t2, w.colors.t3];
  // Only the few brightest (dark world) or darkest (light world) spots decide.
  const lum = (c: Rgb) => luminance(c);
  const samples = groundSamples(w.ground, 20).sort((a, b) => (w.theme === 'dark' ? lum(b) - lum(a) : lum(a) - lum(b)));
  const worst = samples.slice(0, 12);
  let glass: Glass;
  if (w.theme === 'dark') {
    const level = (sheen: number, floor: number) => fillCss(w.tint, sheen, solveTint(w.tint, sheen, texts, worst, floor));
    glass = {
      '--glass-1-bg': level(0.06, 0),
      '--glass-2-bg': level(0.085, 0),
      '--glass-sheet-bg': level(0, 0.42),
      '--glass-3-bg': level(0.05, 0.66),
      '--glass-border': 'rgba(255, 255, 255, 0.17)',
      '--glass-highlight': 'inset 0 1px 0 rgba(255, 255, 255, 0.26), inset 0 -24px 40px -32px rgba(255, 255, 255, 0.1)',
      '--glass-shadow': '0 34px 80px -24px rgba(0, 0, 0, 0.6), 0 10px 24px -10px rgba(0, 0, 0, 0.4)',
      '--float-shadow': '0 28px 64px -26px rgba(0, 0, 0, 0.55)',
      '--node-shadow': '0 30px 70px -22px rgba(0, 0, 0, 0.62), 0 8px 18px -8px rgba(0, 0, 0, 0.35)',
      '--glass-inset': 'rgba(0, 0, 0, 0.24)',
      '--glass-hover': 'rgba(255, 255, 255, 0.1)',
    };
  } else {
    const white = (floor: number) => fillCss([255, 255, 255], 0, solveTint([255, 255, 255], 0, texts, worst, floor));
    glass = {
      '--glass-1-bg': white(0.46),
      '--glass-2-bg': white(0.58),
      '--glass-sheet-bg': white(0.5),
      '--glass-3-bg': white(0.78),
      '--glass-border': 'rgba(255, 255, 255, 0.85)',
      '--glass-highlight': 'inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 0 0 1px rgba(30, 60, 80, 0.05)',
      '--glass-shadow': '0 30px 70px -26px rgba(40, 70, 90, 0.4), 0 8px 20px -10px rgba(40, 70, 90, 0.2)',
      '--float-shadow': '0 28px 64px -26px rgba(40, 70, 90, 0.3)',
      '--node-shadow': '0 28px 60px -24px rgba(40, 70, 90, 0.38), 0 6px 16px -8px rgba(40, 70, 90, 0.18)',
      '--glass-inset': 'rgba(255, 255, 255, 0.55)',
      '--glass-hover': 'rgba(20, 40, 50, 0.06)',
    };
  }
  glass = { ...glass, ...w.glass };
  glassCache.set(key, glass);
  return glass;
}

// ───────────── own world ─────────────

/**
 * Fixed OKLCH steps: [lightness, chroma at factor 1]. Chroma of the neutral steps scales with the user's factor;
 * text keeps a faint tint only. Accents keep their own chroma.
 */
const STEPS = {
  dark: {
    bg: [0.17, 0.022], s1: [0.2, 0.026], s2: [0.255, 0.031], s3: [0.31, 0.035],
    t1: [0.94, 0.01], t2: [0.84, 0.02], t3: [0.78, 0.024],
    accent: 0.8, accent2: 0.8, ink: [0.2, 0.035],
  },
  light: {
    bg: [0.96, 0.008], s1: [0.975, 0.006], s2: [0.99, 0.004], s3: [0.93, 0.012],
    t1: [0.24, 0.015], t2: [0.4, 0.022], t3: [0.46, 0.022],
    accent: 0.55, accent2: 0.52, ink: [1, 0],
  },
} as const;

/** The derived accent is always warm (peach … honey), whatever the base hue. */
const accentHueFor = (h: number) => 50 + 20 * Math.cos(((h - 160) * Math.PI) / 180);
/** Neighbouring hues are derived tones: they skip the violet band (the user's own hue is the user's choice). */
const notViolet = (h: number) => {
  const x = ((h % 360) + 360) % 360;
  return x > 275 && x < 335 ? (x < 305 ? 268 : 345) : x;
};

function deriveWorld(hue: number, chroma: number, theme: Theme): Omit<WorldDef, 'id' | 'name' | 'sub'> {
  const S = STEPS[theme];
  const k = Math.min(CHROMA_RANGE[1], Math.max(0, chroma));
  const n = ([L, C]: readonly [number, number], f = k) => oklch(L, C * f, hue);
  const accH = accentHueFor(hue);
  const accent = oklch(S.accent, 0.115, accH);
  const left = notViolet(hue - 40);
  const right = notViolet(hue + 40);
  const dark = theme === 'dark';
  const colors: Colors = {
    bg: hex(n(S.bg)), s1: hex(n(S.s1)), s2: hex(n(S.s2)), s3: hex(n(S.s3)),
    line: dark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(20, 40, 50, 0.1)',
    line2: dark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(20, 40, 50, 0.2)',
    t1: hex(n(S.t1, 1)), t2: hex(n(S.t2, 1)), t3: hex(n(S.t3, 1)),
    acc: hex(accent), acc2: hex(oklch(S.accent2, 0.085, 160)), ink: hex(oklch(S.ink[0], S.ink[1], accH)),
  };
  const fc = Math.min(1.3, k);
  const ground: Ground = dark
    ? {
        fields: [
          one([18, 10], [60, 46], oklch(0.6, 0.12 * fc, hue), 0.55),
          one([80, 28], [56, 50], oklch(0.55, 0.11 * fc, right), 0.5, 72),
          one([52, 106], [62, 50], oklch(0.62, 0.1 * fc, left), 0.4),
          one([97, 96], [40, 40], oklch(0.8, 0.11, accH), 0.3),
        ],
        base: [[hex(n(S.bg)), 0], [hex(oklch(0.2, 0.03 * k, right)), 100]],
      }
    : {
        fields: [
          one([14, 8], [60, 50], oklch(0.84, 0.07 * fc, hue), 0.92),
          one([88, 14], [55, 50], oklch(0.88, 0.06, accH), 0.92, 72),
          one([55, 112], [72, 55], oklch(0.88, 0.06 * fc, right), 0.88),
        ],
        base: [[hex(n(S.bg)), 0]],
      };
  return { theme, colors, ground, demo: hex(oklch(dark ? 0.78 : 0.52, 0.05, notViolet(hue + 180))), tint: dark ? oklch(0.13, 0.02, hue) : [255, 255, 255] };
}

// ───────────── state and content tones ─────────────

/**
 * Colours that appear as text (states, provider tones, the JSON-Canvas colours "1".."6") in their dark-world shade.
 * Each world keeps hue and chroma and moves only the lightness until the tone keeps 4.5:1 (solved for 4.75) on the
 * world's surfaces and on every glass level over the ground: lighter in dark worlds, darker in light ones.
 * "6" is the JSON-Canvas purple slot; Aether shows it as rosé (no violet anywhere), the file keeps "6".
 */
export const TONE_BASE: Record<string, string> = {
  '--warn': '#dcb26a',
  '--danger': '#d9776c',
  '--tone-codex': '#7fb9c4',
  '--tone-other': '#94a6a3',
  '--c1': '#d9776c',
  '--c3': '#c8dc50',
  '--c5': '#7fb9c4',
  '--c6': '#e79bb8',
};

const parseRgba = (v: string): [Rgb, number] => {
  const m = /^rgba\(([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\)$/.exec(v);
  return m ? [[Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4])] : [hexToRgb(v), 1];
};

/** Everything text of a world can lie on: its surfaces and each glass level over the extreme spots of the ground. */
function textGrounds(w: Pick<WorldDef, 'theme' | 'colors' | 'ground'>, glass: Glass): Rgb[] {
  const lum = (c: Rgb) => luminance(c);
  const worst = groundSamples(w.ground, 20)
    .sort((a, b) => (w.theme === 'dark' ? lum(b) - lum(a) : lum(a) - lum(b)))
    .slice(0, 12);
  const levels = (['--glass-1-bg', '--glass-2-bg', '--glass-3-bg', '--glass-sheet-bg'] as const).map((k) => parseRgba(glass[k]));
  return [...[w.colors.bg, w.colors.s1, w.colors.s2, w.colors.s3].map(hexToRgb), ...levels.flatMap((l) => worst.map((g) => flat(l, g)))];
}

/** `base` at the lightness nearest its own at which it keeps `target`:1 on all `grounds`. */
function readableTone(base: string, theme: Theme, grounds: Rgb[], target = 4.75): string {
  const { l, c, h } = hueChroma(base);
  const ok = (L: number) => grounds.every((g) => contrast(oklch(L, c, h), g) >= target);
  if (ok(l)) return base;
  // Dark worlds: search lighter (l … 1); light ones: darker (0 … l).
  let [bad, good] = theme === 'dark' ? [l, 1] : [l, 0];
  for (let i = 0; i < 20; i++) {
    const mid = (bad + good) / 2;
    if (ok(mid)) good = mid;
    else bad = mid;
  }
  return hex(oklch(good, c, h));
}

const toneCache = new Map<string, Tokens>();
function tonesFor(w: Pick<WorldDef, 'theme' | 'colors' | 'ground'>, glass: Glass, key: string): Tokens {
  const cached = toneCache.get(key);
  if (cached) return cached;
  const grounds = textGrounds(w, glass);
  const tones = Object.fromEntries(Object.entries(TONE_BASE).map(([k, v]) => [k, readableTone(v, w.theme, grounds)]));
  toneCache.set(key, tones);
  return tones;
}

// ───────────── resolving ─────────────

/** The world shown for a stored choice and theme: light → Morgen (unless own), dark → the chosen dark world. */
export function shownPalette(choice: PaletteChoice | undefined, theme: Theme): string {
  if (choice?.id === CUSTOM_PALETTE) return CUSTOM_PALETTE;
  if (theme === 'light') return LIGHT_PALETTE;
  return WORLDS.some((w) => w.id === choice?.id && w.theme === 'dark') ? choice!.id : DEFAULT_PALETTE;
}

/** Colours, ground and glass of a stored choice; unknown or missing → Nordlicht (dark) or Morgen (light). */
export function paletteWorld(choice: PaletteChoice | undefined, theme: Theme): { colors: Colors; ground: Ground; glass: Glass; demo: string; tones: Tokens } {
  const id = shownPalette(choice, theme);
  if (id === CUSTOM_PALETTE) {
    const hue = choice?.hue ?? 200;
    const chroma = choice?.chroma ?? 1;
    const w = deriveWorld(hue, chroma, theme);
    const key = `${CUSTOM_PALETTE}:${hue}:${chroma}:${theme}`;
    const glass = glassFor(w, key);
    return { ...w, glass, tones: tonesFor(w, glass, key) };
  }
  const w = WORLDS.find((x) => x.id === id)!;
  const glass = glassFor(w, w.id);
  return { colors: w.colors, ground: w.ground, demo: w.demo, glass, tones: tonesFor(w, glass, w.id) };
}

/** CSS variables of a world: colours as hex/rgba, the ground as a resolved gradient list, the glass values. */
export function paletteTokens(choice: PaletteChoice | undefined, theme: Theme): Tokens {
  const { colors: c, ground, glass, demo, tones } = paletteWorld(choice, theme);
  const dark = theme === 'dark';
  return {
    '--bg': c.bg,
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
    '--tone-claude': c.acc,
    '--tone-demo': demo,
    '--c2': c.acc,
    '--c4': c.acc2,
    ...tones,
    '--ground': groundCss(ground),
    '--canvas-dot': dark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(30, 60, 80, 0.1)',
    '--overlay': dark ? 'rgba(2, 4, 6, 0.6)' : 'rgba(20, 34, 40, 0.28)',
    ...glass,
  };
}

/** Opaque variant (reduced transparency, no backdrop blur): calm ground, glass levels as the world's surfaces. */
export function opaqueTokens(t: Tokens): Tokens {
  const out: Tokens = { ...t, '--ground': t['--bg']!, '--glass-hover': t['--surface-3']!, '--glass-inset': t['--surface']! };
  for (const k of ['--glass-1-bg', '--glass-2-bg', '--glass-3-bg', '--glass-sheet-bg']) out[k] = t['--surface-2']!;
  return out;
}

/** Base hue of a world, so the slider starts from the world the user already has. */
export function paletteHue(choice: PaletteChoice | undefined, theme: Theme = 'dark'): number {
  if (choice?.id === CUSTOM_PALETTE) return choice.hue ?? 200;
  const w = WORLDS.find((x) => x.id === shownPalette(choice, theme))!;
  return Math.round(hueChroma(w.colors.s2).h);
}

/** Background of the hue slider: the hue circle at a calm, even lightness. */
export const HUE_TRACK = `linear-gradient(to right, ${Array.from({ length: 13 }, (_, i) => hex(oklch(0.66, 0.1, i * 30))).join(', ')})`;
