import { customAlphabet } from 'nanoid';
import type { CanvasEdge, CanvasFileNode, CanvasGroupNode, CanvasNode, EdgeMode, FlowTemplate, ModelRouting, PermissionMode, ProviderInfo } from '@shared/types';
import { DEFAULT_NODE_SIZE } from '../cards';
import type { ServerContext } from '../context';
import { HttpError } from '../errors';
import { dirnameOf, normalizeVaultPath } from '../vault/paths';
import { parseCanvas } from './model';

const nodeId = customAlphabet('0123456789abcdef', 16);
const GAP = 60;
const PAD = 60;

interface ChatSpec {
  key: string;
  name: string;
  col: number;
  tier: keyof ModelRouting;
  permission: PermissionMode;
  /** Short job (goes into flow.jobs, sent with every message). */
  job: string;
  /** Standing instructions of the chat. */
  role: string;
  /** Runs on a second KI (see `partnerFor`) instead of the default one. */
  partner?: boolean;
}
interface NoteSpec {
  key: string;
  name: string;
  col: number;
}
interface EdgeSpec {
  from: string;
  to: string;
  mode?: EdgeMode;
  when?: string;
  tries?: number;
}
interface TemplateSpec {
  id: string;
  name: string;
  description: string;
  brief: string;
  oneTaskPerLine?: boolean;
  chats: ChatSpec[];
  notes: NoteSpec[];
  edges: EdgeSpec[];
}

const advisor = (n: number, tier: keyof ModelRouting): ChatSpec => ({
  key: `b${n}`,
  name: `Berater ${n}`,
  col: 0,
  tier,
  permission: 'readonly',
  job: 'Beantworte die Frage selbstständig und begründet. Nenne Annahmen, Risiken und eine klare Empfehlung.',
  role: 'Du bist einer von mehreren unabhängigen Beratern. Antworte eigenständig, konkret und knapp (höchstens eine Seite). Schließe mit deiner Empfehlung in einem Satz.',
});

const builder = (n: number): ChatSpec => ({
  key: `bau${n}`,
  name: `Bauer ${n}`,
  col: 0,
  tier: 'medium',
  permission: 'edits',
  job: 'Erledige genau die eine Aufgabe, die du bekommst, und berichte am Ende in zwei, drei Sätzen, was du getan hast.',
  role: 'Du bist Teil eines Teams, das eine Aufgabenliste abarbeitet. Bleib bei deiner Aufgabe, ändere nichts darüber hinaus und melde offen, was nicht geklappt hat.',
});

export const TEMPLATES: TemplateSpec[] = [
  {
    id: 'plan-build-review',
    name: 'Plan → Bau → Prüfung',
    description: 'Ein starkes Modell plant, ein günstiges setzt um, ein gründliches prüft. Bei FAIL geht es zurück an den Bau (höchstens dreimal), bei PASS ins Ergebnis.',
    brief: 'Erledigt die Aufgabe in drei Schritten: planen, umsetzen, prüfen. Haltet Antworten knapp und konkret.',
    chats: [
      {
        key: 'plan',
        name: 'Planer',
        col: 0,
        tier: 'planner',
        permission: 'readonly',
        job: 'Zerlege die Aufgabe in einen knappen, nummerierten Plan mit klaren Abnahmekriterien. Setze nichts selbst um.',
        role: 'Du bist der Planer. Lies dich ein, ändere aber nichts. Liefere einen kurzen Plan: Schritte, betroffene Dateien, Abnahmekriterien.',
      },
      {
        key: 'bau',
        name: 'Bauer',
        col: 1,
        tier: 'medium',
        permission: 'edits',
        job: 'Setze den Plan Schritt für Schritt um. Kommt Kritik vom Prüfer zurück, behebe genau diese Punkte.',
        role: 'Du bist der Bauer. Setze um, was der Plan verlangt, nicht mehr. Sag am Ende kurz, was du geändert hast und was offen ist.',
      },
      {
        key: 'pruef',
        name: 'Prüfer',
        col: 2,
        tier: 'heavy',
        permission: 'readonly',
        job: 'Prüfe die Umsetzung gegen den Plan und seine Abnahmekriterien. Nenne konkrete Mängel. Letzte Zeile: PASS oder FAIL.',
        role: 'Du bist der Prüfer. Prüfe gründlich, ändere nichts selbst. Nenne jeden Mangel mit Ort und Grund. Die letzte Zeile ist nur PASS (alles erfüllt) oder FAIL.',
      },
    ],
    notes: [{ key: 'erg', name: 'Ergebnis', col: 3 }],
    edges: [
      { from: 'plan', to: 'bau' },
      { from: 'bau', to: 'pruef' },
      { from: 'pruef', to: 'bau', when: 'FAIL', tries: 3 },
      { from: 'pruef', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'council',
    name: 'Rat der Modelle',
    description: 'Drei verschiedene Modelle beantworten dieselbe Frage; ein Schreiber wartet auf alle und fasst zusammen, worin sie übereinstimmen und wo nicht.',
    brief: 'Beantwortet die gestellte Frage. Ziel ist eine belastbare Empfehlung aus mehreren Blickwinkeln.',
    chats: [
      advisor(1, 'heavy'),
      advisor(2, 'medium'),
      advisor(3, 'light'),
      {
        key: 'schreiber',
        name: 'Schreiber',
        col: 1,
        tier: 'heavy',
        permission: 'readonly',
        job: 'Fasse die Antworten der Berater zusammen: worin sie übereinstimmen, wo sie sich widersprechen, und deine Empfehlung.',
        role: 'Du bist der Schreiber. Du bekommst die Antworten aller Berater auf einmal. Gliedere in „Einig“, „Uneinig“ und „Empfehlung“. Erfinde nichts dazu.',
      },
    ],
    notes: [{ key: 'erg', name: 'Ergebnis', col: 2 }],
    edges: [
      { from: 'b1', to: 'schreiber', mode: 'wait-all' },
      { from: 'b2', to: 'schreiber', mode: 'wait-all' },
      { from: 'b3', to: 'schreiber', mode: 'wait-all' },
      { from: 'schreiber', to: 'erg' },
    ],
  },
  {
    id: 'team',
    name: 'Team mit Aufgabenliste',
    description: 'Jede Zeile der Starteingabe ist eine Aufgabe; der nächste freie Bauer übernimmt sie. Ein Prüfer sieht jedes Ergebnis, du nimmst es ab.',
    brief: 'Arbeitet eine Aufgabenliste ab. Jede Aufgabe für sich, ohne die anderen zu stören.',
    oneTaskPerLine: true,
    chats: [
      builder(1),
      builder(2),
      builder(3),
      {
        key: 'pruef',
        name: 'Prüfer',
        col: 1,
        tier: 'heavy',
        permission: 'readonly',
        job: 'Prüfe jedes Ergebnis eines Bauers: erfüllt es die Aufgabe? Nenne Mängel oder bestätige es in einem Satz.',
        role: 'Du bist der Prüfer des Teams. Prüfe knapp und sachlich, ändere nichts selbst. Was du freigibst, nimmt der Nutzer danach ab.',
      },
    ],
    notes: [{ key: 'ok', name: 'Abgenommen', col: 2 }],
    edges: [
      { from: 'bau1', to: 'pruef' },
      { from: 'bau2', to: 'pruef' },
      { from: 'bau3', to: 'pruef' },
      { from: 'pruef', to: 'ok', mode: 'ask-first' },
    ],
  },
  {
    id: 'pipeline',
    name: 'Recherche → Text → Lektorat',
    description: 'Drei Chats in Reihe: einer sammelt Fakten, einer schreibt daraus den Text, einer lektoriert. Das Ergebnis landet in einer Notiz.',
    brief: 'Ein gut belegter, klarer Text zum gegebenen Thema.',
    chats: [
      {
        key: 'rech',
        name: 'Recherche',
        col: 0,
        tier: 'medium',
        permission: 'readonly',
        job: 'Sammle die wichtigsten Fakten zum Thema als Stichpunkte, jeweils mit Quelle.',
        role: 'Du recherchierst. Liefere nur belegte Fakten als Stichpunkte mit Quelle, keine Fließtexte.',
      },
      {
        key: 'text',
        name: 'Text',
        col: 1,
        tier: 'medium',
        permission: 'readonly',
        job: 'Schreibe aus den Fakten einen zusammenhängenden, gut lesbaren Text.',
        role: 'Du schreibst. Nutze nur die gelieferten Fakten, klare Sätze, eine erkennbare Gliederung.',
      },
      {
        key: 'lekt',
        name: 'Lektorat',
        col: 2,
        tier: 'light',
        permission: 'readonly',
        job: 'Lektoriere den Text: Rechtschreibung, Stil, Verständlichkeit. Gib die fertige Fassung zurück.',
        role: 'Du lektorierst. Ändere nichts am Inhalt, nur an Sprache und Lesbarkeit. Antworte mit der fertigen Fassung.',
      },
    ],
    notes: [{ key: 'erg', name: 'Ergebnis', col: 3 }],
    edges: [
      { from: 'rech', to: 'text' },
      { from: 'text', to: 'lekt' },
      { from: 'lekt', to: 'erg' },
    ],
  },
  {
    id: 'build-test-loop',
    name: 'Bauen und testen',
    description: 'Ein Bauer setzt um, ein Tester führt die Tests aus. Bei FAIL geht es zurück an den Bauer (höchstens dreimal), bei PASS ins Ergebnis.',
    brief: 'Die Änderung ist fertig, wenn alle Tests grün sind.',
    chats: [
      {
        key: 'bau',
        name: 'Bauer',
        col: 0,
        tier: 'medium',
        permission: 'edits',
        job: 'Setze die Aufgabe um. Bekommst du Testfehler zurück, behebe genau diese.',
        role: 'Du bist der Bauer. Ändere nur, was nötig ist, und sag am Ende kurz, was du geändert hast.',
      },
      {
        key: 'test',
        name: 'Tester',
        col: 1,
        tier: 'light',
        permission: 'full',
        job: 'Führe die Tests aus und berichte die Fehler knapp. Letzte Zeile: PASS, wenn alles grün ist, sonst FAIL.',
        role: 'Du bist der Tester. Ändere keinen Code. Führe die Tests aus, nenne jeden Fehler mit Test und Meldung. Die letzte Zeile ist nur PASS oder FAIL.',
      },
    ],
    notes: [{ key: 'erg', name: 'Ergebnis', col: 2 }],
    edges: [
      { from: 'bau', to: 'test' },
      { from: 'test', to: 'bau', when: 'FAIL', tries: 3 },
      { from: 'test', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'ping-pong',
    name: 'Zwei KIs im Wechsel',
    description: 'Ein Autor setzt um, ein Gegenleser auf einer anderen KI prüft. Bei FAIL geht es zurück an den Autor (höchstens drei Runden), bei PASS ins Ergebnis.',
    brief: 'Ein Ergebnis, das ein zweiter, unabhängiger Blick für gut befunden hat. Haltet Antworten knapp und konkret.',
    chats: [
      {
        key: 'autor',
        name: 'Autor',
        col: 0,
        tier: 'medium',
        permission: 'edits',
        job: 'Setze die Aufgabe um. Kommt Kritik vom Gegenleser zurück, bessere genau die genannten Punkte nach und sag in einem Satz, was du geändert hast.',
        role: 'Du bist der Autor. Liefere eine vollständige, konkrete Fassung. Bei Kritik änderst du nur, was genannt wurde, und lässt den Rest stehen.',
      },
      {
        key: 'leser',
        name: 'Gegenleser',
        col: 1,
        tier: 'heavy',
        permission: 'readonly',
        partner: true,
        job: 'Prüfe die Fassung des Autors kritisch. Nenne jeden Mangel konkret, mit Ort und Grund. Letzte Zeile: PASS oder FAIL.',
        role: 'Du bist der Gegenleser, eine andere KI als der Autor. Prüfe streng und ändere nichts selbst. Lob ist überflüssig, nenne nur, was fehlt oder falsch ist. Die letzte Zeile ist nur PASS (gut so) oder FAIL.',
      },
    ],
    notes: [{ key: 'erg', name: 'Ergebnis', col: 2 }],
    edges: [
      { from: 'autor', to: 'leser' },
      { from: 'leser', to: 'autor', when: 'FAIL', tries: 3 },
      { from: 'leser', to: 'erg', when: 'PASS' },
    ],
  },
];

export interface Partner {
  provider: string;
  model?: string;
  /** For the role list, e.g. "Codex" or "opus". */
  label: string;
}

const PREFERRED = ['codex', 'claude'];

/**
 * The second KI of "Zwei KIs im Wechsel": another available provider (Codex first, then Claude, then any other);
 * failing that the same provider with another model from the routing. The demo agent is never the second KI of a
 * real one, and a demo default stays on the demo agent (trying it out costs nothing).
 */
export function partnerFor(infos: ProviderInfo[], defaultProvider: string, routing: ModelRouting): Partner {
  const others = defaultProvider === 'demo' ? [] : infos.filter((p) => p.available && p.id !== defaultProvider && p.id !== 'demo');
  const rank = (id: string) => (PREFERRED.includes(id) ? PREFERRED.indexOf(id) : PREFERRED.length);
  const pick = others.sort((a, b) => rank(a.id) - rank(b.id))[0];
  if (pick) return { provider: pick.id, model: pick.id === 'claude' ? routing.heavy : undefined, label: pick.name };
  const model = routing.heavy !== routing.medium ? routing.heavy : routing.light;
  return { provider: defaultProvider, model, label: model };
}

export function listTemplates(routing: ModelRouting, partner?: Partner): FlowTemplate[] {
  return TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    roles: [...t.chats.map((c) => `${c.name} (${c.partner && partner ? partner.label : routing[c.tier]})`), ...t.notes.map((n) => `${n.name} (Notiz)`)],
  }));
}

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width + GAP && a.x + a.width + GAP > b.x && a.y < b.y + b.height + GAP && a.y + a.height + GAP > b.y;

/**
 * Lays out the template left to right (a column per step, parallel chats stacked), creates the chats
 * and notes in `<canvas folder>/<flow name>/` and writes frame, nodes and edges into the canvas.
 */
export async function createFromTemplate(ctx: ServerContext, canvasPath: string, templateId: string, x: number, y: number): Promise<{ groupId: string }> {
  const canvasRel = normalizeVaultPath(canvasPath);
  if (!canvasRel.endsWith('.canvas')) throw new HttpError(400, '"canvas" muss eine .canvas-Datei sein');
  const tpl = TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) throw new HttpError(404, 'Unbekannte Vorlage');
  const { vault, settings, chats } = ctx;
  let canvas;
  try {
    canvas = parseCanvas((await vault.readFile(canvasRel)).content);
  } catch (err) {
    if (err instanceof SyntaxError) throw new HttpError(422, 'Canvas-Datei ist kein gültiges JSON');
    throw new HttpError(404, 'Canvas nicht gefunden');
  }

  // Layout relative to the frame's top-left corner.
  type Item = { key: string; kind: 'chat' | 'note'; col: number; w: number; h: number; dx: number; dy: number };
  const [cw, ch] = DEFAULT_NODE_SIZE.chat!;
  const [nw, nh] = DEFAULT_NODE_SIZE.note!;
  const items: Item[] = [
    ...tpl.chats.map((c) => ({ key: c.key, kind: 'chat' as const, col: c.col, w: cw, h: ch, dx: 0, dy: 0 })),
    ...tpl.notes.map((n) => ({ key: n.key, kind: 'note' as const, col: n.col, w: nw, h: nh, dx: 0, dy: 0 })),
  ];
  const cols = [...new Set(items.map((i) => i.col))].sort((a, b) => a - b);
  const colH = (c: number) => items.filter((i) => i.col === c).reduce((s, i, k) => s + i.h + (k ? GAP : 0), 0);
  const maxH = Math.max(...cols.map(colH));
  let cx = PAD;
  for (const c of cols) {
    const inCol = items.filter((i) => i.col === c);
    const colW = Math.max(...inCol.map((i) => i.w));
    let cy = PAD + Math.round((maxH - colH(c)) / 2);
    for (const i of inCol) {
      i.dx = cx + Math.round((colW - i.w) / 2);
      i.dy = cy;
      cy += i.h + GAP;
    }
    cx += colW + GAP;
  }
  const frame = { x: Math.round(Number.isFinite(x) ? x : 0), y: Math.round(Number.isFinite(y) ? y : 0), width: cx - GAP + PAD, height: maxH + 2 * PAD };
  // Never cover what is there: move right past anything in the way.
  for (let i = 0; i < 200; i++) {
    const hits = canvas.nodes.filter((n) => overlaps(frame, n));
    if (!hits.length) break;
    frame.x = Math.max(...hits.map((n) => n.x + n.width)) + GAP;
  }

  // Files.
  const folderParent = dirnameOf(canvasRel);
  const folder = (await vault.create(folderParent, 'folder', tpl.name)).path;
  const { routing, defaultProvider } = settings.get();
  const partner = tpl.chats.some((c) => c.partner) ? partnerFor(await chats.providerInfos(), defaultProvider, routing) : undefined;
  const groupId = nodeId();
  const ids = new Map<string, string>();
  const nodes: CanvasNode[] = [];
  const jobs: Record<string, string> = {};
  for (const it of items) {
    const id = nodeId();
    ids.set(it.key, id);
    const spec = tpl.chats.find((c) => c.key === it.key);
    const name = spec?.name ?? tpl.notes.find((n) => n.key === it.key)!.name;
    const entry = await vault.create(folder, it.kind, name);
    if (spec) {
      await chats.update(entry.path, (c) => {
        c.provider = spec.partner && partner ? partner.provider : defaultProvider;
        c.model = spec.partner && partner ? partner.model : routing[spec.tier];
        if (!c.model) delete c.model;
        c.permission = spec.permission;
        c.instructions = spec.role;
      });
      jobs[id] = spec.job;
    }
    const node: CanvasFileNode = { id, type: 'file', file: entry.path, x: frame.x + it.dx, y: frame.y + it.dy, width: it.w, height: it.h };
    nodes.push(node);
  }
  const group: CanvasGroupNode = {
    id: groupId,
    type: 'group',
    label: tpl.name,
    ...frame,
    flow: { brief: tpl.brief, jobs, freshRuns: true, ...(tpl.oneTaskPerLine ? { oneTaskPerLine: true } : {}) },
  };
  const colOf = new Map(items.map((i) => [i.key, i.col]));
  const edges: CanvasEdge[] = tpl.edges.map((e) => {
    const back = colOf.get(e.to)! < colOf.get(e.from)!;
    const edge: CanvasEdge = { id: nodeId(), fromNode: ids.get(e.from)!, toNode: ids.get(e.to)!, fromSide: back ? 'bottom' : 'right', toSide: back ? 'bottom' : 'left' };
    if (e.mode) edge.mode = e.mode;
    if (e.when) edge.when = e.when;
    if (e.tries !== undefined) edge.tries = e.tries;
    return edge;
  });

  // Re-read under the canvas lock right before writing so concurrent edits in the meantime are not lost.
  await vault.withLock(canvasRel, async () => {
    const fresh = parseCanvas((await vault.readFile(canvasRel)).content);
    fresh.nodes.unshift(group);
    fresh.nodes.push(...nodes);
    fresh.edges.push(...edges);
    await vault.writeUnlocked(canvasRel, JSON.stringify(fresh, null, 2) + '\n');
  });
  ctx.hub.broadcast({ type: 'vault.changed', paths: [canvasRel, folder] });
  return { groupId };
}
