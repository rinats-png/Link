import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { requireString } from '../errors';
import { readJson, withLock, writeJson } from '../vault/fsutil';
import { truncate } from './labels';
import { realTarget, SHELL_TOOLS, toolPath } from './permissions';

type PermissionUpdate = import('@anthropic-ai/claude-agent-sdk').PermissionUpdate;

/**
 * "Immer erlauben", kept by the app itself (per chat, in `<appDir>/permission-rules.json`) instead of the
 * CLI's `<workdir>/.claude/settings.local.json`: project settings are not loaded anymore (a foreign repository
 * could bring its own allow rules), so the CLI would forget them — and they must never widen another chat.
 */
export interface AlwaysRule {
  tool: string;
  /** Shell: exactly this command. */
  command?: string;
  /** Shell: this command with any further arguments (`npm test` → `npm test -- -u`), never with `;`, `&&`, `|` … */
  prefix?: string;
  /** File tools: exactly this real path. */
  path?: string;
  /** WebFetch: this host. */
  domain?: string;
}

const COMPOUND = /[;&|<>`$\n\r]|\(/;

/** The rule an "Immer erlauben" on this call stands for. */
export async function ruleFor(name: string, input: Record<string, unknown>, cwd: string, suggestions?: PermissionUpdate[]): Promise<AlwaysRule> {
  if (SHELL_TOOLS.has(name)) {
    const command = String(input.command ?? '').trim();
    // A chain is only ever allowed as a whole: never by the CLI's suggestion for its first word.
    if (COMPOUND.test(command)) return { tool: name, command };
    for (const s of suggestions ?? []) {
      if (s.type !== 'addRules' || s.behavior !== 'allow') continue;
      for (const r of s.rules) {
        if (r.toolName !== name || !r.ruleContent) continue;
        const m = /^(.*?):\*$/.exec(r.ruleContent.trim());
        if (m && m[1]!.trim() && !COMPOUND.test(m[1]!) && command.startsWith(m[1]!.trim())) return { tool: name, prefix: m[1]!.trim() };
      }
    }
    return { tool: name, command };
  }
  if (name === 'WebFetch') {
    try {
      return { tool: name, domain: new URL(String(input.url ?? '')).hostname.toLowerCase() };
    } catch {
      return { tool: name, command: String(input.url ?? '') };
    }
  }
  const p = toolPath(name, input, cwd);
  if (p) return { tool: name, path: await realTarget(p) };
  return { tool: name };
}

/** What an "Immer erlauben" with this rule allows from now on, in words for the permission card. */
export function describeRule(rule: AlwaysRule): string {
  const q = (s: string) => `„${truncate(s.replace(/\s*\r?\n\s*/g, ' ⏎ '), 120)}“`;
  if (rule.command !== undefined) return SHELL_TOOLS.has(rule.tool) ? `genau den Befehl ${q(rule.command)}` : `genau die Adresse ${q(rule.command)}`;
  if (rule.prefix) return `${q(rule.prefix)} mit beliebigen weiteren Argumenten (ohne Verkettung, Umleitung)`;
  if (rule.path !== undefined) return `${rule.tool} auf genau ${q(rule.path)}`;
  if (rule.domain !== undefined) return `jeden Abruf von ${rule.domain}`;
  return `jeden Aufruf von ${rule.tool}`;
}

export async function ruleMatches(rule: AlwaysRule, name: string, input: Record<string, unknown>, cwd: string): Promise<boolean> {
  if (rule.tool !== name) return false;
  if (SHELL_TOOLS.has(name)) {
    const command = String(input.command ?? '').trim();
    if (rule.command !== undefined) return command === rule.command;
    if (rule.prefix) return !COMPOUND.test(command) && (command === rule.prefix || command.startsWith(rule.prefix + ' '));
    return false;
  }
  if (rule.domain !== undefined) {
    try {
      return new URL(String(input.url ?? '')).hostname.toLowerCase() === rule.domain;
    } catch {
      return false;
    }
  }
  if (rule.command !== undefined) return String(input.url ?? '') === rule.command;
  if (rule.path !== undefined) {
    const p = toolPath(name, input, cwd);
    return !!p && (await realTarget(p)) === rule.path;
  }
  return true;
}

/** The chat a rule belongs to: its vault path and the id in its file. A new chat under an old path has a new id. */
export interface ChatRef {
  path: string;
  id?: string;
}

/** The id of the chat file at `chatPath` (what its rules are bound to), or undefined. */
export async function chatIdOf(vaultRoot: string, chatPath: string): Promise<string | undefined> {
  try {
    const id = JSON.parse(await fs.readFile(path.join(vaultRoot, chatPath), 'utf8')).id;
    return typeof id === 'string' && id ? id : undefined;
  } catch {
    return undefined;
  }
}

type Stored = Record<string, { id: string; rules: AlwaysRule[] }>;

const below = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`);

export class AlwaysRules {
  private file: string;

  constructor(stateDir: string) {
    this.file = path.join(stateDir, 'permission-rules.json');
  }

  /** Entries without an id (written before rules were bound to a chat) are dropped: they could belong to any chat. */
  private async all(): Promise<Stored> {
    const raw = await readJson<Stored>(this.file, {});
    const out: Stored = Object.create(null);
    if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (v && typeof v.id === 'string' && Array.isArray(v.rules)) out[k] = v;
    return out;
  }

  private change(fn: (map: Stored) => void): Promise<void> {
    return withLock(this.file, async () => {
      const map = await this.all();
      fn(map);
      await writeJson(this.file, map);
    });
  }

  /** The rules of the chat at this path, whatever its id (for the user to look at and take back). */
  async list(chatPath: string): Promise<AlwaysRule[]> {
    return (await this.all())[chatPath]?.rules ?? [];
  }

  async matches(chat: ChatRef, name: string, input: Record<string, unknown>, cwd: string): Promise<boolean> {
    const entry = (await this.all())[chat.path];
    if (!entry || entry.id !== chat.id) return false;
    for (const r of entry.rules) if (await ruleMatches(r, name, input, cwd)) return true;
    return false;
  }

  /** Without a chat id nothing is kept: the rule could not be told from one of a later chat under the same path. */
  async add(chat: ChatRef, rule: AlwaysRule): Promise<void> {
    const id = chat.id;
    if (!id) return;
    await this.change((map) => {
      const list = map[chat.path]?.id === id ? map[chat.path]!.rules : [];
      if (!list.some((r) => JSON.stringify(r) === JSON.stringify(rule))) list.push(rule);
      map[chat.path] = { id, rules: list.slice(-200) };
    });
  }

  /** Takes back one rule (as `list` returned it) or, without `rule`, all rules of the chat. */
  async remove(chatPath: string, rule?: AlwaysRule): Promise<void> {
    await this.change((map) => {
      const rest = rule ? (map[chatPath]?.rules ?? []).filter((r) => JSON.stringify(r) !== JSON.stringify(rule)) : [];
      if (rest.length) map[chatPath]!.rules = rest;
      else delete map[chatPath];
    });
  }

  /** A chat (or a folder of chats) was moved: its rules go with it. */
  async moved(from: string, to: string): Promise<void> {
    await this.change((map) => {
      for (const k of Object.keys(map).filter((k) => below(k, from))) {
        map[to + k.slice(from.length)] = map[k]!;
        delete map[k];
      }
    });
  }

  /** A chat (or a folder of chats) was deleted: its rules end with it. */
  async deleted(p: string): Promise<void> {
    await this.change((map) => {
      for (const k of Object.keys(map)) if (below(k, p)) delete map[k];
    });
  }
}

/**
 * Routes to look at and take back "Immer erlauben" (to be mounted below `/api`):
 *   GET  /chats/rules?path=<chat>             → { rules: { rule, text }[] }, `text` in words for the user
 *   POST /chats/rules/remove { path, rule? }  → the same list afterwards; `rule` as listed, without it all are removed
 */
export function alwaysRoutes(rules: AlwaysRules): Router {
  const r = Router();
  const listed = async (p: string) => ({ rules: (await rules.list(p)).map((rule) => ({ rule, text: describeRule(rule) })) });
  r.get('/chats/rules', async (req, res) => {
    res.json(await listed(requireString(req.query.path, 'path')));
  });
  r.post('/chats/rules/remove', async (req, res) => {
    const p = requireString(req.body?.path, 'path');
    const rule = req.body?.rule;
    await rules.remove(p, rule && typeof rule === 'object' ? (rule as AlwaysRule) : undefined);
    res.json(await listed(p));
  });
  return r;
}
