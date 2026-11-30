import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type Express } from 'express';
import { customAlphabet } from 'nanoid';
import type { CanvasFile, CanvasFileNode, EntryKind } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { readJson, writeJson } from '../vault/fsutil';
import { kindOfPath, normalizeVaultPath } from '../vault/paths';
import { remapPath } from '../vault/refs';

const nodeId = customAlphabet('0123456789abcdef', 16);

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

const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);

/** Card data lives in `.tessera/card-data/<sha1(path)>.json` as `{ path, data }`. */
export function cardDataFile(appDir: string, cardPath: string): string {
  return path.join(appDir, 'card-data', createHash('sha1').update(cardPath).digest('hex') + '.json');
}

interface CardDataRecord {
  path: string;
  data: unknown;
}

export function registerCards(app: Express, ctx: ServerContext): void {
  const { vault, config, bus } = ctx;
  const r = express.Router();

  r.get('/cards/data', async (req, res) => {
    const p = normalizeVaultPath(requireString(req.query.path, 'path'));
    const rec = await readJson<CardDataRecord | null>(cardDataFile(config.appDir, p), null);
    res.json({ data: rec?.data ?? null });
  });

  r.put('/cards/data', async (req, res) => {
    const p = normalizeVaultPath(requireString(req.body?.path, 'path'));
    if (!p) throw new HttpError(400, 'Pfad fehlt');
    await writeJson(cardDataFile(config.appDir, p), { path: p, data: req.body?.data ?? null } satisfies CardDataRecord);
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
    const { content } = await vault.readFile(canvasRel);
    let canvas: CanvasFile;
    try {
      canvas = content.trim() ? (JSON.parse(content) as CanvasFile) : { nodes: [], edges: [] };
    } catch {
      throw new HttpError(422, 'Canvas-Datei ist kein gültiges JSON');
    }
    const node = placeNode(canvas, fileRel, { x, y, width, height });
    await vault.writeFile(canvasRel, JSON.stringify(canvas, null, 2) + '\n');
    res.json({ nodeId: node.id });
  });

  app.use('/api', r);

  // Card data follows its card when it (or a parent folder) is renamed/moved.
  bus.on('vault.moved', async ({ from, to }) => {
    const dir = path.join(config.appDir, 'card-data');
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    for (const n of names) {
      const rec = await readJson<CardDataRecord | null>(path.join(dir, n), null);
      const next = rec ? remapPath(rec.path, from, to) : null;
      if (!rec || next === null) continue;
      await writeJson(cardDataFile(config.appDir, next), { path: next, data: rec.data });
      await fs.rm(path.join(dir, n), { force: true });
    }
  });
}
