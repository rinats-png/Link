// Canvas engine: open, pan, zoom, create, move, resize, grid, frame, arrow, undo, focus, live outside changes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, scenario } from './harness.mjs';

const CANVAS = 'E2E/Test.canvas';

await scenario('canvas', { seed: { [CANVAS]: { nodes: [], edges: [], custom: { keep: 1 } } } }, async ({ app, browser, step }) => {
  const file = (p) => path.join(app.vault, p);
  const readCanvas = () => app.readJson(CANVAS);

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => console.error('[pageerror]', err));
  await page.addInitScript((p) => {
    if (window !== window.top || sessionStorage.getItem('e2e-init')) return;
    sessionStorage.setItem('e2e-init', '1');
    localStorage.setItem('tessera.tabs', JSON.stringify({ state: { main: { tabs: [{ id: 'c', path: p }], activeId: 'c' }, split: null, focused: 'main' }, version: 0 }));
  }, CANVAS);
  await page.goto(app.baseUrl);
  const view = page.locator('.canvas-view');
  await view.waitFor();

  step('Leere Canvas erklärt sich');
  // Empty canvas explains itself.
  await page.locator('.canvas-empty').getByText('Doppelklick für einen Chat').waitFor();

  const box = await view.boundingBox();
  const world = () => page.locator('.canvas-world').evaluate((el) => el.style.transform);
  const zoomText = () => page.locator('.canvas-zoom').textContent();

  step('Schwenken, Zoomen, Strg+0');
  // Pan with the wheel, zoom with Ctrl+wheel, back to 100 % with Ctrl+0.
  const t0 = await world();
  await page.mouse.move(box.x + 500, box.y + 400);
  await page.mouse.wheel(120, 80);
  await eventually(async () => (await world()) !== t0, 3000, 'pan');
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Control');
  await eventually(async () => (await zoomText()) !== '100 %', 3000, 'zoom');
  await view.focus();
  await page.keyboard.press('Control+0');
  await eventually(async () => (await zoomText()) === '100 %', 3000, 'zoom 100');

  step('Doppelklick: neuer Chat');
  // Double-click on empty space → new chat file + node.
  await page.mouse.dblclick(box.x + 400, box.y + 200);
  const chatNode = await eventually(async () => (await readCanvas()).nodes.find((n) => n.type === 'file' && n.file.endsWith('.chat')), 5000, 'chat node');
  await fs.access(file(chatNode.file));
  const chatEl = page.locator(`.canvas-node[data-id="${chatNode.id}"]`);
  await chatEl.waitFor();
  await view.focus();
  const beforeFit = await world();
  await page.keyboard.press('Shift+!'); // everything in view (Shift+1)
  await eventually(async () => (await world()) !== beforeFit, 3000, 'view fitted to the node');

  step('Verschieben und Größe ändern');
  // Drag by the title bar → x/y in the file (zoom is 100 %).
  const head = chatEl.locator('.cn-head');
  const hb = await head.boundingBox();
  await page.mouse.move(hb.x + 120, hb.y + 12);
  await page.mouse.down();
  await page.mouse.move(hb.x + 170, hb.y + 2, { steps: 6 });
  await page.mouse.move(hb.x + 220, hb.y - 28, { steps: 6 });
  await page.mouse.up();
  await eventually(async () => {
    const n = (await readCanvas()).nodes.find((x) => x.id === chatNode.id);
    return Math.abs(n.x - (chatNode.x + 100)) <= 8 && Math.abs(n.y - (chatNode.y - 40)) <= 8;
  }, 5000, 'moved node saved');

  // Resize from the bottom-right corner.
  const before = (await readCanvas()).nodes.find((x) => x.id === chatNode.id);
  const se = await chatEl.locator('.rz-se').boundingBox();
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2);
  await page.mouse.down();
  await page.mouse.move(se.x - 40, se.y - 60, { steps: 8 });
  await page.mouse.up();
  await eventually(async () => {
    const n = (await readCanvas()).nodes.find((x) => x.id === chatNode.id);
    return n.width < before.width - 20 && n.height < before.height - 40;
  }, 5000, 'resized node saved');

  step('Kontextmenü: neue Notiz; Raster; Rahmen');
  // Context menu → new note.
  await page.mouse.click(box.x + 1000, box.y + 250, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Neue Notiz' }).click();
  const noteNode = await eventually(async () => (await readCanvas()).nodes.find((n) => n.type === 'file' && n.file.endsWith('.md')), 5000, 'note node');
  await page.locator(`.canvas-node[data-id="${noteNode.id}"]`).waitFor();

  // Select all + tidy grid → same size, same row.
  await page.mouse.click(box.x + 60, box.y + box.height - 60);
  await page.keyboard.press('Control+a');
  await page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Mehr' }).click();
  await page.getByRole('menuitem', { name: 'Ordentliches Raster' }).click();
  await eventually(async () => {
    const [a, b] = (await readCanvas()).nodes;
    return a.width === b.width && a.height === b.height && a.y === b.y;
  }, 5000, 'grid');

  // Ctrl+G → frame around the selection.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+g');
  await page.keyboard.press('Enter'); // accept the frame name
  const group = await eventually(async () => (await readCanvas()).nodes.find((n) => n.type === 'group'), 5000, 'group');
  assert.ok(group.width > 800, 'frame spans both');

  step('Pfeil ziehen, Rückgängig');
  // Arrow: from the chat's right port onto the note.
  await page.keyboard.press('Escape');
  const chat2 = page.locator(`.canvas-node[data-id="${chatNode.id}"]`);
  await chat2.hover();
  const port = await chat2.locator('.port-right').boundingBox();
  const target = await page.locator(`.canvas-node[data-id="${noteNode.id}"]`).boundingBox();
  await page.mouse.move(port.x + 6, port.y + 6);
  await page.mouse.down();
  await page.mouse.move(target.x + 60, target.y + 200, { steps: 10 });
  await page.mouse.up();
  const edge = await eventually(async () => (await readCanvas()).edges.find((e) => e.fromNode === chatNode.id && e.toNode === noteNode.id), 5000, 'edge');
  assert.equal(edge.fromSide, 'right');
  assert.equal(edge.toSide, 'left');

  // Undo removes the arrow again.
  await view.focus();
  await page.keyboard.press('Control+z');
  await eventually(async () => (await readCanvas()).edges.length === 0, 5000, 'undo edge');

  step('Fokus aus der Auswahl');
  // "Fokus" creates a .focus file with the selected files.
  await page.locator(`.canvas-node[data-id="${chatNode.id}"] .cn-head`).click({ position: { x: 150, y: 10 } });
  await page.locator(`.canvas-node[data-id="${noteNode.id}"] .cn-head`).click({ position: { x: 150, y: 10 }, modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Fokus' }).click();
  const focusFile = await eventually(async () => (await fs.readdir(file('E2E'))).find((n) => n.endsWith('.focus')), 5000, 'focus file');
  const focus = await eventually(async () => {
    const f = JSON.parse(await fs.readFile(file(`E2E/${focusFile}`), 'utf8'));
    return f.items?.length ? f : null;
  }, 5000, 'focus items');
  assert.deepEqual([...focus.items].sort(), [chatNode.file, noteNode.file].sort());
  assert.equal(focus.layout, 'tiles');
  assert.equal(focus.canvas, CANVAS);

  step('Änderung von außen erscheint live');
  // A change from outside shows up live.
  await page.getByRole('tab', { name: /Test/ }).click();
  await view.waitFor();
  const cur = await readCanvas();
  cur.nodes.push({ id: 'outside1', type: 'text', text: 'Von außen', x: 0, y: 900, width: 260, height: 120 });
  await fs.writeFile(file(CANVAS), JSON.stringify(cur, null, 2));
  await page.locator('.canvas-node[data-id="outside1"]').waitFor({ state: 'attached', timeout: 5000 });

  // Unknown fields survive our writes.
  assert.deepEqual((await readCanvas()).custom, { keep: 1 });
});
