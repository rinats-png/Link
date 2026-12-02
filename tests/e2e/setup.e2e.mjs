// Setting up a KI with one click: "Einrichten" opens the dock terminal, types the install and sign-in commands,
// and the KI turns "bereit" by itself afterwards. `npm` and `codex` are stand-ins (the test never installs anything).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, scenario, shot, tempDir } from './harness.mjs';

const bin = await tempDir('aether-fake-setup-');
const codex = path.join(bin, 'codex');
const calls = path.join(bin, 'calls.txt');
// `npm i -g @openai/codex` "installs" the stand-in codex; `codex login status` then answers "logged in".
await fs.writeFile(
  path.join(bin, 'npm'),
  `#!/usr/bin/env node\nconst fs = require('fs');\nfs.appendFileSync(${JSON.stringify(calls)}, 'npm ' + process.argv.slice(2).join(' ') + '\\n');\nfs.writeFileSync(${JSON.stringify(codex)}, '#!/usr/bin/env node\\nconst fs = require("fs");\\nfs.appendFileSync(${JSON.stringify(calls)}, "codex " + process.argv.slice(2).join(" ") + "\\\\n");\\nprocess.exit(0);\\n', { mode: 0o755 });\n`,
  { mode: 0o755 },
);
const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, AETHER_CODEX_PATH: codex, SHELL: '/bin/bash' };

await scenario('setup', { env }, async ({ app, browser, step }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(app.baseUrl);
  const row = page.locator('.start-ki[data-provider="codex"]');
  await row.waitFor();

  step('Codex is missing: the row offers Einrichten and shows what it runs');
  assert.match(await row.textContent(), /nicht installiert/);
  assert.match(await row.textContent(), /npm i -g @openai\/codex/);
  assert.match(await row.textContent(), /codex login/);
  await row.getByRole('link', { name: 'Braucht Node.js' }).waitFor();
  await shot(page, 'setup-1-einrichten');

  step('one click: terminal opens and runs both commands');
  await row.getByRole('button', { name: 'Einrichten' }).click();
  await page.locator('.dock-term:not([hidden])').waitFor();
  // The terminal wraps long lines; compare without whitespace.
  await eventually(async () => (await page.evaluate(() => document.querySelector('.dock-term:not([hidden]) .xterm-rows')?.innerText ?? '')).replace(/\s+/g, '').includes('npmi-g@openai/codex'), 10_000, 'command typed');
  await eventually(async () => (await fs.readFile(calls, 'utf8').catch(() => '')).includes('codex login'), 10_000, 'both commands ran');
  assert.match(await fs.readFile(calls, 'utf8'), /^npm i -g @openai\/codex\ncodex login\n/);
  await shot(page, 'setup-2-terminal');

  step('Codex turns bereit without another click');
  await eventually(async () => /bereit/.test((await row.locator('.ki-chip').textContent()) ?? ''), 20_000, 'chip bereit');
  await row.getByRole('button', { name: 'Einrichten' }).waitFor({ state: 'detached' });
  await shot(page, 'setup-3-bereit');
});
