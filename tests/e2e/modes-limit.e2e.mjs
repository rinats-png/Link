// The round limit of a review loop: a checker that never accepts (a stand-in for Codex that always ends with FAIL)
// makes the flow stop after three rounds. The entry shows where both sides stand, is listed under "Braucht dich"
// also while the canvas is closed, and offers "Weiter", "Annehmen wie es ist" and "Stopp".
import assert from 'node:assert/strict';
import { eventually, openTab, scenario } from './harness.mjs';
import { fakeCodex } from './fake-kis.mjs';

const codex = await fakeCodex({ reply: 'Das reicht mir noch nicht: der Gruß ist zu knapp.\n\nFAIL' });
const CANVAS = 'Runden.canvas';

await scenario('modes-limit', { env: codex.env }, async ({ app, browser, step, shot }) => {
  await app.apiOk('PUT', '/api/settings', { defaultProvider: 'demo' });
  await app.apiOk('POST', '/api/vault/create', { folder: '', kind: 'canvas', name: 'Runden' });
  const flow = await app.apiOk('POST', '/api/flows/from-template', { canvas: CANVAS, templateId: 'ping-pong', x: 0, y: 0, roles: { pruef: { provider: 'codex' } } });
  const result = 'Bauen und prüfen/Ergebnis.md';
  const waitingAll = () => app.apiOk('GET', '/api/flows/waiting/all');
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.baseUrl);
  await openTab(page, CANVAS);
  const bar = page.locator('.canvas-group.is-flow .canvas-group-bar');
  const state = bar.locator('.flow-state');
  const needs = page.getByRole('region', { name: 'Braucht dich' });
  const pop = page.getByRole('dialog', { name: 'Wartet auf dich' });

  step('Start: Erbauer (Demo) und Prüfer (Codex-Ersatz, immer FAIL) wechseln sich ab, nach drei Runden hält der Flow an');
  await bar.hover();
  await page.getByRole('button', { name: 'Flow starten' }).click();
  const startBox = page.getByRole('textbox', { name: 'Womit soll der Flow starten?' });
  await startBox.fill('Schreib einen kurzen Gruß.');
  await startBox.press('Enter');
  await state.getByText('wartet auf dich (1)').waitFor({ timeout: 60_000 });
  const [waits] = await waitingAll();
  assert.equal(waits.canvas, CANVAS);
  assert.equal(waits.groupId, flow.groupId);
  assert.equal(waits.name, 'Bauen und prüfen');
  const [item] = waits.items;
  assert.equal(item.kind, 'limit');
  assert.equal(item.accept, 'PASS');
  assert.deepEqual(item.positions.map((p) => p.name).sort(), ['Erbauer', 'Prüfer']);
  assert.equal(await app.readText(result).then((t) => /FAIL|knapp/.test(t)), false, 'nothing reached the result yet');

  step('Eintrag: Grund, die letzte Position beider Seiten und drei Auswege');
  await state.click();
  await pop.getByText('Wie geht es weiter?').waitFor();
  const row = pop.locator('.fw-item[data-kind="limit"]');
  assert.equal(await row.locator('.fw-kind').innerText(), 'Grenze erreicht');
  assert.match(await row.locator('.fw-text').innerText(), /3 Runden zwischen (Erbauer und Prüfer|Prüfer und Erbauer)/);
  assert.deepEqual((await row.locator('.fw-positions dt').allInnerTexts()).sort(), ['Erbauer', 'Prüfer']);
  assert.match(await row.locator('.fw-positions div', { hasText: 'Prüfer' }).locator('dd').innerText(), /der Gruß ist zu knapp/);
  assert.match(await row.locator('.fw-positions div', { hasText: 'Erbauer' }).locator('dd').innerText(), /Weiter im selben Gespräch/);
  assert.deepEqual(await row.locator('.fw-actions button').allInnerTexts(), ['Weiter', 'Annehmen wie es ist', 'Stopp']);
  assert.equal(await row.locator('.fw-preview').count(), 0, 'the held answer stands in the positions, not a second time below');
  assert.equal(await row.locator('.fw-hint').innerText(), '„Weiter“ erlaubt noch einmal so viele. „Annehmen wie es ist“ gibt den letzten Stand als PASS weiter (geht an Ergebnis).');
  await shot(page, 'modes-limit');

  step('„Weiter“: noch einmal drei Runden, dann wartet er wieder');
  const before = codex.calls().length;
  await row.getByRole('button', { name: 'Weiter', exact: true }).click();
  await eventually(() => codex.calls().length >= before + 3, 60_000, 'three more verdicts');
  await state.getByText('wartet auf dich (1)').waitFor({ timeout: 30_000 });

  step('„Braucht dich“ nennt den Flow auch, wenn seine Canvas zu ist (eine Abfrage für alle Flows)');
  await page.getByRole('button', { name: 'Tab schließen' }).first().click();
  await page.locator('.start-view').waitFor();
  await page.reload();
  await page.locator('.start-view').waitFor();
  const entry = needs.getByRole('button', { name: /Bauen und prüfen/ });
  await entry.waitFor();
  assert.match(await entry.innerText(), /Grenze erreicht/);
  await shot(page, 'modes-limit-needs');
  await entry.click();
  await pop.getByText('Wie geht es weiter?').waitFor();

  step('„Annehmen wie es ist“: die letzte Antwort geht als PASS ins Ergebnis, nichts wartet mehr');
  await pop.getByRole('button', { name: 'Annehmen wie es ist' }).click();
  await eventually(async () => /der Gruß ist zu knapp/.test(await app.readText(result)), 15_000, 'the held answer in the result note');
  await eventually(async () => (await waitingAll()).length === 0, 10_000, 'nothing waits');
  await pop.waitFor({ state: 'detached' });
  await needs.waitFor({ state: 'detached' });
  await state.getByText(/^fertig/).waitFor({ timeout: 15_000 });
  const calls = codex.calls().length;
  await page.waitForTimeout(1500);
  assert.equal(codex.calls().length, calls, 'the loop has ended: the checker is not asked again');
});
