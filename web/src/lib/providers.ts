import type { EffortLevel, ProviderInfo } from '@shared/types';

/** Whether a KI can answer right now, and what to do if not — the same words everywhere a KI is shown. */
export type Readiness = 'ready' | 'missing' | 'logged-out';

export const READINESS_LABEL: Record<Readiness, string> = {
  ready: 'bereit',
  missing: 'nicht installiert',
  'logged-out': 'nicht angemeldet',
};

/** The server only says `available` plus a hint; "nicht angemeldet" means the program is there (a missing one may name `login` as a later step). */
export function readiness(p: ProviderInfo): Readiness {
  if (p.available) return 'ready';
  return /nicht angemeldet/i.test(p.hint ?? '') ? 'logged-out' : 'missing';
}

/** One sentence: what this KI is, or the next step to make it ready. `code` is marked with backticks. */
export function nextStep(p: ProviderInfo): string {
  const r = readiness(p);
  if (p.id === 'demo') return 'Antwortet ohne Konto mit vorbereiteten Antworten – zum Ausprobieren.';
  if (p.id === 'claude') {
    if (r === 'ready') return 'Gefunden. Falls sie nach einer Anmeldung fragt: einmal `claude` im Terminal starten.';
    return 'Claude Code installieren (claude.com/claude-code), einmal `claude` im Terminal starten und anmelden, dann „Neu prüfen“.';
  }
  if (p.id === 'codex') {
    if (r === 'ready') return 'Gefunden und angemeldet.';
    if (r === 'logged-out') return 'Im Terminal `codex login` ausführen, dann „Neu prüfen“.';
    return 'Codex installieren (`npm i -g @openai/codex`), im Terminal `codex login` ausführen, dann „Neu prüfen“.';
  }
  return p.hint ?? (r === 'ready' ? 'Gefunden.' : 'Auf diesem Rechner nicht gefunden.');
}

/** A KI that can answer, the default first and the demo agent last. */
export function firstReady(providers: ProviderInfo[], preferred: string): ProviderInfo | undefined {
  const ready = providers.filter((p) => p.available);
  return ready.find((p) => p.id === preferred) ?? ready.find((p) => p.id !== 'demo') ?? ready[0];
}

const EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The level a KI knows that is nearest to `effort` (the lower one on a tie), as the server maps it; none if it knows none. */
export function nearestEffort(effort: EffortLevel | '', known: EffortLevel[] | undefined): EffortLevel | '' {
  if (!effort || !known?.length) return '';
  const at = EFFORTS.indexOf(effort);
  return [...known].sort((a, b) => Math.abs(EFFORTS.indexOf(a) - at) - Math.abs(EFFORTS.indexOf(b) - at) || EFFORTS.indexOf(a) - EFFORTS.indexOf(b))[0]!;
}
