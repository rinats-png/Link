import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Skill } from '@shared/types';
import { createTessera, type Tessera } from '../server/index';
import { parseSkillFile, serializeSkill } from '../server/skills';
import { tmpDir, write } from './helpers';

describe('skills', () => {
  let t: Tessera;
  let base: string;
  let root: string;
  let claudeDir: string;
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(base + url, {
      method,
      headers: { cookie: t.ctx.auth.windowCookie(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };

  beforeEach(async () => {
    root = await tmpDir();
    claudeDir = await tmpDir('tessera-claude-');
    process.env.TESSERA_CLAUDE_SKILLS = claudeDir;
    t = await createTessera({ root, port: 0, watch: false });
    base = `http://127.0.0.1:${await t.listen()}`;
  });
  afterEach(async () => {
    delete process.env.TESSERA_CLAUDE_SKILLS;
    await t.close();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(claudeDir, { recursive: true, force: true });
  });

  it('ships three skills on first start, in German, as files with a head', async () => {
    const list = (await call('GET', '/api/skills')).body as Skill[];
    expect(list.map((s) => s.name)).toEqual(['erklaeren', 'modell-vergleich', 'review']);
    for (const s of list) {
      expect(s.description.length).toBeGreaterThan(10);
      expect(s.instructions.length).toBeGreaterThan(80);
    }
    const file = await fs.readFile(path.join(t.ctx.config.appDir, 'skills', 'review.md'), 'utf8');
    expect(file.startsWith('---\nname: review\ndescription: ')).toBe(true);
  });

  it('does not bring the shipped skills back once the user removed them', async () => {
    for (const n of ['erklaeren', 'modell-vergleich', 'review']) await call('DELETE', `/api/skills?name=${n}`);
    expect((await call('GET', '/api/skills')).body).toEqual([]);
    await t.close();
    t = await createTessera({ root, port: 0, watch: false });
    base = `http://127.0.0.1:${await t.listen()}`;
    expect((await call('GET', '/api/skills')).body).toEqual([]);
  });

  it('creates, changes and deletes a skill', async () => {
    const made = await call('PUT', '/api/skills', { name: 'release-notes', description: 'Notizen: kurz', instructions: 'Schreibe Release-Notizen.\n\n- Punkt' });
    expect(made.status).toBe(200);
    expect(made.body).toEqual({ name: 'release-notes', description: 'Notizen: kurz', instructions: 'Schreibe Release-Notizen.\n\n- Punkt' });
    await call('PUT', '/api/skills', { name: 'release-notes', description: 'Neu', instructions: 'Anders.' });
    const list = (await call('GET', '/api/skills')).body as Skill[];
    expect(list.filter((s) => s.name === 'release-notes')).toEqual([{ name: 'release-notes', description: 'Neu', instructions: 'Anders.' }]);
    expect((await call('DELETE', '/api/skills?name=release-notes')).status).toBe(200);
    expect((await call('DELETE', '/api/skills?name=release-notes')).status).toBe(404);
  });

  it('rejects invalid names and empty instructions', async () => {
    const ok = { description: 'd', instructions: 'x' };
    for (const name of ['Review', 'mit leerzeichen', 'unter_strich', '-vorn', 'hinten-', 'doppel--strich', '../x', 'a/b', '', 'x'.repeat(41)])
      expect((await call('PUT', '/api/skills', { ...ok, name })).status, name).toBe(400);
    expect((await call('PUT', '/api/skills', { ...ok, name: 'x'.repeat(40) })).status).toBe(200);
    expect((await call('PUT', '/api/skills', { name: 'leer', description: '', instructions: '  ' })).status).toBe(400);
    expect((await call('PUT', '/api/skills', { name: 'leer', description: '' })).status).toBe(400);
  });

  it('lists the skills of Claude Code read-only, with prefix, and protects them', async () => {
    await write(claudeDir, 'pdf-tool/SKILL.md', '---\nname: pdf-tool\ndescription: Arbeitet mit PDFs\n---\n# PDF\nMach etwas.\n');
    await write(claudeDir, 'ohne-kopf/SKILL.md', 'Nur Text');
    await write(claudeDir, 'kaputt/README.md', 'kein Skill');
    const list = (await call('GET', '/api/skills')).body as Skill[];
    const mine = list.filter((s) => s.name.startsWith('claude:'));
    expect(mine.map((s) => s.name)).toEqual(['claude:ohne-kopf', 'claude:pdf-tool']);
    expect(mine[1]).toMatchObject({ description: 'Arbeitet mit PDFs' });
    expect(mine[1]!.instructions).toContain('Mach etwas.');
    expect(list.findIndex((s) => s.name.startsWith('claude:'))).toBeGreaterThan(list.findIndex((s) => s.name === 'review'));

    expect((await call('PUT', '/api/skills', { name: 'claude:pdf-tool', description: 'x', instructions: 'x' })).status).toBe(400);
    expect((await call('DELETE', '/api/skills?name=claude:pdf-tool')).status).toBe(400);
    await expect(fs.stat(path.join(claudeDir, 'pdf-tool', 'SKILL.md'))).resolves.toBeTruthy();
    expect(await fs.readdir(claudeDir)).toContain('pdf-tool');
  });

  it('a missing Claude skills folder is no error', async () => {
    process.env.TESSERA_CLAUDE_SKILLS = path.join(claudeDir, 'gibt-es-nicht');
    expect((await call('GET', '/api/skills')).status).toBe(200);
  });
});

describe('skill file format', () => {
  it('parses name and description from the head', () => {
    expect(parseSkillFile('---\nname: a\ndescription: Eine Beschreibung\n---\nText\nmehr')).toEqual({
      head: { name: 'a', description: 'Eine Beschreibung' },
      body: 'Text\nmehr',
    });
  });
  it('handles quotes, folded blocks, CRLF and a missing head', () => {
    expect(parseSkillFile('---\r\ndescription: "Mit: Doppelpunkt"\r\n---\r\nx').head.description).toBe('Mit: Doppelpunkt');
    expect(parseSkillFile("---\ndescription: 'it''s'\n---\nx").head.description).toBe("it's");
    expect(parseSkillFile('---\ndescription: >\n  eins\n  zwei\nname: n\n---\nx').head).toEqual({ description: 'eins zwei', name: 'n' });
    expect(parseSkillFile('Nur Text')).toEqual({ head: {}, body: 'Nur Text' });
    expect(parseSkillFile('---\nname: offen\nkein Ende')).toEqual({ head: {}, body: '---\nname: offen\nkein Ende' });
  });
  it('round-trips awkward descriptions', () => {
    for (const description of ['Normal', 'Mit: Doppelpunkt', '- Strich vorn', '"Zitat"', 'a # b', '']) {
      const s: Skill = { name: 'x', description, instructions: 'Zeile 1\n\nZeile 3' };
      const back = parseSkillFile(serializeSkill(s));
      expect(back.head.description, description).toBe(description);
      expect(back.body).toBe(s.instructions);
    }
  });
});
