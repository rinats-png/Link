import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type Express } from 'express';
import { customAlphabet } from 'nanoid';
import type { CanvasFile, CanvasFileNode, EntryKind } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { corruptText } from '../health';
import { callerOf } from '../security';
import { ensurePlainDir, isPlainDirIn, readJson, withLock, writeJson } from '../vault/fsutil';
import { kindOfPath, normalizeVaultPath } from '../vault/paths';
import { remapPath } from '../vault/refs';

const nodeId = customAlphabet('0123456789abcdef', 16);
/** Largest stored data of one card (JSON). */
export const MAX_CARD_DATA_BYTES = 1024 * 1024;

/** Default node size per kind when `place` gets no width/height. */
export const DEFAULT_NODE_SIZE: Partial<Record<EntryKind, [number, number]>> = {
  chat: [440, 560],
  note: [380, 320],
  card: [480, 380],
  image: [360, 280],
  web: [520, 400],
  canvas: [400, 300],
  focus: [400, 300],
};
const FALLBACK_SIZE: [number, number] = [320, 220];
export const PLACE_GAP = 40;

export interface PlaceOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/**
 * Adds a file node to `canvas` (mutates) and returns it. Without x/y the node goes to the right of
 * all existing nodes, top-aligned with the topmost one — a spot that is always free.
 */
export function placeNode(canvas: CanvasFile, file: string, opts: PlaceOptions = {}): CanvasFileNode {
  const [dw, dh] = DEFAULT_NODE_SIZE[kindOfPath(file)] ?? FALLBACK_SIZE;
  const width = positive(opts.width) ?? dw;
  const height = positive(opts.height) ?? dh;
  const nodes = canvas.nodes ?? (canvas.nodes = []);
  let x = finite(opts.x);
  let y = finite(opts.y);
  if (x === undefined || y === undefined) {
    if (nodes.length === 0) {
      x ??= 0;
      y ??= 0;
    } else {
      x ??= Math.max(...nodes.map((n) => n.x + n.width)) + PLACE_GAP;
      y ??= Math.min(...nodes.map((n) => n.y));
    }
  }
  const node: CanvasFileNode = { id: nodeId(), type: 'file', file, x: Math.round(x), y: Math.round(y), width, height };
  nodes.push(node);
  canvas.edges ??= [];
  return node;
}

/** True when the node's centre lies in a flow frame (that is how the flow engine decides who takes part). */
export function inFlowFrame(canvas: CanvasFile, node: { x: number; y: number; width: number; height: number }): boolean {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  return (canvas.nodes ?? []).some((g) => g.type === 'group' && !!g.flow && cx >= g.x && cx <= g.x + g.width && cy >= g.y && cy <= g.y + g.height);
}

const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);

/** Card data lives in `<vault>/.aether/card-data/<sha1(path)>.json` as `{ path, data }` — content of the vault, no authority. */
export function cardDataFile(appDir: string, cardPath: string): string {
  return path.join(appDir, 'card-data', createHash('sha1').update(cardPath).digest('hex') + '.json');
}

/** Card data is used only while `card-data` is a real folder inside the vault; otherwise the user is told. */
async function cardDirUsable(ctx: ServerContext, create = false): Promise<boolean> {
  const dir = path.join(ctx.config.vaultDir, 'card-data');
  const ok = create ? await ensurePlainDir(ctx.config.root, dir) : await isPlainDirIn(ctx.config.root, dir);
  if (!ok && (await fs.lstat(dir).then(() => true, () => false)))
    ctx.health.add('error', `Der Ordner für Kartendaten (${dir}) ist eine Verknüpfung oder liegt nicht in der Vault und wird nicht benutzt. Bitte die Verknüpfung entfernen.`, 'card-data-unusable');
  return ok;
}

interface CardDataRecord {
  path: string;
  data: unknown;
}

/** Reads the card data record; a broken one is set aside and reported, then reads as empty. */
async function readCardData(ctx: ServerContext, file: string, cardPath?: string): Promise<CardDataRecord | null> {
  return readJson<CardDataRecord | null>(file, null, {
    onCorrupt: (backup) =>
      ctx.health.add('error', corruptText(`Kartendaten${cardPath ? ` von „${cardPath}“` : ''}`, backup, 'Die Karte beginnt mit leeren Daten.')),
  });
}

/**
 * Read-modify-write of a card's data under the lock of its data file (the flow engine appends to
 * `inbox` while the card itself may save). Returns the stored data.
 */
export function updateCardData(ctx: ServerContext, cardPath: string, mutate: (data: unknown) => unknown): Promise<unknown> {
  const file = cardDataFile(ctx.config.vaultDir, cardPath);
  return withLock(file, async () => {
    if (!(await cardDirUsable(ctx, true))) throw new HttpError(409, 'Die Kartendaten sind nicht verfügbar (Verknüpfung statt Ordner).');
    const rec = await readCardData(ctx, file, cardPath);
    const data = mutate(rec?.data ?? null);
    await writeJson(file, { path: cardPath, data } satisfies CardDataRecord);
    return data;
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function registerCards(app: Express, ctx: ServerContext): void {
  const { vault, config, bus } = ctx;
  const r = express.Router();

  r.get('/cards/data', async (req, res) => {
    const p = normalizeVaultPath(requireString(req.query.path, 'path'));
    const file = cardDataFile(config.vaultDir, p);
    const rec = (await cardDirUsable(ctx)) ? await withLock(file, () => readCardData(ctx, file, p)) : null;
    res.json({ data: rec?.data ?? null });
  });

  r.put('/cards/data', async (req, res) => {
    const p = normalizeVaultPath(requireString(req.body?.path, 'path'));
    if (!p) throw new HttpError(400, 'Pfad fehlt');
    const incoming: unknown = req.body?.data ?? null;
    // Only for cards that exist, and not as a store for anything else.
    if (!p.toLowerCase().endsWith('.html')) throw new HttpError(400, 'Daten gibt es nur für Karten (.html)');
    if (!(await fs.stat(await vault.abs(p)).catch(() => null))?.isFile()) throw new HttpError(404, 'Karte nicht gefunden');
    if (Buffer.byteLength(JSON.stringify(incoming)) > MAX_CARD_DATA_BYTES) throw new HttpError(413, 'Die Daten der Karte sind zu groß (höchstens 1 MB).');
    // The flow engine owns `inbox`: what it appended since the card loaded must not be lost.
    await updateCardData(ctx, p, (stored) =>
      isObject(stored) && Array.isArray(stored.inbox) && isObject(incoming) ? { ...incoming, inbox: stored.inbox } : incoming,
    );
    res.json({});
  });

  r.post('/canvas/place', async (req, res) => {
    const { canvas: canvasPath, file, x, y, width, height } = req.body ?? {};
    const canvasRel = normalizeVaultPath(requireString(canvasPath, 'canvas'));
    const fileRel = normalizeVaultPath(requireString(file, 'file'));
    if (!canvasRel.endsWith('.canvas')) throw new HttpError(400, '"canvas" muss eine .canvas-Datei sein');
    if (!fileRel) throw new HttpError(400, '"file" fehlt');
    const fileStat = await fs.stat(await vault.abs(fileRel)).catch(() => null);
    if (!fileStat) throw new HttpError(404, 'Datei nicht gefunden');
    // Only the window places on behalf of the user. An agent (aether-ctl place) or a paired device may put things on a
    // canvas, but a chat lying inside a flow's frame takes part in the flow — that stays a decision made at the computer.
    const trusted = callerOf(req)?.kind === 'window';
    let node: CanvasFileNode | undefined;
    await vault
      .updateJson<CanvasFile>(
        canvasRel,
        (canvas) => {
          node = placeNode(canvas, fileRel, { x, y, width, height });
          if (!trusted && kindOfPath(fileRel) === 'chat' && inFlowFrame(canvas, node)) throw new HttpError(403, 'Einen Chat in den Rahmen eines Flows legen geht nur am Rechner.');
        },
        () => ({ nodes: [], edges: [] }),
        { trusted },
      )
      .catch((err) => {
        throw err instanceof HttpError && err.status === 422 ? new HttpError(422, 'Canvas-Datei ist kein gültiges JSON') : err;
      });
    res.json({ nodeId: node!.id });
  });

  app.use('/api', r);

  // Card data follows its card when it (or a parent folder) is renamed/moved.
  bus.on('vault.moved', async ({ from, to }) => {
    const dir = path.join(config.vaultDir, 'card-data');
    if (!(await cardDirUsable(ctx))) return;
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      const file = path.join(dir, n);
      await withLock(file, async () => {
        const rec = await readCardData(ctx, file);
        const next = rec ? remapPath(rec.path, from, to) : null;
        if (!rec || next === null) return;
        const target = cardDataFile(config.vaultDir, next);
        await withLock(target, () => writeJson(target, { path: next, data: rec.data }));
        await fs.rm(file, { force: true });
      });
    }
  });
}
