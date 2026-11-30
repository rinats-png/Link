// Journey: one user path through the core flows, against the real server with the demo provider (no intercepted routes).
//  a Board öffnen · b neuer Chat, Demo, Nachricht · c zwei Chats, an alle senden · d Fokus, Bühne · e Rückfrage ·
//  f Karte · g Projekt, Diff, Review, Rückgängig · h Flow · i Verbrauch, Suche · j Neustart
// Every part checks the result on disk (the vault) and in the interface. Screenshots: <E2E_SHOTS>/journey-*.png.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, frames, openTab, runCommand, scenario, settle, shot, tempDir, treeRow } from './harness.mjs';

const BOARD = 'Beispiel/Board.canvas';
const FOCUS = 'Beispiel/Fokus.focus';

const repo = await tempDir('tessera-journey-repo-');

await scenario('journey', { demoSpeed: 6, timeoutMs: 240_000, failOnPageError: true }, async ({ app: app0, browser, step, setApp }) => {
  let app = app0;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  // The tree fills up during the journey; the "Erste Schritte" list would take the empty area the test right-clicks.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('tessera.firstSteps', JSON.stringify({ done: [], hidden: true }));
    } catch {} // sandboxed card frames have no storage
  });
  const snap = (name) => shot(page, `journey-${name}`);
  const readBoard = () => app.readJson(BOARD);
  const known = new Set(['Beispiel/Erster Chat.chat', 'Beispiel/Zweiter Chat.chat']);

  /** The canvas node (id + file) that appeared after `known` was recorded; marks it as known. */
  const newChatNode = async () => {
    const node = await eventually(async () => (await readBoard()).nodes.find((n) => n.type === 'file' && n.file.endsWith('.chat') && !known.has(n.file)), 8000, 'new chat node on the board');
    known.add(node.file);
    return node;
  };
  const nodeEl = (node) => page.locator(`.canvas-node[data-id="${node.id}"]`);
  const view = page.locator('.canvas-view');
  /**
   * Moves the pointer to a point of the canvas view with nothing on it (no element, bar or HUD), so the wheel pans the
   * canvas instead of scrolling an element. Clears the selection first (a selected chat takes the wheel).
   */
  const pointerOnEmptyCanvas = async () => {
    await page.keyboard.press('Escape');
    const box = await view.boundingBox();
    const spot = await page.evaluate(({ x, y, w, h }) => {
      const busy = '.canvas-node, .canvas-group-bar, .canvas-hud, .canvas-toolbar, .canvas-search, .edge-label, .toast, .menu';
      for (let dy = 60; dy < h - 60; dy += 40)
        for (let dx = 60; dx < w - 60; dx += 40) {
          const el = document.elementFromPoint(x + dx, y + dy);
          if (el && el.closest('.canvas-view') && !el.closest(busy)) return { x: x + dx, y: y + dy };
        }
      return null;
    }, { x: box.x, y: box.y, w: box.width, h: box.height });
    assert.ok(spot, 'an empty point on the canvas');
    await page.mouse.move(spot.x, spot.y);
    return box;
  };
  /** Free space: pans the canvas so that the right part of the view is empty, then double-clicks there. */
  const newChatOnFreeSpace = async () => {
    const box = await pointerOnEmptyCanvas();
    await page.mouse.wheel(520, 0);
    await eventually(async () => (await page.locator('.canvas-node').count()) >= 0, 1000, 'panned');
    await frames(page);
    await page.mouse.dblclick(box.x + box.width - 380, box.y + 300);
    return newChatNode();
  };
  const setModelMenu = async (scope, ...items) => {
    await scope.getByRole('button', { name: 'Modell und Rechte' }).click();
    for (const label of items) {
      const item = page.getByRole('menuitem', { name: label }).or(page.getByRole('menuitemcheckbox', { name: label }));
      await item.first().click();
    }
  };

  step('a: App startet mit der Beispiel-Vault, Board öffnen');
  await page.goto(app.baseUrl);
  await treeRow(page, 'Beispiel').waitFor();
  await openTab(page, BOARD);
  await view.waitFor();
  await page.locator('.canvas-node').nth(4).waitFor();
  assert.equal(await page.locator('.canvas-node').count(), 5, 'five elements (and one frame) on the example board');
  assert.ok(await page.locator('.canvas-group').count() === 1);
  await snap('a-board');

  step('b: Doppelklick auf leere Fläche → neuer Chat; Demo; Nachricht; Schritte, Antwort, Abschlusszeile');
  const chat1 = await newChatOnFreeSpace();
  await app.waitTree(chat1.file);
  assert.ok(await app.exists(chat1.file), 'chat file exists');
  assert.equal((await app.readJson(chat1.file)).messages.length, 0);
  await setModelMenu(nodeEl(chat1), /^KI/, /^Demo/);
  await eventually(async () => (await app.readJson(chat1.file)).provider === 'demo', 5000, 'provider demo in the file');
  const box1 = nodeEl(chat1).getByRole('textbox', { name: 'Nachricht' });
  await box1.click();
  await box1.fill('Hallo, sieh dir bitte kurz um.');
  await box1.press('Enter');
  await nodeEl(chat1).locator('.fold-row').waitFor(); // steps appear while it works
  await nodeEl(chat1).locator('.msg-ai .md', { hasText: 'Demo-Agent' }).waitFor();
  await nodeEl(chat1).locator('.foot-info', { hasText: 'Tokens' }).waitFor();
  const c1 = await app.waitStatus(chat1.file, 'done');
  const answer1 = c1.messages.at(-1);
  assert.ok(answer1.steps.length >= 2 && answer1.text.includes('Demo-Agent') && answer1.usage.outputTokens > 0);
  assert.equal(c1.messages[0].text, 'Hallo, sieh dir bitte kurz um.');
  await snap('b-chat');

  step('c: zweiter Chat, beide auswählen, „An alle senden“');
  await app.apiOk('PUT', '/api/settings', { defaultProvider: 'demo' }); // new chats start on the demo agent
  const chat2 = await newChatOnFreeSpace();
  await app.waitTree(chat2.file);
  await eventually(async () => (await app.readJson(chat2.file)).provider === 'demo', 5000, 'second chat uses the demo agent');
  await view.focus();
  await page.keyboard.press('Shift+!'); // everything in view
  const pick = async (node, more) => nodeEl(node).locator('.cn-head').click({ position: { x: 70, y: 8 }, modifiers: more ? ['Shift'] : [] });
  await pick(chat1, false);
  await pick(chat2, true);
  const hud = page.getByRole('toolbar', { name: 'Auswahl' }).or(page.locator('[aria-label="Auswahl"]'));
  await hud.getByRole('button', { name: 'An alle senden' }).click();
  const TEXT = 'Nenne zwei Farben, die gut zusammenpassen.';
  await hud.getByRole('textbox', { name: 'Nachricht an alle' }).fill(TEXT);
  await hud.getByRole('textbox', { name: 'Nachricht an alle' }).press('Enter');
  for (const node of [chat1, chat2]) {
    const c = await app.waitChat(node.file, (x) => x.messages.some((m) => m.role === 'user' && m.text === TEXT) && x.messages.at(-1).status === 'done', 'broadcast answered', 30_000);
    const user = c.messages.find((m) => m.role === 'user' && m.text === TEXT);
    assert.equal(user.via?.kind, 'broadcast', `${node.file}: message came through "An alle senden"`);
    assert.equal((await app.readJson(node.file)).messages.find((m) => m.text === TEXT).via.kind, 'broadcast', 'also on disk');
    await nodeEl(node).locator('.msg-user', { hasText: TEXT }).waitFor();
  }
  await snap('c-broadcast');

  step('d: Fokus mit zwei Kacheln, Bühne, zurück zur Canvas');
  await hud.getByRole('button', { name: 'Fokus' }).click();
  await page.locator('.focus-view').waitFor();
  await eventually(async () => (await page.locator('.focus-tile').count()) === 2, 8000, 'two tiles');
  const focusFile = await eventually(async () => (await fs.readdir(app.abs('Beispiel'))).find((n) => n.endsWith('.focus') && n !== 'Zwei nebeneinander.focus'), 8000, 'focus file next to the board');
  const focus = await eventually(async () => {
    const f = await app.readJson(`Beispiel/${focusFile}`);
    return f.items?.length === 2 ? f : null;
  }, 8000, 'focus items');
  assert.deepEqual([...focus.items].sort(), [chat1.file, chat2.file].sort());
  assert.equal(focus.layout, 'tiles');
  assert.equal(focus.canvas, BOARD);
  await snap('d-focus-tiles');
  await page.getByRole('button', { name: 'Bühne' }).click();
  await eventually(async () => (await app.readJson(`Beispiel/${focusFile}`)).layout === 'stage', 5000, 'layout stage in the file');
  await page.locator('.stage-small').first().waitFor();
  await snap('d-focus-stage');
  await page.getByRole('tab', { name: /Board/ }).click();
  await view.waitFor();
  await page.locator('.canvas-node').first().waitFor();

  step('e: Rückfrage: „Erst fragen“ + „datei“ → Freigabe-Karte, Braucht dich, Enter gibt nicht frei, Erlauben');
  const chat3 = await newChatOnFreeSpace();
  await app.waitTree(chat3.file);
  await openTab(page, chat3.file); // as a tab: bigger
  const tab = page.locator('.chat-view.mode-tab');
  await tab.waitFor();
  await setModelMenu(tab, /^Rechte/, /Erst fragen/);
  await eventually(async () => (await app.readJson(chat3.file)).permission === 'ask', 5000, 'permission ask in the file');
  const box3 = tab.getByRole('textbox', { name: 'Nachricht' });
  await box3.fill('Lege bitte eine datei an.');
  await box3.press('Enter');
  const card = page.getByRole('group', { name: 'Rückfrage' });
  await card.waitFor();
  assert.match(await card.innerText(), /Darf ich demo-notiz\.md anlegen\?/);
  const pending = await app.waitStatus(chat3.file, 'waiting');
  assert.equal(pending.pending.length, 1);
  assert.equal(pending.pending[0].kind, 'permission');
  const needs = page.getByRole('region', { name: 'Braucht dich' });
  await needs.waitFor();
  assert.equal((await needs.locator('.badge').innerText()).trim(), '1');
  await snap('e-approval');
  // A stray Enter somewhere else does not allow anything.
  await page.locator('.chat-head').click();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await settle(page);
  assert.equal((await app.chat(chat3.file)).pending?.length, 1, 'still waiting after Enter');
  assert.equal(await app.exists('Beispiel/demo-notiz.md'), false, 'nothing was written without permission');
  await card.getByRole('button', { name: 'Erlauben', exact: true }).click();
  const allowed = await app.waitStatus(chat3.file, 'done');
  assert.ok(await app.exists('Beispiel/demo-notiz.md'), 'the file appeared after "Erlauben"');
  const turn3 = allowed.messages.at(-1);
  assert.ok(turn3.steps.some((st) => /^Erlaubt: /.test(st.label)), `history has "Erlaubt: …" (${turn3.steps.map((st) => st.label).join(' | ')})`);
  await needs.waitFor({ state: 'detached' });
  await tab.locator('.fold-row').click();
  await tab.locator('.step-row', { hasText: /^.*Erlaubt: / }).first().waitFor();
  await snap('e-allowed');

  step('f: Karte: Stichwort „karte“ → .html, Element auf der Canvas, Zähler überlebt Neuladen');
  await openTab(page, chat1.file);
  const tab1 = page.locator('.chat-view.mode-tab');
  await tab1.getByRole('textbox', { name: 'Nachricht' }).fill('Bau mir bitte eine Karte.');
  await tab1.getByRole('textbox', { name: 'Nachricht' }).press('Enter');
  await app.waitChat(chat1.file, (c) => c.messages.at(-1).status === 'done' && c.messages.at(-1).text.includes('Zähler.html'), 'card turn finished');
  assert.ok(await app.exists('Beispiel/Zähler.html'), 'card file exists');
  const cardNode = await eventually(async () => (await readBoard()).nodes.find((n) => n.type === 'file' && n.file === 'Beispiel/Zähler.html'), 8000, 'card placed on the board');
  await page.getByRole('tab', { name: /Board/ }).click();
  await view.waitFor();
  await view.focus();
  await page.keyboard.press('Shift+!');
  const cardFrame = page.frameLocator(`.canvas-node[data-id="${cardNode.id}"] iframe.card-frame`);
  await cardFrame.locator('#count').waitFor();
  // On a canvas a card only takes clicks once its element is selected.
  await page.locator(`.canvas-node[data-id="${cardNode.id}"] .cn-head`).click({ position: { x: 60, y: 8 } });
  await page.locator(`.canvas-node[data-id="${cardNode.id}"].is-selected`).waitFor();
  for (let i = 1; i <= 3; i++) {
    await cardFrame.getByRole('button', { name: 'Eins mehr' }).click();
    await cardFrame.locator('#count').getByText(String(i), { exact: true }).waitFor();
  }
  await eventually(async () => JSON.stringify((await app.apiOk('GET', `/api/cards/data?path=${encodeURIComponent('Beispiel/Zähler.html')}`)).data) === '{"count":3}', 5000, 'card data on the server');
  await snap('f-card');
  await page.reload();
  await view.waitFor();
  await nodeEl(cardNode).waitFor({ state: 'attached' }); // the board is loaded and the card is among the nodes
  await view.focus();
  await page.keyboard.press('Shift+!');
  await page.frameLocator(`.canvas-node[data-id="${cardNode.id}"] iframe.card-frame`).locator('#count').getByText('3', { exact: true }).waitFor();

  step('g: Projekt: Ordner anlegen, mit Git-Repo verknüpfen, „datei“ → Änderungszeile, Review, Zug rückgängig');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', ...a], { cwd: repo, stdio: 'pipe' });
  git('init', '-q');
  await fs.writeFile(path.join(repo, 'readme.md'), '# Projekt\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const tree = page.getByRole('tree', { name: 'Dateien' });
  const emptyArea = async (button) => {
    const area = await page.locator('.sidebar-tree').boundingBox();
    await page.mouse.click(area.x + 120, area.y + area.height - 12, { button });
  };
  await emptyArea('right');
  await page.getByRole('menuitem', { name: /^Neu/ }).first().hover();
  await page.getByRole('menuitem', { name: 'Ordner', exact: true }).click();
  const nameInput = tree.getByRole('textbox', { name: 'Neuer Name' });
  await nameInput.fill('Projekt');
  await nameInput.press('Enter');
  await treeRow(page, 'Projekt').waitFor();
  assert.ok((await fs.stat(app.abs('Projekt'))).isDirectory());
  await treeRow(page, 'Projekt').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Arbeitsordner verknüpfen/ }).click();
  const link = page.getByRole('dialog', { name: 'Arbeitsordner verknüpfen' });
  const pathLine = link.getByRole('textbox', { name: 'Pfad des Arbeitsordners' });
  await eventually(async () => (await pathLine.inputValue()) !== '', 5000, 'the dialog listed its first folder'); // typing before that would be overwritten
  await pathLine.fill(repo);
  await pathLine.press('Enter');
  await eventually(async () => (await pathLine.inputValue()) === repo && (await link.locator('.link-error').innerText()) === '', 5000, 'dialog shows the repo');
  await link.getByRole('button', { name: 'Diesen Ordner nehmen' }).click();
  await link.waitFor({ state: 'detached' });
  await eventually(async () => (await app.apiOk('GET', '/api/projects')).some((p) => p.folder === 'Projekt' && p.workdir === repo), 5000, 'project saved');
  await treeRow(page, 'Projekt').locator('[aria-label="Mit Arbeitsordner verknüpft"]').waitFor();

  await treeRow(page, 'Projekt').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Neu/ }).first().hover();
  await page.getByRole('menuitem', { name: 'Chat', exact: true }).click();
  const projChat = await eventually(async () => (await fs.readdir(app.abs('Projekt'))).find((n) => n.endsWith('.chat')), 8000, 'chat in the project folder');
  const PC = `Projekt/${projChat}`;
  const pTab = page.locator('.chat-view.mode-tab');
  await pTab.waitFor();
  assert.equal((await app.readJson(PC)).provider, 'demo');
  await pTab.getByRole('textbox', { name: 'Nachricht' }).fill('Leg eine datei an.');
  await pTab.getByRole('textbox', { name: 'Nachricht' }).press('Enter');
  const turnA = (await app.waitChat(PC, (c) => c.messages.at(-1)?.role === 'assistant' && c.messages.at(-1).status === 'done' && c.messages.at(-1).changes, 'turn with changes')).messages.at(-1);
  assert.deepEqual(turnA.changes.files.map((f) => f.path), ['demo-notiz.md']);
  assert.ok(turnA.changes.checkpoint, 'turn has a checkpoint');
  const fileAfterTurn1 = await fs.readFile(path.join(repo, 'demo-notiz.md'), 'utf8');
  assert.equal(await app.exists('Projekt/demo-notiz.md'), false, 'the file is in the repo, not in the vault folder');
  const changes = pTab.locator('.changes-main');
  await changes.waitFor();
  assert.match(await changes.innerText(), /1 Datei angelegt/);
  await changes.click();
  await page.locator('.dv-panel').waitFor();
  await page.locator('.dv-file[data-path="demo-notiz.md"]').click();
  const addRow = page.locator('.dv-row[data-kind="add"]').first();
  await addRow.waitFor();
  await snap('g-diff');
  await addRow.locator('.dv-nums').hover();
  const plus = await addRow.locator('.dv-add').boundingBox();
  await page.mouse.click(plus.x + plus.width / 2, plus.y + plus.height / 2);
  await page.keyboard.type('Die Überschrift gefällt mir nicht.');
  await page.keyboard.press('Control+Enter');
  await page.locator('.dv-note:not(.dv-editor)').waitFor();
  await page.getByRole('button', { name: 'An den Agenten senden' }).click();
  await page.locator('.dv-panel').waitFor({ state: 'detached' });
  const reviewed = await app.waitChat(PC, (c) => c.messages.some((m) => m.role === 'user' && m.via?.kind === 'review') && c.messages.at(-1).role === 'assistant' && c.messages.at(-1).status === 'done', 'review message sent and answered');
  const review = reviewed.messages.find((m) => m.via?.kind === 'review');
  assert.match(review.text, /^Anmerkungen zu deinen Änderungen:/);
  assert.match(review.text, /demo-notiz\.md/);
  assert.match(review.text, /Die Überschrift gefällt mir nicht\./);
  await pTab.locator('.msg-user', { hasText: 'Anmerkungen zu deinen Änderungen' }).waitFor();
  await snap('g-review');
  // The review text says "Dateien", which the demo agent takes as its keyword: it rewrote the file in a second turn.
  const reviewTurn = reviewed.messages.at(-1);
  assert.deepEqual(reviewTurn.changes?.files.map((f) => f.path), ['demo-notiz.md'], 'the review turn changed the file again');
  const rows = pTab.locator('.changes-row');
  assert.equal(await rows.count(), 2);
  // Undo from the newest turn back: first the rewrite (the file returns to what turn 1 wrote), then turn 1 (the file is gone).
  await rows.nth(1).getByRole('button', { name: 'Rückgängig' }).click();
  await eventually(async () => (await fs.readFile(path.join(repo, 'demo-notiz.md'), 'utf8')) === fileAfterTurn1, 8000, 'file back to the turn-1 text');
  await rows.nth(1).locator('.changes-note', { hasText: 'rückgängig gemacht' }).waitFor();
  await rows.nth(0).getByRole('button', { name: 'Rückgängig' }).click();
  await eventually(async () => !(await fs.stat(path.join(repo, 'demo-notiz.md')).then(() => true, () => false)), 8000, 'file gone after "Zug rückgängig"');
  await rows.nth(0).locator('.changes-note', { hasText: 'rückgängig gemacht' }).waitFor();
  const afterUndo = await app.chat(PC);
  assert.equal(afterUndo.messages.find((m) => m.id === turnA.id).changes.undone, true);
  assert.equal(afterUndo.messages.find((m) => m.id === reviewTurn.id).changes.undone, true);
  await snap('g-undone');
  assert.equal(git('status', '--porcelain').toString().trim(), '', 'the repo is clean again');

  step('h: Flow: Vorlage „Plan → Bau → Prüfung“, starten, eine Runde Nachbessern (FAIL, dann PASS), Ergebnis, Protokoll');
  assert.equal((await app.apiOk('GET', '/api/settings')).defaultProvider, 'demo', 'the flow chats start on the demo agent');
  await page.getByRole('tab', { name: /Board/ }).click();
  await view.waitFor();
  const vbox = await pointerOnEmptyCanvas();
  await page.mouse.wheel(0, 700); // everything moves out of view: free space for the flow
  await frames(page);
  await page.mouse.click(vbox.x + 120, vbox.y + 160, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Neuer Flow' }).hover();
  await page.getByRole('menuitem', { name: 'Arbeitsweise wählen …' }).click();
  const modes = page.getByRole('dialog', { name: 'Agenten zusammenarbeiten lassen' });
  await modes.getByRole('option', { name: /^Plan → Bau → Prüfung/ }).click();
  await modes.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await modes.waitFor({ state: 'detached' });
  // Made without a task, the flow opens its start field by itself; this station starts from the name bar below.
  await page.getByRole('textbox', { name: 'Womit soll der Flow starten?' }).press('Escape');
  const flowGroup = await eventually(async () => (await readBoard()).nodes.find((n) => n.type === 'group' && n.flow), 8000, 'flow frame in the board file');
  const board = await readBoard();
  const members = board.nodes.filter((n) => n.type === 'file' && n.x >= flowGroup.x && n.y >= flowGroup.y && n.x + n.width <= flowGroup.x + flowGroup.width && n.y + n.height <= flowGroup.y + flowGroup.height);
  assert.equal(members.filter((n) => n.file.endsWith('.chat')).length, 3, 'three chats inside the flow frame');
  const resultNode = members.find((n) => n.file.endsWith('.md'));
  assert.ok(resultNode, 'a result note inside the frame');
  assert.ok(board.edges.filter((e) => members.some((m) => m.id === e.fromNode)).length >= 4, 'arrows plan → build → check, FAIL back, PASS to the result');
  for (const n of members.filter((m) => m.file.endsWith('.chat'))) assert.equal((await app.readJson(n.file)).provider, 'demo');
  await view.focus();
  await page.keyboard.press('Shift+!');
  const bar = page.locator(`.canvas-group[data-id="${flowGroup.id}"] .canvas-group-bar`);
  await bar.waitFor();
  await bar.locator('.flow-state').getByText('bereit').waitFor();
  await snap('h-flow-ready');
  await bar.hover();
  await page.getByRole('button', { name: 'Flow starten' }).click();
  const startBox = page.getByRole('textbox', { name: 'Womit soll der Flow starten?' });
  await startBox.fill('Entwirf einen Plan für ein Haustier-Tagebuch.');
  await startBox.press('Enter');
  // Asked for a verdict, the demo agent ends with FAIL the first time and PASS after the rework: the flow runs one
  // round back to the builder and finishes by itself. (The "wartet auf dich" popover and its decisions: flow.e2e, connect.e2e.)
  await bar.locator('.flow-state', { hasText: 'fertig' }).waitFor({ timeout: 60_000 });
  for (const key of ['Planer', 'Bauer', 'Prüfer']) {
    const node = members.find((m) => m.file.includes(key));
    const c = await app.readJson(node.file);
    assert.ok(c.messages.some((m) => m.role === 'assistant' && m.text.includes('Demo-Agent')), `${key} answered`);
  }
  await snap('h-flow-done');
  await eventually(async () => /PASS\s*$/.test(await app.readText(resultNode.file)), 20_000, 'result note has the accepted answer');
  await bar.locator('.flow-state', { hasText: 'fertig' }).waitFor({ timeout: 20_000 });
  assert.equal((await app.apiOk('GET', `/api/flows/waiting?canvas=${encodeURIComponent(BOARD)}&groupId=${flowGroup.id}`)).length, 0);
  await bar.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Protokoll' }).click();
  const log = page.locator('.flow-log');
  await log.waitFor();
  await log.locator('.flow-run').first().waitFor();
  assert.ok((await log.locator('.flow-log-row').count()) >= 4, 'the log lists the hops of the run');
  const logText = await log.innerText();
  assert.match(logText, /Lauf/);
  assert.match(logText, /Prüfer → Bauer/, 'one round back to the builder');
  assert.match(logText, /Prüfer → Ergebnis/);
  await eventually(async () => (await log.evaluate((el) => getComputedStyle(el).opacity)) === '1', 3000, 'log panel finished sliding in');
  await snap('h-flow-log');
  // With the frame selected, the first Esc only clears the selection; the second closes the log.
  await page.keyboard.press('Escape');
  if (await log.isVisible()) await page.keyboard.press('Escape');
  await log.waitFor({ state: 'detached' });

  step('i: Befehlspalette: Verbrauch zeigen, Volltextsuche öffnet den Chat');
  await runCommand(page, 'Verbrauch zeigen');
  await page.waitForSelector('[data-panel-host] .stats');
  const stat = async () => (await page.locator('[data-panel-host] .stat-value').allTextContents()).map((t) => t.trim());
  await eventually(async () => Number((await stat())[2]?.replace(/\./g, '')) > 0, 5000, 'turns counted');
  const [cost, tokens, turns] = await stat();
  const num = (t) => Number(t.replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, '')) * (/k$/.test(t) ? 1000 : 1);
  assert.ok(num(tokens) > 0, `tokens > 0 (${tokens})`);
  assert.ok(Number(turns.replace(/\./g, '')) >= 10, `turns counted (${turns})`);
  assert.ok(/[1-9]/.test(cost) || /</.test(cost), `cost shown (${cost})`);
  const usage = await app.apiOk('GET', '/api/usage?days=30');
  assert.ok(usage.total.turns >= 10 && usage.total.outputTokens > 0, 'the server counts the same turns');
  await page.locator('[data-panel-host] .chart g[data-day]').first().waitFor();
  const usagePanel = page.locator('[data-panel-host] .panel');
  await eventually(async () => { const b = await usagePanel.boundingBox(); return b && b.x + b.width <= 1441; }, 3000, 'usage panel finished sliding in');
  await snap('i-usage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-panel-host]', { state: 'detached' });

  const searchChat = async () => {
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Befehlspalette' });
    await palette.getByRole('combobox', { name: 'Suchen' }).fill('umgesehen'); // a word from the demo agent's answer
    await page.keyboard.press('Shift+Enter');
    const hit = palette.getByRole('option').filter({ has: page.locator('.palette-detail', { hasText: /^Beispiel$/ }) }).filter({ has: page.locator('.palette-name', { hasText: /^Chat$/ }) }).first();
    await hit.waitFor();
    return { palette, hit };
  };
  const activeTab = () => page.locator('.tab.is-active').getAttribute('data-tab-path');
  // The board is open and shows the chat: the hit takes you to it there (the element is selected).
  let found = await searchChat();
  await snap('i-search');
  await found.hit.click();
  await found.palette.waitFor({ state: 'detached' });
  await page.locator(`.canvas-node[data-id="${chat1.id}"].is-selected`).waitFor();
  assert.equal(await activeTab(), BOARD);
  // Without an open canvas that shows it, the hit opens the chat itself.
  await page.locator(`.tab[data-tab-path="${BOARD}"]`).getByRole('button', { name: 'Tab schließen' }).click();
  await page.locator(`.tab[data-tab-path="${BOARD}"]`).waitFor({ state: 'detached' });
  found = await searchChat();
  await found.hit.click();
  await found.palette.waitFor({ state: 'detached' });
  await eventually(async () => (await activeTab()) === chat1.file, 5000, 'the hit opened the chat as the active tab');
  await page.locator('.chat-view.mode-tab .msg-ai', { hasText: 'umgesehen' }).first().waitFor();

  step('j: Neustart: Server stoppen, mit derselben Vault starten, Seite neu laden');
  // A turn is open (the agent asks a question) while the server stops: it must end as "stopped", not hang.
  const { messageId: runningId } = await app.apiOk('POST', '/api/chats/send', { path: chat2.file, text: 'Stell mir bitte eine frage.' });
  const asking = await app.waitStatus(chat2.file, 'waiting');
  assert.equal(asking.pending?.[0]?.kind, 'question');
  const before = {
    chat1: await app.readJson(chat1.file),
    focus: await app.readJson(`Beispiel/${focusFile}`),
    board: await readBoard(),
    flowLog: await app.apiOk('GET', `/api/flows/log?canvas=${encodeURIComponent(BOARD)}&groupId=${flowGroup.id}`),
    cardData: (await app.apiOk('GET', `/api/cards/data?path=${encodeURIComponent('Beispiel/Zähler.html')}`)).data,
  };
  app = await app.restart();
  await setApp(app);
  assert.notEqual(app.baseUrl, undefined);
  const interrupted = await app.waitChat(chat2.file, (c) => c.messages.find((m) => m.id === runningId)?.status === 'stopped', 'interrupted turn is "stopped"');
  assert.match(interrupted.messages.find((m) => m.id === runningId).error ?? '', /Neustart/);
  assert.equal(interrupted.pending?.length ?? 0, 0, 'the open question is gone');
  assert.deepEqual((await app.readJson(chat1.file)).messages.map((m) => m.id), before.chat1.messages.map((m) => m.id), 'chat history unchanged on disk');
  assert.deepEqual(await app.readJson(`Beispiel/${focusFile}`), before.focus);
  assert.deepEqual(await readBoard(), before.board);
  assert.deepEqual(await app.apiOk('GET', `/api/flows/log?canvas=${encodeURIComponent(BOARD)}&groupId=${flowGroup.id}`), before.flowLog, 'flow log survives');
  assert.deepEqual((await app.apiOk('GET', `/api/cards/data?path=${encodeURIComponent('Beispiel/Zähler.html')}`)).data, before.cardData);
  assert.ok((await app.apiOk('GET', '/api/projects')).some((p) => p.folder === 'Projekt' && p.workdir === repo), 'project link survives');
  await page.reload();
  await treeRow(page, 'Beispiel').waitFor();
  // The board is back, with the flow and the card.
  await openTab(page, BOARD);
  await view.waitFor();
  await page.locator('.canvas-node').nth(8).waitFor();
  await view.focus();
  await page.keyboard.press('Shift+!');
  await page.locator(`.canvas-group[data-id="${flowGroup.id}"] .flow-bar`).waitFor();
  await page.frameLocator(`.canvas-node[data-id="${cardNode.id}"] iframe.card-frame`).locator('#count').getByText('3', { exact: true }).waitFor();
  // A chat shows its history again, with steps and the closing line.
  await openTab(page, chat1.file);
  const back = page.locator('.chat-view.mode-tab');
  await back.locator('.msg-user', { hasText: 'Hallo, sieh dir bitte kurz um.' }).waitFor();
  await back.locator('.foot-info', { hasText: 'Tokens' }).first().waitFor();
  assert.ok(await back.locator('.fold-row').count() >= 1, 'steps are still folded under the answers');
  // The focus file opens with its layout.
  await openTab(page, `Beispiel/${focusFile}`);
  await eventually(async () => (await page.locator('.focus-tile, .stage-small').count()) >= 2, 8000, 'focus tiles back');
  await page.locator('.stage-small').first().waitFor(); // the layout "Bühne" was saved in the file
  // The interrupted chat is stopped in the interface too.
  await openTab(page, chat2.file);
  await page.locator('.chat-view.mode-tab').getByText('Gestoppt').waitFor();
  assert.equal(await page.getByRole('group', { name: 'Rückfrage' }).count(), 0, 'no stale question card');
  await snap('j-after-restart');
});
