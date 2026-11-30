import type { ReviewComment } from '@shared/types';
import { HttpError } from '../errors';

const MAX_COMMENTS = 300;

export function parseComments(input: unknown): ReviewComment[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new HttpError(400, '"comments" muss eine Liste sein');
  if (input.length > MAX_COMMENTS) throw new HttpError(400, `Höchstens ${MAX_COMMENTS} Anmerkungen auf einmal`);
  return input.map((c) => {
    if (!c || typeof c !== 'object') throw new HttpError(400, 'Ungültige Anmerkung');
    const { file, line, side, text, quote } = c as Record<string, unknown>;
    if (typeof file !== 'string' || !file.trim() || file.length > 1000) throw new HttpError(400, 'Anmerkung ohne Datei');
    if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'Anmerkung ohne Text');
    const n = Number(line);
    if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'Ungültige Zeilennummer');
    const out: ReviewComment = { file: file.trim(), line: n, side: side === 'old' ? 'old' : 'new', text: text.trim().slice(0, 8000) };
    if (typeof quote === 'string' && quote.trim()) out.quote = quote.slice(0, 400);
    return out;
  });
}

/** Inline code that survives backticks inside the quoted line. */
function code(s: string): string {
  const t = s.replace(/\s+$/, '').replace(/\t/g, '  ');
  const runs = t.match(/`+/g) ?? [];
  const fence = '`'.repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
  const pad = t.startsWith('`') || t.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${t.trim()}${pad}${fence}`;
}

/** One readable message: per file its comments with line and quoted line, then the note and a clear request. */
export function formatReview(comments: ReviewComment[], note?: string): string {
  const byFile = new Map<string, ReviewComment[]>();
  for (const c of comments) byFile.set(c.file, [...(byFile.get(c.file) ?? []), c]);
  const parts: string[] = ['Anmerkungen zu deinen Änderungen:'];
  for (const [file, list] of byFile) {
    list.sort((a, b) => a.line - b.line || (a.side === b.side ? 0 : a.side === 'old' ? -1 : 1));
    const lines = [`**${file}**`];
    for (const c of list) {
      const where = c.side === 'old' ? `Zeile ${c.line} (entfernte Zeile)` : `Zeile ${c.line}`;
      lines.push(`- ${where}${c.quote?.trim() ? `: ${code(c.quote)}` : ''}`);
      for (const t of c.text.split('\n')) lines.push(`  ${t}`.trimEnd() || '');
    }
    parts.push(lines.join('\n'));
  }
  const n = note?.trim();
  if (n) parts.push(comments.length ? `Außerdem:\n${n}` : n);
  parts.push(
    comments.length
      ? 'Bitte arbeite diese Anmerkungen in den genannten Dateien ein. Ändere nur, was dafür nötig ist, und sag danach kurz je Anmerkung, was du gemacht hast.'
      : 'Bitte arbeite das ein und sag danach kurz, was du gemacht hast.',
  );
  return parts.join('\n\n');
}
