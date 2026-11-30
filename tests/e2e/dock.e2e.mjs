// Dock: Dateibaum mit Git-Status, Betrachter/Editor (Speichern, Änderungen von außen), Terminal (Sitzung überlebt Neuladen).
// Das Dock hängt (noch) nicht in der App: getestet wird die Testseite web/dock-test.html.
//   - ohne E2E_BASE_URL: startet Server und einen eigenen Vite-Dev-Server für die Testseite
//   - mit E2E_BASE_URL (Vite-URL einer laufenden Instanz, deren /api durchgereicht wird): nutzt diese
// Bilder: E2E_SHOTS=<Ordner> legt dock-*.png (1440×900) dort ab.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, chromium, eventually, startApp } from './harness.mjs';

const freePort = () =>
  new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

let vite = null;
let webUrl = process.env.E2E_BASE_URL;
if (!webUrl) process.env.E2E_SKIP_BUILD = '1';
const app = await startApp();
if (!webUrl) {
  const port = await freePort();
  vite = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--config', 'vite.config.ts', '--logLevel', 'warn', '--bypass-lock'], {
    cwd: ROOT,
    env: { ...process.env, PORT: new URL(app.baseUrl).port, VITE_PORT: String(port) },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  webUrl = `http://127.0.0.1:${port}`;
  await eventually(async () => (await fetch(webUrl + '/dock-test.html')).ok, 30000, 'vite');
}
const api = async (method, url, body) => {
  const res = await fetch(app.baseUrl + url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const shot = async (page, name) => process.env.E2E_SHOTS && (await page.screenshot({ path: path.join(process.env.E2E_SHOTS, `dock-${name}.png`) }));

/** Visible text of the active terminal (rows are separate divs, so use innerText). */
const termText = (page) => page.evaluate(() => document.querySelector('.dock-term:not([hidden]) .xterm-rows')?.innerText ?? '');
const waitTerm = (page, re, ms = 8000) => eventually(async () => re.test(await termText(page)), ms, `terminal ${re}`);
const repoRe = (repo, tail = '') => new RegExp(repo.replace(/[/\\.]/g, (c) => '\\' + c) + tail, 'm');

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-dock-'));
const repo = path.join(tmp, 'dock-demo');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, stdio: 'pipe' });
const browser = await chromium.launch();
let page;

try {
  // A small repository with every git state the tree shows.
  await fs.mkdir(path.join(repo, 'src', 'components'), { recursive: true });
  await fs.mkdir(path.join(repo, 'docs'), { recursive: true });
  const files = {
    'README.md': '# Dock Demo\n\nEin kleines Repo.\n',
    'package.json': '{\n  "name": "dock-demo",\n  "version": "1.0.0"\n}\n',
    'src/index.ts': "import { greet } from './greet';\n\nexport function main(name: string): string {\n  const message = greet(name);\n  console.log(message);\n  return message;\n}\n\nmain('Tessera');\n",
    'src/greet.ts': '// Builds the greeting.\nexport const greet = (name: string): string => `Hallo, ${name}!`;\n',
    'src/components/Button.tsx': "export const Button = () => <button className=\"btn\">OK</button>;\n",
    'docs/style.css': 'body { margin: 0; }\n',
    '.gitignore': '.env\n',
    '.env': 'TOKEN=geheim\n',
  };
  for (const [rel, text] of Object.entries(files)) await fs.writeFile(path.join(repo, rel), text);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'Start');
  await fs.appendFile(path.join(repo, 'src/greet.ts'), 'export const farewell = (n: string) => `Tschüss, ${n}`;\n');
  await fs.writeFile(path.join(repo, 'NOTES.txt'), 'Notizen\n');
  await fs.writeFile(path.join(repo, 'docs/new.md'), 'neu\n');
  await fs.rm(path.join(repo, 'docs/style.css'));

  await api('POST', '/api/vault/create', { folder: '', kind: 'folder', name: 'Demo' });
  assert.equal((await api('PUT', '/api/projects', { folder: 'Demo', workdir: repo })).status, 200);
  await api('POST', '/api/vault/create', { folder: 'Demo', kind: 'note', name: 'Notiz' });

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${webUrl}/dock-test.html?tab=Demo/Notiz.md`);

  // ── Dock opens with Ctrl+J, shows the tree with git letters ──
  assert.equal(await page.locator('.dock').isVisible(), false, 'dock starts closed');
  await page.keyboard.press('Control+j');
  await page.locator('.dock').waitFor({ state: 'visible' });
  await page.locator('.dock-title', { hasText: 'Demo' }).waitFor();
  await page.locator('.dock-row', { hasText: 'README.md' }).waitFor();
  const text = await page.locator('.dock-scroll').innerText();
  assert.ok(!text.includes('.env'), 'secrets are not listed');
  assert.ok(!text.includes('.git\n'), '.git is not listed');
  assert.match(await page.locator('.dock-head').innerText(), /main/);
  assert.match(await page.locator('.dock-head').innerText(), /4 geändert/);
  assert.equal(await page.locator('.dock-row', { hasText: 'NOTES.txt' }).locator('.dock-git').innerText(), 'U');
  await page.locator('.dock-row', { hasText: /^src/ }).click();
  await page.locator('.dock-row', { hasText: 'greet.ts' }).waitFor();
  assert.equal(await page.locator('.dock-row', { hasText: 'greet.ts' }).locator('.dock-git').innerText(), 'M');
  assert.equal(await page.locator('.dock-row', { hasText: /^src/ }).locator('.dock-gitdot').count(), 1, 'changed folder has a dot');
  // filter
  await page.locator('.dock-search-input').fill('butt');
  await page.locator('.dock-row', { hasText: 'README' }).waitFor({ state: 'detached' });
  await page.locator('.dock-search-input').fill('');
  await page.locator('.dock-row', { hasText: 'README.md' }).waitFor();
  await page.locator('.dock-row', { hasText: /^src/ }).click(); // collapse again
  // drag payload
  const payload = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.dock-row')].find((r) => r.textContent.includes('README.md'));
    const dt = new DataTransfer();
    row.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
    return { json: dt.getData('application/x-tessera-project-file'), plain: dt.getData('text/plain') };
  });
  assert.deepEqual(JSON.parse(payload.json), { folder: 'Demo', path: 'README.md' });
  assert.equal(payload.plain, path.join(repo, 'README.md'));
  await shot(page, 'files');

  // ── Viewer: open, edit, autosave ──
  await page.locator('.dock-row', { hasText: 'README.md' }).click();
  await page.locator('.cm-content').waitFor();
  assert.match(await page.locator('.cm-content').innerText(), /Ein kleines Repo/);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Zeile aus dem Test\n');
  await eventually(async () => (await fs.readFile(path.join(repo, 'README.md'), 'utf8')).includes('Zeile aus dem Test'), 6000, 'autosave');
  await page.locator('.dock-save', { hasText: 'Gespeichert' }).waitFor();
  // Ctrl+S writes at once
  await page.keyboard.type('sofort');
  await page.keyboard.press('Control+s');
  await eventually(async () => (await fs.readFile(path.join(repo, 'README.md'), 'utf8')).includes('sofort'), 1500, 'Ctrl+S');

  // ── a change from outside shows up in place ──
  await fs.writeFile(path.join(repo, 'README.md'), '# Von außen geändert\n');
  await eventually(async () => (await page.locator('.cm-content').innerText()).includes('Von außen geändert'), 9000, 'external change');
  assert.equal(await page.locator('.dock-changed').count(), 0);

  // ── unsaved text + outside change → bar ──
  await page.route('**/api/project/file', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('meins');
  await page.locator('.dock-save', { hasText: /Fehler|Ungespeichert/ }).waitFor({ timeout: 5000 });
  await fs.writeFile(path.join(repo, 'README.md'), '# Schon wieder\n');
  await page.locator('.dock-changed', { hasText: 'Die Datei wurde geändert' }).waitFor({ timeout: 9000 });
  await shot(page, 'viewer-changed');
  await page.unroute('**/api/project/file');
  await page.locator('.dock-changed button', { hasText: 'Neu laden' }).click();
  await eventually(async () => (await page.locator('.cm-content').innerText()).includes('Schon wieder'), 3000, 'reload');
  assert.ok(!(await page.locator('.cm-content').innerText()).includes('meins'));

  // ── open at a line (request from other modules, here via the store) ──
  assert.equal(await page.evaluate(() => window.__request('open-project-file', { folder: 'Demo/Unterordner', path: 'src/index.ts', line: 5 })), true);
  await page.locator('.cm-content', { hasText: 'console.log' }).waitFor();
  await page.locator('.cm-flash').waitFor({ timeout: 3000 });
  assert.match(await page.locator('.cm-flash').innerText(), /console\.log/);
  assert.equal(await page.locator('.dock-filetab').count(), 2, 'second file tab');
  await page.locator('.dock-filetab[aria-selected=true] .icon-btn').click();
  await page.locator('.cm-content', { hasText: 'Schon wieder' }).waitFor();
  // search in file
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+f');
  await page.locator('.cm-search input[name=search]').waitFor();
  await page.keyboard.press('Escape');

  // code file with syntax colours
  await page.locator('.dock-tab[title="Dateien"]').click();
  await page.locator('.dock-row', { hasText: /^src/ }).click();
  await page.locator('.dock-row', { hasText: 'index.ts' }).click();
  await page.locator('.cm-content', { hasText: 'greet' }).waitFor();
  await page.locator('.cm-gutters').waitFor();
  assert.ok((await page.locator('.cm-lineNumbers .cm-gutterElement').count()) >= 9, 'line numbers');
  await shot(page, 'viewer');

  // ── binary / image / secret ──
  assert.equal((await fetch(`${app.baseUrl}/api/project/file?folder=Demo&path=.env`)).status, 403);

  // ── Terminal ──
  await page.locator('.dock-tab[title="Terminal"]').click();
  await page.locator('.xterm').waitFor();
  await waitTerm(page, /dock-demo[#$] /); // shell is ready and started in the working folder
  await page.locator('.dock-term:not([hidden]) .xterm-helper-textarea').focus();
  await page.keyboard.type('echo tessera-ok');
  await page.keyboard.press('Enter');
  await waitTerm(page, /^tessera-ok$/m);
  await page.keyboard.type('cd src && pwd');
  await page.keyboard.press('Enter');
  await waitTerm(page, repoRe(repo, '/src$'));
  await shot(page, 'terminal');

  // second terminal and switching keeps both
  await page.locator('.dock-termtabs button[title="Neues Terminal"]').click();
  await page.locator('.dock-termtabs .dock-filetab', { hasText: 'Terminal 2' }).waitFor();
  await page.locator('.dock-term:not([hidden]) .xterm-helper-textarea').focus();
  await waitTerm(page, /dock-demo[#$] /);
  await page.keyboard.type('echo zwei');
  await page.keyboard.press('Enter');
  await waitTerm(page, /^zwei$/m);
  await page.locator('.dock-termtabs .dock-filetab-name', { hasText: 'Terminal 1' }).click();
  await waitTerm(page, /^tessera-ok$/m);
  // closing the dock and reopening keeps the screen
  await page.keyboard.press('Control+j');
  await page.locator('.dock').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+j');
  await waitTerm(page, /^tessera-ok$/m);

  // ── reload: sessions survive ──
  await page.reload();
  await page.locator('.dock').waitFor({ state: 'visible' });
  await page.locator('.dock-tab[title="Terminal"]').click();
  await waitTerm(page, /^tessera-ok$/m);
  await page.locator('.dock-term:not([hidden]) .xterm-helper-textarea').focus();
  await page.keyboard.type('echo $((6*7))');
  await page.keyboard.press('Enter');
  await waitTerm(page, /^42$/m); // same shell: still in src

  // ending a shell
  await page.keyboard.type('exit');
  await page.keyboard.press('Enter');
  await waitTerm(page, /Beendet · Enter startet neu/);
  await page.keyboard.press('Enter');
  await waitTerm(page, /dock-demo[#$] /);
  assert.ok(!/Beendet/.test(await termText(page)), 'fresh shell after restart');

  // ── light theme ──
  await page.goto(`${webUrl}/dock-test.html?tab=Demo/Notiz.md&theme=light`);
  await page.locator('.dock-tab[title="Dateien"]').click();
  await page.locator('.dock-row', { hasText: 'README.md' }).waitFor();
  await page.locator('.dock-row', { hasText: /^src/ }).click();
  await page.locator('.dock-row', { hasText: 'greet.ts' }).click();
  await page.locator('.cm-content', { hasText: 'farewell' }).waitFor();
  await shot(page, 'light');
  await page.locator('.dock-tab[title="Terminal"]').click();
  await waitTerm(page, /dock-demo[#$] /);
  await shot(page, 'terminal-light');

  assert.deepEqual(errors, [], 'no page errors: ' + errors.join(' | '));
  console.log('dock e2e passed');
} catch (err) {
  if (page && process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, 'dock-FAIL.png') }).catch(() => undefined);
  throw err;
} finally {
  await browser.close();
  vite?.kill('SIGTERM');
  await app.stop();
  await fs.rm(tmp, { recursive: true, force: true });
}
