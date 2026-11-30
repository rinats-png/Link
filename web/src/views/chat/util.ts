import type { ChatMessage, ChatStep, PermissionMode, StepKind } from '@shared/types';
import { KIND_LABEL, dirname, displayName } from '../../lib/paths';
import { PRODUCT_NAME } from '../../lib/product';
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

/** "1 Datei angelegt", "2 Dateien geändert": says more than "geändert +0 −0" when every file is new (or gone). */
export function changesLabel(files: { status: string }[]): string {
  if (!files.length) return '';
  const verb = files.every((f) => f.status === 'added') ? 'angelegt' : files.every((f) => f.status === 'deleted') ? 'gelöscht' : 'geändert';
  return `${plural(files.length, 'Datei', 'Dateien')} ${verb}`;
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

/**
 * Why a turn has no "Rückgängig", in plain words. `link` is the vault folder to link with a working folder when
 * that is what is missing (`skipped` is the server's reason; the vault folder itself is never backed up).
 */
export function noUndoText(chatPath: string, skipped?: string): { text: string; link?: string } {
  if (!skipped) return { text: `Für diesen Zug hat ${PRODUCT_NAME} keine Sicherung mehr. Rückgängig geht deshalb nicht.` };
  if (!/Vault-Ordner/.test(skipped)) return { text: `Diese Änderung kann ${PRODUCT_NAME} nicht rückgängig machen: ${skipped}.` };
  const folder = dirname(chatPath);
  if (!folder)
    return { text: `Diese Änderung kann ${PRODUCT_NAME} nicht rückgängig machen, weil der Chat direkt in der Vault liegt. Lege ihn in einen Ordner, der mit einem Arbeitsordner verknüpft ist, dann wird jeder Zug gesichert.` };
  return {
    text: `Diese Änderung kann ${PRODUCT_NAME} nicht rückgängig machen, weil der Ordner nicht verknüpft ist. Verknüpfe ihn mit einem Arbeitsordner, dann wird jeder Zug gesichert.`,
    link: folder,
  };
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
const TOOL_VERB: Record<string, string> = { Write: 'schreiben', Edit: 'ändern', MultiEdit: 'ändern', NotebookEdit: 'ändern' };

/**
 * What a permission card asks, in plain words instead of the tool's name. The server's summary reads
 * "Datei anlegen: x.md" or "Befehl ausführen: npm test"; `body` is what still has to be shown below the question.
 */
export function permissionAsk(tool: string, summary: string): { title: string; body?: string } {
  const at = summary.indexOf(': ');
  const head = at > 0 ? summary.slice(0, at) : '';
  const target = at > 0 ? summary.slice(at + 2).trim() : '';
  const verb = /^Datei (\S+)$/.exec(head)?.[1] ?? (target ? TOOL_VERB[tool] : undefined);
  if (verb && target && !target.includes('`')) return { title: `Darf ich \`${target}\` ${verb}?` };
  if (head === 'Befehl ausführen' || tool === 'Bash' || tool === 'PowerShell') return { title: 'Darf ich diesen Befehl ausführen?', body: target || summary };
  return { title: 'Darf ich das ausführen?', body: summary };
}

export const EFFORT_LABEL = { low: 'Niedrig', medium: 'Mittel', high: 'Hoch', xhigh: 'Sehr hoch', max: 'Maximal' } as const;

/** The KI's own tone if tokens.css has one (`--tone-<id>`), else the neutral one: no list of KIs to keep here. */
export const toneVar = (provider: string) => (/^[a-z0-9-]+$/.test(provider) ? `var(--tone-${provider}, var(--tone-other))` : 'var(--tone-other)');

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
