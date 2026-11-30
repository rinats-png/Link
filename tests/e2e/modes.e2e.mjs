// "Agenten zusammenarbeiten lassen" with only the demo agent: pick the way of working from the start view, change a
// role, give the task, and the review round runs by itself (FAIL once, then PASS) into the result note.
import assert from 'node:assert/strict';
import { eventually, scenario } from './harness.mjs';
import { onlyDemoEnv } from './fake-kis.mjs';

const DIR = 'Bauen und prüfen/Bauen und prüfen';

await scenario('modes', { env: onlyDemoEnv() }, async ({ app, browser, step, shot }) => {
  await app.apiOk('PUT', '/api/settings', { defaultProvider: 'demo' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.baseUrl);
  const dialog = page.getByRole('dialog', { name: 'Agenten zusammenarbeiten lassen' });
  const list = dialog.getByRole('listbox', { name: 'Arbeitsweisen' });
  const option = (name) => list.getByRole('option', { name });
  const pick = (what, role) => dialog.getByRole('combobox', { name: `${what} von ${role}`, exact: true });

  step('Startansicht: die Kachel öffnet den Dialog, sieben Arbeitsweisen, darunter die vier weiteren Vorlagen');
  await page.locator('.start-view').getByRole('button', { name: 'Agenten zusammenarbeiten lassen', exact: true }).click();
  await option(/^Bauen und prüfen/).waitFor();
  assert.equal(await list.getByRole('option').count(), 11);
  const names = await dialog.locator('.modes-name').allInnerTexts();
  assert.deepEqual(names.slice(0, 7), ['Bauen und prüfen', 'Richtung und Umsetzung', 'Zwei Entwürfe, ein Schiedsrichter', 'Fehlerjagd', 'Rat', 'Sparsam', 'Fachprüfung']);
  assert.equal(await dialog.locator('.modes-sub').innerText(), 'Weitere Vorlagen');
  assert.equal(await option(/^Bauen und prüfen/).getAttribute('aria-selected'), 'true');
  // What it is for, how it runs (as a drawing made of its roles), and where it will go.
  await option(/^Bauen und prüfen/).getByText('Für Änderungen am Code').waitFor();
  const sketch = dialog.getByRole('img', { name: /^Ablauf: Der Erbauer setzt um/ });
  assert.deepEqual(await sketch.locator('.fs-node text').allTextContents(), ['Erbauer', 'Prüfer', 'Ergebnis']);
  assert.deepEqual((await sketch.locator('.fs-edge text').allTextContents()).sort(), ['FAIL', 'PASS']);
  await dialog.getByText('Kommt in einen neuen Ordner „Bauen und prüfen“').waitFor();

  step('Nur der Demo-Agent ist bereit: der Dialog sagt es, jede Rolle ist mit ihm besetzt, andere KIs sind ausgegraut');
  await dialog.getByText('Gerade ist nur der Demo-Agent bereit.').waitFor();
  for (const role of ['Erbauer', 'Prüfer']) {
    assert.equal(await pick('KI', role).inputValue(), 'demo');
    assert.equal(await pick('Aufwand', role).count(), 0, 'the demo agent knows no effort levels');
    await dialog.getByRole('group', { name: role, exact: true }).getByText('Demo kennt keine Stufen').waitFor();
  }
  assert.deepEqual(await pick('Rechte', 'Prüfer').locator('option').allInnerTexts(), ['Nur lesen', 'Erst fragen', 'Änderungen erlaubt', 'Alles erlaubt']);
  assert.equal(await pick('Rechte', 'Prüfer').inputValue(), 'readonly');
  const codex = pick('KI', 'Prüfer').locator('option[value="codex"]');
  assert.equal(await codex.evaluate((o) => o.disabled), true, 'a KI that is not ready cannot be chosen');
  assert.equal(await codex.textContent(), 'Codex – nicht installiert');
  await dialog.getByRole('list', { name: 'Nicht bereit' }).getByText(/^Codex – CLI codex nicht gefunden/).waitFor();
  await shot(page, 'modes-dialog-demo');

  step('Tastatur: Pfeile wählen, Esc schließt; über die Befehlspalette geöffnet erscheint er ohne Bewegung');
  assert.equal(await dialog.getAttribute('data-enter'), 'true', 'opened with the pointer: it may move');
  assert.ok(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'listbox'), 'the list has the focus');
  await page.keyboard.press('ArrowDown');
  assert.equal(await option(/^Richtung und Umsetzung/).getAttribute('aria-selected'), 'true');
  await dialog.getByRole('group', { name: 'Richtungsgeber', exact: true }).waitFor();
  await page.keyboard.press('End');
  assert.equal(await option(/^Recherche/).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Suchen' }).fill('Agenten zusammenarbeiten');
  await page.getByRole('option', { name: /Agenten zusammenarbeiten lassen/ }).first().waitFor();
  await page.keyboard.press('Enter');
  await option(/^Bauen und prüfen/).waitFor();
  assert.equal(await dialog.getAttribute('data-enter'), null, 'opened with the keyboard: no motion');

  step('Eine Rolle umstellen: Modell des Erbauers; ein Prüfer mit Schreibrechten bekommt einen Hinweis');
  await pick('Modell', 'Erbauer').selectOption({ label: 'Gründlich' });
  const hint = dialog.getByText('Wer prüft, liest besser nur');
  assert.equal(await hint.count(), 0);
  await pick('Rechte', 'Prüfer').selectOption({ label: 'Änderungen erlaubt' });
  await hint.waitFor();
  await pick('Rechte', 'Prüfer').selectOption({ label: 'Nur lesen' });
  await hint.waitFor({ state: 'detached' });

  step('Aufgabe: Enter in der Liste führt ins Aufgabenfeld, mit Text heißt der Knopf „Anlegen und starten“, Strg+Enter legt an');
  await dialog.getByRole('button', { name: 'Anlegen', exact: true }).waitFor();
  await list.focus();
  await page.keyboard.press('Enter');
  assert.ok(await page.evaluate(() => document.activeElement?.id === 'modes-task'), 'Enter moves on to the task');
  await page.keyboard.type('Schreib einen kurzen Gruß.');
  await dialog.getByRole('button', { name: 'Anlegen und starten', exact: true }).waitFor();
  await shot(page, 'modes-dialog-task');
  await page.keyboard.press('Control+Enter');
  await dialog.waitFor({ state: 'detached' });

  step('Angelegt wie gewählt: eigene Canvas, zwei Demo-Chats mit Rollen, der Flow läuft');
  await page.getByRole('tab', { name: /Bauen und prüfen/ }).waitFor();
  const canvas = await eventually(async () => {
    const doc = await app.readJson('Bauen und prüfen/Bauen und prüfen.canvas');
    return doc.nodes.some((n) => n.type === 'group' && n.flow) ? doc : null;
  }, 8000, 'flow frame in the new canvas');
  assert.equal(canvas.nodes.filter((n) => n.type === 'file' && n.file.endsWith('.chat')).length, 2);
  const builder = await app.readJson(`${DIR}/Erbauer.chat`);
  assert.equal(builder.provider, 'demo');
  assert.equal(builder.model, 'demo-gruendlich', 'the model chosen in the dialog');
  assert.equal(builder.permission, 'edits');
  const checker = await app.readJson(`${DIR}/Prüfer.chat`);
  assert.equal(checker.provider, 'demo');
  assert.equal(checker.permission, 'readonly');
  const bar = page.locator('.canvas-group.is-flow .canvas-group-bar');
  await bar.waitFor();
  // The demo agents are fast: a slow window may first see the flow when it is already through. Step 7 checks what it did.
  await eventually(async () => /arbeitet|läuft|fertig/.test(await bar.locator('.flow-state').innerText()), 15_000, 'the flow has started');
  await shot(page, 'modes-running');

  step('Die Prüfrunde läuft ohne Zutun durch: FAIL, Nachbesserung, PASS, Ergebnis in der Notiz');
  const done = await app.waitChat(`${DIR}/Prüfer.chat`, (c) => c.messages.filter((m) => m.role === 'assistant' && m.status === 'done').length >= 2, 'two verdicts', 60_000);
  const verdicts = done.messages.filter((m) => m.role === 'assistant').map((m) => m.text.trim().split('\n').pop());
  assert.deepEqual(verdicts, ['FAIL', 'PASS']);
  const first = (await app.chat(`${DIR}/Erbauer.chat`)).messages.find((m) => m.role === 'user');
  assert.equal(first.text, 'Schreib einen kurzen Gruß.', 'the task went to the start chat');
  await eventually(async () => /PASS\s*$/.test(await app.readText(`${DIR}/Ergebnis.md`)), 20_000, 'the accepted answer in the result note');
  await bar.locator('.flow-state').getByText(/^fertig/).waitFor({ timeout: 20_000 });
  assert.deepEqual(await app.apiOk('GET', '/api/flows/waiting/all'), [], 'nothing waits for the user');
  await shot(page, 'modes-done');
});
