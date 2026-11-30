import type { Attachment, ModelRouting } from '@shared/types';

export type Tier = 'heavy' | 'medium' | 'light';

export interface RouteResult {
  tier: Tier;
  model: string;
  score: number;
  /** Why, in short German phrases (for logs and tests). */
  reasons: string[];
}

/** Words that signal hard work: architecture, big rebuilds, debugging. Matched as word prefixes. */
const HEAVY = [
  'architektur', 'architecture', 'refactor', 'refaktor', 'umbau', 'umbauen', 'umstrukturier', 'migrier', 'migration',
  'redesign', 'neu schreiben', 'neu aufsetzen', 'rewrite', 'fehlersuche', 'debug', 'race condition', 'deadlock',
  'memory leak', 'speicherleck', 'performance', 'optimier', 'sicherheitslücke', 'security', 'concurrency', 'nebenläufig',
  'skalier', 'entwirf', 'entwurf', 'konzept', 'gesamte', 'ganze projekt', 'ganzen code', 'mehrere dateien', 'systematisch',
  'analysier', 'root cause', 'ursache', 'stacktrace', 'stack trace', 'crash', 'absturz', 'stürzt', 'implementier', 'algorithm',
];

/** Words that signal light work: questions, typos, wording. */
const LIGHT = [
  'tippfehler', 'typo', 'rechtschreib', 'formulier', 'umformulier', 'übersetz', 'translate', 'umbenenn', 'rename',
  'was ist', 'was bedeutet', 'was heißt', 'wie heißt', 'kurze frage', 'kurz erklär', 'erklär kurz', 'kurz:', 'kommentar',
  'zusammenfass', 'hallo', 'danke',
];

const count = (text: string, words: string[]) =>
  words.filter((w) => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(text));

/**
 * Picks a tier for one message, without asking a model. Score starts at 0 (medium):
 * heavy keywords +2 each (max +6), light keywords −2 each (max −4), long text +1/+2, very short −1,
 * much code +2, stack traces +2, many/folder attachments +1, a short question −1.
 * ≥ 3 → heavy, ≤ −2 → light, otherwise medium.
 */
export function routeModel(text: string, routing: ModelRouting, opts: { attachments?: Attachment[] } = {}): RouteResult {
  const reasons: string[] = [];
  let score = 0;
  const t = text.trim();

  const heavy = count(t, HEAVY);
  if (heavy.length) {
    score += Math.min(6, heavy.length * 2);
    reasons.push(`Stichwörter: ${heavy.join(', ')}`);
  }
  const light = count(t, LIGHT);
  if (light.length) {
    score -= Math.min(4, light.length * 2);
    reasons.push(`leichte Stichwörter: ${light.join(', ')}`);
  }

  if (t.length > 1500) {
    score += 2;
    reasons.push('sehr lang');
  } else if (t.length > 600) {
    score += 1;
    reasons.push('lang');
  } else if (t.length < 60) {
    score -= 1;
    reasons.push('kurz');
  }

  const fenced = t.match(/```[\s\S]*?```/g) ?? [];
  const codeLines = fenced.reduce((n, b) => n + b.split('\n').length - 2, 0);
  if (codeLines > 30) {
    score += 2;
    reasons.push(`${codeLines} Zeilen Code`);
  } else if (codeLines > 0) {
    score += 1;
    reasons.push('etwas Code');
  }
  if (/\n\s+at .+[:(]\d+/.test(t) || /Traceback \(most recent call last\)/.test(t)) {
    score += 2;
    reasons.push('Stacktrace');
  }

  const att = opts.attachments ?? [];
  if (att.length >= 3 || att.some((a) => a.kind === 'folder')) {
    score += 1;
    reasons.push('viele Anhänge');
  }

  if (t.length < 160 && /\?\s*$/.test(t) && heavy.length === 0) {
    score -= 1;
    reasons.push('kurze Frage');
  }

  const tier: Tier = score >= 3 ? 'heavy' : score <= -2 ? 'light' : 'medium';
  return { tier, model: routing[tier], score, reasons };
}
