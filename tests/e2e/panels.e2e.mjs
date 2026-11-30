// Side panels: Verbrauch (numbers, chart, ranges), Zeitpläne (form, live list, delete + undo), Skills (create, edit, delete).
// The panels are opened through window.__tesseraPanels. If the app does not mount <PanelHost /> yet, the script mounts it
// itself (needs the Vite dev server: E2E_BASE_URL=http://127.0.0.1:5173 E2E_VAULT=<vault>).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, eventually, startApp } from './harness.mjs';

const claudeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-claude-skills-'));
await fs.mkdir(path.join(claudeDir, 'pdf-tool'), { recursive: true });
await fs.writeFile(path.join(claudeDir, 'pdf-tool', 'SKILL.md'), '---\nname: pdf-tool\ndescription: Arbeitet mit PDFs\n---\nMach etwas mit PDFs.\n');
process.env.TESSERA_CLAUDE_SKILLS = claudeDir;

const app = await startApp();
const remote = !!process.env.E2E_BASE_URL;
const browser = await chromium.launch();
const api = async (method, url, body) => {
  const res = await fetch(app.baseUrl + url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return res.json();
};
const chat = (messages) => JSON.stringify({ version: 1, id: 'x', provider: 'claude', permission: 'edits', createdAt: 0, updatedAt: 0, messages });

try {
  await fs.mkdir(path.join(app.vault, 'Verbrauch'), { recursive: true });
  await fs.writeFile(path.join(app.vault, 'Ziel.chat'), chat([]));

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.goto(app.baseUrl);
  // The rest of the app can be unavailable while others work on it: fall back to the stand-alone panel page (Vite dev only).
  if (!(await page.waitForSelector('.app', { timeout: 8000 }).catch(() => null)) && remote) await page.goto(`${app.baseUrl}/src/panels/dev.html`);

  const hook = (fn, arg) => page.evaluate(fn, arg);
  const open = (kind, target) => hook(({ kind, target }) => window.__tesseraPanels.openPanel(kind, target ? { target } : {}), { kind, target });

  // Mount the host ourselves when the app has not wired it up yet.
  if (!(await hook(() => !!window.__tesseraPanels))) await page.evaluate(() => import('/src/panels/dev-mount.ts').then((m) => m.mountPanelHost()));
  await eventually(() => hook(() => !!window.__tesseraPanels), 5000, 'panel hook');
  await open('usage');
  if (!(await page.waitForSelector('[data-panel-host]', { timeout: 1500 }).catch(() => null))) {
    await page.evaluate(() => import('/src/panels/dev-mount.ts').then((m) => m.mountPanelHost()));
    await page.waitForSelector('[data-panel-host]', { timeout: 3000 });
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });

  // ── Verbrauch ──
  await fs.rm(path.join(app.vault, 'Verbrauch', 'Zahlen.chat'), { force: true }); // reruns against a long-lived vault
  const before = await api('GET', '/api/usage?days=30');
  await open('usage');
  if (before.total.turns === 0) {
    await page.waitForSelector('[data-testid=usage-empty]');
    console.log('ok  Verbrauch: leerer Zustand');
    await page.keyboard.press('Escape');
  }
  const now = Date.now();
  const turn = (i, ago, usage) => ({ id: `a${i}`, role: 'assistant', text: 'ok', status: 'done', startedAt: now - ago - 1000, endedAt: now - ago, usage });
  const day = 86_400_000;
  await fs.writeFile(
    path.join(app.vault, 'Verbrauch', 'Zahlen.chat'),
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
  console.log('ok  Verbrauch: Zahlen, Diagramm, Zeitraum, Listen');

  // Chat in der Liste: Klick schließt das Panel.
  await page.locator('.breakdown').nth(2).getByText('Zahlen').click();
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });

  // Klick daneben schließt.
  await open('usage');
  await page.waitForSelector('.panel');
  await page.mouse.click(200, 400);
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });
  console.log('ok  Esc und Klick daneben schließen');

  // ── Zeitpläne ──
  for (const s of await api('GET', '/api/schedules')) await api('DELETE', `/api/schedules?id=${s.id}`); // long-lived vault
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
  assert.match(await page.locator('[data-testid=schedule-row]').filter({ hasText: 'Täglicher Bericht' }).innerText(), /täglich \d\d:\d\d/);

  // Delete with undo.
  const row = page.locator('[data-testid=schedule-row]').filter({ hasText: 'Fasse den Stand zusammen' });
  await row.hover();
  await row.getByRole('button', { name: 'Zeitplan löschen' }).click();
  await eventually(async () => (await page.locator('[data-testid=schedule-row]').count()) === 1, 5000, 'Zeile weg');
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await eventually(async () => (await page.locator('[data-testid=schedule-row]').count()) === 2, 5000, 'Rückgängig');
  for (const s of await api('GET', '/api/schedules')) await api('DELETE', `/api/schedules?id=${s.id}`);
  await eventually(async () => (await page.locator('[data-testid=schedules-empty]').count()) === 1, 5000, 'leer');
  console.log('ok  Zeitpläne: Formular, live, Löschen mit Rückgängig');
  await page.keyboard.press('Escape');

  // ── Skills ──
  await open('skills');
  await page.waitForSelector('[data-testid=skill-row]');
  const names = await page.locator('[data-testid=skill-row] .skill-name').allTextContents();
  for (const n of ['/review', '/erklaeren', '/modell-vergleich']) assert.ok(names.includes(n), `mitgelieferter Skill ${n}: ${names}`);
  if (!remote) {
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
  console.log('ok  Skills: anlegen, ändern, löschen mit Rückgängig');

  assert.deepEqual(errors, [], 'keine Seitenfehler');
  console.log('panels.e2e: alles grün');
} finally {
  await browser.close();
  await app.stop();
  await fs.rm(claudeDir, { recursive: true, force: true });
}
