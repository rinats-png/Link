// Smoke: seed visible, edit a note and see it on disk, create a canvas and see it in the tree.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, eventually, startApp } from './harness.mjs';

const app = await startApp();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (err) => console.error('[pageerror]', err));
  await page.goto(app.baseUrl);

  // 1. Sidebar shows the seed vault.
  const tree = page.getByRole('tree', { name: 'Dateien' });
  await tree.getByRole('treeitem', { name: /Willkommen/ }).waitFor();
  await tree.getByRole('treeitem', { name: /Beispiel/ }).waitFor();

  // 2. Open the note, change text, file on disk follows.
  await tree.getByRole('treeitem', { name: /Willkommen/ }).click();
  const note = page.getByRole('textbox', { name: 'Notiz' });
  await note.waitFor();
  assert.match(await note.inputValue(), /Willkommen in Tessera/);
  const marker = `Notiz aus dem Smoke-Test ${Date.now()}`;
  await note.press('Control+End');
  await note.pressSequentially(`\n${marker}`);
  await eventually(async () => (await fs.readFile(path.join(app.vault, 'Willkommen.md'), 'utf8')).includes(marker), 5000, 'note saved to disk');

  // 3. New canvas via "+" appears in the tree and on disk.
  const canvases = async () => (await fs.readdir(app.vault)).filter((n) => n.endsWith('.canvas'));
  const before = await canvases();
  await page.getByRole('button', { name: 'Neu' }).click();
  await page.getByRole('menuitem', { name: 'Neue Canvas' }).click();
  const created = await eventually(async () => (await canvases()).find((n) => !before.includes(n)), 5000, 'canvas file');
  await tree.locator(`[data-path="${created}"]`).waitFor();
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(app.vault, created), 'utf8')), { nodes: [], edges: [] });
  // The new canvas is opened in a tab.
  await page.getByRole('tab', { name: /Canvas/ }).waitFor();

  console.log('smoke: ok');
} finally {
  await browser.close();
  await app.stop();
}
