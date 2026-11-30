import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { type Express } from 'express';
import type { Skill } from '@shared/types';
import type { ServerContext } from '../context';
import { HttpError, requireString } from '../errors';
import { callerOf } from '../security';
import { writeFileAtomic } from '../vault/fsutil';
import { SEED_SKILLS } from './seed';

export const CLAUDE_PREFIX = 'claude:';
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_NAME = 40;
const MAX_INSTRUCTIONS = 100_000;
const MAX_FILE_BYTES = 256 * 1024;
const SEEDED_MARK = '.seeded';

/** Where Claude Code keeps the user's own skills (read-only for us). */
const claudeSkillsDir = (): string => process.env.TESSERA_CLAUDE_SKILLS || path.join(os.homedir(), '.claude', 'skills');

// ───────────── file format ─────────────

function unquote(v: string): string {
  const s = v.trim();
  if (s.startsWith('"')) {
    try {
      return String(JSON.parse(s));
    } catch {
      /* fall through */
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Reads the `---` head (name, description) and returns it with the text below. Tolerates folded/literal blocks. */
export function parseSkillFile(text: string): { head: Record<string, string>; body: string } {
  const src = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  if (lines[0]?.trim() !== '---') return { head: {}, body: src.trim() };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) return { head: {}, body: src.trim() };
  const head: Record<string, string> = {};
  for (let i = 1; i < end; i++) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    let value = m[2]!;
    if (/^[>|][+-]?$/.test(value.trim())) {
      const folded = value.trim().startsWith('>');
      const parts: string[] = [];
      while (i + 1 < end && (/^\s/.test(lines[i + 1]!) || lines[i + 1] === '')) parts.push(lines[++i]!.trim());
      value = parts.join(folded ? ' ' : '\n').trim();
    } else value = unquote(value);
    head[key] = value;
  }
  return { head, body: lines.slice(end + 1).join('\n').trim() };
}

const needsQuotes = (v: string): boolean => /^[\s"'>|&*!%@`#[\]{},-]|[:#]\s|:$|\s$/.test(v);

export function serializeSkill(s: Skill): string {
  const description = s.description.replace(/\s+/g, ' ').trim();
  return `---\nname: ${s.name}\ndescription: ${needsQuotes(description) ? JSON.stringify(description) : description}\n---\n${s.instructions.trim()}\n`;
}

// ───────────── store ─────────────

export function validateName(name: unknown): string {
  if (typeof name !== 'string' || !name) throw new HttpError(400, 'Der Name fehlt');
  if (name.startsWith(CLAUDE_PREFIX)) throw new HttpError(400, 'Skills aus Claude Code sind nur lesbar');
  if (name.length > MAX_NAME) throw new HttpError(400, `Der Name darf höchstens ${MAX_NAME} Zeichen haben`);
  if (!NAME_RE.test(name)) throw new HttpError(400, 'Der Name darf nur Kleinbuchstaben, Ziffern und Bindestriche enthalten (z. B. code-review)');
  return name;
}

async function readOwn(dir: string): Promise<Skill[]> {
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith('.md')).sort();
  const out: Skill[] = [];
  for (const file of names) {
    const name = file.slice(0, -3);
    if (!NAME_RE.test(name)) continue;
    try {
      const { head, body } = parseSkillFile(await fs.readFile(path.join(dir, file), 'utf8'));
      out.push({ name, description: head.description ?? '', instructions: body });
    } catch {
      /* skip unreadable */
    }
  }
  return out;
}

async function readClaudeSkills(dir: string): Promise<Skill[]> {
  const out: Skill[] = [];
  try {
    for (const d of (await fs.readdir(dir)).sort()) {
      try {
        const file = path.join(dir, d, 'SKILL.md');
        const st = await fs.stat(file);
        if (!st.isFile() || st.size > MAX_FILE_BYTES) continue;
        const text = await fs.readFile(file, 'utf8');
        const { head } = parseSkillFile(text);
        out.push({ name: CLAUDE_PREFIX + (head.name || d), description: head.description ?? '', instructions: text });
      } catch {
        /* not a skill folder */
      }
    }
  } catch {
    /* no ~/.claude/skills */
  }
  return out;
}

async function seed(dir: string): Promise<void> {
  const present = (await fs.readdir(dir).catch(() => [] as string[])).some((n) => n.endsWith('.md') || n === SEEDED_MARK);
  if (present) return;
  for (const s of SEED_SKILLS) await writeFileAtomic(path.join(dir, `${s.name}.md`), serializeSkill(s));
  await writeFileAtomic(path.join(dir, SEEDED_MARK), '');
}

export function registerSkills(app: Express, ctx: ServerContext): void {
  const dir = path.join(ctx.config.appDir, 'skills');
  const ready = seed(dir).catch((err) => console.error('[skills] seeding failed:', err));
  const file = (name: string) => path.join(dir, `${name}.md`);

  const r = express.Router();

  r.get('/skills', async (req, res) => {
    await ready;
    // The user's own Claude Code skills (~/.claude/skills) lie outside the vault: a paired device does not get them.
    const claude = callerOf(req)?.kind === 'device' ? [] : await readClaudeSkills(claudeSkillsDir());
    res.json([...(await readOwn(dir)), ...claude]);
  });

  r.put('/skills', async (req, res) => {
    await ready;
    const b = req.body ?? {};
    const name = validateName(b.name);
    const description = typeof b.description === 'string' ? b.description.replace(/\s+/g, ' ').trim() : '';
    const instructions = requireString(b.instructions, 'instructions').trim();
    if (description.length > 500) throw new HttpError(400, 'Die Beschreibung ist zu lang (höchstens 500 Zeichen)');
    if (!instructions) throw new HttpError(400, 'Die Anweisungen fehlen');
    if (instructions.length > MAX_INSTRUCTIONS) throw new HttpError(400, 'Die Anweisungen sind zu lang');
    const skill: Skill = { name, description, instructions };
    await writeFileAtomic(file(name), serializeSkill(skill));
    res.json(skill);
  });

  r.delete('/skills', async (req, res) => {
    await ready;
    const name = validateName(requireString(req.query.name, 'name'));
    try {
      await fs.unlink(file(name));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(404, 'Skill nicht gefunden');
      throw err;
    }
    res.json({});
  });

  app.use('/api', r);
}
