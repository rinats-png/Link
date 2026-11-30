// Smoke: seed visible, edit a note and see it on disk, create a canvas and see it in the tree.
import assert from 'node:assert/strict';
import { eventually, scenario, treeRow } from './harness.mjs';

await scenario('smoke', async ({ app, browser, step }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.baseUrl);

  step('Seitenleiste zeigt die Beispiel-Vault');
  const tree = page.getByRole('tree', { name: 'Dateien' });
  await tree.getByRole('treeitem', { name: /Willkommen/ }).waitFor();
  await tree.getByRole('treeitem', { name: /Beispiel/ }).waitFor();

  step('Notiz öffnen und tippen: die Datei folgt');
  await tree.getByRole('treeitem', { name: /Willkommen/ }).click();
  // The note editor is a CodeMirror contenteditable (role textbox), not an <input>.
  const note = page.getByRole('textbox', { name: 'Notiz' });
  await note.waitFor();
  assert.match(await note.innerText(), /Willkommen in Tessera/);
  const marker = `Notiz aus dem Smoke-Test ${Date.now()}`;
  await note.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(`\n${marker}`);
  await eventually(async () => (await app.readText('Willkommen.md')).includes(marker), 5000, 'note saved to disk');

  step('Neue Canvas über „Neu“');
  const canvases = async () => (await (await app.apiOk('GET', '/api/vault/tree')).children).filter((c) => c.kind === 'canvas').map((c) => c.path);
  const before = await canvases();
  await page.getByRole('button', { name: 'Neu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Neue Canvas' }).click();
  const created = await eventually(async () => (await canvases()).find((n) => !before.includes(n)), 5000, 'canvas file');
  await treeRow(page, created).waitFor();
  assert.deepEqual(await app.readJson(created), { nodes: [], edges: [] });
  await page.getByRole('tab', { name: /Canvas/ }).waitFor();
});
