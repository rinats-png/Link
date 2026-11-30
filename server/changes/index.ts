import type { Express } from 'express';
import type { ServerContext } from '../context';

/** EXTENSION POINT — replaced by the "changes" module. Routes: see shared/types.ts, section "Erweiterungen (Runde 2)". */
export function registerChanges(_app: Express, _ctx: ServerContext): void {}
