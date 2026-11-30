import path from 'node:path';
import { readJson, withLock, writeJson } from '../vault/fsutil';
import { truncate } from './labels';
import { realTarget, SHELL_TOOLS, toolPath } from './permissions';

type PermissionUpdate = import('@anthropic-ai/claude-agent-sdk').PermissionUpdate;

/**
 * "Immer erlauben", kept by Tessera itself (per chat, in `<appDir>/permission-rules.json`) instead of the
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

export class AlwaysRules {
  private file: string;

  constructor(stateDir: string) {
    this.file = path.join(stateDir, 'permission-rules.json');
  }

  private async all(): Promise<Record<string, AlwaysRule[]>> {
    const raw = await readJson<Record<string, AlwaysRule[]>>(this.file, {});
    const out: Record<string, AlwaysRule[]> = Object.create(null);
    if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (Array.isArray(v)) out[k] = v;
    return out;
  }

  async matches(chatPath: string, name: string, input: Record<string, unknown>, cwd: string): Promise<boolean> {
    for (const r of (await this.all())[chatPath] ?? []) if (await ruleMatches(r, name, input, cwd)) return true;
    return false;
  }

  async add(chatPath: string, rule: AlwaysRule): Promise<void> {
    await withLock(this.file, async () => {
      const map = await this.all();
      const list = map[chatPath] ?? [];
      if (!list.some((r) => JSON.stringify(r) === JSON.stringify(rule))) list.push(rule);
      map[chatPath] = list.slice(-200);
      await writeJson(this.file, map);
    });
  }
}
