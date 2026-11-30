import type { AgentAnswer, AgentRequest, PermissionMode } from '@shared/types';
import { truncate } from './labels';

/** Commands that only read. Anything else is not on the positive list. */
const READ_COMMANDS = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'git']);
const GIT_READ = new Set(['status', 'log', 'diff', 'show']);
/** find actions that delete, run programs or write files. */
const FIND_WRITES = /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/;

/**
 * True for a shell command from the small positive list of clearly reading commands
 * (ls, cat, head, tail, wc, grep, rg, find without -delete/-exec, git status|log|diff|show).
 * No redirections, `;`, `&&`, `||`, `&`, backticks, `$(…)` or line breaks; a pipe is fine only
 * when every part is itself on the list.
 */
export function isReadOnlyCommand(command: string): boolean {
  const cmd = command.trim();
  if (!cmd || /[;&<>`\n\r]|\$\(|\|\|/.test(cmd)) return false;
  return cmd.split('|').every((part) => readOnlyPart(part.trim()));
}

function readOnlyPart(part: string): boolean {
  const words = part.split(/\s+/).filter(Boolean);
  const [head, ...args] = words;
  if (!head || !READ_COMMANDS.has(head)) return false;
  if (head === 'find') return !args.some((a) => FIND_WRITES.test(a));
  // rg --pre runs a program for every file.
  if (head === 'rg') return !args.some((a) => a === '--pre' || a.startsWith('--pre='));
  if (head === 'git') {
    if (!GIT_READ.has(args[0] ?? '')) return false;
    // --output writes a file, --ext-diff/--textconv run configured programs.
    return !args.some((a) => /^--(output|ext-diff|textconv)\b/.test(a) || a === '-o');
  }
  return true;
}

/** What the runtime does with a shell command in a permission mode: run it, ask first, or refuse. */
export function commandDecision(permission: PermissionMode, command: string): 'allow' | 'ask' | 'deny' {
  if (permission === 'full') return 'allow';
  if (isReadOnlyCommand(command)) return 'allow';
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
