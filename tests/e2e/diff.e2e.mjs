// Change view in the real app: a demo turn in a linked Git repo writes a file; the "1 Datei angelegt" row under the turn
// opens the panel, which shows the file, takes a line comment (draft survives closing) and sends it as a review.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, scenario, tempDir } from './harness.mjs';

const repo = await tempDir('tessera-e2e-repo-');

await scenario('diff', { demoSpeed: 6 }, async ({ app, browser, step }) => {
  step('Projekt mit Git-Repo, Demo-Zug legt eine Datei an');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', ...a], { cwd: repo });
  git('init', '-q');
  await fs.writeFile(path.join(repo, 'readme.md'), '# Projekt\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const folder = 'E2E Diff';
  await app.folder(folder);
  assert.equal((await app.api('PUT', '/api/projects', { folder, workdir: repo })).status, 200);
  const chat = await app.newChat(folder, 'Agent', { permission: 'full' });
  const turn = await app.sendAndWait(chat, 'Leg eine datei an', 20_000);
  assert.equal(turn.status, 'done');
  assert.ok(turn.changes?.checkpoint, 'turn has a checkpoint');
  assert.deepEqual(turn.changes.files.map((f) => f.path), ['demo-notiz.md']);

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${app.baseUrl}/?open=${encodeURIComponent(chat)}`);

  step('Änderungszeile öffnet das Panel');
  const changesRow = page.locator('.changes-main');
  await changesRow.waitFor();
  assert.match(await changesRow.innerText(), /1 Datei angelegt\s+\+3 −0/);
  await changesRow.click();
  await page.waitForSelector('.dv-panel');
  await page.click('.dv-file[data-path="demo-notiz.md"]');
  await page.waitForSelector('.dv-row[data-kind="add"]');
  assert.equal(await page.locator('.dv-row[data-kind="add"]').count(), 3);

  step('Zeile kommentieren, Entwurf überlebt Schließen, Review senden');
  // Comment on the first added line: hover the gutter, click "+", type, save.
  const row = page.locator('.dv-row[data-kind="add"]').first();
  await row.locator('.dv-nums').hover();
  const bb = await row.locator('.dv-add').boundingBox();
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.keyboard.type('Überschrift bitte auf Englisch');
  await page.keyboard.press('Control+Enter');
  await page.waitForSelector('.dv-note:not(.dv-editor)');
  assert.match(await page.locator('.dv-count').innerText(), /1 Anmerkung/);
  // Draft survives closing and reopening (sessionStorage).
  await page.keyboard.press('Escape');
  await page.waitForSelector('.dv-panel', { state: 'detached' });
  await changesRow.click();
  await page.waitForSelector('.dv-note:not(.dv-editor)');
  await page.fill('.dv-noteinput', 'Sonst passt es.');

  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith('/api/chats/review') && r.method() === 'POST'),
    page.click('.dv-foot .btn.primary'),
  ]);
  const body = JSON.parse(req.postData());
  assert.equal(body.path, chat);
  assert.equal(body.messageId, turn.id);
  assert.equal(body.note, 'Sonst passt es.');
  assert.deepEqual(body.comments, [{ file: 'demo-notiz.md', side: 'new', line: 1, quote: '# Demo-Notiz', text: 'Überschrift bitte auf Englisch' }]);
  await page.waitForSelector('.toast:has-text("Anmerkungen gesendet")');
  await page.waitForSelector('.dv-panel', { state: 'detached' });

  const review = await eventually(
    async () => {
      const c = JSON.parse(await fs.readFile(path.join(app.vault, chat), 'utf8'));
      return c.messages.find((m) => m.role === 'user' && m.via?.kind === 'review');
    },
    10000,
    'review message in chat',
  );
  assert.match(review.text, /^Anmerkungen zu deinen Änderungen:/);
  assert.match(review.text, /\*\*demo-notiz\.md\*\*\n- Zeile 1: `# Demo-Notiz`\n {2}Überschrift bitte auf Englisch/);
});
