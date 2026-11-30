import fs from 'node:fs';
import path from 'node:path';
import type { StepKind } from '@shared/types';

/** Steps keep at most this much output. */
export const OUTPUT_LIMIT = 4096;
const DETAIL_LIMIT = 600;

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

export const clipOutput = (s: string) => truncate(s, OUTPUT_LIMIT);
export const clipDetail = (s: string) => truncate(s, DETAIL_LIMIT);

const base = (p: unknown) => (typeof p === 'string' && p ? path.basename(p) : 'eine Datei');
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const short = (s: string, n = 48) => truncate(s.replace(/\s+/g, ' ').trim(), n);

/** First words of a shell command, without `cd …&&` prefixes and env assignments. */
export function commandHead(cmd: string): string {
  let c = cmd.trim();
  const wrapped = /^(?:bash|sh|zsh)\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(c);
  if (wrapped) c = wrapped[2];
  const parts = c.split(/\s*(?:&&|;|\|\|)\s*/).filter(Boolean);
  const main = parts.find((p) => !/^cd\s/.test(p)) ?? parts[0] ?? c;
  return short(main.replace(/^(\w+=\S+\s+)+/, ''), 40);
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return short(u, 40);
  }
};

export interface StepLabel {
  kind: StepKind;
  label: string;
  detail?: string;
}

/**
 * German label for a tool call, derived from the tool and its input — never from the model's prose.
 * Tool names are Claude Code's; other providers map their own items onto the same names.
 */
export function labelForTool(name: string, input: Record<string, unknown> = {}, cwd?: string): StepLabel {
  const file = str(input.file_path) || str(input.path) || str(input.notebook_path);
  switch (name) {
    case 'Read':
    case 'NotebookRead':
      return { kind: 'read', label: `liest ${base(file)}`, detail: file || undefined };
    case 'Write': {
      const abs = file && cwd ? path.resolve(cwd, file) : file;
      const existed = abs ? fs.existsSync(abs) : false;
      return existed
        ? { kind: 'edit', label: `ändert ${base(file)}`, detail: file }
        : { kind: 'create', label: `legt ${base(file)} an`, detail: file || undefined };
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { kind: 'edit', label: `ändert ${base(file)}`, detail: file || undefined };
    case 'Bash':
    case 'PowerShell': {
      const cmd = str(input.command);
      return { kind: 'run', label: `führt ${commandHead(cmd) || 'einen Befehl'} aus`, detail: clipDetail(cmd) || undefined };
    }
    case 'Grep': {
      const pat = str(input.pattern);
      return { kind: 'search', label: `sucht nach \`${short(pat, 32)}\``, detail: clipDetail([pat, str(input.path)].filter(Boolean).join(' in ')) };
    }
    case 'Glob': {
      const pat = str(input.pattern);
      return { kind: 'search', label: `sucht Dateien \`${short(pat, 32)}\``, detail: clipDetail(pat) };
    }
    case 'LS':
      return { kind: 'read', label: `sieht ${base(file)} durch`, detail: file || undefined };
    case 'WebFetch': {
      const u = str(input.url);
      return { kind: 'web', label: `öffnet ${host(u)}`, detail: clipDetail(u) };
    }
    case 'WebSearch': {
      const q = str(input.query);
      return { kind: 'web', label: `sucht im Netz nach \`${short(q, 32)}\``, detail: clipDetail(q) };
    }
    case 'Task':
    case 'Agent': {
      const d = str(input.description) || str(input.subagent_type) || 'Teilaufgabe';
      return { kind: 'task', label: `Helfer: ${short(d, 60)}`, detail: clipDetail(str(input.prompt)) || undefined };
    }
    case 'TodoWrite':
      return { kind: 'think', label: 'plant die nächsten Schritte' };
    case 'AskUserQuestion':
      return { kind: 'other', label: 'stellt eine Frage' };
    case 'ExitPlanMode':
      return { kind: 'think', label: 'legt einen Plan vor' };
    default: {
      const m = /^mcp__(.+?)__(.+)$/.exec(name);
      if (m) return { kind: 'other', label: `nutzt ${m[2]} (${m[1]})`, detail: clipDetail(JSON.stringify(input)) };
      return { kind: 'other', label: `nutzt ${name}`, detail: clipDetail(JSON.stringify(input)) };
    }
  }
}

export const THINK_LABEL = 'denkt nach';
