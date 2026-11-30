import type { Schedule } from '@shared/types';

const nf = (digits: number) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const one = nf(1);
const two = nf(2);
const int = nf(0);

/** 842 → "842", 3200 → "3,2 k", 1 400 000 → "1,4 Mio." */
export function fmtTokens(n: number): string {
  if (n < 1000) return int.format(n);
  if (n < 100_000) return `${one.format(n / 1000)} k`;
  if (n < 1_000_000) return `${int.format(n / 1000)} k`;
  return `${one.format(n / 1_000_000)} Mio.`;
}

/** 0.04 → "0,04 $"; tiny amounts → "< 0,01 $". */
export function fmtCost(usd: number): string {
  if (usd > 0 && usd < 0.005) return '< 0,01 $';
  return `${two.format(usd)} $`;
}

export const fmtCount = (n: number): string => int.format(n);

const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONTH = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];

const parseDay = (key: string): Date => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};

/** "2026-06-15" → "15. Juni" */
export function fmtDayShort(key: string): string {
  const d = parseDay(key);
  return `${d.getDate()}. ${MONTH[d.getMonth()]}`;
}

/** "2026-06-15" → "Mo, 15. Juni" */
export function fmtDayLong(key: string): string {
  const d = parseDay(key);
  return `${WEEKDAY[d.getDay()]}, ${d.getDate()}. ${MONTH[d.getMonth()]}`;
}

export const localDayKey = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const pad = (n: number) => String(n).padStart(2, '0');
export const fmtClock = (t: number): string => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** "in 25 Min.", "in 2 Std.", "in 3 Tagen" */
export function fmtIn(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'gleich';
  if (min < 60) return `in ${min} Min.`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  if (h < 3 && rest >= 5) return `in ${h} Std. ${rest} Min.`;
  if (h < 24) return `in ${Math.round(min / 60)} Std.`;
  const days = Math.round(h / 24);
  return `in ${days} ${days === 1 ? 'Tag' : 'Tagen'}`;
}

/** "heute 18:30", "morgen 09:00", "Mi 09:00", "15. Juni 09:00" */
export function fmtWhen(t: number, now = Date.now()): string {
  const d = new Date(t);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 86_400_000);
  const clock = fmtClock(t);
  if (days === 0) return `heute ${clock}`;
  if (days === 1) return `morgen ${clock}`;
  if (days > 1 && days < 7) return `${WEEKDAY[d.getDay()]} ${clock}`;
  return `${d.getDate()}. ${MONTH[d.getMonth()]} ${clock}`;
}

/** What a schedule does, in words. */
export function describeSchedule(s: Schedule, now = Date.now()): { rule: string; next: string } {
  const next = `${fmtIn(s.nextAt - now)} · ${fmtWhen(s.nextAt, now)}`;
  if (!s.every) return { rule: fmtIn(s.nextAt - now), next: fmtWhen(s.nextAt, now) };
  const { unit, n } = s.every;
  if (unit === 'minutes') return { rule: n === 60 ? 'stündlich' : `alle ${n} Min.`, next };
  if (unit === 'hours') return { rule: n === 1 ? 'stündlich' : `alle ${n} Std.`, next };
  const clock = fmtClock(s.startAt ?? s.nextAt);
  return { rule: n === 1 ? `täglich um ${clock}` : `alle ${n} Tage um ${clock}`, next };
}

/** A schedule whose last send failed: why, and when it is tried again (null while all is well). */
export function describeFailure(s: Schedule, now = Date.now()): string | null {
  if (!s.lastError) return null;
  const tries = s.failures ? ` (${s.failures} ${s.failures === 1 ? 'Versuch' : 'Versuche'})` : '';
  const retry = s.retryAt ? ` · nächster Versuch ${fmtIn(s.retryAt - now)}` : s.every ? ' · nächster Versuch zum nächsten Termin' : ' · kein weiterer Versuch';
  return `Fehlgeschlagen${tries}: ${s.lastError}${retry}`;
}
