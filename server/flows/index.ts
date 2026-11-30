import express, { type Express } from 'express';
import type { ServerContext } from '../context';

/**
 * EXTENSION POINT — replaced by the flow engine (Phase 2).
 *
 * Owns: POST /api/flows/start { canvas, groupId, text } → { runId }, POST /api/flows/stop { canvas, groupId }.
 * Listen to ctx.bus.on('chat.finished', …) to pass answers along edges; broadcast flow.hop / flow.state.
 *
 * This stub answers 501.
 */
export function registerFlows(app: Express, _ctx: ServerContext): void {
  const r = express.Router();
  r.all('/flows/*splat', (_req, res) => {
    res.status(501).json({ error: 'Flows sind noch nicht eingebaut' });
  });
  app.use('/api', r);
}
