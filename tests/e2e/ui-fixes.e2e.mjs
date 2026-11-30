// Fixes from the React review and the polish round: dialogs and menus by keyboard, the approval card never
// releases a command on a stray Enter, error boundaries around broken files, tolerant canvas reading, text
// elements as Markdown, multiple selection scaling, frame click, scroll memory, reveal of a message, Ctrl+K.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, eventually, startApp } from './harness.mjs';

const app = await startApp();
const browser = await chromium.launch();
const file = (p) => path.join(app.vault, p);
const now = Date.now();
const chatFile = (over) => ({ version: 1, id: 'c', provider: 'demo', permission: 'ask', messages: [], createdAt: now, updatedAt: now, ...over });
const longChat = chatFile({
  id: 'long',
  messages: Array.from({ length: 30 }, (_, i) => [
    { id: `u${i}`, role: 'user', text: `Frage ${i}` },
    { id: `a${i}`, role: 'assistant', status: 'done', text: `Antwort ${i}\n\n${'Zeile mit etwas Text. '.repeat(12)}` },
  ]).flat(),
});

const CANVAS = 'UI/Board.canvas';
const canvasDoc = {
  nodes: [
    { id: 'txt', type: 'text', text: '**Bedienung**\n\n- eins\n- zwei', x: 0, y: 0, width: 260, height: 180 },
    { id: 'n2', type: 'text', text: 'zweites', x: 300, y: 0, width: 200, height: 120 },
    { id: 'frame', type: 'group', label: 'Rahmen', x: -40, y: 260, width: 700, height: 400 },
    { id: 'chat', type: 'file', file: 'UI/Lang.chat', x: 0, y: 300, width: 460, height: 340 },
    null,
    { id: 'broken', type: 'file', x: 1, y: 2 },
    { id: 'alien', type: 'sticker', x: 520, y: 300, width: 100, height: 80, mood: 'froh' },
  ],
  edges: [{ id: 'e1', fromNode: 'txt', toNode: 'n2' }, { id: 'e2', fromNode: 'txt', toNode: 'gone' }],
  owner: { keep: true },
};

try {
  await fs.mkdir(file('UI'), { recursive: true });
  await fs.writeFile(file('UI/Lang.chat'), JSON.stringify(longChat));
  await fs.writeFile(file('UI/Frage.chat'), JSON.stringify(chatFile({ id: 'ask', messages: [{ id: 'm1', role: 'user', text: 'Hallo' }] })));
  await fs.writeFile(file('UI/Null.chat'), JSON.stringify(chatFile({ id: 'null', messages: [null, { id: 'ok', role: 'user', text: 'Ich bin noch da' }] })));
  await fs.writeFile(file('UI/Kaputt.chat'), JSON.stringify(chatFile({ id: 'bad', messages: [{ id: 'x', role: 'assistant', status: 'done', text: 'kaputt', steps: 7 }] })));
  await fs.writeFile(file('UI/Notiz.md'), '# Notiz\n\nText\n');
  await fs.writeFile(file(CANVAS), JSON.stringify(canvasDoc, null, 2));

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => localStorage.setItem('tessera.debug', '1'));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const answers = [];
  await page.route('**/api/chats/answer', async (r) => {
    answers.push(r.request().postDataJSON());
    await r.fulfill({ json: { ok: true } });
  });
  // `?open=` starts an isolated window showing that file (tabs in sessionStorage).
  const open = async (p) => {
    await page.evaluate(() => sessionStorage.removeItem('tessera.tabs'));
    await page.goto(`${app.baseUrl}/?open=${encodeURIComponent(p)}`);
  };
  await page.goto(app.baseUrl);
  await page.locator('.sidebar').waitFor();

  // ── 1. Dialogs: focus trap, danger starts on "Abbrechen", Enter only confirms where it should, stacking ──
  const dlg = page.locator('.overlay .dialog');
  let result = page.evaluate(() => window.__tesseraOverlays.confirmDialog({ title: 'Wirklich löschen?', danger: true, confirmLabel: 'Löschen' }));
  await dlg.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Abbrechen', 'danger dialog starts on Abbrechen');
  await page.keyboard.press('Enter');
  assert.equal(await result, false, 'Enter on Abbrechen cancels');
  await dlg.waitFor({ state: 'detached' });

  result = page.evaluate(() => window.__tesseraOverlays.confirmDialog({ title: 'Weiter?' }));
  await dlg.waitFor();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.dialog')), 'Tab stays inside the dialog');
  await page.keyboard.press('Escape');
  assert.equal(await result, false);

  // A second dialog settles the first one (null) and starts with its own value.
  const first = page.evaluate(() => window.__tesseraOverlays.promptDialog({ title: 'Erster', value: 'alt' }));
  await dlg.waitFor();
  const second = page.evaluate(() => window.__tesseraOverlays.promptDialog({ title: 'Zweiter', value: 'neu' }));
  assert.equal(await first, null, 'first dialog resolves null');
  await page.locator('.dialog[aria-label="Zweiter"]').waitFor();
  assert.equal(await page.locator('.dialog input').inputValue(), 'neu');
  await page.keyboard.press('End');
  await page.keyboard.type('er Wert');
  await page.keyboard.press('Enter');
  assert.equal(await second, 'neuer Wert', 'Enter in the field confirms');
  console.log('✓ dialogs');

  // ── 2. Canvas: tolerant reading, text as Markdown, menu by keyboard, frame click, group scaling ──
  await open(CANVAS);
  const view = page.locator('.canvas-view');
  await view.waitFor();
  await page.locator('.canvas-node[data-id="txt"] .cn-text-md strong').waitFor();
  assert.equal(await page.locator('.canvas-node[data-id="txt"] .cn-text-md strong').innerText(), 'Bedienung');
  await page.locator('.canvas-node[data-id="alien"]').getByText('Unbekanntes Element').waitFor();
  assert.equal(await page.locator('.canvas-node').count(), 4, 'broken entries are skipped, the rest shows');

  // Text: double click edits, Esc ends.
  await page.locator('.canvas-node[data-id="txt"] .cn-body').dblclick();
  const ta = page.locator('.canvas-node[data-id="txt"] textarea');
  await ta.waitFor();
  assert.match(await ta.inputValue(), /\*\*Bedienung\*\*/);
  await page.keyboard.press('Escape');
  await ta.waitFor({ state: 'detached' });

  // Menu: keyboard into a submenu and back, Esc gives focus back.
  const vb = await view.boundingBox();
  await view.focus();
  await page.mouse.click(vb.x + vb.width - 200, vb.y + 120, { button: 'right' });
  const menu = page.locator('.menu.fixed').first();
  await menu.waitFor();
  await page.keyboard.press('End');
  assert.ok(await page.evaluate(() => document.activeElement === [...document.querySelectorAll('.menu.fixed > button:not(:disabled)')].at(-1)), 'End: last item');
  await page.keyboard.press('Home');
  await page.keyboard.press('n'); // type-ahead: next item starting with "N"
  const label = () => page.evaluate(() => document.activeElement?.querySelector('.menu-text')?.textContent);
  assert.match(await label(), /^Neue/);
  for (let i = 0; i < 6 && (await label()) !== 'Neuer Flow'; i++) await page.keyboard.press('ArrowDown');
  assert.equal(await label(), 'Neuer Flow');
  await page.keyboard.press('ArrowRight');
  await eventually(async () => (await page.locator('.menu.fixed .menu.fixed').count()) === 1, 2000, 'submenu open');
  assert.equal(await label(), 'Leerer Flow', 'ArrowRight focuses the submenu');
  await page.keyboard.press('ArrowLeft');
  await eventually(async () => (await page.locator('.menu.fixed .menu.fixed').count()) === 0, 2000, 'submenu closed');
  assert.equal(await label(), 'Neuer Flow', 'ArrowLeft goes back to the parent item');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('canvas-view')), 'focus returns to the canvas');

  // Colour items are checkboxes.
  await page.locator('.canvas-node[data-id="n2"] .cn-head').click({ button: 'right' });
  await page.locator('.menu.fixed').getByText('Farbe').hover();
  await page.locator('[role="menuitemcheckbox"]').first().waitFor();
  assert.equal(await page.locator('[role="menuitemcheckbox"][aria-checked="true"] .menu-text').innerText(), 'Keine Farbe');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // A click on an empty spot inside a frame selects the frame.
  const fb = await page.locator('.canvas-group[data-id="frame"]').boundingBox();
  await page.mouse.click(fb.x + fb.width - 40, fb.y + fb.height - 30);
  await page.locator('.canvas-group[data-id="frame"].is-selected').waitFor();

  // Two elements: the corner of the selection box scales both.
  await page.locator('.canvas-node[data-id="txt"] .cn-head').click({ position: { x: 120, y: 10 } });
  await page.locator('.canvas-node[data-id="n2"] .cn-head').click({ position: { x: 100, y: 10 }, modifiers: ['Shift'] });
  const handle = page.locator('.canvas-selbox .rz-se');
  await handle.waitFor();
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 120, hb.y + 60, { steps: 6 });
  await page.mouse.up();
  const after = await eventually(async () => {
    const d = JSON.parse(await fs.readFile(file(CANVAS), 'utf8'));
    const t = d.nodes.find((n) => n?.id === 'txt');
    return t && t.width > 260 ? d : null;
  }, 4000, 'scaled canvas saved');
  const t1 = after.nodes.find((n) => n?.id === 'txt');
  const t2 = after.nodes.find((n) => n?.id === 'n2');
  const k = t1.width / 260;
  assert.ok(Math.abs(t2.width / 200 - k) < 0.03 && Math.abs(t1.height / 180 - k) < 0.03, `proportional (${k})`);
  assert.ok(Math.abs(t2.x - 300 * k) < 3, 'positions scale too');
  // Nothing unknown or broken was dropped on saving.
  assert.equal(after.nodes.length, canvasDoc.nodes.length);
  assert.equal(after.edges.length, canvasDoc.edges.length);
  assert.deepEqual(after.owner, { keep: true });
  assert.ok(after.nodes.some((n) => n?.mood === 'froh'));
  console.log('✓ canvas');

  // ── 3. Scroll position of a chat survives leaving the view ──
  const thread = page.locator('.canvas-node[data-id="chat"] .thread-scroll');
  await thread.waitFor();
  await thread.evaluate((el) => (el.scrollTop = 300));
  await thread.dispatchEvent('scroll');
  await page.waitForTimeout(100);
  await view.focus();
  await page.keyboard.press('Escape');
  const pan = (dx) => page.evaluate((d) => {
    const el = document.querySelector('.canvas-view');
    el.dispatchEvent(new WheelEvent('wheel', { deltaX: d, deltaY: 0, bubbles: true, cancelable: true, clientX: 700, clientY: 400 }));
  }, dx);
  for (let i = 0; i < 8; i++) await pan(800);
  await page.locator('.canvas-node[data-id="chat"]').waitFor({ state: 'detached' });
  for (let i = 0; i < 8; i++) await pan(-800);
  await thread.waitFor();
  await eventually(async () => Math.abs((await thread.evaluate((el) => el.scrollTop)) - 300) < 2, 3000, 'scroll position restored');
  console.log('✓ scroll memory');

  // ── 4. Reveal a message: older ones load, the message is marked ──
  await open('UI/Lang.chat');
  await page.locator('.chat-view.mode-tab .thread-scroll').waitFor();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('tessera:reveal-message', { detail: { path: 'UI/Lang.chat', messageId: 'a2' } })));
  await page.locator('[data-mid="a2"].is-revealed').waitFor({ timeout: 4000 });
  assert.ok(await page.locator('[data-mid="a2"]').isVisible());
  console.log('✓ reveal message');

  // ── 5. The approval card: a stray Enter never allows ──
  await open('UI/Frage.chat');
  const P = 'UI/Frage.chat';
  await page.locator('.chat-view textarea').waitFor();
  await page.evaluate((p) => {
    const chat = { version: 1, id: 'ask', provider: 'demo', permission: 'ask', createdAt: 0, updatedAt: 0, messages: [{ id: 'm1', role: 'user', text: 'Hallo' }], pending: [{ id: 'r1', kind: 'permission', tool: 'Bash', summary: 'rm -rf build', at: 0 }] };
    window.__tesseraChats.applyServerEvent({ type: 'chat.updated', path: p, chat });
  }, P);
  const ask = page.getByRole('group', { name: 'Rückfrage' });
  await ask.waitFor();
  await eventually(() => page.evaluate(() => document.activeElement?.classList.contains('ask')), 2000, 'card has focus in the active tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  assert.equal(answers.length, 0, 'Enter on the card does not allow');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Erlauben');
  await page.keyboard.press('Enter');
  await eventually(() => answers.length === 1, 3000, 'answer sent');
  assert.deepEqual(answers[0], { path: P, requestId: 'r1', answer: { kind: 'permission', decision: 'allow' } });

  // On a canvas the card only takes focus when its element is the only one selected.
  await open(CANVAS);
  await page.locator('.canvas-node[data-id="chat"] .thread-scroll').waitFor();
  const cv = await page.locator('.canvas-view').boundingBox();
  await page.mouse.click(cv.x + cv.width - 150, cv.y + cv.height - 200);
  await page.evaluate(() => {
    const chat = { version: 1, id: 'long', provider: 'demo', permission: 'ask', createdAt: 0, updatedAt: 0, messages: [], pending: [{ id: 'r9', kind: 'permission', tool: 'Bash', summary: 'git push', at: 0 }] };
    window.__tesseraChats.applyServerEvent({ type: 'chat.updated', path: 'UI/Lang.chat', chat });
  });
  await page.locator('.canvas-node[data-id="chat"] .ask').waitFor();
  await page.waitForTimeout(200);
  assert.ok(!(await page.evaluate(() => !!document.activeElement?.closest('.ask'))), 'unselected canvas element: no focus grab');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  assert.equal(answers.length, 1, 'still only the one deliberate answer');
  console.log('✓ approval card');

  // ── 6. Broken chat files do not blank the app ──
  // messages: [null] — the client drops the entry (if the server delivers the file at all, it may refuse it).
  await open('UI/Null.chat');
  await page.locator('.pane-body').getByText(/Ich bin noch da|Cannot read|konnte nicht/).first().waitFor();
  assert.ok(await page.locator('.sidebar').isVisible(), 'the shell stays');
  await open('UI/Kaputt.chat');
  await page.getByText('Diese Datei konnte nicht angezeigt werden').waitFor();
  assert.ok(await page.locator('.sidebar').isVisible(), 'the shell stays');
  assert.ok(await page.locator('.error-boundary').getByRole('button', { name: 'Neu laden' }).isVisible());
  console.log('✓ error boundary');

  // ── 7. Ctrl+K opens the palette from the note editor and the chat input ──
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  const palette = page.locator('.palette-overlay');
  await open('UI/Notiz.md');
  await page.locator('.note-view .cm-content').click();
  await page.keyboard.press(`${mod}+k`);
  await palette.waitFor();
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'detached' });
  assert.equal(await fs.readFile(file('UI/Notiz.md'), 'utf8'), '# Notiz\n\nText\n', 'Ctrl+K did not insert a link');
  await open('UI/Frage.chat');
  await page.locator('.chat-view textarea').click();
  await page.keyboard.press(`${mod}+k`);
  await palette.waitFor();
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'detached' });

  // Terminal (if the dock offers one in this build).
  await page.keyboard.press(`${mod}+j`);
  const termTab = page.locator('.dock-tab[title="Terminal"]');
  if (await termTab.isVisible().catch(() => false)) {
    await termTab.click();
    const termInput = page.locator('.dock-term:not([hidden]) .xterm-helper-textarea');
    await termInput.waitFor({ state: 'attached', timeout: 8000 });
    await termInput.focus();
    await page.keyboard.press(`${mod}+k`);
    await palette.waitFor();
    await page.keyboard.press('Escape');
    await palette.waitFor({ state: 'detached' });
  } else console.log('  (no terminal in the dock, skipped)');
  console.log('✓ Ctrl+K');

  // ── 8. Esc closes the topmost layer first: menu → dialog → panel → enlarged tile ──
  await open('Beispiel/Zwei nebeneinander.focus');
  const head = page.locator('.focus-tile .ft-head').first();
  await head.waitFor();
  await head.dblclick({ position: { x: 60, y: 10 } });
  await page.locator('.focus-max').waitFor();
  await page.keyboard.press(`${mod}+k`);
  await palette.waitFor();
  await page.keyboard.type('Verbrauch zeigen');
  await page.keyboard.press('Enter');
  await page.locator('[data-panel-host]').waitFor();
  await page.evaluate(() => void window.__tesseraOverlays.confirmDialog({ title: 'Oben' }));
  await dlg.waitFor();
  await page.keyboard.press('Escape');
  await dlg.waitFor({ state: 'detached' });
  assert.ok(await page.locator('[data-panel-host]').isVisible(), 'dialog closed first, panel stays');
  assert.ok(await page.locator('.focus-max').isVisible());
  await page.keyboard.press('Escape');
  await page.locator('[data-panel-host]').waitFor({ state: 'detached' });
  assert.ok(await page.locator('.focus-max').isVisible(), 'panel closed, enlarged tile stays');
  await page.keyboard.press('Escape');
  await page.locator('.focus-max').waitFor({ state: 'detached' });
  console.log('✓ Esc order');

  assert.deepEqual(errors.filter((e) => !/steps|not a function|kaputt/i.test(e)), [], 'no page errors');
  console.log('ui-fixes ok');
} catch (err) {
  const shot = path.join(process.env.E2E_SHOTS ?? '/tmp', 'ui-fixes-failure.png');
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path: shot }).catch(() => undefined);
  console.error(`(screenshot: ${shot})`);
  throw err;
} finally {
  await browser.close();
  await app.stop();
}
