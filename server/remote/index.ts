import type { Express } from 'express';
import type { ServerContext } from '../context';

/** EXTENSION POINT — replaced by the "remote" module. Routes: see shared/types.ts, section "Erweiterungen (Runde 2)". */
export function registerRemote(_app: Express, _ctx: ServerContext): void {}
