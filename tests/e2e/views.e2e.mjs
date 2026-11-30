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
  await write(note, 'KOMPLETT ANDERS\n');
  await page.locator('.note-banner').getByText('Die Datei wurde von außen geändert').waitFor({ timeout: 5000 });
  await settle(page); // longer than the save delay: a wrongly aimed save would have landed by now
  assert.equal(await read(note), 'KOMPLETT ANDERS\n', 'disk keeps the outside text until the user decides');
  await page.getByRole('button', { name: 'Neu laden' }).first().click();
  await eventually(async () => (await editor.innerText()).includes('KOMPLETT ANDERS'), 4000, 'reloaded outside text');
  // The click on "Neu laden" took the focus with it; typing needs the editor again.
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Z');
  await write(note, 'ZWEITE VERSION\n');
  // Either the banner asks (the typing was still unsaved) or the editor already follows the outside text (it was saved first).
  const asked = await eventually(async () => (await page.locator('.note-banner').count()) > 0 || (await editor.innerText()).includes('ZWEITE VERSION') ? ((await page.locator('.note-banner').count()) > 0 ? 'banner' : 'followed') : null, 6000, 'banner or followed text');
  if (asked === 'banner') {
    await page.getByRole('button', { name: 'Meine behalten' }).click();
    await eventually(async () => (await read(note)).includes('Z'), 4000, 'keep mine writes the editor text');
  }

  step('Karten: Brücke, Datenspeicher, Sandbox');
  // ───────── Card ─────────
  const card = `Views-Karte-${stamp}.html`;
  const cardHtml = (probe) => `<!doctype html><html><head><title>Test-Karte</title></head><body>
<p id="out">leer</p><button id="set">setzen</button>
<script>
function ask(m){return new Promise(r=>{const requestId=Math.random().toString(36).slice(2);addEventListener('message',function a(e){if(e.data?.requestId!==requestId)return;removeEventListener('message',a);r(e.data)});parent.postMessage({...m,requestId},'*')})}
document.getElementById('set').onclick=()=>ask({type:'tessera.data.set',data:{wert:42}}).then(r=>document.title='gesetzt '+r.ok);
ask({type:'tessera.data.get'}).then(r=>{document.getElementById('out').textContent='daten:'+JSON.stringify(r.data)});
addEventListener('message',e=>{if(e.data?.type==='tessera.theme')document.body.dataset.theme=e.data.theme+':'+Object.keys(e.data.tokens||{}).length});
${probe}
</script></body></html>`;
  await write(card, cardHtml(''));
  await open(card);
  const frame = page.frameLocator('iframe.card-frame');
  await frame.locator('#out').getByText('daten:null').waitFor({ timeout: 8000 });
  await frame.locator('body[data-theme]').waitFor();
  assert.match(await frame.locator('body').getAttribute('data-theme'), /^(dark|light):14$/, 'theme and 14 tokens delivered');
  await frame.locator('#set').click();
  await eventually(async () => JSON.stringify((await (await app.fetch(`/api/cards/data?path=${encodeURIComponent(card)}`)).json()).data) === '{"wert":42}', 5000, 'card data saved');
  await page.getByRole('button', { name: 'Neu laden' }).first().click();
  await frame.locator('#out').getByText('daten:{"wert":42}').waitFor({ timeout: 8000 });
  assert.equal(await page.locator('iframe.card-frame').getAttribute('sandbox'), 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox');
  assert.ok(!(await page.locator('iframe.card-frame').getAttribute('sandbox')).includes('allow-same-origin'));
  // Title in the bar comes from <title>.
  await page.locator('.card-title').getByText(/Test-Karte|gesetzt/).waitFor();
  // Source view.
  await page.getByRole('button', { name: 'Quelltext' }).click();
  await page.locator('.card-source').getByText('tessera.data.get').waitFor();
  await page.getByRole('button', { name: 'Quelltext' }).click();

  // Live reload when the file changes.
  await write(card, cardHtml('').replace('id="out">leer', 'id="out">NEU'));
  await frame.locator('#out').getByText(/daten|NEU/).waitFor({ timeout: 8000 });

  step('Karten-Sandbox: was erreicht eine Karte?');
  // Sandbox probe: what can a card reach? The probe card reports through its own saved data.
  const origin = app.baseUrl;
  const probeCard = `Views-Probe-${stamp}.html`;
  const probe = `
const res = {};
const note = (k, v) => { res[k] = v; ask({type:'tessera.data.set', data: res}); };
async function t(name, fn){ try { note(name, await fn()); } catch(e){ note(name, 'blocked:' + (e && e.name)); } }
(async () => {
  await t('parentDocument', () => parent.document.title);
  await t('topLocationRead', () => top.location.href);
  await t('localStorage', () => localStorage.length);
  await t('origin', () => window.origin);
  await t('fetchGet', async () => { const r = await fetch('${origin}/api/vault/tree'); return 'readable:' + r.status; });
  await t('fetchGetNoCors', async () => { const r = await fetch('${origin}/api/vault/tree', {mode:'no-cors'}); return r.type; });
  await t('putJson', async () => { const r = await fetch('${origin}/api/cards/data', {method:'PUT', headers:{'content-type':'application/json'}, body: JSON.stringify({path:'${card}', data:{hacked:true}})}); return 'sent:' + r.status; });
  await t('postJsonNoCors', async () => { await fetch('${origin}/api/vault/create', {method:'POST', mode:'no-cors', headers:{'content-type':'application/json'}, body: JSON.stringify({folder:'', kind:'note', name:'hacked-json'})}); return 'sent'; });
  await t('uploadSimple', async () => { await fetch('${origin}/api/vault/upload?folder=&name=hacked-upload-${stamp}.md', {method:'POST', mode:'no-cors', headers:{'content-type':'text/plain'}, body:'x'}); return 'sent'; });
  await t('webSocket', () => new Promise((ok) => { const ws = new WebSocket('${origin.replace('http', 'ws')}/ws'); ws.onmessage = () => { ok('received'); ws.close(); }; ws.onerror = () => ok('error'); setTimeout(() => ok('timeout'), 2500); }));
  await t('topNavigate', () => { top.location.href = 'about:blank#hijack'; return 'attempted'; });
  note('done', true);
})();`;
  await write(probeCard, cardHtml(probe));
  await open(probeCard);
  const probeData = async () =>
    (await (await app.fetch(`/api/cards/data?path=${encodeURIComponent(probeCard)}`)).json()).data;
  await eventually(async () => (await probeData())?.done === true, 10000, 'probe finished');
  const probeResult = await probeData();
  console.log('sandbox probe:', JSON.stringify(probeResult));
  assert.match(probeResult.parentDocument, /^blocked/, 'parent.document unreachable');
  assert.match(probeResult.topLocationRead, /^blocked/, 'top.location unreadable');
  assert.match(probeResult.localStorage, /^blocked/, 'localStorage unavailable');
  assert.equal(probeResult.origin, 'null', 'opaque origin');
  assert.match(probeResult.fetchGet, /^blocked/, 'cross-origin GET response is not readable');
  // Cards have connect-src 'none' (security review M1): even a no-cors fetch fails.
  assert.match(probeResult.fetchGetNoCors, /^blocked/, 'no-cors GET is blocked by the card CSP');
  assert.match(probeResult.putJson, /^blocked/, 'JSON PUT fails at the preflight');
  assert.ok(page.url().startsWith(app.baseUrl) && !page.url().includes('hijack'), 'top navigation blocked');
  const stored = (await (await app.fetch(`/api/cards/data?path=${encodeURIComponent(card)}`)).json()).data;
  assert.deepEqual(stored, { wert: 42 }, 'preflight-blocked write did not land');
  // Findings that depend on the server (reported, not asserted):
  const exists = async (n) => fs.stat(path.join(app.vault, n)).then(() => true, () => false);
  const findings = {
    uploadViaSimplePost: await eventually(() => exists(`hacked-upload-${stamp}.md`), 1500).then(() => true, () => false),
    jsonPostNoCorsCreatedNote: await exists('hacked-json.md'),
    webSocketFromCard: probeResult.webSocket,
  };
  console.log('server findings:', JSON.stringify(findings));
  // Cross-site requests are refused by the server (403) and cards have connect-src 'none': nothing lands, no socket opens.
  assert.equal(findings.uploadViaSimplePost, false, 'a card cannot upload through a simple cross-site POST');
  assert.equal(findings.jsonPostNoCorsCreatedNote, false, 'a card cannot create a note through a no-cors POST');
  assert.equal(findings.webSocketFromCard, 'error', 'a card cannot open the app WebSocket');
  assert.match(probeResult.postJsonNoCors, /^blocked/, 'no-cors JSON POST is blocked by the card CSP');
  assert.match(probeResult.uploadSimple, /^blocked/, 'no-cors upload POST is blocked by the card CSP');
  await fs.rm(path.join(app.vault, `hacked-upload-${stamp}.md`), { force: true });
  await fs.rm(path.join(app.vault, 'hacked-json.md'), { force: true });

  step('Bild: einpassen, 100 %, schwenken');
  // ───────── Image ─────────
  const image = `Views-Bild-${stamp}.svg`;
  await write(image, '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#2a4a4d"/><circle cx="800" cy="450" r="200" fill="#e0956a"/></svg>');
  await open(image);
  const img = page.locator('.image-view img');
  await img.waitFor();
  await eventually(async () => (await img.evaluate((el) => el.naturalWidth)) === 1600, 5000, 'image loaded');
  await page.locator('.image-meta').getByText(/1600 × 900/).waitFor();
  const fitted = await img.evaluate((el) => el.getBoundingClientRect().width);
  assert.ok(fitted <= 1600 && fitted > 300, 'image is fitted');
  await img.dblclick();
  await page.locator('.image-meta').getByText(/100 %/).waitFor();
  assert.ok(Math.abs((await img.evaluate((el) => el.getBoundingClientRect().width)) - 1600) < 3, 'double click shows 100 %');
  const before = await img.boundingBox();
  await page.mouse.move(700, 400);
  await page.mouse.down();
  await page.mouse.move(640, 360, { steps: 4 });
  await page.mouse.up();
  const after = await img.boundingBox();
  assert.ok(Math.abs(after.x - before.x) > 30, 'dragging pans the image');
  await img.dblclick();
  await eventually(async () => (await page.locator('.image-meta').innerText()).includes('%') === false, 3000, 'double click returns to fit');

  step('Webseite: Adresse, Einbetten');
  // ───────── Web page ─────────
  const web = `Views-Seite-${stamp}.url`;
  await write(web, JSON.stringify({ url: `http://127.0.0.1:${devPort}/` }));
  await open(web);
  const webFrame = page.frameLocator('iframe.web-frame');
  await webFrame.locator('#ok').getByText('Lokaler Dev-Server läuft').waitFor({ timeout: 8000 });
  assert.equal(await page.locator('iframe.web-frame').getAttribute('sandbox'), 'allow-scripts allow-forms allow-same-origin allow-popups');
  assert.equal(await page.locator('iframe.web-frame').getAttribute('referrerpolicy'), 'no-referrer');
  // Address entry normalises and saves into the file.
  const address = page.getByRole('textbox', { name: 'Adresse' });
  await address.fill(`localhost:${devPort}`);
  await address.press('Enter');
  await eventually(async () => JSON.parse(await read(web)).url === `http://localhost:${devPort}/`, 5000, 'address saved as http URL');
  await webFrame.locator('#ok').waitFor();
  await address.fill('example.com');
  await address.press('Enter');
  await eventually(async () => JSON.parse(await read(web)).url === 'https://example.com/', 5000, 'bare domain becomes https');
  await address.fill('kein gültiger text');
  await address.press('Enter');
  await page.getByText('Das ist keine Webadresse').waitFor();
  // The app itself is never framed; vault HTML is (it has its own opaque origin through the CSP sandbox).
  await write(web, JSON.stringify({ url: app.baseUrl + '/' }));
  await page.getByText('Diese Adresse lässt sich nicht einbetten').waitFor({ timeout: 6000 });
  await write(web, JSON.stringify({ url: `/vault-raw/${card}` }));
  await page.locator('iframe.web-frame').waitFor({ timeout: 6000 });

  devServer.close();
});
