/** Unified diff → display rows, with collapsible unchanged runs and word-level changes. */

export type LineRow = {
  kind: 'ctx' | 'add' | 'del';
  old?: number;
  new?: number;
  text: string;
  /** Changed character ranges [start, end) within text (word diff against the paired line). */
  words?: [number, number][];
  /** "\ No newline at end of file" follows this line. */
  noEol?: boolean;
};
export type GapRow = { kind: 'gap'; key: number; count: number; oldStart: number; newStart: number; lines?: LineRow[] };
export type Row = LineRow | GapRow;

export interface ParsedPatch {
  rows: LineRow[];
  /** Hunks separated by unknown lines (patch with little context). */
  hunks: { oldStart: number; newStart: number; rows: LineRow[] }[];
  oldPath?: string;
  newPath?: string;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const CONTEXT = 3;

export function parsePatch(patch: string): ParsedPatch {
  const lines = patch.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const out: ParsedPatch = { rows: [], hunks: [] };
  let hunk: ParsedPatch['hunks'][number] | null = null;
  let o = 0;
  let n = 0;
  for (const l of lines) {
    const m = HUNK.exec(l);
    if (m) {
      o = Number(m[1]);
      n = Number(m[3]);
      hunk = { oldStart: o, newStart: n, rows: [] };
      out.hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      if (l.startsWith('rename from ')) out.oldPath = l.slice(12);
      else if (l.startsWith('rename to ')) out.newPath = l.slice(10);
      continue;
    }
    const c = l[0];
    const text = l.slice(1);
    let row: LineRow | null = null;
    if (c === ' ') row = { kind: 'ctx', old: o++, new: n++, text };
    else if (c === '-') row = { kind: 'del', old: o++, text };
    else if (c === '+') row = { kind: 'add', new: n++, text };
    else if (c === '\\') {
      const last = hunk.rows.at(-1);
      if (last) last.noEol = true;
      continue;
    } else continue;
    hunk.rows.push(row);
    out.rows.push(row);
  }
  for (const h of out.hunks) markWords(h.rows);
  return out;
}

/**
 * Rows for display. `complete`: the patch carries the whole file (full context), so unchanged runs
 * can be collapsed locally; otherwise the gaps between hunks are unknown and become loadable gaps.
 */
export function displayRows(p: ParsedPatch, complete: boolean, expanded: Set<number>): Row[] {
  const out: Row[] = [];
  if (!complete) {
    let nextOld = 1;
    let nextNew = 1;
    for (const h of p.hunks) {
      const count = h.oldStart - nextOld;
      if (count > 0) out.push({ kind: 'gap', key: nextOld, count, oldStart: nextOld, newStart: nextNew });
      out.push(...h.rows);
      const last = [...h.rows].reverse();
      nextOld = (last.find((r) => r.old !== undefined)?.old ?? h.oldStart - 1) + 1;
      nextNew = (last.find((r) => r.new !== undefined)?.new ?? h.newStart - 1) + 1;
    }
    return out;
  }
  const rows = p.rows;
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== 'ctx') {
      out.push(rows[i++]);
      continue;
    }
    let j = i;
    while (j < rows.length && rows[j].kind === 'ctx') j++;
    const atStart = i === 0;
    const atEnd = j === rows.length;
    const keepHead = atStart ? 0 : CONTEXT;
    const keepTail = atEnd ? 0 : CONTEXT;
    const hidden = j - i - keepHead - keepTail;
    if (hidden > 0) {
      out.push(...rows.slice(i, i + keepHead));
      const first = rows[i + keepHead];
      const lines = rows.slice(i + keepHead, j - keepTail);
      if (expanded.has(first.old!)) out.push(...lines);
      else out.push({ kind: 'gap', key: first.old!, count: hidden, oldStart: first.old!, newStart: first.new!, lines });
      out.push(...rows.slice(j - keepTail, j));
    } else out.push(...rows.slice(i, j));
    i = j;
  }
  return out;
}

// ───────────── word diff ─────────────

const TOKEN = /\w+|\s+|[^\w\s]/g;

function tokens(s: string): { t: string; at: number }[] {
  const out: { t: string; at: number }[] = [];
  for (const m of s.matchAll(TOKEN)) out.push({ t: m[0], at: m.index! });
  return out;
}

/** Marks the changed tokens of paired deleted/added lines inside one change block. */
function markWords(rows: LineRow[]): void {
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== 'del') {
      i++;
      continue;
    }
    let d = i;
    while (d < rows.length && rows[d].kind === 'del') d++;
    let a = d;
    while (a < rows.length && rows[a].kind === 'add') a++;
    const dels = rows.slice(i, d);
    const adds = rows.slice(d, a);
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) pair(dels[k], adds[k]);
    i = a;
  }
}

function pair(del: LineRow, add: LineRow): void {
  const x = tokens(del.text);
  const y = tokens(add.text);
  if (x.length * y.length > 250_000 || !x.length || !y.length) return;
  // LCS over tokens.
  const w = y.length + 1;
  const dp = new Uint16Array((x.length + 1) * w);
  for (let p = x.length - 1; p >= 0; p--)
    for (let q = y.length - 1; q >= 0; q--)
      dp[p * w + q] = x[p].t === y[q].t ? dp[(p + 1) * w + q + 1] + 1 : Math.max(dp[(p + 1) * w + q], dp[p * w + q + 1]);
  // Barely similar lines: the whole-line tint says more than confetti. Similarity = shared visible characters.
  const visible = (s: string) => s.replace(/\s+/g, '').length;
  let shared = 0;
  for (let p = 0, q = 0; p < x.length && q < y.length; ) {
    if (x[p].t === y[q].t) {
      shared += x[p].t.trim().length;
      p++;
      q++;
    } else if (dp[(p + 1) * w + q] >= dp[p * w + q + 1]) p++;
    else q++;
  }
  if (shared < 0.5 * Math.max(visible(del.text), visible(add.text))) return;
  const dx: [number, number][] = [];
  const dy: [number, number][] = [];
  const push = (list: [number, number][], tok: { t: string; at: number }) => {
    const last = list.at(-1);
    const end = tok.at + tok.t.length;
    if (last && last[1] === tok.at) last[1] = end;
    else list.push([tok.at, end]);
  };
  let p = 0;
  let q = 0;
  while (p < x.length && q < y.length) {
    if (x[p].t === y[q].t) {
      p++;
      q++;
    } else if (dp[(p + 1) * w + q] >= dp[p * w + q + 1]) push(dx, x[p++]);
    else push(dy, y[q++]);
  }
  while (p < x.length) push(dx, x[p++]);
  while (q < y.length) push(dy, y[q++]);
  if (dx.length) del.words = dx;
  if (dy.length) add.words = dy;
}
