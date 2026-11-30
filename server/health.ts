import type { Express } from 'express';
import { nanoid } from 'nanoid';

// TODO Vertrag: GET /api/health → HealthReport (wished for in shared/types.ts).
export interface HealthNotice {
  id: string;
  level: 'warn' | 'error';
  text: string;
  at: number;
}
export interface HealthReport {
  ok: boolean;
  notices: HealthNotice[];
}

const MAX_NOTICES = 50;

/**
 * Problems the user should see but that have no event of their own: broken app files that were set
 * aside, a dead file watcher, work after a move that failed. Kept in memory for this server run.
 */
export class Health {
  private notices: HealthNotice[] = [];

  /** Adds a notice; a notice with the same `key` replaces the earlier one. */
  add(level: HealthNotice['level'], text: string, key?: string): HealthNotice {
    const notice: HealthNotice = { id: key ?? nanoid(10), level, text, at: Date.now() };
    this.notices = [...this.notices.filter((n) => n.id !== notice.id), notice].slice(-MAX_NOTICES);
    console.error(`[health] ${level}: ${text}`);
    return notice;
  }

  report(): HealthReport {
    return { ok: !this.notices.some((n) => n.level === 'error'), notices: this.notices.map((n) => ({ ...n })) };
  }
}

/** Text for an app file that was not valid JSON and was moved aside. */
export const corruptText = (what: string, backup: string, consequence: string) =>
  `${what}: Die Datei war beschädigt und wurde als ${backup.split(/[\\/]/).pop()} gesichert. ${consequence}`;

export function registerHealth(app: Express, health: Health): void {
  app.get('/api/health', (_req, res) => {
    res.json(health.report());
  });
}
