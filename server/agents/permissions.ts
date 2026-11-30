import type { AgentAnswer, AgentRequest, PermissionMode } from '@shared/types';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isSecretPath } from '../secrets';
import { truncate } from './labels';

/** Commands that only read. Anything else is not on the positive list. */
const READ_COMMANDS = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'git']);
const GIT_READ = new Set(['status', 'log', 'diff', 'show']);
/** find actions that delete, run programs or write files. */
const FIND_WRITES = /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/;
/** rg options that start programs (a preprocessor per file, a program that prints the host name). */
const RG_PROGRAMS = /^--(pre|hostname-bin)(=|$)/;

/** Where a command runs: paths outside `roots` (working folder + extra folders) are not "clearly reading". */
export interface PathContext {
  cwd: string;
  roots: string[];
}

export type CommandClass = 'read' | 'sensitive' | 'other';

/**
 * Sorts a shell command into
 *  - `read`: on the small positive list of clearly reading commands (ls, cat, head, tail, wc, grep, rg,
 *    find without -delete/-exec, git status|log|diff|show), touching only the working folders and no secrets;
 *  - `sensitive`: on that list, but an argument reaches outside (`~`, `$HOME`, an absolute path outside the roots,
 *    a `..` escape) or names a secret (`.env`, keys, `git show HEAD:.env`);
 *  - `other`: everything else.
 * No redirections, `;`, `&&`, `||`, `&`, backticks, `$(…)` or line breaks; a pipe is fine only when every part
 * is itself on the list.
 */
export function classifyCommand(command: string, ctx?: PathContext): CommandClass {
  const cmd = command.trim();
  if (!cmd || /[;&<>`\n\r]|\$\(|\|\|/.test(cmd)) return 'other';
  let sensitive = false;
  for (const part of cmd.split('|')) {
    const c = classifyPart(part.trim(), ctx);
    if (c === 'other') return 'other';
    if (c === 'sensitive') sensitive = true;
  }
  return sensitive ? 'sensitive' : 'read';
}

export function isReadOnlyCommand(command: string, ctx?: PathContext): boolean {
  return classifyCommand(command, ctx) === 'read';
}

function classifyPart(part: string, ctx?: PathContext): CommandClass {
  const words = part.split(/\s+/).filter(Boolean);
  const [head, ...args] = words;
  if (!head || !READ_COMMANDS.has(head)) return 'other';
  if (head === 'find' && args.some((a) => FIND_WRITES.test(a))) return 'other';
  if (head === 'rg' && args.some((a) => RG_PROGRAMS.test(a))) return 'other';
  if (head === 'git') {
    if (!GIT_READ.has(args[0] ?? '')) return 'other';
    // --output writes a file, --ext-diff/--textconv run configured programs.
    if (args.some((a) => /^--(output|ext-diff|textconv)\b/.test(a) || a === '-o')) return 'other';
  }
  return args.some((a) => sensitiveArg(a, head === 'git', ctx)) ? 'sensitive' : 'read';
}

const unquote = (s: string) => s.replace(/^(['"])(.*)\1$/, '$2').replace(/^['"]|['"]$/g, '');

/** True when one argument looks like a path outside the working folders or like a secret. */
function sensitiveArg(raw: string, git: boolean, ctx?: PathContext): boolean {
  const arg = unquote(raw);
  if (arg.includes('$')) return true; // $HOME, ${HOME}, any expansion we cannot see through
  const candidates = [arg];
  const eq = arg.indexOf('=');
  if (arg.startsWith('-') && eq > 0) candidates.push(arg.slice(eq + 1));
  // git show <rev>:<path>, git diff <rev>:<path>
  if (git && !arg.startsWith('-') && arg.includes(':')) candidates.push(arg.slice(arg.indexOf(':') + 1));
  return candidates.some((c) => c !== '' && !c.startsWith('-') && sensitivePath(c, ctx));
}

function sensitivePath(p: string, ctx?: PathContext): boolean {
  if (p.startsWith('~')) return true;
  if (isSecretPath(p)) return true;
  const isAbs = p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p);
  if (!isAbs && !p.split(/[\\/]/).includes('..')) return false;
  if (!ctx) return true;
  const abs = path.resolve(ctx.cwd, p);
  return !ctx.roots.some((r) => isInsideDir(r, abs));
}

export const isInsideDir = (dir: string, p: string) => {
  const rel = path.relative(dir, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * What the runtime does with a shell command in a permission mode: run it, ask first, or refuse.
 * Clearly reading commands run in every mode; reading ones that reach outside or touch secrets ask (also in
 * `readonly`, so the user can decide); everything else asks, or is refused in `readonly`.
 */
export function commandDecision(permission: PermissionMode, command: string, ctx?: PathContext): 'allow' | 'ask' | 'deny' {
  if (permission === 'full') return 'allow';
  const c = classifyCommand(command, ctx);
  if (c === 'read') return 'allow';
  if (c === 'sensitive') return 'ask';
  return permission === 'readonly' ? 'deny' : 'ask';
}

/** Folders whose files steer tools or Tessera itself; in `edits` writing there always asks (any depth, any case). */
const PROTECTED_DIRS = ['.git', '.claude', '.tessera', '.vscode', '.husky'];

/** True when a path relative to a working folder lies in a folder that configures tools (`.git/`, `.github/workflows/` …). */
export function isProtectedPath(rel: string): boolean {
  const parts = rel.split(/[\\/]+/).filter(Boolean).map((p) => p.toLowerCase());
  const dirs = parts.slice(0, -1);
  if (dirs.some((d) => PROTECTED_DIRS.includes(d))) return true;
  // The folder itself (a tool may "write" a directory) and `.git` files of worktrees/submodules.
  if (parts.length && PROTECTED_DIRS.includes(parts[parts.length - 1]!)) return true;
  return dirs.some((d, i) => d === '.github' && dirs[i + 1] === 'workflows');
}

/** realpath of `p`, also for files that do not exist yet (realpath of the deepest existing folder + the rest). */
export async function realTarget(p: string): Promise<string> {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let probe = abs;
  for (;;) {
    try {
      return path.join(await fs.realpath(probe), ...rest.reverse());
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return abs;
      rest.push(path.basename(probe));
      probe = parent;
    }
  }
}

export const READ_TOOLS = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'TodoWrite', 'Task', 'Agent',
  'ToolSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'ExitPlanMode', 'EnterPlanMode',
]);
/** Read tools that take a path. */
const PATH_READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const WEB_TOOLS = new Set(['WebFetch', 'WebSearch']);
export const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
export const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

export interface ToolContext extends PathContext {
  /** Vault root: its `.tessera/` (Tessera's settings, rights, worktree records) is never written in a mode below `full`. */
  vaultRoot?: string;
}

/** The path a file tool works on (absolute, unresolved), or undefined when it has none. */
export function toolPath(name: string, input: Record<string, unknown>, cwd: string): string | undefined {
  const raw = input.file_path ?? input.notebook_path ?? input.path;
  if (typeof raw === 'string' && raw) return path.resolve(cwd, raw);
  return PATH_READ_TOOLS.has(name) ? cwd : undefined;
}

/**
 * Decision for one tool call of an agent (Claude), before any rule the user added with "Immer erlauben".
 *  - reads inside the working folders pass, secrets and anything outside ask (also in `readonly`);
 *  - WebFetch/WebSearch ask in `readonly`/`ask`;
 *  - edits: `readonly` denies, `ask` asks, `edits` passes inside the working folders except protected folders
 *    (`.git/`, `.claude/`, `.tessera/`, `.vscode/`, `.husky/`, `.github/workflows/`), which ask;
 *  - the vault's own `.tessera/` is refused in every mode below `full`;
 *  - shell commands: commandDecision; everything else asks (`readonly`: denied).
 */
export async function toolDecision(permission: PermissionMode, name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<'allow' | 'ask' | 'deny'> {
  if (permission === 'full') return 'allow';
  if (SHELL_TOOLS.has(name)) return commandDecision(permission, String(input.command ?? ''), ctx);
  if (WEB_TOOLS.has(name)) return permission === 'edits' ? 'allow' : 'ask';
  const target = toolPath(name, input, ctx.cwd);
  const real = target ? await realTarget(target) : undefined;
  const roots = await Promise.all(ctx.roots.map((r) => realTarget(r)));
  const root = real ? roots.find((r) => isInsideDir(r, real)) : undefined;
  const rel = real && root ? path.relative(root, real) : undefined;
  if (READ_TOOLS.has(name)) {
    if (!real) return 'allow';
    return root && !isSecretPath(rel!) ? 'allow' : 'ask';
  }
  if (EDIT_TOOLS.has(name)) {
    if (real && ctx.vaultRoot && isInsideDir(path.join(await realTarget(ctx.vaultRoot), '.tessera'), real)) return 'deny';
    if (permission === 'readonly') return 'deny';
    if (permission === 'ask' || !real || !root) return 'ask';
    return isProtectedPath(rel!) ? 'ask' : 'allow';
  }
  return permission === 'readonly' ? 'deny' : 'ask';
}

/** Step labels that record what the user decided on a request ("Erlaubt: npm test", "Beantwortet: … → …"). */
export function decisionLabel(request: AgentRequest, answer: AgentAnswer): { label: string; detail?: string; ok: boolean }[] {
  if (request.kind === 'question' && answer.kind === 'question') {
    return request.questions.map((q, i) => {
      const a = (answer.answers[i] ?? []).join(', ').trim();
      return { label: `Beantwortet: ${truncate(q.question.trim(), 60)} → ${a ? truncate(a, 80) : '(keine Antwort)'}`, ok: !!a };
    });
  }
  if (request.kind !== 'permission' || answer.kind !== 'permission') return [];
  const shell = request.tool === 'Bash' || request.tool === 'PowerShell';
  const what = shell && request.detail ? truncate(request.detail.split('\n')[0].trim(), 80) : request.summary.replace(/^Befehl ausführen:\s*/, '').replace(': ', ' ');
  const word = answer.decision === 'always' ? 'Immer erlaubt' : answer.decision === 'deny' ? 'Abgelehnt' : 'Erlaubt';
  const note = answer.note?.trim();
  return [{ label: `${word}: ${what}`, ...(note ? { detail: note } : {}), ok: answer.decision !== 'deny' }];
}
