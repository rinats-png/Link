// Shell: sidebar context menu, rename, delete + undo, drag-and-drop, project dialog, command palette,
// settings (theme/accent survive reload), split view, "Braucht dich" / "Weiter" with simulated activity.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, eventually, startApp } from './harness.mjs';

const app = await startApp();
const browser = await chromium.launch();
const exists = (rel) =>
  fs.access(path.join(app.vault, rel)).then(
    () => true,
    () => false,
  );
const api = async (method, url, body) => {
  const res = await fetch(app.baseUrl + url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
};
let page;
const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-shell-work-'));

try {
  // A chat that the page will see as "waiting" and one as "working" (the stub server reports no activity).
  const waitingChat = (await api('POST', '/api/vault/create', { folder: '', kind: 'chat', name: 'Wartender Chat' })).json.path;
  const workingChat = (await api('POST', '/api/vault/create', { folder: '', kind: 'chat', name: 'Arbeitender Chat' })).json.path;
  const now = Date.now();
  let activity = [
    { path: waitingChat, name: 'Wartender Chat', provider: 'demo', status: 'waiting', since: now - 120_000, request: { id: 'r1', kind: 'permission', tool: 'Bash', summary: 'npm test ausführen', at: now - 120_000 } },
    { path: workingChat, name: 'Arbeitender Chat', provider: 'demo', status: 'working', since: now - 60_000, line: 'Liest src/index.ts' },
  ];

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: [] });
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await ctx.addInitScript(() => {
    // Simulated browser notifications while the window "is in the background".
    window.__notes = [];
    window.Notification = class {
      static permission = 'granted';
      static requestPermission() {
        return Promise.resolve('granted');
      }
      constructor(title, options) {
        window.__notes.push({ title, options });
      }
      close() {}
    };
    document.hasFocus = () => false;
    // Records what the sidebar rows put on a drag.
    window.__drag = null;
    document.addEventListener('dragstart', (e) => {
      window.__drag = { types: [...e.dataTransfer.types], effect: e.dataTransfer.effectAllowed, path: e.dataTransfer.getData('application/x-tessera-path'), paths: e.dataTransfer.getData('application/x-tessera-paths') };
    });
  });
  let wsRoute;
  await page.route('**/api/activity', (route) => route.fulfill({ json: activity }));
  // The real server may push its own activity; keep the simulated list authoritative.
  await page.routeWebSocket(/\/ws$/, (ws) => {
    wsRoute = ws;
    const server = ws.connectToServer();
    server.onMessage((message) => {
      if (typeof message === 'string' && message.includes('"type":"activity"')) return;
      ws.send(message);
    });
    ws.onMessage((message) => server.send(message));
  });
  await page.goto(app.baseUrl);

  const tree = page.getByRole('tree', { name: 'Dateien' });
  const row = (p) => tree.locator(`[data-path="${p}"]`);
  // Empty area at the bottom of the tree.
  const rightClickEmpty = async () => {
    const box = await page.locator('.sidebar-tree').boundingBox();
    await page.mouse.click(box.x + 120, box.y + box.height - 12, { button: 'right' });
  };
  await row('Willkommen.md').waitFor();

  // ── Start view without tabs ──
  await page.locator('.start-view').waitFor();
  await page.getByRole('button', { name: 'Projekt anlegen' }).waitFor();

  // ── Braucht dich / Weiter ──
  const needs = page.getByRole('region', { name: 'Braucht dich' });
  await needs.waitFor();
  assert.equal((await needs.locator('.badge').textContent()).trim(), '1');
  assert.match(await needs.innerText(), /npm test ausführen/);
  const next = page.getByRole('region', { name: 'Weiter' });
  assert.match(await next.innerText(), /Liest src\/index\.ts/);
  assert.match(await page.title(), /^\(1\) /);
  assert.ok((await row(waitingChat).locator('.dot[data-status="waiting"]').count()) === 1, 'waiting dot in tree');
  assert.ok((await row(workingChat).locator('.dot[data-status="working"]').count()) === 1, 'working dot in tree');
  await needs.getByRole('button', { name: /Wartender Chat/ }).click(); // reveal → tab
  await page.getByRole('tab', { name: /Wartender Chat/ }).waitFor();
  await page.getByRole('tab', { name: /Wartender Chat/ }).locator('.dot[data-status="waiting"]').waitFor();
  await page.getByRole('button', { name: 'Tab schließen' }).first().click();
  await page.locator('.start-view').waitFor();

  // ── Context menu of the empty area → Neu → Notiz ──
  await rightClickEmpty();
  await page.getByRole('menuitem', { name: /^Neu ›/ }).hover();
  await page.getByRole('menuitem', { name: 'Notiz', exact: true }).click();
  await eventually(() => exists('Notiz.md'), 5000, 'new note file');
  await page.getByRole('tab', { name: /Notiz/ }).waitFor();
  await row('Notiz.md').waitFor();
  assert.ok((await page.locator('.pathbar').innerText()).includes('Notiz'), 'path bar shows the note');

  // ── Rename in place (context menu) ──
  await row('Notiz.md').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Umbenennen' }).click();
  const input = tree.getByRole('textbox', { name: 'Neuer Name' });
  await input.fill('Plan:Ein/Aus'); // invalid characters are dropped quietly
  assert.equal(await input.inputValue(), 'PlanEinAus');
  await input.fill('Umbenannt');
  await input.press('Enter');
  await eventually(() => exists('Umbenannt.md'), 5000, 'renamed file');
  assert.equal(await exists('Notiz.md'), false);
  await page.getByRole('tab', { name: /Umbenannt/ }).waitFor(); // tab followed the rename

  // F2 on the focused row, Esc cancels.
  await row('Umbenannt.md').focus();
  await page.keyboard.press('F2');
  await tree.getByRole('textbox', { name: 'Neuer Name' }).fill('Nicht');
  await page.keyboard.press('Escape');
  assert.equal(await exists('Nicht.md'), false);
  await row('Umbenannt.md').waitFor();

  // ── Delete without asking, then undo ──
  await row('Umbenannt.md').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Löschen' }).click();
  await eventually(async () => !(await exists('Umbenannt.md')), 5000, 'deleted');
  const toast = page.locator('.toast', { hasText: '„Umbenannt“ gelöscht' });
  await toast.waitFor();
  await toast.getByRole('button', { name: 'Rückgängig' }).click();
  await eventually(() => exists('Umbenannt.md'), 5000, 'restored by undo');
  await row('Umbenannt.md').waitFor();

  // A working chat cannot be deleted.
  await row(workingChat).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Löschen' }).click();
  await page.locator('.toast', { hasText: 'arbeitet gerade' }).waitFor();
  assert.ok(await exists(workingChat), 'working chat still there');

  // ── Drag and drop: move into a folder ──
  await rightClickEmpty();
  await page.getByRole('menuitem', { name: /^Neu ›/ }).hover();
  await page.getByRole('menuitem', { name: 'Ordner', exact: true }).click();
  const folderInput = tree.getByRole('textbox', { name: 'Neuer Name' });
  await folderInput.fill('Ziel');
  await folderInput.press('Enter');
  await row('Ziel').waitFor();
  await row('Umbenannt.md').dragTo(row('Ziel'));
  await eventually(() => exists('Ziel/Umbenannt.md'), 5000, 'moved by drag and drop');
  assert.equal(await exists('Umbenannt.md'), false);
  await page.locator('.toast', { hasText: 'verschoben' }).getByRole('button', { name: 'Rückgängig' }).waitFor();

  assert.deepEqual(await page.evaluate(() => window.__drag.types.includes('application/x-tessera-path')), true, 'drag carries the path type');
  assert.equal(await page.evaluate(() => window.__drag.effect), 'copyMove');
  assert.equal(await page.evaluate(() => window.__drag.path), 'Umbenannt.md');

  // Reorder inside the folder: put the second note before the first.
  await api('POST', '/api/vault/create', { folder: 'Ziel', kind: 'note', name: 'Zweite' });
  await row('Ziel/Zweite.md').waitFor();
  const order = async () => (await api('GET', '/api/vault/tree')).json.children.find((c) => c.path === 'Ziel').children.map((c) => c.name);
  assert.deepEqual(await order(), ['Umbenannt', 'Zweite']);
  const target = await row('Ziel/Umbenannt.md').boundingBox();
  await row('Ziel/Zweite.md').dragTo(row('Ziel/Umbenannt.md'), { targetPosition: { x: 60, y: 3 } });
  await eventually(async () => (await order()).join() === 'Zweite,Umbenannt', 5000, 'reordered');
  assert.ok(target);

  // ── Link a working folder through the dialog ──
  await row('Ziel').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Arbeitsordner verknüpfen/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Arbeitsordner verknüpfen' });
  const pathLine = dialog.getByRole('textbox', { name: 'Pfad des Arbeitsordners' });
  await pathLine.fill(path.join(workdir, 'gibt-es-nicht'));
  await pathLine.press('Enter');
  await eventually(async () => (await dialog.locator('.link-error').innerText()).length > 0, 5000, 'server error in dialog line');
  await pathLine.fill(workdir);
  await pathLine.press('Enter');
  await eventually(async () => (await dialog.locator('.link-error').innerText()) === '', 5000, 'error cleared');
  await dialog.getByRole('button', { name: 'Nach oben' }).click();
  await eventually(async () => (await dialog.getByRole('textbox', { name: 'Pfad des Arbeitsordners' }).inputValue()) === path.dirname(workdir), 5000, 'went up');
  await dialog.getByRole('button', { name: path.basename(workdir) }).click();
  await dialog.getByRole('button', { name: 'Diesen Ordner nehmen' }).click();
  await dialog.waitFor({ state: 'detached' });
  await eventually(async () => (await api('GET', '/api/projects')).json.some((p) => p.folder === 'Ziel' && p.workdir === workdir), 5000, 'project saved');
  await row('Ziel').locator('[aria-label="Mit Arbeitsordner verknüpft"]').waitFor();
  assert.equal(await row('Ziel').getAttribute('title'), workdir);
  await row('Ziel').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Verknüpfung lösen' }).click();
  await eventually(async () => !(await api('GET', '/api/projects')).json.some((p) => p.folder === 'Ziel'), 5000, 'unlinked');

  // ── Command palette: open a file, run a command, restore something deleted ──
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Befehlspalette' });
  await palette.waitFor();
  await palette.getByRole('combobox').fill('willk');
  await palette.getByRole('option', { name: /Willkommen/ }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: /Willkommen/ }).waitFor();
  await palette.waitFor({ state: 'detached' });

  await page.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('einstellungen');
  await page.keyboard.press('Enter');
  const settings = page.getByRole('dialog', { name: 'Einstellungen' });
  await settings.waitFor();
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'detached' });

  await api('DELETE', '/api/vault/file?path=' + encodeURIComponent('Ziel/Zweite.md'));
  await eventually(async () => !(await exists('Ziel/Zweite.md')), 5000, 'deleted via api');
  await page.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('zweite');
  await palette.getByRole('option', { name: /Wiederherstellen „Zweite“/ }).click();
  await eventually(() => exists('Ziel/Zweite.md'), 5000, 'restored from the palette');
  await page.getByRole('tab', { name: /Zweite/ }).waitFor();

  // Search everywhere: either results or the "not available yet" line, never an error page.
  await page.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('Willkommen');
  await page.keyboard.press('Shift+Enter');
  await eventually(async () => {
    const text = await palette.locator('.palette-list').innerText();
    return /noch nicht verfügbar|Nichts gefunden|Willkommen/.test(text) && !/Suche läuft/.test(text);
  }, 8000, 'full-text search outcome');
  await page.keyboard.press('Escape');

  // Shortcut list
  await page.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('Tastenkürzel');
  await page.keyboard.press('Enter');
  await palette.getByRole('option', { name: /Seitenleiste/ }).waitFor();
  await page.keyboard.press('Escape');

  // ── Sidebar toggle ──
  await page.keyboard.press('Control+b');
  await page.locator('.sidebar').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+b');
  await page.locator('.sidebar').waitFor();

  // ── Sidebar width: drag the edge, it is remembered; collapse all ──
  const widthBefore = (await page.locator('.sidebar').boundingBox()).width;
  const edge = await page.getByRole('separator', { name: 'Breite der Seitenleiste' }).boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 300);
  await page.mouse.down();
  await page.mouse.move(edge.x + 100, edge.y + 300, { steps: 6 });
  await page.mouse.up();
  const widthAfter = (await page.locator('.sidebar').boundingBox()).width;
  assert.ok(widthAfter > widthBefore + 60, `sidebar wider (${widthBefore} → ${widthAfter})`);
  await page.getByRole('button', { name: 'Alle zuklappen' }).click();
  await eventually(async () => (await row('Ziel/Zweite.md').count()) === 0, 3000, 'folders collapsed');
  await row('Ziel').click(); // opens again

  // ── Sidebar filter ──
  const filter = page.getByRole('searchbox', { name: 'Vault filtern' });
  await filter.fill('zweite');
  await row('Ziel/Zweite.md').waitFor();
  assert.equal(await row('Willkommen.md').count(), 0);
  await filter.press('Escape');
  await row('Willkommen.md').waitFor();

  // ── Settings: theme and accent apply at once and survive a reload ──
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await settings.getByRole('button', { name: 'Hell', exact: true }).click();
  await page.locator('html[data-theme="light"]').waitFor();
  await settings.getByRole('button', { name: 'Dunkel', exact: true }).click();
  await page.locator('html[data-theme="dark"]').waitFor();
  await settings.getByRole('button', { name: 'Seegrün' }).click();
  await eventually(async () => (await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))) === '#62b59c', 3000, 'accent applied');
  await settings.getByRole('button', { name: 'Neue Chats' }).click();
  await settings.getByRole('radio', { name: /Immer fragen/ }).waitFor();
  await settings.getByRole('button', { name: 'Modell-Routing' }).click();
  // A select when the server lists models for the default AI, a text field otherwise.
  const planner = settings.getByLabel(/^Planer/);
  let plannerValue = 'mein-planer';
  if ((await planner.evaluate((e) => e.tagName)) === 'SELECT') {
    plannerValue = await planner.evaluate((e) => [...e.options].map((o) => o.value).filter((v) => v !== e.value).pop() ?? e.value);
    await planner.selectOption(plannerValue);
  } else {
    await planner.fill(plannerValue);
    await planner.press('Enter');
  }
  await settings.getByRole('button', { name: 'KIs' }).click();
  await settings.getByRole('button', { name: 'Neu prüfen' }).click();
  await settings.getByRole('button', { name: 'Benachrichtigungen' }).click();
  await settings.getByRole('switch').waitFor();
  await settings.getByRole('button', { name: 'Über' }).click();
  await settings.getByText(app.vault.slice(-20), { exact: false }).first().waitFor();
  await page.keyboard.press('Escape');
  await page.reload();
  await row('Willkommen.md').waitFor();
  assert.equal(Math.round((await page.locator('.sidebar').boundingBox()).width), Math.round(widthAfter), 'sidebar width remembered');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent')), '#62b59c');
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await settings.getByRole('button', { name: 'Modell-Routing' }).click();
  assert.equal(await settings.getByLabel(/^Planer/).inputValue(), plannerValue);
  await settings.getByRole('button', { name: 'Aussehen' }).click();
  await settings.getByRole('button', { name: 'Hell', exact: true }).click();
  await page.locator('html[data-theme="light"]').waitFor();
  await settings.getByRole('button', { name: 'Kupfer' }).click();
  await settings.getByRole('button', { name: 'Dunkel', exact: true }).click();
  await page.keyboard.press('Escape');

  // ── Tabs and split view ──
  await row('Willkommen.md').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rechts daneben öffnen' }).click();
  const splitPane = page.locator('.pane[data-pane="split"]');
  await splitPane.waitFor();
  await splitPane.getByRole('tab', { name: /Willkommen/ }).waitFor();
  const widthOf = async (sel) => (await page.locator(sel).boundingBox()).width;
  const handle = page.getByRole('separator', { name: 'Trenner der geteilten Ansicht' });
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 300, { steps: 8 });
  await page.mouse.up();
  assert.ok((await widthOf('.pane[data-pane="main"]')) > (await widthOf('.pane[data-pane="split"]')) + 100, 'divider dragged');
  await handle.dblclick();
  await eventually(async () => Math.abs((await widthOf('.pane[data-pane="main"]')) - (await widthOf('.pane[data-pane="split"]'))) < 4, 3000, 'divider balanced');

  // Move a tab to the other side from its menu, close others, history.
  const tab = page.locator('.pane[data-pane="main"]').getByRole('tab').last();
  await tab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Nach rechts verschieben' }).click();
  await eventually(async () => (await splitPane.getByRole('tab').count()) >= 2, 3000, 'tab moved right');
  await page.getByRole('button', { name: 'Geteilte Ansicht schließen' }).click();
  await splitPane.waitFor({ state: 'detached' });

  // Keyboard: close tab with Ctrl+W until the start view is back.
  const tabCount = () => page.getByRole('tab').count();
  while ((await tabCount()) > 0) await page.keyboard.press('Control+w');
  await page.locator('.start-view').waitFor();

  // Server-side rename (an agent, a script): the tab follows.
  await row('Ziel/Zweite.md').click();
  await page.getByRole('tab', { name: /Zweite/ }).waitFor();
  await api('POST', '/api/vault/move', { from: 'Ziel/Zweite.md', to: 'Ziel/Dritte.md' });
  await page.getByRole('tab', { name: /Dritte/ }).waitFor();

  // Several rows picked with Ctrl move together and carry both paths.
  await api('POST', '/api/vault/create', { folder: '', kind: 'folder', name: 'Sammlung' });
  await row('Sammlung').waitFor();
  await row('Ziel/Dritte.md').click();
  await row('Ziel/Umbenannt.md').click({ modifiers: ['Control'] });
  await row('Ziel/Dritte.md').dragTo(row('Sammlung'));
  await eventually(async () => (await exists('Sammlung/Dritte.md')) && (await exists('Sammlung/Umbenannt.md')), 5000, 'both selected rows moved');
  assert.equal(JSON.parse(await page.evaluate(() => window.__drag.paths)).length, 2);

  // A tab dropped on the right half of the workspace splits the view; Ctrl+\ toggles it.
  const ws = await page.locator('.workspace').boundingBox();
  await page.locator('.pane[data-pane="main"] [role="tab"]').first().dragTo(page.locator('.workspace'), { targetPosition: { x: ws.width * 0.8, y: 400 } });
  await splitPane.waitFor();
  await page.keyboard.press('Control+\\');
  await splitPane.waitFor({ state: 'detached' });

  // A canvas tab shows the status of the chats on it.
  await api('PUT', '/api/vault/file', {
    path: 'Karte.canvas',
    content: JSON.stringify({ nodes: [{ id: 'n1', type: 'file', file: waitingChat, x: 0, y: 0, width: 300, height: 200 }], edges: [] }),
  });
  await row('Karte.canvas').click();
  await page.getByRole('tab', { name: /Karte/ }).locator('.dot[data-status="waiting"]').waitFor();

  // Browser notifications: a chat that finishes while the window is in the background.
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await settings.getByRole('button', { name: 'Benachrichtigungen' }).click();
  await settings.getByRole('switch').click();
  await eventually(async () => (await settings.getByRole('switch').getAttribute('aria-checked')) === 'true', 3000, 'notifications on');
  await page.keyboard.press('Escape');
  activity = [activity[0], { ...activity[1], status: 'done', since: Date.now(), line: 'Alles erledigt' }];
  wsRoute.close(); // the client reconnects and reloads the activity
  await eventually(async () => (await page.evaluate(() => window.__notes)).some((n) => /Arbeitender Chat ist fertig/.test(n.title)), 10000, 'notification for the finished chat');

  // ?open= window
  const popup = await ctx.newPage();
  await popup.goto(`${app.baseUrl}/?open=${encodeURIComponent('Willkommen.md')}`);
  await popup.getByRole('tab', { name: /Willkommen/ }).waitFor();
  assert.equal(await popup.getByRole('tab').count(), 1);
  await popup.close();

  assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`);
  console.log('shell: ok');
} catch (err) {
  if (process.env.E2E_FAIL_SHOT && page) await page.screenshot({ path: process.env.E2E_FAIL_SHOT }).catch(() => {});
  throw err;
} finally {
  await browser.close();
  await app.stop();
  await fs.rm(workdir, { recursive: true, force: true });
}
