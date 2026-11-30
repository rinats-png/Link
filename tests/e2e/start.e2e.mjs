// Start view: every tile leads to something usable with one click (a focused input, an open start field, the link
// dialog); the KIs show whether they are ready; "Erste Schritte" ticks itself off and goes away when all are done.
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

  step('Startansicht: vier Einstiege, KIs mit Zustand, erste Schritte');
  await start.getByRole('heading', { name: 'Was möchtest du tun?' }).waitFor();
  for (const name of ['Mit einem Agenten arbeiten', 'Mehrere Agenten nebeneinander', 'Zwei Agenten im Wechsel', 'Eigenen Ordner verknüpfen']) await tile(name).waitFor();
  const demo = start.getByRole('region', { name: 'KIs auf diesem Rechner' }).locator('[data-provider="demo"]');
  assert.match(await demo.innerText(), /bereit/);
  assert.match(await demo.innerText(), /für neue Chats/);
  assert.match(await steps.innerText(), /0 von 4/);

  step('Mit einem Agenten arbeiten: Chat offen, Eingabe hat den Fokus, Vorschläge zeigen, was der Demo-Agent kann');
  await tile('Mit einem Agenten arbeiten').click();
  await page.getByRole('tab', { name: /Chat/ }).waitFor();
  await eventually(async () => (await focused()).label === 'Nachricht', 3000, 'message box focused');
  await page.getByText('Demo · Schnell').first().waitFor();
  await page.getByRole('button', { name: 'Stell mir eine Rückfrage' }).click();
  const box = page.getByRole('textbox', { name: 'Nachricht' });
  await eventually(async () => (await box.inputValue()).includes('Frage'), 3000, 'suggestion in the box');
  await box.press('Enter');
  await page.getByText('Eine Frage an dich').waitFor({ timeout: 20_000 });
  await eventually(async () => /1 von 4/.test(await steps.innerText()), 3000, 'step "Einem Agenten schreiben" ticked');

  step('Mehrere Agenten nebeneinander: Canvas mit zwei Chats, das erste Eingabefeld hat den Fokus');
  await home();
  await tile('Mehrere Agenten nebeneinander').click();
  await page.getByRole('tab', { name: /Nebeneinander/ }).waitFor();
  await page.locator('.canvas-node').nth(1).waitFor();
  assert.equal(await page.locator('.canvas-node').count(), 2);
  assert.equal((await app.readJson('Nebeneinander/Nebeneinander.canvas')).nodes.length, 2);
  await eventually(async () => {
    const f = await focused();
    return f.label === 'Nachricht' && f.inNode;
  }, 5000, 'input of the first chat focused');

  step('Zwei Agenten im Wechsel: Vorlage angelegt, Startfeld offen und fokussiert, Autor beginnt');
  await home();
  await tile('Zwei Agenten im Wechsel').click();
  await page.getByRole('tab', { name: /Im Wechsel/ }).waitFor();
  const field = page.getByRole('textbox', { name: 'Womit soll der Flow starten?' });
  await field.waitFor();
  await eventually(async () => (await focused()).id.startsWith('flow-start-'), 5000, 'start field focused');
  await page.locator('.flow-goes', { hasText: 'geht an: Autor' }).waitFor();
  const canvas = await app.readJson('Im Wechsel/Im Wechsel.canvas');
  assert.ok(canvas.nodes.some((n) => n.type === 'group' && n.flow), 'flow frame');
  assert.equal(canvas.nodes.filter((n) => n.type === 'file' && n.file.endsWith('.chat')).length, 2);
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
