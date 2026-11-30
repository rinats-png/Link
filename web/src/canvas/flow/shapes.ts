import type { EdgeMode } from '@shared/types';

export interface Shape {
  /** Role keys per column, left to right. A key without a chat role is a note. */
  cols: string[][];
  edges: { from: string; to: string; when?: string; mode?: EdgeMode }[];
}

const e = (from: string, to: string, when?: string, mode?: EdgeMode) => ({ from, to, ...(when ? { when } : {}), ...(mode ? { mode } : {}) });
const loop = (a: string, b: string): Shape => ({ cols: [[a], [b], ['erg']], edges: [e(a, b), e(b, a, 'FAIL'), e(b, 'erg', 'PASS')] });
const gather = (from: string[], to: string): Shape => ({ cols: [from, [to], ['erg']], edges: [...from.map((f) => e(f, to, undefined, 'wait-all')), e(to, 'erg')] });

/**
 * Columns and arrows of the built-in templates, for the drawing in sketch.tsx. `GET /api/flows/templates` names the
 * roles but not the arrows; tests/modes.test.ts keeps this in step with server/flows/templates.ts.
 */
export const SHAPES: Record<string, Shape> = {
  'ping-pong': loop('bau', 'pruef'),
  direction: { cols: [['richtung'], ['bau'], ['erg']], edges: [e('richtung', 'bau', 'FAIL'), e('bau', 'richtung'), e('richtung', 'erg', 'PASS')] },
  'two-drafts': gather(['a', 'b'], 'schied'),
  'bug-hunt': { cols: [['tester'], ['fix'], ['lauf'], ['erg']], edges: [e('tester', 'fix'), e('fix', 'lauf'), e('lauf', 'fix', 'FAIL'), e('lauf', 'erg', 'PASS')] },
  council: gather(['b1', 'b2', 'b3'], 'zus'),
  frugal: loop('bau', 'pruef'),
  'expert-review': gather(['sich', 'tests', 'lesb'], 'zus'),
  'plan-build-review': { cols: [['plan'], ['bau'], ['pruef'], ['erg']], edges: [e('plan', 'bau'), e('bau', 'pruef'), e('pruef', 'bau', 'FAIL'), e('pruef', 'erg', 'PASS')] },
  'build-test-loop': loop('bau', 'test'),
  team: { cols: [['bau1', 'bau2', 'bau3'], ['pruef'], ['ok']], edges: [e('bau1', 'pruef'), e('bau2', 'pruef'), e('bau3', 'pruef'), e('pruef', 'ok', undefined, 'ask-first')] },
  pipeline: { cols: [['rech'], ['text'], ['lekt'], ['erg']], edges: [e('rech', 'text'), e('text', 'lekt'), e('lekt', 'erg')] },
};
