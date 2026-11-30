import express, { type Express } from 'express';
import type { WaitingFlow } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { displayName, normalizeVaultPath } from '../vault/paths';
import { FlowEngine } from './engine';
import { parseCanvas } from './model';
import { createFromTemplate, listTemplates } from './templates';

const engines = new WeakMap<ServerContext, FlowEngine>();

/** The flow engine of a server (tests use it for the clock and to await recovery). */
export const flowEngineOf = (ctx: ServerContext): FlowEngine | undefined => engines.get(ctx);

function target(src: Record<string, unknown> | undefined): { canvas: string; groupId: string } {
  const canvas = normalizeVaultPath(requireString(src?.canvas, 'canvas'));
  if (!canvas.endsWith('.canvas')) throw new HttpError(400, '"canvas" muss eine .canvas-Datei sein');
  return { canvas, groupId: requireString(src?.groupId, 'groupId') };
}

/**
 * Flow engine: passes chat answers along the arrows of flow frames (see docs/FLOWS.md).
 * Routes: start, stop, pause, waiting, waiting/all, decide, log, state, templates, from-template, card-routes, emit.
 */
export function registerFlows(app: Express, ctx: ServerContext): void {
  const engine = new FlowEngine(ctx);
  engines.set(ctx, engine);
  const r = express.Router();

  r.post('/flows/start', async (req, res) => {
    const { canvas, groupId } = target(req.body);
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    await engine.ready;
    res.json(await engine.start(canvas, groupId, text, { restart: req.body?.restart === true }));
  });

  r.post('/flows/stop', async (req, res) => {
    const { canvas, groupId } = target(req.body);
    await engine.stop(canvas, groupId);
    res.json({});
  });

  r.post('/flows/pause', async (req, res) => {
    const { canvas, groupId } = target(req.body);
    if (typeof req.body?.paused !== 'boolean') throw new HttpError(400, '"paused" fehlt');
    await engine.pause(canvas, groupId, req.body.paused);
    res.json({});
  });

  r.get('/flows/waiting', async (req, res) => {
    const { canvas, groupId } = target(req.query as Record<string, unknown>);
    res.json(await engine.waiting(canvas, groupId));
  });

  // What waits in any flow of the vault ("Braucht dich"), named by its frame. Flows whose canvas or frame is gone are left out.
  r.get('/flows/waiting/all', async (_req, res) => {
    const out: WaitingFlow[] = [];
    for (const f of await engine.waitingAll()) {
      const doc = await ctx.vault.readFile(f.canvas).then((file) => parseCanvas(file.content), () => null);
      const frame = doc?.nodes.find((n) => n.id === f.groupId);
      if (frame?.type === 'group' && frame.flow) out.push({ ...f, name: frame.label?.trim() || displayName(f.canvas, false) });
    }
    res.json(out);
  });

  r.get('/flows/log', async (req, res) => {
    const { canvas, groupId } = target(req.query as Record<string, unknown>);
    res.json(await engine.logOf(canvas, groupId));
  });

  r.get('/flows/state', async (req, res) => {
    const { canvas, groupId } = target(req.query as Record<string, unknown>);
    res.json(await engine.status(canvas, groupId));
  });

  r.post('/flows/decide', async (req, res) => {
    const { canvas, groupId } = target(req.body);
    const itemId = requireString(req.body?.itemId, 'itemId');
    const decision = req.body?.decision;
    if (!['keep', 'drop', 'sendback', 'accept'].includes(decision)) throw new HttpError(400, '"decision" muss keep, drop, sendback oder accept sein');
    const text = typeof req.body?.text === 'string' ? req.body.text : undefined;
    await engine.ready;
    await engine.decide(canvas, groupId, itemId, decision, text);
    res.json({});
  });

  // A card's "Senden" in a flow (after the user's click): where it would go, and sending it there.
  r.get('/flows/card-routes', async (req, res) => {
    const file = normalizeVaultPath(requireString(req.query.path, 'path'));
    await engine.ready;
    res.json(await engine.cardRoutes(file));
  });

  r.post('/flows/emit', async (req, res) => {
    const { canvas, groupId } = target(req.body);
    const nodeId = requireString(req.body?.nodeId, 'nodeId');
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 20_000) : '';
    if (!text.trim()) throw new HttpError(400, 'Der Text fehlt');
    await engine.ready;
    res.json(await engine.emit(canvas, groupId, nodeId, text));
  });

  r.get('/flows/templates', async (_req, res) => {
    const { routing, defaultProvider } = ctx.settings.get();
    res.json(listTemplates(await ctx.chats.providerInfos(), defaultProvider, routing));
  });

  r.post('/flows/from-template', async (req, res) => {
    const canvas = requireString(req.body?.canvas, 'canvas');
    const templateId = requireString(req.body?.templateId, 'templateId');
    res.json(await createFromTemplate(ctx, canvas, templateId, Number(req.body?.x ?? 0), Number(req.body?.y ?? 0), req.body?.roles));
  });

  r.all('/flows/*splat', () => {
    throw new HttpError(404, 'Unbekannte Flow-Route');
  });
  app.use('/api', r);
}
