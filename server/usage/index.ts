import type { Express } from 'express';
import type { ServerContext } from '../context';

/** EXTENSION POINT — replaced by the "usage" module. Routes: see shared/types.ts, section "Erweiterungen (Runde 2)". */
export function registerUsage(_app: Express, _ctx: ServerContext): void {}
