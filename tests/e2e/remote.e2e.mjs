import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { RESULTS, SKIPPED, eventually, scenario } from './harness.mjs';

const { devices } = createRequire(import.meta.url)('playwright');
const lan = Object.values(os.networkInterfaces())
  .flat()
  .find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
if (!lan) {
  console.log('remote: no LAN address on this machine, skipped');
  process.exit(SKIPPED);
}

const SHOTS = process.env.E2E_SHOTS ?? path.join(RESULTS, 'shots');
await fs.mkdir(SHOTS, { recursive: true });

const now = Date.now();
const chatFile = (over) => ({ version: 1, id: 'c1', provider: 'demo', model: 'demo-schnell', permission: 'ask', messages: [], createdAt: now, updatedAt: now, ...over });

// The phone's browser reaches the LAN listener through a tiny TCP relay on loopback. The server still sees a
// connection from its own LAN address (not loopback), so every rule applies as for a real phone. Needed because
// sandboxed Chromium builds cannot open WebSockets to non-loopback addresses; E2E_DIRECT=1 uses the LAN address itself.
const relays = [];
const phoneBase = async (lanUrl) => {
  if (process.env.E2E_DIRECT === '1') return lanUrl;
  const { hostname, port } = new URL(lanUrl);
  const srv = net.createServer((c) => {
    const up = net.connect(Number(port), hostname);
    c.pipe(up).pipe(c);
    c.on('error', () => up.destroy());
    up.on('error', () => c.destroy());
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  relays.push(srv);
  return `http://127.0.0.1:${srv.address().port}`;
};

await scenario(
  'remote',
  {
    demoSpeed: 6,
    launch: { args: ['--no-proxy-server'] },
    seed: {
      'Projekte/Umbau.chat': chatFile({ id: 'c1' }),
      'Projekte/Ruhig.chat': chatFile({ id: 'c2' }),
      'Lose Gedanken.chat': chatFile({ id: 'c3' }),
    },
  },
  async ({ app, browser, step }) => {
  const api = async (method, url, body) => {
    const r = await app.api(method, url, body);
    return { status: r.status, body: r.json ?? {} };
  };

  step('at the computer: switch it on');
  // ── at the computer: switch it on ──
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pc = await desktop.newPage();
  await pc.goto(app.baseUrl);
  await pc.keyboard.press('Control+,');
  await pc.getByRole('button', { name: 'Fernzugriff' }).click();
  await pc.getByRole('switch', { name: 'Fernzugriff einschalten' }).click();
  const qr = pc.locator('svg.qr');
  await qr.waitFor();
  const url = (await pc.locator('.remote-url').first().innerText()).trim();
  assert.ok(url.startsWith(`http://${lan}:`), `address ${url}`);
  const digits = (await pc.locator('.remote-code-digits').innerText()).replace(/\s/g, '');
  assert.match(digits, /^\d{6}$/);
  assert.match(await pc.locator('.remote-code .hint').innerText(), /gilt noch \d+:\d\d/);
  await pc.screenshot({ path: path.join(SHOTS, 'remote-settings-dark.png') });
  await pc.getByRole('button', { name: 'Fernzugriff' }).waitFor();
  console.log('✓ settings: switch, QR, address, code');

  // the Android app's tab: its own QR code (aether://pair…), the HTTPS addresses and the certificate's fingerprint
  await pc.getByRole('button', { name: 'Android-App' }).click();
  await pc.getByRole('img', { name: 'QR-Code zum Koppeln der Android-App' }).waitFor();
  const info = (await api('GET', '/api/remote')).body;
  assert.match(info.appPairUrl, /^aether:\/\/pair\?v=2&/);
  assert.ok((await pc.locator('.remote-url').first().innerText()).trim().startsWith(`https://${lan}:${info.https.port}`));
  assert.ok((await pc.locator('.remote-fp .mono').innerText()).replace(/[:\s]/g, '').toLowerCase() === info.https.fingerprint);
  await pc.screenshot({ path: path.join(SHOTS, 'remote-settings-app-dark.png') });
  await pc.getByRole('button', { name: 'Browser', exact: true }).click();
  console.log('✓ settings: Android-App tab with QR, HTTPS address and fingerprint');

  step('the phone');
  // ── the phone ──
  const phone = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'dark' });
  const m = await phone.newPage();
  const base = await phoneBase(url);

  step('Koppeln: falscher und richtiger Code');
  // not paired yet: the app is closed, the pairing page opens
  const apiNoCookie = await m.request.get(`${base}/api/vault/tree`);
  assert.equal(apiNoCookie.status(), 401);
  await m.goto(base);
  await m.waitForURL('**/pair');
  await m.getByRole('heading', { name: 'Dieses Gerät koppeln' }).waitFor();
  await m.screenshot({ path: path.join(SHOTS, 'remote-pair-dark.png') });

  // wrong code → clear message
  await m.locator('#code').fill(digits === '000000' ? '111111' : '000000');
  await m.getByRole('alert').filter({ hasText: 'stimmt nicht' }).waitFor();
  await m.screenshot({ path: path.join(SHOTS, 'remote-pair-error-dark.png') });

  // right code → start screen
  const code = (await api('GET', '/api/remote')).body.code;
  await m.locator('#code').fill(code);
  await m.waitForURL(`${base}/`);
  await m.getByRole('heading', { level: 1 }).waitFor();
  console.log('✓ pairing page → code → start');

  // the phone cannot reach the terminal or the computer's folders
  const term = await m.evaluate(
    (u) => new Promise((resolve) => {
      const ws = new WebSocket(u);
      ws.onopen = () => resolve('open');
      ws.onerror = () => resolve('refused');
    }),
    `${base.replace('http', 'ws')}/ws/term?folder=`,
  );
  assert.equal(term, 'refused');
  assert.equal((await m.request.get(`${base}/api/fs/list`)).status(), 403);
  console.log('✓ terminal and folder listing are closed to the phone');

  step('an agent needs the user');
  // ── an agent needs the user ──
  const send = await api('POST', '/api/chats/send', { path: 'Projekte/Umbau.chat', text: 'Lege bitte eine datei an' });
  assert.equal(send.status, 200, JSON.stringify(send.body));
  const sectionNeeds = m.getByRole('region', { name: 'Braucht dich' });
  await sectionNeeds.waitFor({ timeout: 10000 });
  assert.match(await sectionNeeds.innerText(), /Umbau/);
  assert.match(await sectionNeeds.innerText(), /demo-notiz\.md/); // the question, on one line
  assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll on the start screen');
  await m.screenshot({ path: path.join(SHOTS, 'remote-home-dark.png') });
  console.log('✓ "Braucht dich" shows the waiting chat with its question');

  // folders with their chats
  await m.getByRole('button', { name: /^Projekte/ }).tap();
  await m.getByRole('button', { name: /Ruhig/ }).waitFor();
  await m.getByRole('button', { name: /Ruhig/ }).tap();
  await m.getByRole('button', { name: 'Zurück' }).tap();
  await m.getByRole('region', { name: 'Braucht dich' }).waitFor();

  // open the waiting chat and answer
  await sectionNeeds.getByRole('button', { name: /Umbau/ }).tap();
  const allow = m.getByRole('button', { name: /^Erlauben|Einmal erlauben/ }).first();
  await allow.waitFor();
  assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll in the chat');
  const box = await m.locator('.composer-input').boundingBox();
  const vh = await m.evaluate(() => window.innerHeight);
  assert.ok(box && box.y + box.height <= vh, 'message field is inside the screen');
  for (const sel of ['.m-icon', '.send', '.ask-actions .btn']) {
    for (const el of await m.locator(sel).all()) {
      const b = await el.boundingBox();
      if (b) assert.ok(b.height >= 40 && b.width >= 40 - 1 || sel === '.ask-actions .btn' && b.height >= 40, `${sel} is at least 40 px (${b.width}x${b.height})`);
    }
  }
  await m.screenshot({ path: path.join(SHOTS, 'remote-chat-ask-dark.png') });
  await allow.tap();
  await m.getByText('Ich habe `demo-notiz.md` angelegt.'.replace(/`/g, '')).waitFor({ timeout: 10000 }).catch(() => m.getByText(/demo-notiz\.md angelegt/).waitFor({ timeout: 10000 }));
  console.log('✓ question answered from the phone, the agent went on');

  // send the next task
  await m.locator('.composer-input').fill('Danke, mach weiter');
  await m.getByRole('button', { name: 'Senden' }).tap();
  await eventually(async () => {
    const chat = JSON.parse(await fs.readFile(path.join(app.vault, 'Projekte', 'Umbau.chat'), 'utf8'));
    return chat.messages.some((x) => x.role === 'user' && x.text === 'Danke, mach weiter');
  }, 8000, 'message in the chat file');
  console.log('✓ message sent from the phone');

  step('Suche, Telefon-Befehle, Zwei-Finger-Zoom');
  // search finds other files; phone-irrelevant commands are not offered; a canvas can be panned and zoomed by touch
  await m.getByRole('button', { name: 'Zurück' }).tap();
  await m.getByRole('button', { name: 'Suchen' }).tap();
  await m.getByPlaceholder(/Datei öffnen/).waitFor();
  assert.equal(await m.getByText('Terminal zeigen').count(), 0, 'no terminal command on the phone');
  assert.equal(await m.getByText('Dock ein- oder ausblenden').count(), 0);
  await m.keyboard.type('Board');
  await m.getByText('Board', { exact: true }).first().waitFor();
  await m.keyboard.press('Enter');
  await m.locator('.canvas-view').waitFor();
  await m.locator('.canvas-node').first().waitFor();
  const view = () => m.evaluate(() => document.querySelector('.canvas-world')?.style.transform ?? '');
  const zoomOf = (t) => Number(/scale\(([\d.]+)\)/.exec(t)?.[1]);
  // The canvas shows its nodes one frame before it fits them into the window; measure from the fitted view.
  await eventually(async () => (await view()) !== 'translate(0px, 0px) scale(1)', 3000, 'canvas fitted its content');
  const cdp = await phone.newCDPSession(m);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const before = await view();
  await touch('touchStart', [[150, 400], [250, 400]]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [[150 - i * 10, 400], [250 + i * 10, 400]]);
  await touch('touchEnd', []);
  await eventually(async () => zoomOf(await view()) > zoomOf(before) * 1.5, 3000, 'two fingers zoom the canvas');
  await m.screenshot({ path: path.join(SHOTS, 'remote-canvas-dark.png') });
  await m.getByRole('button', { name: 'Zurück' }).tap();
  console.log('✓ search, commands for the phone, canvas pinch');
  await m.getByRole('button', { name: /Umbau/ }).first().tap();
  await m.locator('.composer-input').waitFor();

  step('Menü als Blatt, Verbindungsverlust');
  // menu as a sheet
  await m.getByRole('button', { name: 'Mehr' }).tap();
  const menu = m.getByRole('menu');
  await menu.waitFor();
  const vw = await m.evaluate(() => window.innerWidth);
  await eventually(async () => (await menu.boundingBox()).width > vw - 24, 3000, 'menu spans the screen (the sheet slid in)');
  await m.screenshot({ path: path.join(SHOTS, 'remote-menu-dark.png') });
  await m.keyboard.press('Escape');

  // connection lost: quiet line on top
  await phone.setOffline(true);
  await m.evaluate(() => window.dispatchEvent(new Event('offline')));
  await desktop.request.put(`${app.baseUrl}/api/remote`, { data: { enabled: false } });
  await m.getByText('Keine Verbindung zum Rechner').waitFor({ timeout: 10000 });
  await m.screenshot({ path: path.join(SHOTS, 'remote-offline-dark.png') });
  await phone.setOffline(false);
  console.log('✓ connection lost shows the quiet line');

  step('light, once');
  // ── light, once ──
  await desktop.request.put(`${app.baseUrl}/api/remote`, { data: { enabled: true } });
  await api('PUT', '/api/settings', { theme: 'light' });
  const m2 = await phone.newPage();
  await m2.goto(`${base}/`);
  await m2.locator('.composer-input').waitFor({ timeout: 10000 }); // the open chat is still open on this phone
  await m2.screenshot({ path: path.join(SHOTS, 'remote-chat-light.png') });
  await m2.getByRole('button', { name: 'Mehr' }).tap();
  const menu2 = m2.getByRole('menu');
  await menu2.waitFor();
  await eventually(async () => (await menu2.boundingBox()).width > (await m2.evaluate(() => window.innerWidth)) - 24, 3000, 'sheet slid in');
  await m2.screenshot({ path: path.join(SHOTS, 'remote-menu-light.png') });
  await m2.keyboard.press('Escape');
  await m2.getByRole('button', { name: 'Zurück' }).tap();
  await m2.getByRole('heading', { level: 1 }).waitFor({ timeout: 10000 });
  await m2.screenshot({ path: path.join(SHOTS, 'remote-home-light.png') });
  const pair2 = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'light' });
  const p2 = await pair2.newPage();
  await p2.goto(`${base}/pair`);
  await p2.getByRole('heading', { name: 'Dieses Gerät koppeln' }).waitFor();
  await p2.screenshot({ path: path.join(SHOTS, 'remote-pair-light.png') });
  await pc.reload();
  await pc.keyboard.press('Control+,');
  await pc.getByRole('button', { name: 'Fernzugriff' }).click();
  await pc.locator('svg.qr').waitFor();
  await pc.screenshot({ path: path.join(SHOTS, 'remote-settings-light.png') });

  for (const r of relays) r.close();
  },
);
