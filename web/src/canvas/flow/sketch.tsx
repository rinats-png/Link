import type { EdgeMode, FlowTemplate } from '@shared/types';
import { SHAPES, type Shape } from './shapes';

/**
 * A small drawing of how a template runs: its roles as boxes in columns, its arrows between them, the words that
 * decide (PASS, FAIL) on the arrows. Drawn from the template's roles and its shape (shapes.ts); no picture files.
 * A template without a known shape gets no drawing.
 */

/** What an arrow's way of carrying means for the one it reaches. */
const MODE_NOTE: Partial<Record<EdgeMode, string>> = { 'wait-all': 'wartet auf alle', 'ask-first': 'erst nach deiner Freigabe' };

const FULL = { w: 116, h: 28, gx: 54, gy: 10, bend: 22, head: 5, pad: 1 };
const MINI = { w: 20, h: 8, gx: 12, gy: 3, bend: 7, head: 2.4, pad: 1 };

/** `mini`: boxes and arrows only, for a list row. */
export function FlowSketch({ template, mini }: { template: FlowTemplate; mini?: boolean }) {
  const shape = SHAPES[template.id];
  if (!shape) return null;
  const g = mini ? MINI : FULL;
  const notes = template.roles.filter((r) => r.endsWith(' (Notiz)')).map((r) => r.slice(0, -' (Notiz)'.length));
  const roleName = new Map((template.setup ?? []).map((r) => [r.key, r.name]));
  const rows = Math.max(...shape.cols.map((c) => c.length));
  const colOf = new Map<string, number>();
  const box = new Map<string, { x: number; y: number; note: boolean; name: string }>();
  let noteAt = 0;
  shape.cols.forEach((keys, c) =>
    keys.forEach((key, r) => {
      colOf.set(key, c);
      const note = !roleName.has(key);
      box.set(key, {
        x: c * (g.w + g.gx),
        y: ((rows - keys.length) / 2 + r) * (g.h + g.gy),
        note,
        name: note ? (notes[noteAt++] ?? 'Ergebnis') : roleName.get(key)!,
      });
    }),
  );
  const span = (ed: Shape['edges'][number]) => colOf.get(ed.to)! - colOf.get(ed.from)!;
  // Room above for arrows that skip a column, below for arrows that lead back and for what a box waits for.
  const over = shape.edges.some((ed) => span(ed) > 1) ? g.bend + (mini ? 0 : 12) : 0;
  const under = shape.edges.some((ed) => span(ed) < 0) ? g.bend + (mini ? 0 : 12) : !mini && shape.edges.some((ed) => ed.mode && MODE_NOTE[ed.mode]) ? 14 : 0;
  const width = shape.cols.length * (g.w + g.gx) - g.gx;
  const height = rows * (g.h + g.gy) - g.gy;
  const said = new Set<string>();
  const headed = new Set<string>();

  return (
    <svg
      className={`flow-sketch${mini ? ' mini' : ''}`}
      viewBox={`${-g.pad} ${-over - g.pad} ${width + 2 * g.pad} ${height + over + under + 2 * g.pad}`}
      width={width + 2 * g.pad}
      height={height + over + under + 2 * g.pad}
      role="img"
      aria-label={mini ? undefined : `Ablauf: ${template.steps ?? template.name}`}
      aria-hidden={mini || undefined}
    >
      {shape.edges.map((ed, i) => {
        const a = box.get(ed.from)!;
        const b = box.get(ed.to)!;
        const d = span(ed);
        let path: string;
        let tip: [x: number, y: number, turn: number]; // where the head sits and which way it points (degrees)
        let label: [number, number];
        if (d === 1) {
          // Into the left side; arrows from boxes stacked in one column meet there.
          const [x1, y1, x2, y2] = [a.x + g.w, a.y + g.h / 2, b.x, b.y + g.h / 2];
          path = `M${x1} ${y1}L${x2} ${y2}`;
          tip = [x2, y2, 0];
          label = [(x1 + x2) / 2, (y1 + y2) / 2 - 5];
        } else {
          // Back below the boxes, or forward over the ones in between.
          const up = d > 1;
          const [x1, x2] = [a.x + g.w / 2, b.x + g.w / 2];
          const [y1, y2] = up ? [a.y, b.y] : [a.y + g.h, b.y + g.h];
          const far = up ? Math.min(y1, y2) - g.bend * 1.3 : Math.max(y1, y2) + g.bend * 1.3;
          path = `M${x1} ${y1}C${x1} ${far} ${x2} ${far} ${x2} ${y2}`;
          tip = [x2, y2, up ? 90 : -90];
          label = [(x1 + x2) / 2, up ? Math.min(y1, y2) - g.bend - 2 : Math.max(y1, y2) + g.bend + 10];
        }
        const note = !mini && ed.mode && !said.has(ed.to) ? MODE_NOTE[ed.mode] : undefined;
        if (note) said.add(ed.to);
        // Several arrows into the same side of a box share one head.
        const side = `${ed.to} ${tip[2]}`;
        const head = !headed.has(side);
        headed.add(side);
        return (
          <g key={i} className="fs-edge" data-when={ed.when}>
            <path d={path} />
            {head ? <path className="fs-head" d={`M0 0L${-g.head * 1.6} ${-g.head}L${-g.head * 1.6} ${g.head}Z`} transform={`translate(${tip[0]} ${tip[1]}) rotate(${tip[2]})`} /> : null}
            {!mini && ed.when ? (
              <text x={label[0]} y={label[1]} textAnchor="middle">
                {ed.when}
              </text>
            ) : null}
            {note ? (
              <text className="fs-note" x={b.x + g.w / 2} y={b.y + g.h + 12} textAnchor="middle">
                {note}
              </text>
            ) : null}
          </g>
        );
      })}
      {[...box.entries()].map(([key, n]) => (
        <g key={key} className={`fs-node${n.note ? ' is-note' : ''}`}>
          <rect x={n.x} y={n.y} width={g.w} height={g.h} rx={mini ? 3 : 8} />
          {mini ? null : (
            <text x={n.x + g.w / 2} y={n.y + g.h / 2} textAnchor="middle" dominantBaseline="central">
              {n.name}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
