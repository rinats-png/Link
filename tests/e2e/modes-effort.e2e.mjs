// Effort per role, with a stand-in for Codex (it knows the levels low, medium, high; the demo agent knows none):
// chosen in "Agenten zusammenarbeiten lassen", changed in the flow's "Rollen …" dialog, and it reaches the program's
// command line. No real model is involved.
import assert from 'node:assert/strict';
import { eventually, scenario } from './harness.mjs';
import { fakeCodex } from './fake-kis.mjs';

const codex = await fakeCodex();
const DIR = 'Bauen und prüfen/Bauen und prüfen';
const CANVAS = 'Bauen und prüfen/Bauen und prüfen.canvas';

await scenario('modes-effort', { env: codex.env }, async ({ app, browser, step, shot }) => {
  await app.apiOk('PUT', '/api/settings', { defaultProvider: 'demo' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.baseUrl);
  const dialog = page.getByRole('dialog', { name: 'Agenten zusammenarbeiten lassen' });
  const pick = (what, role) => dialog.getByRole('combobox', { name: `${what} von ${role}`, exact: true });
  const labels = (select) => select.locator('option').allTextContents();
  const chat = (name) => app.readJson(`${DIR}/${name}.chat`);

  step('Dialog: Demo ist die Standard-KI und spielt jede Rolle; der Prüfer wird auf Codex gestellt');
  await page.locator('.start-view').getByRole('button', { name: 'Agenten zusammenarbeiten lassen', exact: true }).click();
  await dialog.getByText('Der Demo-Agent ist deine Standard-KI').waitFor();
  assert.equal(await pick('Aufwand', 'Prüfer').count(), 0);
  await pick('KI', 'Prüfer').selectOption({ label: 'Codex' });

  step('Modell und Aufwand folgen der KI: Vorgabe der KI, nur die Stufen, die Codex kennt');
  assert.equal(await pick('Modell', 'Prüfer').inputValue(), 'default');
  assert.deepEqual(await labels(pick('Modell', 'Prüfer')), ['Vorgabe der KI', 'GPT-5 Codex', 'GPT-5']);
  assert.deepEqual(await labels(pick('Aufwand', 'Prüfer')), ['Automatisch', 'Niedrig', 'Mittel', 'Hoch']);
  assert.equal(await pick('Aufwand', 'Erbauer').count(), 0, 'the builder stays on the demo agent');
  await pick('Aufwand', 'Prüfer').selectOption({ label: 'Hoch' });
  // Back to a KI without levels and the choice is gone; a KI that knows the level keeps it.
  await pick('KI', 'Prüfer').selectOption({ label: 'Demo' });
  assert.equal(await pick('Aufwand', 'Prüfer').count(), 0);
  await pick('KI', 'Prüfer').selectOption({ label: 'Codex' });
  assert.equal(await pick('Aufwand', 'Prüfer').inputValue(), '');
  await pick('Aufwand', 'Prüfer').selectOption({ label: 'Hoch' });
  await shot(page, 'modes-effort-dialog');

  step('Ohne Aufgabe: „Anlegen“ legt nur an, das Startfeld des Flows ist offen und hat den Fokus');
  await dialog.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  const startBox = page.getByRole('textbox', { name: 'Womit soll der Flow starten?' });
  await startBox.waitFor();
  await eventually(() => page.evaluate(() => document.activeElement?.id.startsWith('flow-start-')), 5000, 'start field focused');
  await page.keyboard.press('Escape');
  const made = await chat('Prüfer');
  assert.equal(made.provider, 'codex');
  assert.equal(made.effort, 'high');
  assert.equal(made.permission, 'readonly');
  assert.equal((await chat('Erbauer')).effort, undefined);

  step('Rollen-Dialog des Flows: der Aufwand des Prüfers steht da und lässt sich ändern; der Demo-Erbauer hat keinen');
  const bar = page.locator('.canvas-group.is-flow .canvas-group-bar');
  const openRoles = async () => {
    await bar.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rollen …' }).click();
    await roles.waitFor();
  };
  const roles = page.getByRole('dialog', { name: 'Rollen' });
  await openRoles();
  const effort = roles.getByRole('combobox', { name: 'Aufwand von Prüfer' });
  await eventually(async () => (await effort.inputValue()) === 'high', 5000, 'effort of the checker shown');
  assert.deepEqual(await labels(effort), ['Aufwand: automatisch', 'Aufwand: Niedrig', 'Aufwand: Mittel', 'Aufwand: Hoch']);
  assert.equal(await roles.getByRole('combobox', { name: 'Aufwand von Erbauer' }).count(), 0);
  await effort.selectOption({ label: 'Aufwand: Niedrig' });
  await shot(page, 'modes-effort-roles');
  await page.keyboard.press('Control+Enter');
  await roles.waitFor({ state: 'detached' });
  await eventually(async () => (await chat('Prüfer')).effort === 'low', 5000, 'effort saved in the chat');

  step('Rollen-Dialog: mit der KI wechselt auch der Aufwand (Demo kennt keinen, Codex bietet ihn an)');
  await openRoles();
  await eventually(async () => (await effort.inputValue()) === 'low', 5000, 'saved effort shown again');
  await roles.getByRole('combobox', { name: 'KI von Prüfer' }).selectOption({ label: 'Demo' });
  assert.equal(await effort.count(), 0);
  await roles.getByRole('combobox', { name: 'KI von Erbauer' }).selectOption({ label: 'Codex' });
  assert.equal(await roles.getByRole('combobox', { name: 'Aufwand von Erbauer' }).inputValue(), '');
  await page.keyboard.press('Escape');
  await roles.waitFor({ state: 'detached' });
  assert.equal((await chat('Prüfer')).provider, 'codex', 'Esc saves nothing');

  step('Lauf: der Aufwand kommt beim Programm an (Kommandozeile), FAIL, Nachbesserung, PASS');
  await bar.hover();
  await page.getByRole('button', { name: 'Flow starten' }).click();
  await startBox.fill('Schreib einen kurzen Gruß.');
  await startBox.press('Enter');
  await eventually(async () => /PASS\s*$/.test(await app.readText(`${DIR}/Ergebnis.md`)), 60_000, 'the accepted answer in the result note');
  const calls = codex.calls();
  assert.equal(calls.length, 2, 'the checker judged twice');
  for (const args of calls) {
    // The switches before `--` (behind it stands the prompt).
    const line = args.slice(0, args.indexOf('--')).join(' ');
    assert.match(line, /model_reasoning_effort="low"/, 'the effort on the command line');
    assert.match(line, /--sandbox[ =]read-only/, 'a checker only reads');
  }
  assert.ok(!calls[0].includes('resume') && calls[1].includes('resume'), 'the second verdict continues the conversation');

  step('„Automatisch“ gilt wie gewählt, auch wo die Vorlage sonst eine Stufe setzt; der Dialog legt auf der offenen Canvas an');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Suchen' }).fill('Agenten zusammenarbeiten');
  await page.getByRole('option', { name: /Agenten zusammenarbeiten lassen/ }).first().click();
  await dialog.getByRole('listbox', { name: 'Arbeitsweisen' }).getByRole('option', { name: /^Sparsam/ }).click();
  await dialog.getByText('Kommt auf die Canvas „Bauen und prüfen“.').waitFor();
  await pick('KI', 'Prüfer').selectOption({ label: 'Codex' });
  assert.equal(await pick('Aufwand', 'Prüfer').inputValue(), '');
  await dialog.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  const second = await eventually(async () => {
    const doc = await app.readJson(CANVAS);
    return doc.nodes.filter((n) => n.type === 'group' && n.flow).length === 2 ? doc : null;
  }, 8000, 'a second flow on the same canvas');
  const frames = second.nodes.filter((n) => n.type === 'group');
  assert.ok(frames[0].x + frames[0].width <= frames[1].x || frames[1].x + frames[1].width <= frames[0].x, 'the new flow does not cover the first one');
  const frugal = await eventually(() => app.readJson('Bauen und prüfen/Sparsam/Prüfer.chat').then((c) => (c.provider === 'codex' && !c.effort ? c : null)), 5000, 'checker on Codex without an effort level');
  assert.equal(frugal.permission, 'readonly');
});
