import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type Express } from 'express';
import { nanoid } from 'nanoid';
import type { Schedule } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { corruptText } from '../health';
import { backupFile, readJson, withLock, writeJson } from '../vault/fsutil';
import { isSameOrBelow, normalizeVaultPath } from '../vault/paths';
import { remapPath } from '../vault/refs';

export const MIN_INTERVAL_MS = 5 * 60_000;
export const MAX_SCHEDULES = 200;
const TICK_MS = 20_000;
const UNIT_MS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;

/** A failed send is tried again after RETRY_MS, at most MAX_TRIES times per due date. */
export const RETRY_MS = 2 * 60_000;
export const MAX_TRIES = 3;
const FLOW_START_TIMEOUT_MS = 30_000;

export type ScheduleX = Schedule;

export const intervalMs = (e: NonNullable<Schedule['every']>): number => e.n * UNIT_MS[e.unit];

/** `t` plus `k` intervals; days go by the calendar, so "täglich um 9:00" stays at 9:00 across a clock change. */
function advance(t: number, every: NonNullable<Schedule['every']>, k: number): number {
  if (every.unit !== 'days') return t + k * intervalMs(every);
  const d = new Date(t);
  d.setDate(d.getDate() + k * every.n);
  return d.getTime();
}

/** The first date of the grid `start + k · interval` (k ≥ 0) that lies after `now`. */
export function nextInGrid(start: number, every: NonNullable<Schedule['every']>, now: number): number {
  if (start > now) return start;
  const skip = Math.max(0, Math.floor((now - start) / intervalMs(every)) - 1);
  let t = advance(start, every, skip);
  while (t <= now) t = advance(t, every, 1);
  return t;
}

export interface SchedulerOptions {
  /** Injectable clock for tests. */
  now?: () => number;
  /** Starts a flow run; default calls POST /api/flows/start on our own address. */
  flowStart?: (canvas: string, groupId: string, text: string) => Promise<void>;
  /** Tick period; 0 = no timer (tests call `tick()` themselves). */
  tickMs?: number;
}

/** Chat schedules: sends due messages through ctx.chats. Stored in `<appDir>/schedules.json`. */
export class Scheduler {
  private items: ScheduleX[] = [];
  private file: string;
  private now: () => number;
  private timer?: NodeJS.Timeout;
  private ticking: Promise<void> | null = null;
  private unsub: (() => void)[] = [];
  readonly ready: Promise<void>;

  constructor(
    private ctx: ServerContext,
    private opts: SchedulerOptions = {},
  ) {
    this.file = path.join(ctx.config.appDir, 'schedules.json');
    this.now = opts.now ?? Date.now;
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    const raw = await readJson<Schedule[]>(this.file, [], {
      onCorrupt: (backup) => this.ctx.health.add('error', corruptText('Zeitpläne (schedules.json)', backup, 'Bis zur Reparatur laufen keine gespeicherten Zeitpläne.')),
    });
    const list = Array.isArray(raw) ? raw : [];
    this.items = list.filter(isSchedule);
    if (this.items.length !== list.length) {
      // Keep what cannot be read: the next save would drop it for good.
      const backup = await backupFile(this.file, false);
      this.ctx.health.add('warn', `${list.length - this.items.length} Zeitpläne waren unlesbar und wurden übersprungen; die Datei ist als ${path.basename(backup)} gesichert.`);
    }
  }

  /** Subscribes to the bus and starts the timer. The first tick catches up on what came due while the server was off. */
  start(): void {
    const { bus } = this.ctx;
    this.unsub.push(bus.on('vault.moved', ({ from, to }) => this.onMoved(from, to)));
    this.unsub.push(bus.on('vault.deleted', ({ path: p }) => this.onDeleted(p)));
    const period = this.opts.tickMs ?? TICK_MS;
    if (period > 0) {
      this.timer = setInterval(() => void this.tick(), period);
      this.timer.unref();
      const first = setTimeout(() => void this.tick(), 1500);
      first.unref();
    }
  }

  stop(): void {
    clearInterval(this.timer);
    for (const u of this.unsub) u();
    this.unsub = [];
  }

  async list(): Promise<Schedule[]> {
    await this.ready;
    return [...this.items].sort((a, b) => a.nextAt - b.nextAt);
  }

  async create(input: unknown): Promise<Schedule> {
    await this.ready;
    const b = (input ?? {}) as Record<string, unknown>;
    const now = this.now();
    if (this.items.length >= MAX_SCHEDULES) throw new HttpError(400, `Höchstens ${MAX_SCHEDULES} Zeitpläne`);

    const t = (b.target ?? {}) as Record<string, unknown>;
    let target: Schedule['target'];
    let text = typeof b.text === 'string' ? b.text.trim() : '';
    if (text.length > 20_000) throw new HttpError(400, 'Text ist zu lang');
    if (t.kind === 'chat') {
      const p = normalizeVaultPath(requireString(t.path, 'target.path'));
      if (!p.endsWith('.chat')) throw new HttpError(400, 'Das Ziel ist kein Chat');
      if (!(await isFile(await this.ctx.vault.abs(p)))) throw new HttpError(404, 'Chat nicht gefunden');
      if (!text) throw new HttpError(400, 'Der Text fehlt');
      target = { kind: 'chat', path: p };
    } else if (t.kind === 'flow') {
      const canvas = normalizeVaultPath(requireString(t.canvas, 'target.canvas'));
      const groupId = requireString(t.groupId, 'target.groupId');
      if (!canvas.endsWith('.canvas') || !groupId) throw new HttpError(400, 'Ungültiges Flow-Ziel');
      if (!(await isFile(await this.ctx.vault.abs(canvas)))) throw new HttpError(404, 'Canvas nicht gefunden');
      target = { kind: 'flow', canvas, groupId };
    } else throw new HttpError(400, 'Ungültiges Ziel');

    const hasAt = b.at !== undefined && b.at !== null;
    const hasEvery = b.every !== undefined && b.every !== null;
    if (hasAt === hasEvery) throw new HttpError(400, 'Entweder "at" oder "every" angeben');
    const sched: Schedule = { id: nanoid(10), target, text, nextAt: 0 };
    if (hasAt) {
      if (typeof b.at !== 'number' || !Number.isFinite(b.at)) throw new HttpError(400, 'Ungültiger Zeitpunkt');
      if (b.at <= now) throw new HttpError(400, 'Der Zeitpunkt liegt in der Vergangenheit');
      sched.at = Math.round(b.at);
      sched.nextAt = sched.at;
    } else {
      const e = b.every as Record<string, unknown>;
      if (!e || typeof e.unit !== 'string' || !Object.hasOwn(UNIT_MS, e.unit) || !Number.isInteger(e.n) || (e.n as number) < 1)
        throw new HttpError(400, 'Ungültiges Intervall');
      const every = { unit: e.unit as keyof typeof UNIT_MS, n: e.n as number };
      if (intervalMs(every) < MIN_INTERVAL_MS) throw new HttpError(400, 'Das Intervall muss mindestens 5 Minuten betragen');
      if (intervalMs(every) > 366 * UNIT_MS.days) throw new HttpError(400, 'Das Intervall ist zu groß');
      sched.every = every;
      if (b.startAt !== undefined && b.startAt !== null) {
        if (typeof b.startAt !== 'number' || !Number.isFinite(b.startAt)) throw new HttpError(400, 'Ungültiger erster Termin');
        sched.startAt = Math.round(b.startAt);
        sched.nextAt = nextInGrid(sched.startAt, every, now);
      } else sched.nextAt = now + intervalMs(every);
    }
    this.items.push(sched);
    await this.save();
    return sched;
  }

  async remove(id: string): Promise<boolean> {
    await this.ready;
    const before = this.items.length;
    this.items = this.items.filter((s) => s.id !== id);
    if (this.items.length === before) return false;
    await this.save();
    return true;
  }

  /** Sends everything that is due. Overlapping calls share one run. */
  tick(): Promise<void> {
    if (!this.ticking) this.ticking = this.runDue().finally(() => (this.ticking = null));
    return this.ticking;
  }

  private async runDue(): Promise<void> {
    await this.ready;
    const now = this.now();
    const gaveUp = (s: ScheduleX) => !s.every && (s.failures ?? 0) >= MAX_TRIES;
    const due = this.items.filter((s) => !gaveUp(s) && (s.nextAt <= now || (s.retryAt !== undefined && s.retryAt <= now)));
    if (!due.length) return;
    // Advance / drop first, so a slow send never fires twice; a failed one comes back below.
    for (const s of due) {
      delete s.retryAt;
      if (s.every) {
        if (s.nextAt <= now) {
          s.nextAt = nextInGrid(s.nextAt, s.every, now);
          delete s.failures;
        }
      } else this.items = this.items.filter((x) => x.id !== s.id);
    }
    await this.save();
    let changed = false;
    for (const s of due) {
      try {
        if (s.target.kind === 'chat') {
          await this.ctx.chats.send(s.target.path, s.text, { via: { kind: 'schedule', from: 'Zeitplan' } });
        } else {
          await (this.opts.flowStart ?? this.defaultFlowStart)(s.target.canvas, s.target.groupId, s.text);
        }
        if (s.every && (s.lastError || s.failures)) {
          delete s.lastError;
          delete s.failures;
          changed = true;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[schedules] ${s.id} konnte nicht gesendet werden:`, msg);
        s.lastError = msg;
        s.failures = (s.failures ?? 0) + 1;
        if (s.failures < MAX_TRIES) s.retryAt = now + RETRY_MS;
        if (!s.every) this.items.push(s);
        changed = true;
      }
    }
    if (changed) await this.save();
  }

  private defaultFlowStart = async (canvas: string, groupId: string, text: string): Promise<void> => {
    const res = await fetch(`http://127.0.0.1:${this.ctx.config.port}/api/flows/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ canvas, groupId, text }),
      signal: AbortSignal.timeout(FLOW_START_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Flow-Start: HTTP ${res.status}`);
  };

  private async onMoved(from: string, to: string): Promise<void> {
    await this.ready;
    let changed = false;
    for (const s of this.items) {
      const key = s.target.kind === 'chat' ? 'path' : 'canvas';
      const current = (s.target as Record<string, string>)[key]!;
      const next = remapPath(current, from, to);
      if (next !== null && next !== current) {
        (s.target as Record<string, string>)[key] = next;
        changed = true;
      }
    }
    if (changed) await this.save();
  }

  private async onDeleted(p: string): Promise<void> {
    await this.ready;
    const before = this.items.length;
    this.items = this.items.filter((s) => !isSameOrBelow(s.target.kind === 'chat' ? s.target.path : s.target.canvas, p));
    if (this.items.length !== before) await this.save();
  }

  private async save(): Promise<void> {
    await withLock(this.file, () => writeJson(this.file, this.items));
    this.ctx.hub.broadcast({ type: 'schedules.changed', schedules: [...this.items].sort((a, b) => a.nextAt - b.nextAt) });
  }
}

function isSchedule(v: unknown): v is Schedule {
  const s = v as Schedule;
  return !!s && typeof s.id === 'string' && typeof s.text === 'string' && typeof s.nextAt === 'number' && !!s.target && (s.target.kind === 'chat' || s.target.kind === 'flow');
}

const isFile = async (abs: string): Promise<boolean> => (await fs.stat(abs).catch(() => null))?.isFile() ?? false;

export function registerSchedules(app: Express, ctx: ServerContext): void {
  const scheduler = new Scheduler(ctx);
  scheduler.start();
  // Stop the timer together with the server (the hub is closed in Tessera.close()).
  const closeHub = ctx.hub.close.bind(ctx.hub);
  ctx.hub.close = () => {
    scheduler.stop();
    closeHub();
  };

  const r = express.Router();
  r.get('/schedules', async (_req, res) => {
    res.json(await scheduler.list());
  });
  r.post('/schedules', async (req, res) => {
    res.json(await scheduler.create(req.body));
  });
  r.delete('/schedules', async (req, res) => {
    if (!(await scheduler.remove(requireString(req.query.id, 'id')))) throw new HttpError(404, 'Zeitplan nicht gefunden');
    res.json({});
  });
  app.use('/api', r);
}
