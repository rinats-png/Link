import type { Express } from 'express';
import type { ServerContext } from '../context';

/** EXTENSION POINT — replaced by the "schedules" module. Routes: see shared/types.ts, section "Erweiterungen (Runde 2)". */
export function registerSchedules(_app: Express, _ctx: ServerContext): void {}
