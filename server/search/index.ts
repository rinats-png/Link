import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type Express } from 'express';
import type { ChatFile, SearchHit } from '@shared/types';
import type { ServerContext } from '../context';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES = 20_000;
const MAX_MS = 3000;
const CHAT_HITS = 3;
const NOTE_HITS = 3;
const FILE_HITS = 2;
const CONTEXT = 60;

/** Files that never get read, listed or reported (credentials, keys, tokens). */
export function isSecretName(name: string): boolean {
  const n = name.toLowerCase();
  return (
    n === '.env' ||
    n.startsWith('.env.') ||
    /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk)$/.test(n) ||
    /^id_(rsa|dsa|ecdsa|ed25519)/.test(n) ||
    n.startsWith('credentials') ||
    n === 'auth.json' ||
    ['.npmrc', '.pypirc', '.netrc', '.pgpass', '.htpasswd', 'secrets'].includes(n) ||
    n.startsWith('secrets.')
  );
}

const SKIPPED_DIRS = new Set(
  ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.git', 'node_modules', '.next', '.venv', 'venv', 'target', 'dist', 'build', '__pycache__', '.tessera'],
);
export const isSkippedDir = (name: string): boolean => SKIPPED_DIRS.has(name.toLowerCase());

const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|7z|rar|woff2?|ttf|otf|mp[34]|mov|wav|class|jar|exe|dll|so|dylib|o|a|bin|sqlite3?|db)$/i;

interface Budget {
  files: number;
  deadline: number;
}
const exhausted = (b: Budget): boolean => b.files >= MAX_FILES || Date.now() > b.deadline;

/** The place of the match, on one line: ~60 characters before and after. */
function snippetAt(text: string, index: number, length: number): string {
  const start = Math.max(0, index - CONTEXT);
  const end = Math.min(text.length, index + length + CONTEXT);
  const s = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${s}${end < text.length ? '…' : ''}`;
}

function matchAll(lower: string, words: string[]): number {
  let first = -1;
  for (const w of words) {
    const i = lower.indexOf(w);
    if (i < 0) return -1;
    if (first < 0 || i < first) first = i;
  }
  return first;
}

function lineHits(text: string, words: string[], max: number): { line: number; snippet: string }[] {
  const out: { line: number; snippet: string }[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const line = lines[i]!;
    const at = matchAll(line.toLowerCase(), words);
    if (at >= 0) out.push({ line: i + 1, snippet: snippetAt(line, at, words[0]!.length) });
  }
  return out;
}

async function searchChats(ctx: ServerContext, words: string[], limit: number, budget: Budget, out: SearchHit[]): Promise<void> {
  const files = await ctx.vault.listFiles((p) => p.endsWith('.chat'));
  const stamped = await Promise.all(
    files.map(async (p) => ({ p, mtime: (await fs.stat(await ctx.vault.abs(p)).catch(() => null))?.mtimeMs ?? 0 })),
  );
  stamped.sort((a, b) => b.mtime - a.mtime);
  for (const { p } of stamped) {
    if (out.length >= limit || exhausted(budget)) return;
    budget.files++;
    let chat: ChatFile;
    try {
      chat = JSON.parse(await fs.readFile(await ctx.vault.abs(p), 'utf8')) as ChatFile;
    } catch {
      continue;
    }
    let n = 0;
    const msgs = chat.messages ?? [];
    for (let i = msgs.length - 1; i >= 0 && n < CHAT_HITS && out.length < limit; i--) {
      const m = msgs[i]!;
      if (typeof m.text !== 'string') continue;
      const at = matchAll(m.text.toLowerCase(), words);
      if (at < 0) continue;
      out.push({ path: p, kind: 'chat', messageId: m.id, snippet: snippetAt(m.text, at, words[0]!.length) });
      n++;
    }
  }
}

async function searchNotes(ctx: ServerContext, words: string[], limit: number, budget: Budget, out: SearchHit[]): Promise<void> {
  const files = await ctx.vault.listFiles((p) => p.endsWith('.md') && !isSecretName(path.posix.basename(p)));
  for (const p of files) {
    if (out.length >= limit || exhausted(budget)) return;
    budget.files++;
    const abs = await ctx.vault.abs(p).catch(() => null);
    const st = abs && (await fs.stat(abs).catch(() => null));
    if (!abs || !st || st.size > MAX_FILE_BYTES) continue;
    const text = await fs.readFile(abs, 'utf8').catch(() => '');
    if (text.includes('\0')) continue;
    for (const h of lineHits(text, words, NOTE_HITS)) {
      if (out.length >= limit) break;
      out.push({ path: p, kind: 'note', line: h.line, snippet: h.snippet });
    }
  }
}

async function searchProject(folder: string, workdir: string, words: string[], limit: number, budget: Budget, out: SearchHit[]): Promise<void> {
  const walk = async (dirAbs: string, rel: string): Promise<void> => {
    if (out.length >= limit || exhausted(budget)) return;
    const dirents = await fs.readdir(dirAbs, { withFileTypes: true }).catch(() => []);
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const d of dirents) {
      if (out.length >= limit || exhausted(budget)) return;
      if (d.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${d.name}` : d.name;
      const childAbs = path.join(dirAbs, d.name);
      if (d.isDirectory()) {
        if (!isSkippedDir(d.name)) await walk(childAbs, childRel);
        continue;
      }
      if (!d.isFile() || isSecretName(d.name) || BINARY_EXT.test(d.name)) continue;
      budget.files++;
      const st = await fs.stat(childAbs).catch(() => null);
      if (!st || st.size > MAX_FILE_BYTES) continue;
      const buf = await fs.readFile(childAbs).catch(() => null);
      if (!buf || buf.includes(0)) continue;
      for (const h of lineHits(buf.toString('utf8'), words, FILE_HITS)) {
        if (out.length >= limit) break;
        out.push({ path: childRel, kind: 'project-file', folder, line: h.line, snippet: h.snippet });
      }
    }
  };
  const real = await fs.realpath(workdir).catch(() => null);
  if (real) await walk(real, '');
}

export async function search(ctx: ServerContext, q: string, limit = 40): Promise<SearchHit[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
  const max = Math.min(200, Math.max(1, Math.floor(limit) || 40));
  const budget: Budget = { files: 0, deadline: Date.now() + MAX_MS };
  const out: SearchHit[] = [];
  await searchChats(ctx, words, max, budget, out);
  await searchNotes(ctx, words, max, budget, out);
  for (const p of ctx.projects.list()) {
    if (out.length >= max || exhausted(budget)) break;
    await searchProject(p.folder, p.workdir, words, max, budget, out);
  }
  return out.slice(0, max);
}

export function registerSearch(app: Express, ctx: ServerContext): void {
  const r = express.Router();
  r.get('/search', async (req, res) => {
    res.json(await search(ctx, String(req.query.q ?? ''), Number(req.query.limit ?? 40)));
  });
  app.use('/api', r);
}

