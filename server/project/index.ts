import type { Express } from 'express';
import type { ServerContext } from '../context';

/** EXTENSION POINT — replaced by the "project" module. Routes: see shared/types.ts, section "Erweiterungen (Runde 2)". */
export function registerProject(_app: Express, _ctx: ServerContext): void {}
