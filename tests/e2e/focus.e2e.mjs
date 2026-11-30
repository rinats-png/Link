// Focus mode: tiles with draggable gaps, stage and wall, "An alle senden" (real server, demo provider), compare, remove a tile.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, eventually, startApp } from './harness.mjs';

process.env.TESSERA_DEMO_SPEED ??= '4';
const app = await startApp();
const browser = await chromium.launch();
const FOCUS = 'E2E/Team.focus';
const file = (p) => path.join(app.vault, p);
const readFocus = async () => JSON.parse(await fs.readFile(file(FOCUS), 'utf8'));
const readChat = async (p) => JSON.parse(await fs.readFile(file(p), 'utf8'));
const call = async (method, url, body) => {
  const res = await fetch(app.baseUrl + url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.json();
};

try {
  await fs.mkdir(file('E2E'), { recursive: true });
  const chats = [];
  for (const name of ['Recherche', 'Entwurf', 'Kritik']) {
    const entry = await call('POST', '/api/vault/create', { folder: 'E2E', kind: 'chat', name });
    await call('PATCH', '/api/chats/meta', { path: entry.path, provider: 'demo' });
    chats.push(entry.path);
  }
  await fs.writeFile(file(FOCUS), JSON.stringify({ version: 1, items: chats, layout: 'tiles', custom: { keep: 1 } }, null, 2));

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => console.error('[pageerror]', err));
  await page.addInitScript((p) => {
    if (window !== window.top || sessionStorage.getItem('e2e-init')) return;
    sessionStorage.setItem('e2e-init', '1');
    localStorage.setItem('tessera.tabs', JSON.stringify({ state: { main: { tabs: [{ id: 'f', path: p }], activeId: 'f' }, split: null, focused: 'main' }, version: 0 }));
  }, FOCUS);
  await page.goto(app.baseUrl);
  const view = page.locator('.focus-view');
  await view.waitFor();
  await eventually(async () => (await page.locator('.focus-tile').count()) === 3, 8000, 'three tiles');

  // Drag the gap between the first two tiles → sizes in the file (1 row height + 3 widths).
  const gap = page.locator('.ft-gutter.is-col').first();
  const gb = await gap.boundingBox();
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await page.mouse.down();
  await page.mouse.move(gb.x + 160, gb.y + gb.height / 2, { steps: 6 });
  await page.mouse.up();
  const sized = await eventually(async () => {
    const f = await readFocus();
    return f.sizes?.length === 4 && f.sizes[1] > f.sizes[2] ? f : null;
  }, 5000, 'sizes after drag');
  assert.deepEqual(sized.custom, { keep: 1 }, 'unknown fields survive');
  // Double-click evens the row out again.
  await gap.dblclick();
  await eventually(async () => {
    const s = (await readFocus()).sizes;
    return s && s[1] === s[2] && s[2] === s[3];
  }, 5000, 'even after double-click');

  // Stage and wall end up in the file.
  await page.getByRole('button', { name: 'Bühne' }).click();
  await eventually(async () => (await readFocus()).layout === 'stage', 5000, 'layout stage');
  await page.locator('.stage-small').first().waitFor();
  assert.equal(await page.locator('.stage-small').count(), 2);
  await page.getByRole('button', { name: 'Wand' }).click();
  await eventually(async () => (await readFocus()).layout === 'strip', 5000, 'layout strip');
  await eventually(async () => (await page.locator('.wall-tile').count()) === 3, 5000, 'wall tiles');
  await page.locator('.wall-tile').first().click();
  await page.locator('.wall-open .focus-tile').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.wall-open').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Kacheln' }).click();
  await eventually(async () => (await readFocus()).layout === 'tiles', 5000, 'layout tiles');

  // An alle senden → every chat file gets the message, and the demo agent answers.
  const TEXT = 'Nenne drei Eigenschaften von Kupfer.';
  await page.getByRole('button', { name: 'An alle senden' }).click();
  await page.getByRole('textbox', { name: 'An alle senden' }).fill(TEXT);
  await page.keyboard.press('Enter');
  for (const p of chats) {
    await eventually(async () => {
      const c = await readChat(p);
      const u = c.messages.find((m) => m.role === 'user' && m.text === TEXT);
      return u && c.messages.some((m) => m.role === 'assistant' && m.status === 'done' && m.text.trim());
    }, 20000, `broadcast reached ${p}`);
  }

  // Compare the last answers: three columns, Esc goes back.
  await page.locator('.focus-bar').getByRole('button', { name: 'Mehr' }).click();
  await page.getByRole('menuitem', { name: 'Letzte Antworten vergleichen' }).click();
  await eventually(async () => (await page.locator('.compare-col').count()) === 3, 5000, 'three columns');
  await eventually(async () => (await page.locator('.compare-col .md').count()) === 3, 8000, 'answers rendered');
  await page.keyboard.press('Escape');
  await page.locator('.focus-compare').waitFor({ state: 'detached' });

  // Remove a tile → items shorter.
  const tile = page.locator('.focus-tile').nth(2);
  await tile.hover();
  await tile.getByRole('button', { name: 'Aus dem Fokus nehmen' }).click();
  await eventually(async () => (await readFocus()).items.length === 2, 5000, 'items shorter');
  assert.equal(await page.locator('.focus-tile').count(), 2);

  // Dragging a sidebar row onto the focus makes it a member (also when dropped over a chat).
  const extra = await call('POST', '/api/vault/create', { folder: 'E2E', kind: 'note', name: 'Notizen' });
  const row = page.locator(`.tree-row[data-path="${extra.path}"]`);
  const folderRow = page.locator('.tree-row[data-path="E2E"]');
  if ((await folderRow.getAttribute('aria-expanded')) !== 'true') await folderRow.click();
  await row.waitFor();
  await row.dragTo(page.locator('.focus-tile').nth(0));
  await eventually(async () => (await readFocus()).items.includes(extra.path), 5000, 'dropped member');

  console.log('focus e2e ok');
} finally {
  await browser.close();
  await app.stop();
}
