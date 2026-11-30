// Start view: a task typed into its field becomes a chat and is sent; every tile leads to something usable right away
// (a focused input, the dialog of the ways of working and then an open start field, the link dialog); the KIs show whether they are ready; "Erste Schritte"
// is one line that counts, unfolds on a click, ticks itself off and goes away when all are done.
import assert from 'node:assert/strict';
import { eventually, scenario, tempDir } from './harness.mjs';

await scenario('start', async ({ app, browser, step }) => {
  // The demo agent answers without an account (a real CLI may be installed on this machine).
  await app.apiOk('PUT', '/api/settings', { defaultProvider: 'demo' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.baseUrl);
  const start = page.locator('.start-view');
  const tile = (name) => start.getByRole('button', { name, exact: true });
  const steps = page.getByRole('region', { name: 'Erste Schritte' });
  const home = async () => {
    const close = page.getByRole('button', { name: 'Tab schließen' });
    while (await close.count()) await close.first().click();
    await start.waitFor();
  };
  const focused = () =>
    page.evaluate(() => ({
      label: document.activeElement?.getAttribute('aria-label') ?? null,
      id: document.activeElement?.id ?? '',
      inNode: !!document.activeElement?.closest('.canvas-node'),
    }));

  step('Startansicht: Aufgabenfeld, vier Einstiege, KIs mit Zustand, erste Schritte als eine Zeile');
  await start.getByRole('heading', { name: 'Was möchtest du tun?' }).waitFor();
  const NAMES = ['Einem Agenten schreiben', 'Zwei Agenten nebeneinander', 'Agenten zusammenarbeiten lassen', 'Eigenen Ordner verknüpfen'];
  for (const name of NAMES) await tile(name).waitFor();
  // The field says what a new chat will use; the steps in the sidebar are folded and carry the same names as the tiles.
  await start.getByText('Demo · Schnell · Änderungen erlaubt').waitFor();
  assert.equal(await steps.locator('.first-step').count(), 0, 'steps folded');
  await steps.getByRole('button', { name: /Erste Schritte/ }).first().click();
  assert.deepEqual(await steps.locator('.first-step .foot-name').allInnerTexts(), NAMES);
  await steps.getByRole('button', { name: /Erste Schritte/ }).first().click();
  const demo = start.getByRole('region', { name: 'KIs auf diesem Rechner' }).locator('[data-provider="demo"]');
  assert.match(await demo.innerText(), /bereit/);
  assert.match(await demo.innerText(), /für neue Chats/);
  assert.match(await steps.innerText(), /0 von 4/);

  step('Einem Agenten schreiben: Chat offen, Eingabe hat den Fokus, Vorschläge zeigen, was der Demo-Agent kann');
  await tile('Einem Agenten schreiben').click();
  await page.getByRole('tab', { name: /Chat/ }).waitFor();
  await eventually(async () => (await focused()).label === 'Nachricht', 3000, 'message box focused');
  await page.getByText('Demo · Schnell').first().waitFor();
  await page.getByRole('button', { name: 'Stell mir eine Rückfrage' }).click();
  const box = page.getByRole('textbox', { name: 'Nachricht' });
  await eventually(async () => (await box.inputValue()).includes('Frage'), 3000, 'suggestion in the box');
  await box.press('Enter');
  await page.getByText('Eine Frage an dich').waitFor({ timeout: 20_000 });
  await eventually(async () => /1 von 4/.test(await steps.innerText()), 3000, 'step "Einem Agenten schreiben" ticked');

  step('Aufgabenfeld: Enter legt einen Chat an, öffnet ihn und sendet die Aufgabe');
  await home();
  const task = start.getByRole('textbox', { name: 'Aufgabe für einen neuen Chat' });
  await task.fill('Sieh dich kurz um.');
  await task.press('Enter');
  await page.getByRole('tab', { name: /Chat 2/ }).waitFor();
  const sent = await app.waitChat('Chat 2.chat', (c) => c.messages.some((m) => m.role === 'user'), 'task sent');
  assert.equal(sent.messages.find((m) => m.role === 'user').text, 'Sieh dich kurz um.');
  assert.equal(sent.provider, 'demo');

  step('Zwei Agenten nebeneinander: Canvas mit zwei Chats, das erste Eingabefeld hat den Fokus');
  await home();
  await tile('Zwei Agenten nebeneinander').click();
  await page.getByRole('tab', { name: /Nebeneinander/ }).waitFor();
  await page.locator('.canvas-node').nth(1).waitFor();
  assert.equal(await page.locator('.canvas-node').count(), 2);
  assert.equal((await app.readJson('Nebeneinander/Nebeneinander.canvas')).nodes.length, 2);
  await eventually(async () => {
    const f = await focused();
    return f.label === 'Nachricht' && f.inNode;
  }, 5000, 'input of the first chat focused');

  step('Agenten zusammenarbeiten lassen: Arbeitsweise wählen, anlegen; Startfeld offen und fokussiert, eine Rolle des Flows beginnt');
  await home();
  await tile('Agenten zusammenarbeiten lassen').click();
  const modes = page.getByRole('dialog', { name: 'Agenten zusammenarbeiten lassen' });
  await modes.getByRole('option', { name: /^Bauen und prüfen/ }).waitFor();
  await modes.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await page.getByRole('tab', { name: /Bauen und prüfen/ }).waitFor();
  const field = page.getByRole('textbox', { name: 'Womit soll der Flow starten?' });
  await field.waitFor();
  await eventually(async () => (await focused()).id.startsWith('flow-start-'), 5000, 'start field focused');
  const canvas = await app.readJson('Bauen und prüfen/Bauen und prüfen.canvas');
  assert.ok(canvas.nodes.some((n) => n.type === 'group' && n.flow), 'flow frame');
  // The roles are named by the template (they have been renamed before): read them from the flow that was made.
  const roles = canvas.nodes.filter((n) => n.type === 'file' && n.file.endsWith('.chat')).map((n) => n.file.split('/').pop().replace(/\.chat$/, ''));
  assert.equal(roles.length, 2);
  const goes = page.locator('.flow-goes');
  await eventually(async () => /^geht an: \S/.test(await goes.innerText()), 5000, 'start names where it goes');
  const goesTo = (await goes.innerText()).replace(/^geht an: /, '');
  assert.ok(roles.includes(goesTo), `the start goes to one role of the flow (${roles.join(', ')}), got „${goesTo}“`);
  await page.keyboard.press('Escape');

  step('Eigenen Ordner verknüpfen: Name, dann Ordner wählen; danach sind die ersten Schritte erledigt');
  await home();
  await tile('Eigenen Ordner verknüpfen').click();
  const ask = page.getByRole('dialog', { name: 'Neues Projekt' });
  await ask.getByRole('textbox').fill('Mein Projekt');
  await ask.getByRole('button', { name: 'Weiter' }).click();
  const link = page.getByRole('dialog', { name: 'Arbeitsordner verknüpfen' });
  const dir = await tempDir('tessera-start-');
  const line = link.getByRole('textbox', { name: 'Pfad des Arbeitsordners' });
  await line.fill(dir);
  await line.press('Enter');
  await eventually(async () => (await line.inputValue()) === dir, 3000, 'folder listed');
  await link.getByRole('button', { name: 'Diesen Ordner nehmen' }).click();
  await link.waitFor({ state: 'detached' });
  assert.ok((await app.apiOk('GET', '/api/projects')).some((p) => p.folder === 'Mein Projekt' && p.workdir === dir));
  await steps.waitFor({ state: 'detached' });

  step('Weggeklickt bleibt weg (localStorage)');
  await page.evaluate(() => localStorage.setItem('tessera.firstSteps', JSON.stringify({ done: [], hidden: false })));
  await page.reload();
  await steps.waitFor();
  await steps.getByRole('button', { name: 'Erste Schritte ausblenden' }).click();
  await steps.waitFor({ state: 'detached' });
  await page.reload();
  await start.waitFor();
  assert.equal(await steps.count(), 0);
});
