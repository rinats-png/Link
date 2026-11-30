// Dock in the real app: file tree with git status, viewer/editor (saving, changes from outside), terminal (session survives reload).
// Opened like a user does: the dock button in the tab bar, Ctrl+J, and a project-file hit of the full-text search.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, scenario, shot, tempDir } from './harness.mjs';

/** Visible text of the active terminal (rows are separate divs, so use innerText). */
const termText = (page) => page.evaluate(() => document.querySelector('.dock-term:not([hidden]) .xterm-rows')?.innerText ?? '');
const waitTerm = (page, re, ms = 8000) => eventually(async () => re.test(await termText(page)), ms, `terminal ${re}`);
const repoRe = (repo, tail = '') => new RegExp(repo.replace(/[/\\.]/g, (c) => '\\' + c) + tail, 'm');

const tmp = await tempDir('tessera-dock-');
const repo = path.join(tmp, 'dock-demo');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, stdio: 'pipe' });

await scenario('dock', async ({ app, browser, step }) => {
  const api = app.api;
  let page;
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

  await app.folder('Demo');
  assert.equal((await api('PUT', '/api/projects', { folder: 'Demo', workdir: repo })).status, 200);
  await app.apiOk('POST', '/api/vault/create', { folder: 'Demo', kind: 'note', name: 'Notiz' });

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // `?open=` shows just this note in an isolated window; the project is the note's folder.
  await page.goto(`${app.baseUrl}/?open=${encodeURIComponent('Demo/Notiz.md')}`);
  await page.getByRole('tab', { name: /Notiz/ }).waitFor();

  step('Dock opens with the tab bar button, shows the tree with git letters');
  // ── Dock opens with the tab bar button, shows the tree with git letters ──
  assert.equal(await page.locator('.dock').isVisible(), false, 'dock starts closed');
  await page.getByRole('button', { name: 'Dock: Dateien, Terminal, Betrachter' }).click();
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
  await shot(page, 'dock-files');

  step('Viewer: open, edit, autosave');
  // ── Viewer: open, edit, autosave ──
  await page.locator('.dock-row', { hasText: 'README.md' }).click();
  await page.locator('.dock .cm-content').waitFor();
  assert.match(await page.locator('.dock .cm-content').innerText(), /Ein kleines Repo/);
  await page.locator('.dock .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Zeile aus dem Test\n');
  await eventually(async () => (await fs.readFile(path.join(repo, 'README.md'), 'utf8')).includes('Zeile aus dem Test'), 6000, 'autosave');
  await page.locator('.dock-save', { hasText: 'Gespeichert' }).waitFor();
  // Ctrl+S writes at once
  await page.keyboard.type('sofort');
  await page.keyboard.press('Control+s');
  await eventually(async () => (await fs.readFile(path.join(repo, 'README.md'), 'utf8')).includes('sofort'), 1500, 'Ctrl+S');

  step('a change from outside shows up in place');
  // ── a change from outside shows up in place ──
  await fs.writeFile(path.join(repo, 'README.md'), '# Von außen geändert\n');
  await eventually(async () => (await page.locator('.dock .cm-content').innerText()).includes('Von außen geändert'), 9000, 'external change');
  assert.equal(await page.locator('.dock-changed').count(), 0);

  step('unsaved text + outside change → bar');
  // ── unsaved text + outside change → bar ──
  await page.route('**/api/project/file', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  await page.locator('.dock .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('meins');
  await page.locator('.dock-save', { hasText: /Fehler|Ungespeichert/ }).waitFor({ timeout: 5000 });
  await fs.writeFile(path.join(repo, 'README.md'), '# Schon wieder\n');
  await page.locator('.dock-changed', { hasText: 'Die Datei wurde geändert' }).waitFor({ timeout: 9000 });
  await shot(page, 'dock-viewer-changed');
  await page.unroute('**/api/project/file');
  await page.locator('.dock-changed button', { hasText: 'Neu laden' }).click();
  await eventually(async () => (await page.locator('.dock .cm-content').innerText()).includes('Schon wieder'), 3000, 'reload');
  assert.ok(!(await page.locator('.dock .cm-content').innerText()).includes('meins'));

  step('open at a line: a project-file hit of the full-text search opens the viewer there');
  // ── open at a line: a project-file hit of the full-text search opens the viewer there ──
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Befehlspalette' });
  await palette.getByRole('combobox', { name: 'Suchen' }).fill('console.log');
  await page.keyboard.press('Shift+Enter');
  await palette.getByRole('option').filter({ hasText: 'index.ts' }).first().click();
  await palette.waitFor({ state: 'detached' });
  await page.locator('.dock .cm-content', { hasText: 'console.log' }).waitFor();
  await page.locator('.dock .cm-flash').waitFor({ timeout: 3000 });
  assert.match(await page.locator('.dock .cm-flash').innerText(), /console\.log/);
  assert.equal(await page.locator('.dock-filetab').count(), 2, 'second file tab');
  await page.locator('.dock-filetab[data-active] .icon-btn').click();
  await page.locator('.dock .cm-content', { hasText: 'Schon wieder' }).waitFor();
  // search in file
  await page.locator('.dock .cm-content').click();
  await page.keyboard.press('Control+f');
  await page.locator('.dock .cm-search input[name=search]').waitFor();
  await page.keyboard.press('Escape');

  // code file with syntax colours
  await page.locator('.dock').getByRole('tab', { name: 'Dateien' }).click();
  await page.locator('.dock-row', { hasText: /^src/ }).click();
  await page.locator('.dock-row', { hasText: 'index.ts' }).click();
  await page.locator('.dock .cm-content', { hasText: 'greet' }).waitFor();
  await page.locator('.dock .cm-gutters').waitFor();
  assert.ok((await page.locator('.dock .cm-lineNumbers .cm-gutterElement').count()) >= 9, 'line numbers');
  await shot(page, 'dock-viewer');

  step('binary / image / secret');
  // ── binary / image / secret ──
  assert.equal((await fetch(`${app.baseUrl}/api/project/file?folder=Demo&path=.env`)).status, 403);

  step('Terminal');
  // ── Terminal ──
  await page.locator('.dock').getByRole('tab', { name: 'Terminal' }).click();
  await page.locator('.xterm').waitFor();
  await waitTerm(page, /dock-demo[#$] /); // shell is ready and started in the working folder
  await page.locator('.dock-term:not([hidden]) .xterm-helper-textarea').focus();
  await page.keyboard.type('echo tessera-ok');
  await page.keyboard.press('Enter');
  await waitTerm(page, /^tessera-ok$/m);
  await page.keyboard.type('cd src && pwd');
  await page.keyboard.press('Enter');
  await waitTerm(page, repoRe(repo, '/src$'));
  await shot(page, 'dock-terminal');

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

  step('reload: sessions survive');
  // ── reload: sessions survive ──
  await page.reload();
  await page.locator('.dock').waitFor({ state: 'visible' });
  await page.locator('.dock').getByRole('tab', { name: 'Terminal' }).click();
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

  step('light theme');
  // ── light theme ──
  await app.apiOk('PUT', '/api/settings', { theme: 'light' });
  await page.reload();
  await page.locator('html[data-theme="light"]').waitFor();
  await page.locator('.dock').getByRole('tab', { name: 'Dateien' }).click();
  await page.locator('.dock-row', { hasText: 'README.md' }).waitFor();
  await page.locator('.dock-row', { hasText: /^src/ }).click();
  await page.locator('.dock-row', { hasText: 'greet.ts' }).click();
  await page.locator('.dock .cm-content', { hasText: 'farewell' }).waitFor();
  await shot(page, 'dock-light');
  await page.locator('.dock').getByRole('tab', { name: 'Terminal' }).click();
  await waitTerm(page, /dock-demo[#$] /);
  await shot(page, 'dock-terminal-light');

  assert.deepEqual(errors, [], 'no page errors: ' + errors.join(' | '));
});
