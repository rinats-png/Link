// Flow UI: frame → flow, arrow menu (mode/when/tries), brief/roles/schedule in the file, start field (route intercepted,
// 409 → restart), simulated flow.waiting → popover → decide, simulated flow.hop → running arrow.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, eventually, startApp } from './harness.mjs';

const app = await startApp();
const browser = await chromium.launch();
const CANVAS = 'E2E/Flow.canvas';
const file = (p) => path.join(app.vault, p);
const readCanvas = async () => JSON.parse(await fs.readFile(file(CANVAS), 'utf8'));
const group = (doc) => doc.nodes.find((n) => n.id === 'g1');
const edge = (doc, id) => doc.edges.find((e) => e.id === id);

try {
  await fs.mkdir(file('E2E'), { recursive: true });
  for (const n of ['Planer', 'Bauer', 'Prüfer']) await fs.writeFile(file(`E2E/${n}.chat`), JSON.stringify({ version: 1, id: n, provider: 'demo', permission: 'edits', messages: [], createdAt: 1, updatedAt: 1 }));
  const node = (id, name, x) => ({ id, type: 'file', file: `E2E/${name}.chat`, x, y: 0, width: 360, height: 420 });
  await fs.writeFile(
    file(CANVAS),
    JSON.stringify({
      nodes: [
        { id: 'g1', type: 'group', label: 'Team', x: -40, y: -40, width: 1320, height: 500 },
        node('a', 'Planer', 0),
        node('b', 'Bauer', 440),
        node('c', 'Prüfer', 880),
      ],
      edges: [
        { id: 'e1', fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left', label: 'Plan' },
        { id: 'e2', fromNode: 'b', fromSide: 'right', toNode: 'c', toSide: 'left', label: 'Bau' },
      ],
    }),
  );

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => console.error('[pageerror]', err));
  await page.addInitScript((p) => {
    localStorage.setItem('tessera.debug', '1');
    if (window !== window.top || sessionStorage.getItem('e2e-init')) return;
    sessionStorage.setItem('e2e-init', '1');
    localStorage.setItem('tessera.tabs', JSON.stringify({ state: { main: { tabs: [{ id: 'c', path: p }], activeId: 'c' }, split: null, focused: 'main' }, version: 0 }));
  }, CANVAS);
  await page.goto(app.baseUrl);
  await page.locator('.canvas-view').waitFor();
  const bar = page.locator('.canvas-group[data-id="g1"] .canvas-group-bar');
  await bar.waitFor();
  // Items with a check mark are menuitemcheckbox.
  const menu = async (label) => {
    await page.getByRole('menuitem', { name: label, exact: true }).or(page.getByRole('menuitemcheckbox', { name: label, exact: true })).click();
  };

  // A plain frame becomes a flow from its menu.
  await bar.click({ button: 'right' });
  await menu('Zu einem Flow machen');
  await eventually(async () => group(await readCanvas()).flow?.freshRuns === true, 5000, 'flow in file');
  await page.locator('.flow-bar .flow-state').getByText('bereit').waitFor();

  // Arrow menu: mode, word, tries.
  const label = page.locator('.edge-label', { hasText: 'Plan' });
  await label.click({ button: 'right' });
  await menu('Erst mich fragen');
  await eventually(async () => edge(await readCanvas(), 'e1').mode === 'ask-first', 5000, 'mode ask-first');
  await label.click({ button: 'right' });
  await menu('PASS');
  await eventually(async () => edge(await readCanvas(), 'e1').when === 'PASS', 5000, 'when PASS');
  await label.locator('.edge-tag').getByText('erst fragen · bei PASS').waitFor();
  await label.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Höchstens 3 Versuche' }).click();
  await menu('Ohne Grenze');
  await eventually(async () => edge(await readCanvas(), 'e1').tries === 0, 5000, 'tries 0');

  // Brief, roles, schedule land in the file.
  await bar.click({ button: 'right' });
  await menu('Auftrag …');
  await page.getByRole('textbox', { name: 'Auftrag' }).fill('Kurz und klar, höchstens 200 Wörter.');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await eventually(async () => group(await readCanvas()).flow.brief === 'Kurz und klar, höchstens 200 Wörter.', 5000, 'brief');

  await bar.click({ button: 'right' });
  await menu('Rollen …');
  await page.getByRole('textbox', { name: 'Rolle von Bauer' }).fill('Setzt den Plan um.');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await eventually(async () => group(await readCanvas()).flow.jobs?.b === 'Setzt den Plan um.', 5000, 'jobs');

  await bar.click({ button: 'right' });
  await menu('Zeitplan …');
  await page.getByRole('button', { name: 'Täglich' }).click();
  await page.getByLabel('Uhrzeit').fill('07:30');
  await page.getByLabel('Womit er startet').fill('Was gibt es Neues?');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await eventually(async () => {
    const s = group(await readCanvas()).flow.schedule;
    return s?.every === 'day' && s.at === '07:30' && s.text === 'Was gibt es Neues?';
  }, 5000, 'schedule');

  // Start field → route; a running flow answers 409, "Stoppen und neu starten" sends restart.
  const starts = [];
  await page.route('**/api/flows/start', async (route) => {
    const body = route.request().postDataJSON();
    starts.push(body);
    if (!body.restart) await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Ein Lauf ist noch unterwegs', running: true }) });
    else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runId: 'r1' }) });
  });
  await bar.hover();
  await page.getByRole('button', { name: 'Flow starten' }).click();
  const startBox = page.getByRole('textbox', { name: 'Womit soll der Flow starten?' });
  await startBox.fill('Baue eine Todo-Liste');
  await page.locator('.flow-startfield').getByText('geht an: Planer').waitFor();
  await startBox.press('Enter');
  await page.getByRole('button', { name: 'Stoppen und neu starten' }).click();
  await eventually(() => starts.length === 2, 5000, 'restart request');
  assert.deepEqual({ ...starts[0], restart: !!starts[0].restart }, { canvas: CANVAS, groupId: 'g1', text: 'Baue eine Todo-Liste', restart: false });
  assert.equal(starts[1].restart, true);
  await page.locator('.flow-startfield').waitFor({ state: 'detached' });

  // Simulated flow.waiting → "wartet auf dich" → popover → decide with the right values.
  const decides = [];
  await page.route('**/api/flows/decide', async (route) => {
    decides.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  const items = [
    { id: 'w1', kind: 'ask-first', text: 'Antwort von Planer wartet auf dich', preview: 'Plan: 1. Liste 2. Speichern', edgeId: 'e1', nodeId: 'a', at: Date.now() },
    { id: 'w2', kind: 'no-route', text: 'Antwort von Prüfer passt zu keinem Pfeil', nodeId: 'c', options: ['PASS', 'FAIL'], at: Date.now() },
    { id: 'w3', kind: 'ask-first', text: 'Antwort von Bauer wartet auf dich', edgeId: 'e2', nodeId: 'b', at: Date.now() },
  ];
  // The (simulated) engine still lists what nobody decided yet.
  await page.route('**/api/flows/waiting**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(items.filter((i) => !decides.some((d) => d.itemId === i.id))) }),
  );
  const emit = (event) => page.evaluate((e) => window.__tesseraFlow.emit(e), event);
  // A reload from the start above may still be on its way; emit until the bar shows the items.
  await eventually(async () => {
    await emit({ type: 'flow.waiting', canvas: CANVAS, groupId: 'g1', items });
    return (await page.locator('.flow-state', { hasText: 'wartet auf dich (3)' }).count()) === 1;
  }, 5000, 'waiting shown');
  await page.locator('.flow-state', { hasText: 'wartet auf dich (3)' }).click();
  await eventually(async () => (await page.locator('.edge[data-edge="e1"]').getAttribute('class')).includes('is-waiting'), 3000, 'waiting arrow');
  const pop = page.locator('.flow-waiting');
  await pop.waitFor();
  await pop.locator('.fw-item').nth(0).getByRole('button', { name: 'Weitergeben' }).click();
  await pop.getByRole('button', { name: 'Weiter als FAIL' }).click();
  const third = pop.locator('.fw-item', { hasText: 'Antwort von Bauer' });
  await third.getByRole('button', { name: 'Zurückgeben …' }).click();
  await third.getByRole('textbox', { name: 'Was soll anders werden?' }).fill('Mit Tests bitte');
  await third.getByRole('textbox', { name: 'Was soll anders werden?' }).press('Enter');
  await eventually(() => decides.length === 3, 5000, 'three decisions');
  assert.deepEqual(
    decides.map((d) => [d.itemId, d.decision, d.text]),
    [
      ['w1', 'keep', undefined],
      ['w2', 'keep', 'FAIL'],
      ['w3', 'sendback', 'Mit Tests bitte'],
    ],
  );
  assert.ok(decides.every((d) => d.canvas === CANVAS && d.groupId === 'g1'));

  await page.locator('.flow-waiting').waitFor({ state: 'detached' });
  await eventually(async () => !(await page.locator('.edge[data-edge="e2"]').getAttribute('class')).includes('is-waiting'), 3000, 'nothing waits');

  // Simulated flow.hop → the arrow runs.
  await emit({ type: 'flow.hop', canvas: CANVAS, groupId: 'g1', edgeId: 'e2', runId: 'r1' });
  await eventually(async () => (await page.locator('.edge[data-edge="e2"]').getAttribute('class')).includes('is-active'), 3000, 'active arrow');
  await page.locator('.edge[data-edge="e2"] .edge-lights').waitFor({ state: 'attached' });
  await eventually(async () => !(await page.locator('.edge[data-edge="e2"]').getAttribute('class')).includes('is-active'), 5000, 'light goes out');

  // Dissolve keeps the frame.
  await bar.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Flow auflösen/ }).click();
  await eventually(async () => {
    const g = group(await readCanvas());
    return g && !g.flow;
  }, 5000, 'flow dissolved');

  console.log('flow e2e ok');
} finally {
  await browser.close();
  await app.stop();
}
