import type { Express } from 'express';
import type { ServerContext } from '../context';

/** EXTENSION POINT — replaced by the "skills" module. Routes: see shared/types.ts, section "Erweiterungen (Runde 2)". */
export function registerSkills(_app: Express, _ctx: ServerContext): void {}
