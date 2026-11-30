// Change view: a real demo turn in a linked Git repo writes a file; the panel opens via the 'open-diff'
// request (test hook window.__tesseraDiff), shows the file, takes a line comment and sends it as a review.
// Before <DiffHost /> is mounted in the app, the hook only exists on the dev page web/src/views/diff/dev.html
// (Vite dev server, i.e. E2E_BASE_URL); against a build without it the test reports that and skips.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, eventually, startApp } from './harness.mjs';

const app = await startApp();
const browser = await chromium.launch();
const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-e2e-repo-'));
const api = async (method, url, body) => {
  const res = await fetch(app.baseUrl + url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

try {
  // A small repository, linked as project folder "E2E Diff".
  const git = (...a) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', ...a], { cwd: repo });
  git('init', '-q');
  await fs.writeFile(path.join(repo, 'readme.md'), '# Projekt\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const folder = `E2E Diff ${Date.now()}`;
  await fs.mkdir(path.join(app.vault, folder), { recursive: true });
  assert.equal((await api('PUT', '/api/projects', { folder, workdir: repo })).status, 200);
  const chat = (await api('POST', '/api/vault/create', { folder, kind: 'chat', name: 'Agent' })).body.path;
  await api('PATCH', '/api/chats/meta', { path: chat, provider: 'demo', permission: 'full' });
  const { body: sent } = await api('POST', '/api/chats/send', { path: chat, text: 'Leg eine datei an' });
  const turn = await eventually(
    async () => {
      const c = JSON.parse(await fs.readFile(path.join(app.vault, chat), 'utf8'));
      const m = c.messages.find((x) => x.id === sent.messageId);
      return m && m.status === 'done' ? m : null;
    },
    20000,
    'demo turn',
  );
  assert.ok(turn.changes?.checkpoint, 'turn has a checkpoint');
  assert.deepEqual(turn.changes.files.map((f) => f.path), ['demo-notiz.md']);

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (err) => console.error('[pageerror]', err));
  const hasHook = async (url) => {
    await page.goto(url);
    return page
      .waitForFunction(() => !!window.__tesseraDiff, null, { timeout: 6000 })
      .then(() => true)
      .catch(() => false);
  };
  if (!(await hasHook(app.baseUrl + '/')) && !(await hasHook(app.baseUrl + '/src/views/diff/dev.html'))) {
    console.warn('⚠ diff.e2e: <DiffHost /> ist nicht eingehängt (web/src/views/diff/index.ts nicht importiert) — Oberflächenteil übersprungen.');
  } else {
    await page.evaluate(([c, m]) => window.__tesseraDiff.open(c, m), [chat, turn.id]);
    await page.waitForSelector('.dv-panel');
    await page.click('.dv-file[data-path="demo-notiz.md"]');
    await page.waitForSelector('.dv-row[data-kind="add"]');
    assert.equal(await page.locator('.dv-row[data-kind="add"]').count(), 3);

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
    await page.evaluate(([c, m]) => window.__tesseraDiff.open(c, m), [chat, turn.id]);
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
    console.log('diff.e2e: Panel, Kommentar und Review geprüft');
  }
} finally {
  await browser.close();
  await app.stop();
  await fs.rm(repo, { recursive: true, force: true });
}
