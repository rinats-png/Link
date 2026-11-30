import path from 'node:path';
import { customAlphabet } from 'nanoid';
import type {
  CanvasEdge,
  CanvasFileNode,
  CanvasGroupNode,
  CanvasNode,
  EdgeMode,
  EffortLevel,
  FlowConfig,
  FlowTemplate,
  ModelRouting,
  PermissionMode,
  ProviderId,
  ProviderInfo,
  RoleOutcome,
  RoleSetup,
  Worktree,
} from '@shared/types';
import { DEFAULT_NODE_SIZE } from '../cards';
import { createWorktree, WorktreeRegistry } from '../changes/worktree';
import type { ServerContext } from '../context';
import { HttpError } from '../errors';
import { dirnameOf, normalizeVaultPath } from '../vault/paths';
import { parseCanvas } from './model';

const nodeId = customAlphabet('0123456789abcdef', 16);
const GAP = 60;
const PAD = 60;

const PERMISSIONS: PermissionMode[] = ['readonly', 'ask', 'edits', 'full'];
export const EFFORT_ORDER: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export interface ChatSpec {
  key: string;
  name: string;
  col: number;
  /** Model tier from the routing settings; used for Claude (the tiers name Claude models). */
  tier: keyof ModelRouting;
  effort?: EffortLevel;
  permission: PermissionMode;
  /** Short job (goes into flow.jobs, sent with every message). */
  job: string;
  /** Standing instructions of the chat. */
  role: string;
  /** Preferred KIs in order; empty = the default KI of the settings. */
  prefer?: ProviderId[];
  /** Runs on another KI than these roles when one is ready, else on another model. */
  apart?: string[];
  /** Works in its own copy of the repository (git worktree) when the folder is a linked repository. */
  worktree?: boolean;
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
  purpose: string;
  steps: string;
  brief: string;
  oneTaskPerLine?: boolean;
  /** Start chats (keys) when the arrows do not say it. */
  start?: string[];
  chats: ChatSpec[];
  notes: NoteSpec[];
  edges: EdgeSpec[];
}

/** "Another KI" (reviewer, second builder, advisor): the first of these that is ready; Claude last, then on another model. */
const OTHER: ProviderId[] = ['codex', 'gemini', 'grok', 'claude'];

/** The two rules every reviewer gets: it changes nothing, and it judges the changes, not the builder's account of them. */
const JUDGE =
  'Du änderst nichts selbst. Lies die Änderungen selbst (die betroffenen Dateien direkt; `git diff --cached` oder `git show` laufen ohne Rückfrage, `git diff` und `git status` fragen nach) und urteile über den Code, nicht über die Begründung des Erbauers – seine Zusammenfassung kann unvollständig oder falsch sein.';
const VERDICT = 'Die letzte Zeile ist nur PASS (alles erfüllt) oder FAIL.';
const result = (col: number): NoteSpec => ({ key: 'erg', name: 'Ergebnis', col });

const advisor = (n: number, tier: keyof ModelRouting, prefer: ProviderId[], apart?: string[]): ChatSpec => ({
  key: `b${n}`,
  name: `Berater ${n}`,
  col: 0,
  tier,
  permission: 'readonly',
  prefer,
  apart,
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

const expert = (key: string, name: string, focus: string, tier: keyof ModelRouting, prefer: ProviderId[]): ChatSpec => ({
  key,
  name,
  col: 0,
  tier,
  effort: 'high',
  permission: 'readonly',
  prefer,
  job: `Prüfe die genannten Änderungen nur auf ${focus}. Nenne jeden Befund mit Datei, Stelle, Schwere (hoch/mittel/niedrig) und Vorschlag.`,
  role: `Du bist Fachprüfer für ${focus}. ${JUDGE} Bleib bei deinem Fach; was nicht dazugehört, lässt du weg. Ohne Befund sag das in einem Satz.`,
});

const summarizer = (key: string, name: string, col: number, job: string, role: string): ChatSpec => ({
  key,
  name,
  col,
  tier: 'heavy',
  effort: 'high',
  permission: 'readonly',
  prefer: ['claude', 'codex'],
  job,
  role,
});

export const TEMPLATES: TemplateSpec[] = [
  {
    id: 'ping-pong',
    name: 'Bauen und prüfen',
    purpose: 'Für Änderungen am Code, die ein zweiter, unabhängiger Blick abnehmen soll.',
    steps: 'Der Erbauer setzt um, der Prüfer liest die Änderungen und urteilt mit PASS oder FAIL; bei FAIL bessert der Erbauer nach, höchstens drei Runden.',
    brief: 'Eine Änderung, die ein unabhängiger Prüfer am Code abgenommen hat. Haltet Antworten knapp und konkret.',
    chats: [
      {
        key: 'bau',
        name: 'Erbauer',
        col: 0,
        tier: 'medium',
        permission: 'edits',
        prefer: ['claude', 'codex'],
        job: 'Setze die Aufgabe um. Kommt FAIL vom Prüfer zurück, behebe genau die genannten Punkte.',
        role: 'Du bist der Erbauer. Ändere nur, was die Aufgabe verlangt. Sag am Ende in zwei, drei Sätzen, was du geändert hast und was offen ist.',
      },
      {
        key: 'pruef',
        name: 'Prüfer',
        col: 1,
        tier: 'heavy',
        effort: 'high',
        permission: 'readonly',
        prefer: OTHER,
        apart: ['bau'],
        job: `Prüfe die Änderungen des Erbauers gegen die Aufgabe. Nenne jeden Mangel mit Datei, Stelle und Grund. ${VERDICT}`,
        role: `Du bist der Prüfer, eine andere KI als der Erbauer. ${JUDGE} Lob ist überflüssig. ${VERDICT}`,
      },
    ],
    notes: [result(2)],
    edges: [
      { from: 'bau', to: 'pruef' },
      { from: 'pruef', to: 'bau', when: 'FAIL', tries: 3 },
      { from: 'pruef', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'direction',
    name: 'Richtung und Umsetzung',
    purpose: 'Für größere Aufgaben, bei denen eine KI die Richtung vorgibt und eine andere baut.',
    steps: 'Der Richtungsgeber schreibt Plan und Abnahmekriterien, der Erbauer setzt um, der Richtungsgeber nimmt mit PASS ab oder schickt mit FAIL zurück, höchstens drei Runden.',
    brief: 'Die Aufgabe ist erledigt, wenn der Richtungsgeber jedes seiner Abnahmekriterien am Code bestätigt hat.',
    start: ['richtung'],
    chats: [
      {
        key: 'richtung',
        name: 'Richtungsgeber',
        col: 0,
        tier: 'planner',
        effort: 'high',
        permission: 'readonly',
        prefer: OTHER,
        job:
          'Erste Antwort: ein knapper, nummerierter Plan (Schritte, betroffene Dateien) und prüfbare Abnahmekriterien; letzte Zeile FAIL, denn noch ist nichts abgenommen. ' +
          'Danach prüfst du jede Umsetzung gegen deine Kriterien: PASS, wenn alle erfüllt sind, sonst FAIL mit den offenen Punkten.',
        role: `Du bist der Richtungsgeber: du planst und nimmst ab, du baust nicht. ${JUDGE} ${VERDICT}`,
      },
      {
        key: 'bau',
        name: 'Erbauer',
        col: 1,
        tier: 'medium',
        permission: 'edits',
        prefer: ['claude', 'codex'],
        apart: ['richtung'],
        job: 'Setze den Plan des Richtungsgebers um. Kommt FAIL zurück, behebe genau die offenen Punkte.',
        role: 'Du bist der Erbauer. Halte dich an Plan und Abnahmekriterien, nicht mehr. Sag am Ende kurz, was du geändert hast und welches Kriterium noch offen ist.',
      },
    ],
    notes: [result(2)],
    edges: [
      { from: 'richtung', to: 'bau', when: 'FAIL', tries: 3 },
      { from: 'bau', to: 'richtung' },
      { from: 'richtung', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'two-drafts',
    name: 'Zwei Entwürfe, ein Schiedsrichter',
    purpose: 'Für Aufgaben mit mehreren guten Lösungswegen.',
    steps:
      'Zwei Erbauer lösen dieselbe Aufgabe unabhängig – auf verschiedenen KIs und, wenn der Ordner ein Git-Repository ist, in eigenen Kopien –; der Schiedsrichter wartet auf beide, vergleicht die Änderungen und empfiehlt einen Entwurf.',
    brief: 'Zwei unabhängige Lösungen derselben Aufgabe und eine begründete Wahl zwischen ihnen.',
    chats: [
      {
        key: 'a',
        name: 'Erbauer A',
        col: 0,
        tier: 'medium',
        permission: 'edits',
        prefer: ['claude', 'codex'],
        worktree: true,
        job: 'Löse die Aufgabe vollständig auf deine Weise. Sag am Ende kurz, wie du vorgegangen bist und was offen ist.',
        role: 'Du bist einer von zwei Erbauern, die unabhängig dieselbe Aufgabe lösen. Arbeite nur in deinem Arbeitsordner.',
      },
      {
        key: 'b',
        name: 'Erbauer B',
        col: 0,
        tier: 'medium',
        permission: 'edits',
        prefer: OTHER,
        apart: ['a'],
        worktree: true,
        job: 'Löse die Aufgabe vollständig auf deine Weise. Sag am Ende kurz, wie du vorgegangen bist und was offen ist.',
        role: 'Du bist einer von zwei Erbauern, die unabhängig dieselbe Aufgabe lösen. Arbeite nur in deinem Arbeitsordner.',
      },
      summarizer(
        'schied',
        'Schiedsrichter',
        1,
        'Vergleiche die beiden Entwürfe an ihren Änderungen: Richtigkeit, Vollständigkeit, Einfachheit, Risiken. Empfiehl einen (oder was aus dem anderen übernommen werden sollte).',
        `Du bist der Schiedsrichter. ${JUDGE} Gliedere in „Entwurf A“, „Entwurf B“, „Empfehlung“.`,
      ),
    ],
    notes: [result(2)],
    edges: [
      { from: 'a', to: 'schied', mode: 'wait-all' },
      { from: 'b', to: 'schied', mode: 'wait-all' },
      { from: 'schied', to: 'erg' },
    ],
  },
  {
    id: 'bug-hunt',
    name: 'Fehlerjagd',
    purpose: 'Für einen Fehler, der sich nachstellen lässt.',
    steps:
      'Der Tester schreibt einen Test, der den Fehler zeigt, der Behebende repariert den Code, der Testlauf führt die Tests aus und entscheidet mit PASS oder FAIL; bei FAIL geht es zurück an den Behebenden, höchstens drei Runden.',
    brief: 'Der Fehler ist behoben, wenn der neue Test und alle bestehenden Tests grün sind.',
    chats: [
      {
        key: 'tester',
        name: 'Tester',
        col: 0,
        tier: 'medium',
        permission: 'edits',
        prefer: ['claude', 'codex'],
        job: 'Schreibe einen Test, der den beschriebenen Fehler zeigt – er muss jetzt scheitern –, und führe ihn einmal aus. Ändere keinen Produktivcode. Nenne Testdatei, Aufruf und Meldung.',
        role: 'Du bist der Tester. Du schreibst nur Tests, keinen Produktivcode. Ein Test, der nicht scheitert, zeigt den Fehler nicht: dann sag das offen.',
      },
      {
        key: 'fix',
        name: 'Behebender',
        col: 1,
        tier: 'heavy',
        effort: 'high',
        permission: 'edits',
        prefer: ['claude', 'codex'],
        job: 'Behebe die Ursache, sodass der neue Test besteht, ohne den Test zu ändern. Kommt FAIL vom Testlauf, behebe genau das.',
        role: 'Du bist der Behebende. Suche die Ursache, nicht nur das Symptom. Ändere den Test nicht. Sag am Ende kurz, was die Ursache war und was du geändert hast.',
      },
      {
        key: 'lauf',
        name: 'Testlauf',
        col: 2,
        tier: 'light',
        permission: 'full',
        prefer: ['claude', 'codex'],
        job: `Führe den neuen Test und die bestehenden Tests aus und berichte knapp: jeder fehlschlagende Test mit Meldung. ${VERDICT}`,
        role: `Du bist der Testlauf. Ändere keinen Code und keine Tests, führe nur aus und berichte. ${VERDICT}`,
      },
    ],
    notes: [result(3)],
    edges: [
      { from: 'tester', to: 'fix' },
      { from: 'fix', to: 'lauf' },
      { from: 'lauf', to: 'fix', when: 'FAIL', tries: 3 },
      { from: 'lauf', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'council',
    name: 'Rat',
    purpose: 'Für Fragen und Entscheidungen, bei denen mehrere unabhängige Meinungen helfen.',
    steps:
      'Drei Berater – auf bis zu drei verschiedenen bereiten KIs, sonst auf verschiedenen Modellen – beantworten die Frage unabhängig; der Zusammenfasser wartet auf alle und nennt Einigkeit, Widerspruch und eine Empfehlung.',
    brief: 'Beantwortet die gestellte Frage. Ziel ist eine belastbare Empfehlung aus mehreren Blickwinkeln.',
    chats: [
      advisor(1, 'heavy', ['claude']),
      advisor(2, 'medium', OTHER, ['b1']),
      // A third KI when one is ready; otherwise Claude once more, on its light model.
      advisor(3, 'light', ['claude', 'gemini', 'grok'], ['b1', 'b2']),
      summarizer(
        'zus',
        'Zusammenfasser',
        1,
        'Fasse die Antworten der Berater zusammen: worin sie übereinstimmen, wo sie sich widersprechen, und deine Empfehlung.',
        'Du bist der Zusammenfasser. Du bekommst die Antworten aller Berater auf einmal. Gliedere in „Einig“, „Uneinig“ und „Empfehlung“. Erfinde nichts dazu.',
      ),
    ],
    notes: [result(2)],
    edges: [
      { from: 'b1', to: 'zus', mode: 'wait-all' },
      { from: 'b2', to: 'zus', mode: 'wait-all' },
      { from: 'b3', to: 'zus', mode: 'wait-all' },
      { from: 'zus', to: 'erg' },
    ],
  },
  {
    id: 'frugal',
    name: 'Sparsam',
    purpose: 'Für Routinearbeit, die wenig kosten soll.',
    steps: 'Ein leichtes Modell setzt um, ein starkes Modell prüft nur und urteilt mit PASS oder FAIL; bei FAIL bessert das leichte nach, höchstens drei Runden.',
    brief: 'Eine einfache Änderung, günstig umgesetzt und gründlich abgenommen.',
    chats: [
      {
        key: 'bau',
        name: 'Erbauer',
        col: 0,
        tier: 'light',
        effort: 'low',
        permission: 'edits',
        prefer: ['claude', 'codex'],
        job: 'Setze die Aufgabe um. Kommt FAIL vom Prüfer zurück, behebe genau die genannten Punkte.',
        role: 'Du bist der Erbauer. Ändere nur, was die Aufgabe verlangt, und sag am Ende in zwei Sätzen, was du geändert hast.',
      },
      {
        key: 'pruef',
        name: 'Prüfer',
        col: 1,
        tier: 'heavy',
        effort: 'high',
        permission: 'readonly',
        prefer: ['claude', 'codex'],
        job: `Prüfe die Änderungen gegen die Aufgabe. Nenne jeden Mangel mit Datei, Stelle und Grund. ${VERDICT}`,
        role: `Du bist der Prüfer. ${JUDGE} Lob ist überflüssig. ${VERDICT}`,
      },
    ],
    notes: [result(2)],
    edges: [
      { from: 'bau', to: 'pruef' },
      { from: 'pruef', to: 'bau', when: 'FAIL', tries: 3 },
      { from: 'pruef', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'expert-review',
    name: 'Fachprüfung',
    purpose: 'Für eine gründliche Durchsicht vorhandener Änderungen, bevor sie übernommen werden.',
    steps: 'Drei Prüfer lesen dieselben Änderungen parallel – Sicherheit, Tests, Lesbarkeit –; die Zusammenfassung wartet auf alle und liefert eine nach Schwere geordnete Liste.',
    brief: 'Eine Durchsicht der genannten Änderungen (ohne Angabe: die nicht übernommenen Änderungen im Arbeitsordner).',
    chats: [
      expert('sich', 'Sicherheit', 'Sicherheit (Eingaben, Rechte, Geheimnisse, Pfade, Befehle)', 'heavy', OTHER),
      expert('tests', 'Tests', 'Tests (fehlende Fälle, Randfälle, ob die Tests das Verhalten wirklich prüfen)', 'medium', ['claude', 'codex']),
      expert('lesb', 'Lesbarkeit', 'Lesbarkeit (Namen, Aufbau, unnötige Komplexität, Kommentare)', 'medium', ['claude', 'codex']),
      summarizer(
        'zus',
        'Zusammenfassung',
        1,
        'Führe die Befunde der drei Prüfer zu einer Liste zusammen, nach Schwere geordnet, Doppeltes einmal. Schließe mit einem Satz: übernehmen, nach Korrekturen übernehmen oder nicht übernehmen.',
        'Du fasst zusammen. Du bekommst die Befunde aller Prüfer auf einmal. Erfinde keine Befunde dazu und lass keinen weg.',
      ),
    ],
    notes: [result(2)],
    edges: [
      { from: 'sich', to: 'zus', mode: 'wait-all' },
      { from: 'tests', to: 'zus', mode: 'wait-all' },
      { from: 'lesb', to: 'zus', mode: 'wait-all' },
      { from: 'zus', to: 'erg' },
    ],
  },
  {
    id: 'plan-build-review',
    name: 'Plan → Bau → Prüfung',
    purpose: 'Für Aufgaben, die erst einen Plan brauchen.',
    steps: 'Ein starkes Modell plant, ein günstiges setzt um, ein gründliches prüft. Bei FAIL geht es zurück an den Bau (höchstens dreimal), bei PASS ins Ergebnis.',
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
        effort: 'high',
        permission: 'readonly',
        job: `Prüfe die Umsetzung gegen den Plan und seine Abnahmekriterien. Nenne konkrete Mängel. ${VERDICT}`,
        role: `Du bist der Prüfer. ${JUDGE} Nenne jeden Mangel mit Ort und Grund. ${VERDICT}`,
      },
    ],
    notes: [result(3)],
    edges: [
      { from: 'plan', to: 'bau' },
      { from: 'bau', to: 'pruef' },
      { from: 'pruef', to: 'bau', when: 'FAIL', tries: 3 },
      { from: 'pruef', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'build-test-loop',
    name: 'Bauen und testen',
    purpose: 'Für Änderungen, die eine vorhandene Testsuite entscheidet.',
    steps: 'Ein Bauer setzt um, ein Tester führt die Tests aus. Bei FAIL geht es zurück an den Bauer (höchstens dreimal), bei PASS ins Ergebnis.',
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
        job: `Führe die Tests aus und berichte die Fehler knapp. Letzte Zeile: PASS, wenn alles grün ist, sonst FAIL.`,
        role: `Du bist der Tester. Ändere keinen Code. Führe die Tests aus, nenne jeden Fehler mit Test und Meldung. ${VERDICT}`,
      },
    ],
    notes: [result(2)],
    edges: [
      { from: 'bau', to: 'test' },
      { from: 'test', to: 'bau', when: 'FAIL', tries: 3 },
      { from: 'test', to: 'erg', when: 'PASS' },
    ],
  },
  {
    id: 'team',
    name: 'Team mit Aufgabenliste',
    purpose: 'Für viele kleine, voneinander unabhängige Aufgaben.',
    steps: 'Jede Zeile der Starteingabe ist eine Aufgabe; der nächste freie Bauer übernimmt sie. Ein Prüfer sieht jedes Ergebnis, du nimmst es ab.',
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
        role: `Du bist der Prüfer des Teams. ${JUDGE} Prüfe knapp und sachlich. Was du freigibst, nimmt der Nutzer danach ab.`,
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
    purpose: 'Für Texte, die auf Fakten beruhen.',
    steps: 'Drei Chats in Reihe: einer sammelt Fakten, einer schreibt daraus den Text, einer lektoriert. Das Ergebnis landet in einer Notiz.',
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
    notes: [result(3)],
    edges: [
      { from: 'rech', to: 'text' },
      { from: 'text', to: 'lekt' },
      { from: 'lekt', to: 'erg' },
    ],
  },
];

// ───────────── casting: which KI, model and effort each role gets ─────────────

export interface Cast {
  provider: ProviderId;
  model?: string;
  effort?: EffortLevel;
  /** Why not the first preferred KI (or why another model), for the user. */
  note?: string;
}

/** Real KIs in this order when a role names none of the ready ones. */
const RANK = ['claude', 'codex', 'gemini', 'grok'];

/** The level a KI knows that is nearest to `effort` (ties go down); undefined when it knows none. */
export function mapEffort(effort: EffortLevel | undefined, known: EffortLevel[] | undefined): EffortLevel | undefined {
  if (!effort || !known?.length) return undefined;
  if (known.includes(effort)) return effort;
  const at = EFFORT_ORDER.indexOf(effort);
  return [...known].sort((a, b) => Math.abs(EFFORT_ORDER.indexOf(a) - at) - Math.abs(EFFORT_ORDER.indexOf(b) - at) || EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b))[0];
}

/**
 * Casts every role: the first ready KI of its preference list (not one of its `apart` roles' KIs while another is
 * ready), else any other ready real KI, else the demo agent – never instead of a real KI that is ready. With the demo
 * agent as default KI every role stays on it (trying out costs nothing). Two roles that must differ but end up on the
 * same KI get different models.
 */
export function castRoles(chats: ChatSpec[], infos: ProviderInfo[], defaultProvider: ProviderId, routing: ModelRouting): Map<string, Cast> {
  const info = new Map(infos.map((p) => [p.id, p]));
  const nameOf = (id: string) => info.get(id)?.name ?? id;
  const ready = (id: string) => id !== 'demo' && !!info.get(id)?.available;
  const real = infos.filter((p) => ready(p.id)).map((p) => p.id);
  real.sort((a, b) => (RANK.includes(a) ? RANK.indexOf(a) : RANK.length) - (RANK.includes(b) ? RANK.indexOf(b) : RANK.length));
  const out = new Map<string, Cast>();

  for (const spec of chats) {
    if (defaultProvider === 'demo') {
      out.set(spec.key, { provider: 'demo' });
      continue;
    }
    const chain = spec.prefer?.length ? spec.prefer : [defaultProvider];
    const apart = (spec.apart ?? []).map((k) => out.get(k)).filter((c): c is Cast => !!c);
    const taken = new Set(apart.map((c) => c.provider));
    const provider =
      chain.find((p) => ready(p) && !taken.has(p)) ??
      real.find((p) => !taken.has(p)) ??
      chain.find(ready) ??
      real[0] ??
      (info.get('demo')?.available ? 'demo' : chain[0]);

    // Models: the routing tiers name Claude models; other KIs keep their default unless a second model is needed.
    const tiers = [routing[spec.tier], routing.heavy, routing.medium, routing.light, routing.planner];
    const pool = provider === 'claude' ? tiers : [undefined, ...(info.get(provider)?.models ?? []).map((m) => m.id).filter((m) => m !== 'default' && m !== 'auto')];
    const used = new Set(apart.filter((c) => c.provider === provider).map((c) => c.model));
    let model = pool[0];
    if (used.has(model)) model = pool.find((m) => !used.has(m)) ?? model;

    let note: string | undefined;
    const first = chain[0];
    if (provider !== first) {
      const why = (id: string) => info.get(id)?.hint ?? (info.has(id) ? `${nameOf(id)} ist nicht bereit` : `${id} ist nicht eingerichtet`);
      // Every KI of the chain that was passed over because it is not ready gets its reason.
      const upTo = chain.includes(provider) ? chain.indexOf(provider) : chain.length;
      const passed = chain.slice(1, upTo).filter((p) => info.has(p) && !ready(p));
      note = `${nameOf(provider)} statt ${nameOf(first)} – ${ready(first) ? 'damit zwei verschiedene KIs arbeiten' : [first, ...passed].map(why).join(' · ')}`;
    } else if (used.size && model !== pool[0]) {
      note = `${nameOf(provider)} mit Modell ${model} – keine zweite KI bereit`;
    }
    if (provider === 'demo' && note) note += ' (keine echte KI bereit)';
    const effort = mapEffort(spec.effort, info.get(provider)?.efforts);
    out.set(spec.key, { provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(note ? { note } : {}) });
  }
  return out;
}

const castLabel = (c: Cast, infos: ProviderInfo[]) => {
  const name = infos.find((p) => p.id === c.provider)?.name ?? c.provider;
  return c.model ? `${name}, ${c.model}` : name;
};

export function listTemplates(infos: ProviderInfo[], defaultProvider: ProviderId, routing: ModelRouting): FlowTemplate[] {
  return TEMPLATES.map((t) => {
    const cast = castRoles(t.chats, infos, defaultProvider, routing);
    return {
      id: t.id,
      name: t.name,
      description: `${t.purpose} ${t.steps}`,
      purpose: t.purpose,
      steps: t.steps,
      roles: [...t.chats.map((c) => `${c.name} (${castLabel(cast.get(c.key)!, infos)})`), ...t.notes.map((n) => `${n.name} (Notiz)`)],
      setup: t.chats.map((c) => ({
        key: c.key,
        name: c.name,
        job: c.job,
        prefer: c.prefer?.length ? c.prefer : [defaultProvider],
        permission: c.permission,
        ...cast.get(c.key)!,
        allowed: infos,
      })),
    };
  });
}

/** Checks the user's choices for the roles of `tpl` (from-template `roles`). */
function readOverrides(raw: unknown, tpl: TemplateSpec, infos: ProviderInfo[]): Record<string, RoleSetup> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, '"roles" muss ein Objekt sein');
  const out: Record<string, RoleSetup> = {};
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    const spec = tpl.chats.find((c) => c.key === key);
    if (!spec) throw new HttpError(400, `Unbekannte Rolle "${key}"`);
    if (!v || typeof v !== 'object') throw new HttpError(400, `Ungültige Besetzung für "${key}"`);
    const r = v as Record<string, unknown>;
    if (r.provider !== undefined && !infos.some((p) => p.id === r.provider)) throw new HttpError(400, `${spec.name}: unbekannte KI`);
    if (r.model !== undefined && typeof r.model !== 'string') throw new HttpError(400, `${spec.name}: ungültiges Modell`);
    if (r.effort !== undefined && !EFFORT_ORDER.includes(r.effort as EffortLevel)) throw new HttpError(400, `${spec.name}: ungültiger Aufwand`);
    if (r.permission !== undefined && !PERMISSIONS.includes(r.permission as PermissionMode)) throw new HttpError(400, `${spec.name}: ungültige Rechte`);
    out[key] = r as RoleSetup;
  }
  return out;
}

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width + GAP && a.x + a.width + GAP > b.x && a.y < b.y + b.height + GAP && a.y + a.height + GAP > b.y;

/**
 * Lays out the template left to right (a column per step, parallel chats stacked), creates the chats
 * (cast by `castRoles`, then the user's `roles` choices) and notes in `<canvas folder>/<flow name>/`
 * and writes frame, nodes and edges into the canvas.
 */
export async function createFromTemplate(
  ctx: ServerContext,
  canvasPath: string,
  templateId: string,
  x: number,
  y: number,
  rawRoles?: unknown,
): Promise<{ groupId: string; roles: RoleOutcome[] }> {
  const canvasRel = normalizeVaultPath(canvasPath);
  if (!canvasRel.endsWith('.canvas')) throw new HttpError(400, '"canvas" muss eine .canvas-Datei sein');
  const tpl = TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) throw new HttpError(404, 'Unbekannte Vorlage');
  const { vault, settings, chats } = ctx;
  const infos = await chats.providerInfos();
  const overrides = readOverrides(rawRoles, tpl, infos);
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
  const cast = castRoles(tpl.chats, infos, defaultProvider, routing);
  const groupId = nodeId();
  const ids = new Map<string, string>();
  const nodes: CanvasNode[] = [];
  const jobs: Record<string, string> = {};
  const outcomes: RoleOutcome[] = [];
  for (const it of items) {
    const id = nodeId();
    ids.set(it.key, id);
    const spec = tpl.chats.find((c) => c.key === it.key);
    const name = spec?.name ?? tpl.notes.find((n) => n.key === it.key)!.name;
    const entry = await vault.create(folder, it.kind, name);
    if (spec) {
      const role = await castChat(ctx, entry.path, spec, cast.get(spec.key)!, overrides[spec.key] ?? {}, infos, routing);
      outcomes.push({ key: spec.key, name: spec.name, path: entry.path, ...role });
      jobs[id] = spec.job;
    }
    const node: CanvasFileNode = { id, type: 'file', file: entry.path, x: frame.x + it.dx, y: frame.y + it.dy, width: it.w, height: it.h };
    nodes.push(node);
  }
  const flow: FlowConfig = { brief: tpl.brief, jobs, freshRuns: true, ...(tpl.oneTaskPerLine ? { oneTaskPerLine: true } : {}) };
  if (tpl.start) flow.start = tpl.start.map((k) => ids.get(k)!);
  const group: CanvasGroupNode = { id: groupId, type: 'group', label: tpl.name, ...frame, flow };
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
  return { groupId, roles: outcomes };
}

/** Writes the role's KI, model, effort, rights and instructions into the new chat; gives it its own copy if asked. */
async function castChat(
  ctx: ServerContext,
  chatPath: string,
  spec: ChatSpec,
  c: Cast,
  over: RoleSetup,
  infos: ProviderInfo[],
  routing: ModelRouting,
): Promise<Omit<RoleOutcome, 'key' | 'name' | 'path'>> {
  const provider = over.provider ?? c.provider;
  const chosen = infos.find((p) => p.id === provider);
  const model = over.model?.trim() || (over.provider && over.provider !== c.provider ? (provider === 'claude' ? routing[spec.tier] : undefined) : c.model);
  const effort = mapEffort(over.effort ?? spec.effort, chosen?.efforts);
  const permission = over.permission ?? spec.permission;
  let note = over.provider ? (chosen?.available ? undefined : chosen?.hint) : c.note;

  // Its own copy of the repository, as "Eigene Kopie" in the chat does it (only for folders linked to a working folder).
  let wt: Worktree | undefined;
  const noCopy = (why: string) => (note = [note, `ohne eigene Kopie: ${why}`].filter(Boolean).join('; '));
  if (spec.worktree) {
    if (!ctx.projects.list().some((l) => chatPath.startsWith(l.folder + '/'))) noCopy('der Ordner ist mit keinem Arbeitsordner verknüpft');
    else {
      try {
        const appDir = ctx.config.appDir;
        wt = await createWorktree(ctx.projects.workdirFor(chatPath), path.join(appDir, 'worktrees'), path.posix.basename(chatPath, '.chat'));
        await new WorktreeRegistry(appDir).set((await ctx.chats.read(chatPath)).id, wt);
      } catch (err) {
        noCopy(err instanceof Error ? err.message : String(err));
      }
    }
  }

  await ctx.chats.update(chatPath, (ch) => {
    ch.provider = provider;
    if (model) ch.model = model;
    else delete ch.model;
    if (effort) ch.effort = effort;
    else delete ch.effort;
    ch.permission = permission;
    ch.instructions = spec.role;
    if (wt) ch.worktree = wt;
  });
  return { provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}), permission, ...(note ? { note } : {}), ...(wt ? { worktree: true } : {}) };
}
