import fs from 'node:fs/promises';
import express, { type Express } from 'express';
import type { ChatFile, UsageBucket, UsageReport } from '@shared/types';
import type { ServerContext } from '../context';
import type { Vault } from '../vault/vault';
import { displayName } from '../vault/paths';

interface Turn {
  at: number;
  model: string;
  input: number;
  output: number;
  cost: number;
}

/** Per-file result, valid as long as mtime and size stay the same. */
const cache = new Map<string, { mtime: number; size: number; turns: Turn[] }>();

async function turnsOf(vault: Vault, rel: string): Promise<Turn[]> {
  const abs = await vault.abs(rel);
  const st = await fs.stat(abs).catch(() => null);
  if (!st) return [];
  const hit = cache.get(abs);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.turns;
  const turns: Turn[] = [];
  try {
    const chat = JSON.parse(await fs.readFile(abs, 'utf8')) as ChatFile;
    for (const m of chat.messages ?? []) {
      if (m.role !== 'assistant' || !m.usage) continue;
      const at = m.endedAt ?? m.startedAt;
      if (typeof at !== 'number') continue;
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      turns.push({
        at,
        model: m.usage.model || 'unbekannt',
        input: num(m.usage.inputTokens),
        output: num(m.usage.outputTokens),
        cost: num(m.usage.costUsd),
      });
    }
  } catch {
    /* unreadable or half-written chat: counts as empty */
  }
  cache.set(abs, { mtime: st.mtimeMs, size: st.size, turns });
  return turns;
}

const dayKey = (t: number | Date): string => {
  const d = typeof t === 'number' ? new Date(t) : t;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const bucket = (key: string, label: string): UsageBucket => ({ key, label, turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });

function add(b: UsageBucket, t: Turn): void {
  b.turns += 1;
  b.inputTokens += t.input;
  b.outputTokens += t.output;
  b.costUsd += t.cost;
}

const byCost = (a: UsageBucket, b: UsageBucket) =>
  b.costUsd - a.costUsd || b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) || a.label.localeCompare(b.label, 'de');

export async function buildUsageReport(vault: Vault, days: number, now = Date.now()): Promise<UsageReport> {
  const n = Math.min(365, Math.max(1, Math.floor(days) || 30));
  const today = new Date(now);
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1));
  const from = first.getTime();

  const byDay = new Map<string, UsageBucket>();
  for (let i = 0; i < n; i++) {
    const key = dayKey(new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
    byDay.set(key, bucket(key, key));
  }
  const total = bucket('total', 'Gesamt');
  const byModel = new Map<string, UsageBucket>();
  const byChat = new Map<string, UsageBucket>();
  const byFolder = new Map<string, UsageBucket>();

  const files = await vault.listFiles((p) => p.endsWith('.chat'));
  const alive = new Set<string>();
  for (const rel of files) {
    alive.add(await vault.abs(rel));
    for (const t of await turnsOf(vault, rel)) {
      if (t.at < from || t.at > now + 86_400_000) continue;
      const day = byDay.get(dayKey(t.at));
      if (!day) continue;
      const slot = (map: Map<string, UsageBucket>, key: string, label: string) => {
        let b = map.get(key);
        if (!b) map.set(key, (b = bucket(key, label)));
        return b;
      };
      const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '';
      for (const b of [
        total,
        day,
        slot(byModel, t.model, t.model),
        slot(byChat, rel, displayName(rel, false)),
        slot(byFolder, top, top || 'Vault'),
      ])
        add(b, t);
    }
  }
  for (const k of cache.keys()) if (!alive.has(k) && k.startsWith(vault.root)) cache.delete(k);

  return {
    total,
    byDay: [...byDay.values()],
    byModel: [...byModel.values()].sort(byCost),
    byChat: [...byChat.values()].sort(byCost).slice(0, 50),
    byFolder: [...byFolder.values()].sort(byCost),
  };
}

export function registerUsage(app: Express, ctx: ServerContext): void {
  const r = express.Router();
  r.get('/usage', async (req, res) => {
    res.json(await buildUsageReport(ctx.vault, Number(req.query.days ?? 30)));
  });
  app.use('/api', r);
}
