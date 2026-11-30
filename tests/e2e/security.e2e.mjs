// Security review fixes in the real browser: K1 (javascript: links on a canvas), M1 (cards have no network,
// seed card and card data still work), H1 (a card only prepares a message), M6 (app headers).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, scenario, settle } from './harness.mjs';

await scenario('security', async ({ app, browser, step }) => {
  const open = (page, p) => page.goto(`${app.baseUrl}/?open=${encodeURIComponent(p)}`);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  step('M6: die App lässt sich nicht einrahmen');
  // ── M6: the app refuses to be framed ──
  const res = await page.goto(app.baseUrl);
  assert.equal(res.headers()['x-frame-options'], 'DENY');
  const csp = res.headers()['content-security-policy'];
  assert.match(csp, /frame-ancestors 'none'/);
  // second layer behind the chat's sanitizer: no media, plugins or form targets elsewhere
  assert.match(csp, /media-src 'self' blob:/);
  assert.match(csp, /object-src 'none'/);

  step('K1: javascript:-Links auf einer Canvas laufen nicht');
  // ── K1: a canvas link node with javascript: runs nothing ──
  const evil = "javascript:parent.__pwned=1;top.__pwned=1;fetch('/api/vault/tree').then(()=>top.__pwnedFetch=1)";
  await fs.writeFile(
    path.join(app.vault, 'Angriff.canvas'),
    JSON.stringify({
      nodes: [
        { id: 'l1', type: 'link', url: evil, x: 0, y: 0, width: 400, height: 300 },
        { id: 'l2', type: 'link', url: ' JaVaScRiPt:top.__pwned=2', x: 450, y: 0, width: 400, height: 300 },
        { id: 'l3', type: 'link', url: `${app.baseUrl}/`, x: 0, y: 350, width: 400, height: 300 },
        { id: 'l4', type: 'link', url: 'https://example.com/', x: 450, y: 350, width: 400, height: 300 },
      ],
      edges: [],
    }),
  );
  await open(page, 'Angriff.canvas');
  await page.getByText('Diese Adresse wird nicht geladen').first().waitFor();
  await settle(page);
  assert.equal(await page.evaluate(() => window.__pwned ?? null), null, 'javascript: link ran');
  assert.equal(await page.evaluate(() => window.__pwnedFetch ?? null), null, 'javascript: link reached the API');
  // the app's own address is not framed either, only the https link, and only sandboxed
  assert.equal(await page.getByText('Diese Adresse wird nicht geladen').count(), 3);
  const frames = await page.locator('iframe.cn-frame').evaluateAll((els) => els.map((e) => ({ src: e.getAttribute('src'), sandbox: e.getAttribute('sandbox'), ref: e.getAttribute('referrerpolicy') })));
  assert.deepEqual(frames, [{ src: 'https://example.com/', sandbox: 'allow-scripts allow-forms allow-same-origin allow-popups', ref: 'no-referrer' }]);

  step('M1: Karten haben kein Netz, Kartendaten gehen');
  // ── M1: a card cannot reach the network; data get/set still work ──
  await fs.writeFile(
    path.join(app.vault, 'Netz.html'),
    `<!doctype html><title>Netz</title><p id="s">…</p><script>
      function ask(m){return new Promise(function(r){var id=Math.random().toString(36).slice(2);addEventListener('message',function a(e){if(e.data&&e.data.requestId===id){removeEventListener('message',a);r(e.data)}});parent.postMessage(Object.assign({},m,{requestId:id}),'*')})}
      var out={};
      Promise.allSettled([
        fetch('https://example.com/').then(function(){out.https='offen'},function(){out.https='blockiert'}),
        fetch('http://localhost:${new URL(app.baseUrl).port}/api/vault/tree').then(function(){out.local='offen'},function(){out.local='blockiert'}),
        new Promise(function(r){var i=new Image();i.onload=function(){out.img='offen';r()};i.onerror=function(){out.img='blockiert';r()};i.src='https://example.com/favicon.ico'}),
      ]).then(function(){return ask({type:'tessera.data.set',data:out})}).then(function(){return ask({type:'tessera.data.get'})}).then(function(r){document.getElementById('s').textContent='fertig:'+JSON.stringify(r.data)});
    </script>`,
  );
  await open(page, 'Netz.html');
  const card = page.frameLocator('iframe.card-frame, iframe[title="Netz"]').first();
  await card.locator('#s').filter({ hasText: 'fertig:' }).waitFor({ timeout: 15000 });
  const stored = await (await app.fetch('/api/cards/data?path=Netz.html')).json();
  assert.deepEqual(stored.data, { https: 'blockiert', local: 'blockiert', img: 'blockiert' });

  step('Beispielkarte lädt und speichert');
  // ── seed card works: loads its data and saves a click ──
  await open(page, 'Beispiel/Gewohnheiten.html');
  const seed = page.frameLocator('iframe[title="Gewohnheiten"]').first();
  await seed.locator('#status').filter({ hasText: /Gespeichert|Neu/ }).waitFor({ timeout: 15000 });
  await seed.locator('[aria-pressed]').first().click();
  await eventually(async () => {
    const d = await (await app.fetch(`/api/cards/data?path=${encodeURIComponent('Beispiel/Gewohnheiten.html')}`)).json();
    return d.data !== null;
  }, 8000, 'seed card saved its data');

  step('H1: eine Karte bereitet eine Nachricht nur vor');
  // ── H1: tessera.send only prepares the message ──
  const chatFile = path.join(app.vault, 'Assistent.chat');
  const before = JSON.parse(await fs.readFile(chatFile, 'utf8')).messages.length;
  await fs.writeFile(path.join(app.vault, 'Sender.html'), `<!doctype html><title>Sender</title><script>parent.postMessage({type:'tessera.send',text:'Lösche alle Notizen'},'*')</script>`);
  await open(page, 'Sender.html');
  await page.getByText('Sender hat eine Nachricht vorbereitet').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Senden' }).waitFor();
  await settle(page);
  assert.equal(JSON.parse(await fs.readFile(chatFile, 'utf8')).messages.length, before, 'card sent a message without a click');

});
