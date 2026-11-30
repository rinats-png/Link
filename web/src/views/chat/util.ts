import type { ChatMessage, ChatStep, PermissionMode, StepKind } from '@shared/types';
import { KIND_LABEL, displayName } from '../../lib/paths';
import type { EntryKind } from '@shared/types';

const nf1 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const cost = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "12 s", "2 min 05 s", "1 h 05 min". */
export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** Step durations are short: "0,4 s" below ten seconds. */
export function fmtStepTime(ms: number): string {
  return ms < 10_000 ? `${nf1.format(Math.max(0, ms) / 1000)} s` : fmtDuration(ms);
}

export const fmtClock = (ts: number) => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

export function fmtTokens(n: number): string {
  if (n < 1000) return String(n);
  return `${nf1.format(n < 10_000 ? Math.round(n / 100) / 10 : Math.round(n / 1000))} k`;
}

export const fmtCost = (usd: number) => (usd > 0 && usd < 0.01 ? '<0,01 $' : `${cost.format(usd)} $`);

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const COUNT_LABEL: Partial<Record<StepKind, [string, string]>> = {
  read: ['gelesen', 'gelesen'],
  edit: ['geändert', 'geändert'],
  create: ['angelegt', 'angelegt'],
  run: ['ausgeführt', 'ausgeführt'],
  search: ['gesucht', 'gesucht'],
  web: ['im Web', 'im Web'],
  think: ['überlegt', 'überlegt'],
  task: ['Teilaufgabe', 'Teilaufgaben'],
  other: ['weiterer Schritt', 'weitere Schritte'],
};

/** "4 gelesen · 2 geändert · 1 ausgeführt" */
export function stepCounts(steps: ChatStep[]): string {
  const n: Partial<Record<StepKind, number>> = {};
  for (const s of steps) n[s.kind] = (n[s.kind] ?? 0) + 1;
  return (Object.keys(COUNT_LABEL) as StepKind[])
    .filter((k) => n[k])
    .map((k) => `${n[k]} ${COUNT_LABEL[k]![n[k] === 1 ? 0 : 1]}`)
    .join(' · ');
}

export const isRunning = (s: ChatStep, msg: ChatMessage) =>
  (msg.status === 'working' || msg.status === 'waiting') && s.endedAt == null && s.ok == null;

export const PERMISSION_LABEL: Record<PermissionMode, string> = {
  readonly: 'Nur lesen',
  ask: 'Erst fragen',
  edits: 'Änderungen erlaubt',
  full: 'Alles erlaubt',
};
export const PERMISSION_HINT: Record<PermissionMode, string> = {
  readonly: 'ändert nichts',
  ask: 'fragt vor jedem Schritt',
  edits: 'Befehle fragen',
  full: 'ohne Rückfrage',
};
export const EFFORT_LABEL = { low: 'Niedrig', medium: 'Mittel', high: 'Hoch', max: 'Maximal' } as const;

export const toneVar = (provider: string) =>
  ['claude', 'codex', 'demo'].includes(provider) ? `var(--tone-${provider})` : 'var(--tone-other)';

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export const isImagePath = (p: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(p);

/** Pieces the composer appends to a message; the thread shows them as chips and tiles instead of raw lines. */
export interface UserParts {
  body: string;
  skills: string[];
  files: string[];
  refs: { kind: string; path: string }[];
}

export function buildUserText(body: string, o: { skills: { name: string; instructions: string }[]; files: string[]; refs: { kind: EntryKind; path: string }[] }): string {
  let out = body.trim();
  for (const s of o.skills) out += `\n\n<skill name="${s.name}">\n${s.instructions.trim()}\n</skill>`;
  const lines = [...o.files.map((f) => `Anhang: ${f}`), ...o.refs.map((r) => `Bezug: ${KIND_LABEL[r.kind] ?? 'Datei'} ${r.path}`)];
  if (lines.length) out += `\n\n${lines.join('\n')}`;
  return out;
}

export function splitUserText(text: string): UserParts {
  const skills: string[] = [];
  let rest = text.replace(/\n*<skill name="([^"]*)">[\s\S]*?<\/skill>/g, (_m, name: string) => (skills.push(name), ''));
  const files: string[] = [];
  const refs: UserParts['refs'] = [];
  rest = rest.replace(/\n*^(?:Anhang|Bezug): .*$/gm, (line) => {
    const l = line.trim();
    if (l.startsWith('Anhang: ')) files.push(l.slice(8));
    else {
      const m = /^Bezug: (\S+) (.+)$/.exec(l);
      if (m) refs.push({ kind: m[1]!, path: m[2]! });
    }
    return '';
  });
  return { body: rest.trim(), skills, files, refs };
}

export function viaLabel(via: NonNullable<ChatMessage['via']>): string {
  const from = via.from ? displayName(via.from) || via.from : '';
  switch (via.kind) {
    case 'flow':
      return from ? `über Flow von ${from}` : 'über einen Flow';
    case 'card':
      return from ? `von Karte ${from}` : 'von einer Karte';
    case 'schedule':
      return 'geplant';
    case 'broadcast':
      return 'an alle gesendet';
    case 'review':
      return 'Anmerkungen zur Änderung';
  }
}

/** Whole conversation as Markdown (for "Verlauf kopieren"). */
export function chatToMarkdown(messages: ChatMessage[], title: string): string {
  const parts = messages.map((m) => {
    if (m.role === 'user') return `**Du**\n\n${splitUserText(m.text).body}`;
    return `**KI**\n\n${m.text}`;
  });
  return `# ${title}\n\n${parts.join('\n\n---\n\n')}\n`;
}
