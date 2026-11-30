import express, { type Express } from 'express';
import type { ActivityItem, ProviderInfo } from '@shared/types';
import type { ServerContext } from '../context';

/**
 * EXTENSION POINT — replaced by the agent-runtime module (Phase 2).
 *
 * Owns: GET /api/providers, GET /api/activity, POST /api/chats/send, POST /api/chats/stop,
 * PATCH /api/chats/meta. The server is the only writer of .chat files while a turn runs.
 * Broadcast chat.updated / chat.delta / chat.step / chat.status / activity via ctx.hub,
 * emit 'chat.finished' on ctx.bus when a turn ends (the flow engine listens),
 * resolve the agent's working dir with ctx.projects.workdirFor(chatPath).
 *
 * This stub answers with an empty provider list and 501 for chat actions.
 */
export function registerAgents(app: Express, _ctx: ServerContext): void {
  const r = express.Router();
  r.get('/providers', (_req, res) => {
    res.json([] satisfies ProviderInfo[]);
  });
  r.get('/activity', (_req, res) => {
    res.json([] satisfies ActivityItem[]);
  });
  r.all('/chats/*splat', (_req, res) => {
    res.status(501).json({ error: 'Agenten sind noch nicht eingebaut' });
  });
  app.use('/api', r);
}
