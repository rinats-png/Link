// Side panels in the real app: Verbrauch (numbers, chart, ranges), Zeitpläne (form, live list, delete + undo),
// Skills (create, edit, delete). Opened like a user does: command palette, or "Später senden …" in a chat's menu.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, runCommand, scenario, tempDir, treeRow } from './harness.mjs';

const claudeDir = await tempDir('tessera-claude-skills-');
await fs.mkdir(path.join(claudeDir, 'pdf-tool'), { recursive: true });
await fs.writeFile(path.join(claudeDir, 'pdf-tool', 'SKILL.md'), '---\nname: pdf-tool\ndescription: Arbeitet mit PDFs\n---\nMach etwas mit PDFs.\n');

const chat = (messages) => ({ version: 1, id: 'x', provider: 'claude', permission: 'edits', createdAt: 0, updatedAt: 0, messages });

await scenario('panels', { env: { TESSERA_CLAUDE_SKILLS: claudeDir }, seed: { 'Ziel.chat': chat([]) } }, async ({ app, browser, step }) => {
  const api = async (method, url, body) => (await app.api(method, url, body)).json;
  await fs.mkdir(path.join(app.vault, 'Verbrauch'), { recursive: true });

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.goto(app.baseUrl);
  await page.locator('.app').waitFor();

  const COMMANDS = { usage: 'Verbrauch zeigen', schedules: 'Zeitpläne zeigen', skills: 'Skills verwalten' };
  const open = async (kind, target) => {
    if (kind === 'schedules' && target) {
      // The chat's own menu pre-selects the chat in the form.
      await treeRow(page, target).click({ button: 'right' });
      await page.getByRole('menuitem', { name: /Später senden/ }).click();
    } else await runCommand(page, COMMANDS[kind]);
    await page.waitForSelector('[data-panel-host]');
  };

  step('Panel öffnet über die Befehlspalette und schließt mit Esc');
  await open('usage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });

  step('Verbrauch: Zahlen, Diagramm, Zeitraum, Listen');
  // ── Verbrauch ──
  const before = await api('GET', '/api/usage?days=30');
  assert.equal(before.total.turns, 0, 'fresh vault has no turns');
  await open('usage');
  await page.waitForSelector('[data-testid=usage-empty]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });
  const now = Date.now();
  const turn = (i, ago, usage) => ({ id: `a${i}`, role: 'assistant', text: 'ok', status: 'done', startedAt: now - ago - 1000, endedAt: now - ago, usage });
  const day = 86_400_000;
  await app.put(
    'Verbrauch/Zahlen.chat',
    chat([
      turn(1, 0, { inputTokens: 1200, outputTokens: 800, costUsd: 0.05, model: 'sonnet' }),
      turn(2, 2 * day, { inputTokens: 3000, outputTokens: 1000, costUsd: 0.11, model: 'opus' }),
      turn(3, 10 * day, { inputTokens: 500, outputTokens: 100, model: 'ohne-kosten' }),
    ]),
  );
  await open('usage');
  await page.waitForSelector('.stats');
  const stats = async () => (await page.locator('.stat-value').allTextContents()).map((s) => s.trim());
  await eventually(async () => (await page.locator('.chart g[data-day]').count()) === 30, 5000, '30 Tage im Diagramm');
  const s30 = await stats();
  assert.match(s30[0], /\d,\d\d \$/, `Kosten deutsch formatiert: ${s30}`);
  assert.match(s30[1], /k$|^\d+$/, `Tokens: ${s30}`);
  assert.ok(Number(s30[2].replace(/\./g, '')) >= before.total.turns + 3, `Züge: ${s30}`);
  await page.getByRole('button', { name: '7 Tage' }).click();
  await eventually(async () => (await page.locator('.chart g[data-day]').count()) === 7, 5000, '7 Tage im Diagramm');
  const s7 = await stats();
  assert.ok(Number(s7[2].replace(/\./g, '')) <= Number(s30[2].replace(/\./g, '')) - 1, 'der 10 Tage alte Zug fällt aus 7 Tagen');
  await page.getByRole('button', { name: '90 Tage' }).click();
  await eventually(async () => (await page.locator('.chart g[data-day]').count()) === 90, 5000, '90 Tage im Diagramm');
  await page.getByRole('button', { name: '30 Tage' }).click();
  await eventually(async () => (await page.locator('.chart g[data-day]').count()) === 30);
  const box = await page.locator('.chart g[data-day]').last().locator('rect').last().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await eventually(async () => /\d,\d\d \$/.test(await page.locator('.chart-hover').innerText()), 3000, 'Hover-Zeile');
  assert.ok((await page.locator('.breakdown').count()) === 3, 'drei Listen');
  assert.match(await page.locator('.breakdown').nth(2).innerText(), /Zahlen/);
  assert.match(await page.locator('.panel-foot').innerText(), /manche melden keine/);

  // Chat in der Liste: Klick schließt das Panel.
  await page.locator('.breakdown').nth(2).getByText('Zahlen').click();
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });

  // Klick daneben schließt.
  await open('usage');
  await page.waitForSelector('.panel');
  await page.mouse.click(200, 400);
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });

  step('Zeitpläne: Formular, live, Löschen mit Rückgängig');
  // ── Zeitpläne ──
  await open('schedules', 'Ziel.chat');
  await page.waitForSelector('[data-testid=schedules-empty]');
  assert.equal(await page.locator('#sched-target').inputValue(), 'Ziel.chat');
  const submit = page.getByRole('button', { name: 'Einplanen' });
  assert.equal(await submit.isDisabled(), true, 'ohne Text nicht möglich');
  await page.locator('#sched-text').fill('Fasse den Stand zusammen');
  await page.getByRole('button', { name: 'Uhrzeit …' }).click();
  await page.getByLabel('Uhrzeit').fill('25:99');
  assert.equal(await submit.isDisabled(), true, 'ungültige Uhrzeit');
  await page.getByLabel('Uhrzeit').fill('18:30');
  assert.equal(await submit.isDisabled(), false);
  assert.match(await page.locator('.sched-preview').innerText(), /18:30/);
  await page.getByRole('button', { name: 'stündlich', exact: true }).click();
  assert.equal(await page.getByRole('group', { name: 'Wann' }).count(), 0, 'Wann entfällt beim Wiederholen');
  await page.getByRole('button', { name: 'aus', exact: true }).click();
  await page.getByRole('button', { name: 'in 3 Std.' }).click();
  await submit.click();
  await page.waitForSelector('[data-testid=schedule-row]');
  let list = await api('GET', '/api/schedules');
  assert.equal(list.length, 1);
  assert.equal(list[0].text, 'Fasse den Stand zusammen');
  assert.ok(Math.abs(list[0].at - (Date.now() + 3 * 3600_000)) < 60_000);
  assert.match(await page.locator('[data-testid=schedule-row]').innerText(), /Ziel[\s\S]*Fasse den Stand zusammen[\s\S]*in 3 Std\./);

  // Live: a schedule created elsewhere shows up without reload.
  await api('POST', '/api/schedules', { target: { kind: 'chat', path: 'Ziel.chat' }, text: 'Täglicher Bericht', every: { unit: 'days', n: 1 } });
  await eventually(async () => (await page.locator('[data-testid=schedule-row]').count()) === 2, 5000, 'Live-Zeile');
  assert.match(await page.locator('[data-testid=schedule-row]').filter({ hasText: 'Täglicher Bericht' }).innerText(), /täglich um \d\d:\d\d/);

  // Delete with undo.
  const row = page.locator('[data-testid=schedule-row]').filter({ hasText: 'Fasse den Stand zusammen' });
  await row.hover();
  await row.getByRole('button', { name: 'Zeitplan löschen' }).click();
  await eventually(async () => (await page.locator('[data-testid=schedule-row]').count()) === 1, 5000, 'Zeile weg');
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await eventually(async () => (await page.locator('[data-testid=schedule-row]').count()) === 2, 5000, 'Rückgängig');
  for (const s of await api('GET', '/api/schedules')) await api('DELETE', `/api/schedules?id=${s.id}`);
  await eventually(async () => (await page.locator('[data-testid=schedules-empty]').count()) === 1, 5000, 'leer');
  await page.keyboard.press('Escape');

  step('Skills: anlegen, ändern, löschen mit Rückgängig');
  // ── Skills ──
  await open('skills');
  await page.waitForSelector('[data-testid=skill-row]');
  const names = await page.locator('[data-testid=skill-row] .skill-name').allTextContents();
  for (const n of ['/review', '/erklaeren', '/modell-vergleich']) assert.ok(names.includes(n), `mitgelieferter Skill ${n}: ${names}`);
  {
    assert.equal(await page.locator('[data-testid=skill-row-claude]').count(), 1);
    await page.locator('[data-testid=skill-row-claude]').click();
    assert.equal(await page.locator('#skill-text').getAttribute('readonly'), '');
    assert.equal(await page.getByRole('button', { name: 'Speichern' }).count(), 0);
    await page.getByRole('button', { name: 'Alle Skills' }).click();
  }
  await page.getByRole('button', { name: 'Neuer Skill' }).click();
  await page.locator('#skill-name').fill('Mein Skill');
  assert.equal(await page.locator('#skill-name').inputValue(), 'mein-skill');
  await page.locator('#skill-desc').fill('Ein Test');
  await page.locator('#skill-text').fill('Antworte immer kurz.');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForSelector('[data-testid=skill-row]');
  let skills = await api('GET', '/api/skills');
  assert.deepEqual(skills.find((s) => s.name === 'mein-skill'), { name: 'mein-skill', description: 'Ein Test', instructions: 'Antworte immer kurz.' });
  await page.locator('[data-testid=skill-row]').filter({ hasText: 'mein-skill' }).click();
  assert.equal(await page.locator('#skill-name').getAttribute('readonly'), '');
  await page.locator('#skill-desc').fill('Geändert');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForSelector('[data-testid=skill-row]');
  skills = await api('GET', '/api/skills');
  assert.equal(skills.find((s) => s.name === 'mein-skill').description, 'Geändert');
  await page.locator('[data-testid=skill-row]').filter({ hasText: 'mein-skill' }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await eventually(async () => !(await api('GET', '/api/skills')).some((s) => s.name === 'mein-skill'), 5000, 'Skill gelöscht');
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await eventually(async () => (await api('GET', '/api/skills')).some((s) => s.name === 'mein-skill'), 5000, 'Skill zurück');
  await api('DELETE', '/api/skills?name=mein-skill');

  assert.deepEqual(errors, [], 'keine Seitenfehler');
});
