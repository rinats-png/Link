import type { FocusFile } from '@shared/types';

/**
 * Tiles layout.
 *
 * Rows: up to 3 items share one row; from 4 on there are at least two rows, and the row count is the one
 * that keeps each tile closest to a pleasant aspect ratio (≈ 0.9 wide per 1 high). Earlier rows take the
 * extra item (5 → 3+2, 7 → 4+3).
 *
 * `FocusFile.sizes` format (Tessera): `[h_1 … h_R, w_1_1 … w_1_n1, w_2_1 … w_R_nR]` — first the relative
 * heights of the R rows, then for each row the relative widths of its tiles, in item order. Sums don't
 * matter (normalised). If the length does not match the current item/row count, all tiles are equal.
 */

const TARGET = 0.9;

export function rowCounts(n: number, width: number, height: number): number[] {
  if (n <= 0) return [];
  let rows = 1;
  if (n >= 4) {
    let best = Infinity;
    for (let r = 2; r <= Math.min(n, 4); r++) {
      const cols = Math.ceil(n / r);
      const aspect = width / cols / (height / r);
      const score = Math.abs(Math.log(aspect / TARGET));
      if (score < best - 1e-9) (best = score), (rows = r);
    }
  }
  const base = Math.floor(n / rows);
  const extra = n % rows;
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0));
}

export interface Grid {
  rows: number[];
  cols: number[][];
}

export function parseSizes(sizes: number[] | undefined, counts: number[]): Grid {
  const total = counts.length + counts.reduce((a, b) => a + b, 0);
  const ok = Array.isArray(sizes) && sizes.length === total && sizes.every((v) => Number.isFinite(v) && v > 0);
  if (!ok) return { rows: counts.map(() => 1), cols: counts.map((c) => Array(c).fill(1)) };
  const rows = sizes.slice(0, counts.length);
  let k = counts.length;
  const cols = counts.map((c) => {
    const part = sizes.slice(k, k + c);
    k += c;
    return part;
  });
  return { rows, cols };
}

export const flattenSizes = (g: Grid): number[] => [...g.rows, ...g.cols.flat()].map((v) => Math.round(v * 1000) / 1000);

export type Layout = FocusFile['layout'];
export const LAYOUT_LABEL: Record<Layout, string> = { tiles: 'Kacheln', stage: 'Bühne', strip: 'Wand' };
export const LAYOUT_HINT: Record<Layout, string> = {
  tiles: 'Kacheln: alle nebeneinander, gleich wichtig',
  stage: 'Bühne: einer groß, die anderen klein daneben',
  strip: 'Wand: viele klein im Überblick, ein Klick holt einen groß',
};
