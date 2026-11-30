// Connecting agents by hand, against the real server with the demo provider: draw an arrow between two chats → a flow
// "Verbindung" appears (file), toast with Rückgängig; typing in A reaches B over the flow; "Verbinden → Im Wechsel"
// from the selection toolbar; after the set number of rounds the flow waits → Stopp; rounds in the arrow menu; KI per
// chat in "Rollen …"; a partner whose KI is not logged in shows what to do (stand-in `codex` CLI without login).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, scenario, shot, tempDir } from './harness.mjs';

const CANVAS = 'E2E/Verbinden.canvas';
const A = 'E2E/Ideen.chat';
const B = 'E2E/Kritik.chat';

// A `codex` that is installed but not logged in (the real CLI answers `codex login status` the same way).
const fakeDir = await tempDir('tessera-fake-codex-');
const fakeCodex = path.join(fakeDir, 'codex');
await fs.writeFile(fakeCodex, `#!/usr/bin/env node\nif (process.argv[2] === 'login') { console.error('Not logged in'); process.exit(1); }\nprocess.exit(1);\n`, { mode: 0o755 });

await scenario('connect', { demoSpeed: 6, env: { TESSERA_CODEX_PATH: fakeCodex } }, async ({ app, browser, step }) => {
  const readCanvas = () => app.readJson(CANVAS);
  const flowOf = (doc) => doc.nodes.find((n) => n.type === 'group' && n.flow);
  const chat = (id, file, x) => ({ id, type: 'file', file, x, y: 0, width: 460, height: 560 });
  await app.folder('E2E');
  await app.newChat('E2E', 'Ideen');
  await app.newChat('E2E', 'Kritik');
  await app.put(CANVAS, { nodes: [chat('a', A, 0), chat('b', B, 640)], edges: [] });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.addInitScript((p) => {
    try {
      localStorage.setItem('tessera.debug', '1');
    } catch {}
    if (window !== window.top || sessionStorage.getItem('e2e-init')) return;
    sessionStorage.setItem('e2e-init', '1');
    localStorage.setItem('tessera.tabs', JSON.stringify({ state: { main: { tabs: [{ id: 'c', path: p }], activeId: 'c' }, split: null, focused: 'main' }, version: 0 }));
  }, CANVAS);
  await page.goto(app.baseUrl);
  await page.locator('.canvas-view').waitFor();
  const nodeA = page.locator('.canvas-node[data-id="a"]');
  const nodeB = page.locator('.canvas-node[data-id="b"]');
  await nodeA.waitFor();
  await nodeB.waitFor();
  const toast = page.locator('.toast', { hasText: 'Verbunden' }).last();
  const menu = (label) => page.getByRole('menuitem', { name: label }).or(page.getByRole('menuitemcheckbox', { name: label })).first();

  const drawArrow = async () => {
    await nodeA.hover();
    await nodeA.locator('.port-right').waitFor();
    const port = await nodeA.locator('.port-right').boundingBox();
    const target = await nodeB.boundingBox();
    await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + 80, target.y + 200, { steps: 12 });
    await page.mouse.up();
  };

  step('Pfeil ziehen: aus zwei Chats wird eine Verbindung (Flow)');
  await drawArrow();
  const doc = await eventually(async () => {
    const d = await readCanvas();
    return d.edges.length === 1 && flowOf(d) ? d : null;
  }, 5000, 'edge and flow frame in the file');
  const g = flowOf(doc);
  assert.equal(g.label, 'Verbindung');
  assert.deepEqual(g.flow, { freshRuns: false });
  for (const n of doc.nodes.filter((x) => x.type === 'file')) {
    const cx = n.x + n.width / 2;
    const cy = n.y + n.height / 2;
    assert.ok(cx > g.x && cx < g.x + g.width && cy > g.y && cy < g.y + g.height, `${n.file} lies in the frame`);
  }
  assert.deepEqual([doc.edges[0].fromNode, doc.edges[0].toNode], ['a', 'b']);
  await toast.getByText('Verbunden: Antworten von Ideen gehen an Kritik').waitFor();
  await toast.getByRole('button', { name: 'Rückgängig' }).waitFor();
  await page.locator(`.canvas-group[data-id="${g.id}"] .flow-state`).getByText('bereit').waitFor();
  await shot(page, 'connect-toast');

  step('Rückgängig nimmt Pfeil und Rahmen zurück');
  await toast.getByRole('button', { name: 'Rückgängig' }).click();
  await eventually(async () => {
    const d = await readCanvas();
    return d.edges.length === 0 && !d.nodes.some((n) => n.type === 'group');
  }, 5000, 'edge and frame gone');
  await drawArrow();
  const flow = await eventually(async () => flowOf(await readCanvas()), 5000, 'flow again');
  const bar = page.locator(`.canvas-group[data-id="${flow.id}"] .canvas-group-bar`);
  await bar.locator('.flow-state').getByText('bereit').waitFor();

  step('In A tippen (ohne Start): die Antwort geht über den Pfeil an B');
  const box = nodeA.getByRole('textbox', { name: 'Nachricht' });
  await box.click();
  await box.fill('Schlag einen Namen für eine Katze vor.');
  await box.press('Enter');
  const b1 = await app.waitChat(B, (c) => c.messages.some((m) => m.role === 'user' && m.via?.kind === 'flow'), 'message over the flow', 30_000);
  assert.deepEqual(b1.messages.find((m) => m.role === 'user').via, { kind: 'flow', from: 'Ideen' });
  await bar.locator('.flow-state', { hasText: 'fertig' }).waitFor({ timeout: 30_000 });

  step('Verbinden → Im Wechsel über die Werkzeugleiste');
  await nodeA.locator('.cn-head').click({ position: { x: 200, y: 10 } });
  await nodeB.locator('.cn-head').click({ position: { x: 200, y: 10 }, modifiers: ['Shift'] });
  await page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Verbinden' }).click();
  await menu('Im Wechsel').waitFor();
  await shot(page, 'connect-menu');
  await menu('Im Wechsel').click();
  const back = await eventually(async () => (await readCanvas()).edges.find((e) => e.fromNode === 'b' && e.toNode === 'a'), 5000, 'arrow back');
  assert.equal(back.tries, 3);
  assert.equal((await readCanvas()).edges.length, 2, 'the arrow A → B is not doubled');
  await page.locator('.edge-label .edge-tag', { hasText: '3 Runden' }).waitFor();
  // The round count belongs to the pair: the flow frame grew to take it in.
  await eventually(async () => {
    const l = await page.locator('.edge-label', { hasText: '3 Runden' }).boundingBox();
    const g = await page.locator('.canvas-group.is-flow').first().boundingBox();
    return l && g && l.y >= g.y && l.y + l.height <= g.y + g.height && l.x >= g.x && l.x + l.width <= g.x + g.width;
  }, 3000, 'round count inside the flow frame');
  await toast.getByText('Verbunden: Ideen und Kritik antworten einander im Wechsel · 3 Runden').waitFor();
  await page.keyboard.press('Escape');

  step('Wechsel läuft: Lichter auf dem Pfeil, nach 3 Runden wartet er auf dich');
  await box.click();
  await box.fill('Neue Runde: noch ein Name, bitte.');
  await box.press('Enter');
  await page.locator('.edge.is-active').first().waitFor({ timeout: 20_000 });
  await bar.locator('.flow-state', { hasText: /läuft|arbeitet/ }).waitFor();
  await shot(page, 'connect-running');
  await bar.locator('.flow-state', { hasText: 'wartet auf dich' }).waitFor({ timeout: 60_000 });
  const toB = (await app.chat(B)).messages.filter((m) => m.role === 'user' && m.via?.kind === 'flow');
  assert.equal(toB.length, 1 + 3, 'three rounds: B answered three times in this run');
  await bar.locator('.flow-state').click();
  const pop = page.getByRole('dialog', { name: 'Wartet auf dich' });
  await pop.getByText('3 Runden zwischen Ideen und Kritik').waitFor();
  await pop.getByRole('button', { name: 'Weiter', exact: true }).waitFor();
  await shot(page, 'connect-rounds');
  await pop.getByRole('button', { name: 'Stopp', exact: true }).click();
  await bar.locator('.flow-state', { hasText: 'fertig' }).waitFor({ timeout: 10_000 });
  const waiting = await app.apiOk('GET', `/api/flows/waiting?canvas=${encodeURIComponent(CANVAS)}&groupId=${flow.id}`);
  assert.equal(waiting.length, 0);

  step('Rundenzahl im Pfeil-Menü ändern');
  await page.getByRole('button', { name: 'Alles zeigen' }).click();
  // The arrow back runs under the pair: pan up so its label and the submenu have room.
  await page.mouse.move(800, 300);
  await page.mouse.wheel(0, 350);
  await page.locator('.edge-label', { hasText: '3 Runden' }).click({ button: 'right' });
  // Chosen by keyboard: independent of where the submenu is drawn.
  await menu('Runden: 3').click();
  await menu('5 Runden').focus();
  await page.keyboard.press('Enter');
  await eventually(async () => (await readCanvas()).edges.find((e) => e.id === back.id).tries === 5, 5000, 'tries 5 in the file');
  await page.locator('.edge-label .edge-tag', { hasText: '5 Runden' }).waitFor();

  step('Rollen: KI und Modell je Chat');
  await page.getByRole('button', { name: 'Alles zeigen' }).click();
  await bar.click({ button: 'right' });
  await menu('Rollen …').click();
  const dlg = page.getByRole('dialog', { name: 'Rollen' });
  const kiB = dlg.getByRole('combobox', { name: 'KI von Kritik' });
  await kiB.waitFor();
  await eventually(async () => (await kiB.inputValue()) === 'demo', 5000, 'KI of B read from the chat');
  assert.equal(await kiB.locator('option[value="codex"]').isDisabled(), true, 'Codex without login is greyed out');
  await dlg.getByRole('textbox', { name: 'Rolle von Kritik' }).fill('Bewerte den Namen in einem Satz und schlag einen besseren vor.');
  await shot(page, 'connect-roles');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await eventually(async () => flowOf(await readCanvas()).flow.jobs?.b?.startsWith('Bewerte'), 5000, 'role in the file');

  step('Partner ohne Anmeldung: der Flow sagt, was zu tun ist');
  await app.apiOk('PATCH', '/api/chats/meta', { path: B, provider: 'codex' });
  await box.click();
  await box.fill('Und noch einer.');
  await box.press('Enter');
  await bar.locator('.flow-state', { hasText: 'wartet auf dich' }).waitFor({ timeout: 30_000 });
  const [failed] = await app.apiOk('GET', `/api/flows/waiting?canvas=${encodeURIComponent(CANVAS)}&groupId=${flow.id}`);
  assert.equal(failed.kind, 'failed');
  assert.match(failed.text, /Codex ist nicht angemeldet: im Terminal `codex login` ausführen/);
  assert.equal((await app.chat(A)).messages.at(-1).status, 'done', 'A is not stuck');
  await bar.locator('.flow-state').click();
  await pop.getByText(/Codex ist nicht angemeldet/).waitFor();
  await pop.getByRole('button', { name: 'Nochmal senden' }).waitFor();
  await pop.getByRole('button', { name: 'Überspringen' }).waitFor();
  await shot(page, 'connect-codex-hint');
  await pop.getByRole('button', { name: 'Überspringen' }).click();
  await bar.locator('.flow-state', { hasText: 'fertig' }).waitFor({ timeout: 10_000 });

  step('Pfeil zwischen Notizen bleibt Zeichnung');
  await app.put('E2E/Notiz eins.md', 'eins');
  await app.put('E2E/Notiz zwei.md', 'zwei');
  const d0 = await readCanvas();
  const note = (id, file, y) => ({ id, type: 'file', file, x: 0, y, width: 380, height: 320 });
  d0.nodes.push(note('n1', 'E2E/Notiz eins.md', 900), note('n2', 'E2E/Notiz zwei.md', 1400));
  await fs.writeFile(app.abs(CANVAS), JSON.stringify(d0, null, 2));
  const n1 = page.locator('.canvas-node[data-id="n1"]');
  await n1.waitFor();
  await page.getByRole('button', { name: 'Alles zeigen' }).click();
  await n1.hover();
  await n1.locator('.port-bottom').waitFor();
  const port = await n1.locator('.port-bottom').boundingBox();
  const t2 = await page.locator('.canvas-node[data-id="n2"]').boundingBox();
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(t2.x + t2.width / 2, t2.y + t2.height / 2, { steps: 10 });
  await page.mouse.up();
  const d1 = await eventually(async () => {
    const d = await readCanvas();
    return d.edges.some((e) => e.fromNode === 'n1') ? d : null;
  }, 5000, 'note arrow');
  assert.equal(d1.nodes.filter((n) => n.type === 'group').length, 1, 'no second flow for a drawing');
});
