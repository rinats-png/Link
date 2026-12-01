import express, { type Express, type Request } from 'express';
import type { AgentAnswer, Attachment, ChatFile, ChatMessage, PermissionMode } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { PERMISSION_RANK, callerOf } from '../security';
import { normalizeVaultPath } from '../vault/paths';
import { engineOf } from '../flows/engine';
import { alwaysRoutes } from './always';
import { ChatRuntime, MODEL_RE } from './runtime';

const PERMISSIONS: PermissionMode[] = ['readonly', 'ask', 'edits', 'full'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const VIA_KINDS = ['flow', 'card', 'schedule', 'broadcast', 'review'];

function parseVia(v: unknown): ChatMessage['via'] | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { kind, from } = v as Record<string, unknown>;
  if (typeof kind !== 'string' || !VIA_KINDS.includes(kind)) throw new HttpError(400, 'Ungültiges "via"');
  return { kind: kind as NonNullable<ChatMessage['via']>['kind'], from: typeof from === 'string' ? from : '' };
}

function parseAttachments(v: unknown): Attachment[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new HttpError(400, '"attachments" muss eine Liste sein');
  return v.map((a) => {
    if (!a || typeof a.path !== 'string' || !a.path) throw new HttpError(400, 'Anhang ohne Pfad');
    // Over HTTP only files of the vault: an absolute path would become a folder the agent may work in.
    if (a.vault !== true) throw new HttpError(400, 'Anhänge müssen in der Vault liegen');
    const rel = normalizeVaultPath(a.path);
    if (!rel) throw new HttpError(400, 'Anhang ohne Pfad');
    const kind = a.kind === 'image' || a.kind === 'folder' ? a.kind : 'file';
    return { path: rel, name: typeof a.name === 'string' && a.name ? a.name.slice(0, 200) : rel.split('/').pop()!, kind, vault: true };
  });
}

/**
 * Agent runtime routes: providers, activity and every /api/chats/* action except the
 * change/review/worktree routes (those belong to the change module).
 */
export function registerAgents(app: Express, ctx: ServerContext): void {
  const chats = ctx.chats as ChatRuntime;
  const r = express.Router();

  /**
   * An agent calling through its token reaches only chats that may do no more than its own chat: otherwise a
   * read-only agent could have a chat with wider rights do the work for it.
   */
  const agentMayReach = async (req: Request, target: string): Promise<void> => {
    const caller = callerOf(req);
    if (caller?.kind !== 'agent') return;
    const theirs = await chats.permissionOf(target);
    if (PERMISSION_RANK[theirs] > PERMISSION_RANK[caller.grant.permission()])
      throw new HttpError(403, 'Dieser Chat hat mehr Rechte als deiner. Ein Agent kann ihn nicht steuern; das geht nur am Rechner.');
  };

  r.get('/providers', async (_req, res) => {
    res.json(await Promise.all([...chats.providers.values()].map((p) => p.info({ fresh: true }))));
  });

  r.get('/activity', async (_req, res) => {
    res.json(await chats.activity());
  });

  // TODO Vertrag: GET /api/chats/get?path= → ChatFile — the live state (text and steps not yet written to disk).
  r.get('/chats/get', async (req, res) => {
    res.json(await chats.read(requireString(req.query.path, 'path')));
  });

  r.post('/chats/send', async (req, res) => {
    const b = req.body ?? {};
    await agentMayReach(req, requireString(b.path, 'path'));
    const caller = callerOf(req);
    // Its answer also goes on through the flows the chat is in: none of their chats may do more than the agent's own.
    if (caller?.kind === 'agent') await engineOf(ctx)?.agentMaySend(b.path, caller.grant.permission());
    if (typeof b.model === 'string' && b.model && !MODEL_RE.test(b.model)) throw new HttpError(400, 'Ungültiger Modellname');
    const result = await chats.send(requireString(b.path, 'path'), typeof b.text === 'string' ? b.text : '', {
      // Where a message came from (flow, schedule, card …) is set by the server's own parts; a phone's message is just typed.
      via: caller?.kind === 'device' ? undefined : parseVia(b.via),
      attachments: parseAttachments(b.attachments),
      ...(typeof b.model === 'string' && b.model ? { model: b.model } : {}),
    });
    if ('queued' in result) res.status(409).json(result);
    else res.json(result);
  });

  r.post('/chats/stop', async (req, res) => {
    await agentMayReach(req, requireString(req.body?.path, 'path'));
    await chats.stop(requireString(req.body?.path, 'path'));
    res.json({});
  });

  r.patch('/chats/meta', async (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const p = requireString(b.path, 'path');
    if ('provider' in b && (typeof b.provider !== 'string' || !chats.providers.has(b.provider))) throw new HttpError(400, 'Unbekannte KI');
    if ('permission' in b && !PERMISSIONS.includes(b.permission as PermissionMode)) throw new HttpError(400, 'Ungültige Rechte');
    if ('effort' in b && b.effort !== null && b.effort !== '' && !EFFORTS.includes(b.effort as (typeof EFFORTS)[number])) throw new HttpError(400, 'Ungültiger Aufwand');
    for (const k of ['model', 'icon', 'instructions'] as const) {
      if (k in b && b[k] !== null && typeof b[k] !== 'string') throw new HttpError(400, `Ungültiger Wert für "${k}"`);
    }
    if (typeof b.model === 'string' && b.model.trim() && !MODEL_RE.test(b.model.trim())) throw new HttpError(400, 'Ungültiger Modellname');
    if (typeof b.icon === 'string' && b.icon.length > 16) throw new HttpError(400, 'Icon zu lang');
    if (typeof b.instructions === 'string' && b.instructions.length > 20000) throw new HttpError(400, 'Anweisungen zu lang');
    // An agent's token: only chats it created in this turn, only KI and model, and rights never above its own.
    const caller = callerOf(req);
    if (caller?.kind === 'agent') {
      if (!caller.grant.created.has(normalizeVaultPath(p))) throw new HttpError(403, 'Ein Agent kann nur Chats einrichten, die er selbst gerade angelegt hat.');
      for (const k of Object.keys(b)) if (!['path', 'provider', 'model', 'permission'].includes(k)) throw new HttpError(403, `„${k}“ lässt sich nur am Rechner ändern.`);
      if (typeof b.permission === 'string' && PERMISSION_RANK[b.permission as PermissionMode] > PERMISSION_RANK[caller.grant.permission()])
        throw new HttpError(403, 'Ein Agent kann einem Chat nicht mehr Rechte geben, als sein eigener Chat hat.');
    }

    const chat = await chats.update(p, (c: ChatFile) => {
      if (typeof b.provider === 'string' && b.provider !== c.provider) {
        c.provider = b.provider;
        // The old CLI's session cannot be continued; the next turn gets the history as hidden context.
        delete c.sessionId;
        if (c.model && !('model' in b)) delete c.model;
      }
      if (typeof b.permission === 'string') c.permission = b.permission as PermissionMode;
      for (const k of ['model', 'icon', 'instructions'] as const) {
        if (!(k in b)) continue;
        const v = b[k];
        if (typeof v === 'string' && v.trim() && !(k === 'model' && v === 'default')) c[k] = k === 'instructions' ? v : v.trim();
        else delete c[k];
      }
      if ('effort' in b) {
        if (typeof b.effort === 'string' && b.effort) c.effort = b.effort as ChatFile['effort'];
        else delete c.effort;
      }
    });
    res.json(chat);
  });

  r.post('/chats/answer', async (req, res) => {
    const b = req.body ?? {};
    await chats.answer(requireString(b.path, 'path'), requireString(b.requestId, 'requestId'), b.answer as AgentAnswer);
    res.json({});
  });

  r.post('/chats/clear', async (req, res) => {
    res.json(await chats.clear(requireString(req.body?.path, 'path')));
  });

  r.post('/chats/broadcast', async (req, res) => {
    const b = req.body ?? {};
    if (!Array.isArray(b.paths) || !b.paths.every((p: unknown) => typeof p === 'string')) throw new HttpError(400, '"paths" muss eine Liste sein');
    const text = requireString(b.text, 'text');
    const sent: string[] = [];
    const queued: string[] = [];
    const paths = [...new Set(b.paths as string[])];
    const from = `${paths.length} Chats`;
    const failed: { path: string; error: string }[] = [];
    for (const p of paths) {
      try {
        const result = await chats.send(p, text, { via: { kind: 'broadcast', from } });
        ('queued' in result ? queued : sent).push(p);
      } catch (err) {
        failed.push({ path: p, error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (!sent.length && !queued.length && failed.length) throw new HttpError(400, failed[0].error, { failed });
    res.json({ sent, queued, ...(failed.length ? { failed } : {}) });
  });

  r.post('/chats/branch', async (req, res) => {
    const b = req.body ?? {};
    res.json(await chats.branch(requireString(b.path, 'path'), requireString(b.messageId, 'messageId')));
  });

  r.post('/chats/queue/remove', async (req, res) => {
    const b = req.body ?? {};
    await chats.removeQueued(requireString(b.path, 'path'), requireString(b.id, 'id'));
    res.json({});
  });

  // "Immer erlauben" of a chat: look at the rules and take them back (taking back is locked for paired devices).
  r.use(alwaysRoutes(chats.rules));

  app.use('/api', r);
}
