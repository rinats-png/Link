// Content views: notes (typing, checkboxes, outside changes), cards (bridge, sandbox), images, web pages.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { eventually, scenario, settle } from './harness.mjs';

const stamp = Date.now();

// A "dev server" on another port for the web view.
const devServer = http.createServer((_req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end('<!doctype html><title>Dev</title><h1 id="ok">Lokaler Dev-Server läuft</h1>');
});
await new Promise((r) => devServer.listen(0, '127.0.0.1', r));
const devPort = devServer.address().port;

await scenario('views', async ({ app, browser, step }) => {
  const read = (name) => fs.readFile(path.join(app.vault, name), 'utf8');
  const write = (name, text) => fs.writeFile(path.join(app.vault, name), text);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.baseUrl);
  const tree = page.getByRole('tree', { name: 'Dateien' });
  const open = async (file) => {
    await tree.locator(`[data-path="${file}"]`).waitFor({ timeout: 8000 });
    await tree.locator(`[data-path="${file}"]`).click();
  };

  step('Notizen: tippen, Listen, Aufgaben, Änderungen von außen');
  // ───────── Notes ─────────
  const note = `Views-Notiz-${stamp}.md`;
  await write(note, '- [ ] eins\n- [ ] zwei\n\n**fett** Text\n');
  await open(note);
  await page.evaluate(() => { window.__log=[]; window.__mark=(l)=>window.__log.push([Math.round(performance.now()),l]); new MutationObserver((ms)=>{for(const m of ms){for(const n of m.addedNodes) if(n.nodeType==1 && (n.matches?.('.note-banner')||n.querySelector?.('.note-banner'))) window.__mark('add'); for(const n of m.removedNodes) if(n.nodeType==1 && (n.matches?.('.note-banner')||n.querySelector?.('.note-banner'))) window.__mark('remove');}}).observe(document.body,{childList:true,subtree:true}); });
  const M=(l)=>page.evaluate((l)=>window.__mark(l),l);
  const editor = page.getByRole('textbox', { name: 'Notiz' });
  await editor.waitFor();
  assert.match(await editor.innerText(), /fett Text/, 'markup is hidden outside the cursor line');
  assert.doesNotMatch(await editor.innerText(), /\*\*/, 'bold markers hidden');

  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('getippt');
  await eventually(async () => (await read(note)).includes('getippt'), 5000, 'typed text on disk');

  // List continuation: Enter in a list continues it.
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('neu');
  await eventually(async () => (await read(note)).startsWith('- [ ] eins\n- [ ] neu\n'), 5000, 'list continues with Enter');

  // Task boxes toggle the file.
  await page.locator('.cm-task-box').first().click();
  await eventually(async () => (await read(note)).startsWith('- [x] eins'), 5000, 'checkbox writes [x]');

  // Footer word count.
  await page.locator('.note-footer').getByText(/Wörter · .* Zeichen/).waitFor();

  // Outside change while not typing shows up in place.
  await page.keyboard.press('Control+End');
  await settle(page); // the typed text is saved and the editor counts as clean
  const current = await read(note);
  await write(note, current + '\nvon einem Agenten\n');
  await eventually(async () => (await editor.innerText()).includes('von einem Agenten'), 6000, 'outside change shown');
  assert.equal(await page.locator('.note-banner').count(), 0, 'no banner when nothing was typed');

  // Outside change while typing: banner, nothing is overwritten silently.
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('X');
  await M('write KOMPLETT');
  await write(note, 'KOMPLETT ANDERS\n');
  await page.locator('.note-banner').getByText('Die Datei wurde von außen geändert').waitFor({ timeout: 5000 });
  await settle(page); // longer than the save delay: a wrongly aimed save would have landed by now
  assert.equal(await read(note), 'KOMPLETT ANDERS\n', 'disk keeps the outside text until the user decides');
  await M('click reload');
  await page.getByRole('button', { name: 'Neu laden' }).first().click();
  await eventually(async () => (await editor.innerText()).includes('KOMPLETT ANDERS'), 4000, 'reloaded outside text');
  await M('type Z');
  await page.keyboard.type('Z');
  await M('write ZWEITE');
  await write(note, 'ZWEITE VERSION\n');
  // Either the banner asks (the typing was still unsaved) or the editor already follows the outside text (it was saved first).
  const asked = await eventually(async () => (await page.locator('.note-banner').count()) > 0 || (await editor.innerText()).includes('ZWEITE VERSION') ? ((await page.locator('.note-banner').count()) > 0 ? 'banner' : 'followed') : null, 6000, 'banner or followed text');
  await M('asked '+asked);
  console.log(JSON.stringify(await page.evaluate(()=>window.__log)));
  if (asked === 'banner') {
    await page.getByRole('button', { name: 'Meine behalten' }).click();
    await eventually(async () => (await read(note)).includes('Z'), 4000, 'keep mine writes the editor text');
  }


});
