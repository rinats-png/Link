// Chat view. Rendering of history, steps, streaming, approval and question cards is checked in isolation: live events are
// played through window.__tesseraChats.applyServerEvent and only POST /api/chats/answer and /clear are intercepted
// (and /api/providers, to have a greyed-out provider). Everything else runs against the real server with the demo
// provider: model/rights menu (checked in the .chat file), sending, queueing, attachments, the Stop rule
// (Stop ends only the running turn, the queue goes on).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eventually, openTab, scenario } from './harness.mjs';

const now = Date.now();
const PROVIDERS = [
  { id: 'claude', name: 'Claude', available: true, defaultModel: 'sonnet', models: [{ id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }] },
  { id: 'codex', name: 'Codex', available: false, hint: 'CLI nicht gefunden', models: [] },
  { id: 'demo', name: 'Demo', available: true, defaultModel: 'demo-schnell', models: [{ id: 'auto', label: 'Auto (je Nachricht)' }, { id: 'demo-schnell', label: 'Schnell' }, { id: 'demo-gruendlich', label: 'Gründlich' }] },
];
const chatFile = (over) => ({ version: 1, id: 'c1', provider: 'claude', model: 'sonnet', permission: 'edits', messages: [], createdAt: now, updatedAt: now, ...over });
const ANSWER = '## Ergebnis\n\nEin **fetter** Satz und `code`.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x: number = 42;\n```\n\n[Link](https://example.com)\n';
const history = chatFile({
  messages: [
    { id: 'u1', role: 'user', text: 'Wie geht das?' },
    {
      id: 'a1',
      role: 'assistant',
      status: 'done',
      text: ANSWER,
      startedAt: now - 125_000,
      endedAt: now,
      steps: [
        { id: 's1', kind: 'read', label: 'liest app.ts', detail: 'src/app.ts', output: 'export const app = 1;', ok: true, at: now - 100_000, endedAt: now - 99_000 },
        { id: 's2', kind: 'read', label: 'liest b.ts', ok: true, at: now - 98_000, endedAt: now - 97_000 },
        { id: 's3', kind: 'run', label: 'npm test', detail: 'npm test', output: 'Tests  6 passed', ok: true, at: now - 90_000, endedAt: now - 80_000 },
      ],
      usage: { inputTokens: 1000, outputTokens: 3200, costUsd: 0.04, model: 'sonnet' },
      changes: { files: [{ path: 'a.ts', status: 'modified', added: 5, removed: 1 }, { path: 'b.ts', status: 'added', added: 9, removed: 0 }] },
    },
  ],
});

const app = await startApp();
const browser = await chromium.launch();
try {
  await fs.mkdir(path.join(app.vault, 'Chats'), { recursive: true });
  await fs.writeFile(path.join(app.vault, 'Chats', 'Verlauf.chat'), JSON.stringify(history));
  await fs.writeFile(path.join(app.vault, 'Chats', 'Zweiter.chat'), JSON.stringify(chatFile({ id: 'c2', messages: [] })));

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => localStorage.setItem('tessera.debug', '1'));
  const page = await ctx.newPage();
  page.on('pageerror', (err) => console.error('[pageerror]', err));

  // Record chat calls; answer them like a server would.
  const calls = [];
  await page.route('**/api/providers', (r) => r.fulfill({ json: PROVIDERS }));
  await page.route('**/api/skills', (r) => r.fulfill({ json: [{ name: 'release-notes', description: 'Notizen schreiben', instructions: 'Schreibe Release-Notizen.' }] }));
  await page.route('**/api/chats/**', async (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.fallback(); // GET /api/chats/get is the real read route
    const body = req.postDataJSON?.() ?? null;
    calls.push({ method: req.method(), url: new URL(req.url()).pathname, body });
    if (req.url().includes('/chats/meta')) return r.fulfill({ json: { ...history, ...body, path: undefined } });
    if (req.url().includes('/chats/clear')) return r.fulfill({ json: { ...history, clearedAt: 2 } });
    return r.fulfill({ json: { messageId: 'srv1' } });
  });
  const lastCall = (u) => [...calls].reverse().find((c) => c.url.endsWith(u));

  await page.goto(app.baseUrl);
  const tree = page.getByRole('tree', { name: 'Dateien' });
  const folder = tree.getByRole('treeitem', { name: /^Chats/ });
  await folder.waitFor();
  await folder.click();
  await tree.getByRole('treeitem', { name: /Verlauf/ }).click();

  const P = 'Chats/Verlauf.chat';
  const play = (events) => page.evaluate(([p, evs]) => evs.forEach((e) => window.__tesseraChats.applyServerEvent({ ...e, path: p })), [P, events]);

  // 1. History: bubble, markdown, code, table, safe link, footer, changes line.
  await page.getByText('Wie geht das?').waitFor();
  assert.equal(await page.locator('.md h2').innerText(), 'Ergebnis');
  assert.ok(await page.locator('.md table td').count());
  assert.match(await page.locator('.md-code').innerText(), /const x: number = 42;/);
  assert.ok(await page.locator('.md-code .hljs-keyword').count(), 'code is highlighted');
  const link = page.locator('.md a');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.match((await link.getAttribute('rel')) ?? '', /noopener/);
  const foot = await page.locator('.foot-info').innerText();
  assert.match(foot, /2 min 05 s/);
  assert.match(foot, /3,2 k Tokens/);
  assert.match(foot, /0,04 \$/);
  assert.match(foot, /sonnet/);
  assert.match(await page.locator('.changes-main').innerText(), /2 Dateien geändert\s+\+14 −1/);
  // No diff view registered here: the row unfolds a plain file list.
  await page.locator('.changes-main').click();
  await page.locator('.changes-list').waitFor();

  // 2. Steps fold into one line and unfold.
  const fold = page.locator('.fold-row');
  assert.match(await fold.innerText(), /2 gelesen · 1 ausgeführt/);
  await fold.click();
  assert.equal(await page.locator('.step-row').count(), 3);
  await page.locator('.step-row', { hasText: 'liest app.ts' }).click();
  await page.getByText('export const app = 1;').waitFor();

  // 3. Simulated live turn: user message, running step with timer, streamed text, finished.
  const t0 = Date.now();
  await play([
    {
      type: 'chat.updated',
      chat: { ...history, messages: [...history.messages, { id: 'u2', role: 'user', text: 'Und nun?' }, { id: 'a2', role: 'assistant', status: 'working', text: '', steps: [], startedAt: t0 }] },
    },
    { type: 'chat.status', status: 'working', messageId: 'a2' },
    { type: 'chat.step', messageId: 'a2', step: { id: 'x1', kind: 'read', label: 'liest neu.ts', at: t0 } },
  ]);
  await page.locator('.msg-ai[data-mid="a2"] .fold-now', { hasText: 'liest neu.ts' }).waitFor();
  assert.equal(await page.locator('.chat-head .dot').getAttribute('data-status'), 'working');
  assert.ok(await page.locator('.msg-ai[data-mid="a2"] .fold-time').count(), 'running step shows a timer');
  assert.ok(await page.getByRole('button', { name: 'Stopp' }).count(), 'stop button while working');
  await play([
    { type: 'chat.step.update', messageId: 'a2', step: { id: 'x1', kind: 'read', label: 'liest neu.ts', ok: true, at: t0, endedAt: t0 + 500 } },
    { type: 'chat.delta', messageId: 'a2', text: 'Das ' },
    { type: 'chat.delta', messageId: 'a2', text: 'geht **so**.' },
  ]);
  await page.locator('.msg-ai[data-mid="a2"] .md strong', { hasText: 'so' }).waitFor();
  assert.equal(await page.locator('.msg-ai[data-mid="a2"] .step-row').count(), 0, 'steps stay folded');
  assert.match(await page.locator('.msg-ai[data-mid="a2"] .fold-row').innerText(), /1 gelesen/);

  await play([{ type: 'chat.delta', messageId: 'a2', text: '\n\n' + Array.from({ length: 40 }, (_, i) => `Zeile ${i + 1} der Antwort`).join('\n\n') }]);
  // Scrolled up: streaming must not move the view; a jump button appears.
  const scroller = page.locator('.thread-scroll');
  await scroller.evaluate((el) => (el.scrollTop = 0));
  await page.locator('.jump').waitFor();
  const before = await scroller.evaluate((el) => el.scrollTop);
  await play([{ type: 'chat.delta', messageId: 'a2', text: '\n\nNoch ein langer Absatz.\n\n- eins\n- zwei\n- drei\n- vier' }]);
  await page.waitForTimeout(150);
  assert.equal(await scroller.evaluate((el) => el.scrollTop), before, 'scroll position holds');
  await page.locator('.jump').click();
  await eventually(() => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 4), 3000, 'back at the bottom');

  await play([{ type: 'chat.status', status: 'done', messageId: 'a2' }]);
  await page.locator('.msg-ai[data-mid="a2"] .foot').waitFor();
  assert.equal(await page.locator('.chat-head .dot').getAttribute('data-status'), 'done');

  // 4. Approval card.
  await play([
    {
      type: 'chat.updated',
      chat: { ...history, pending: [{ id: 'r1', kind: 'permission', tool: 'Bash', summary: 'git push origin main', detail: 'cwd /x', at: t0 }], messages: [...history.messages, { id: 'a3', role: 'assistant', status: 'waiting', text: '', steps: [] }] },
    },
  ]);
  const ask = page.getByRole('group', { name: 'Rückfrage' });
  await ask.waitFor();
  assert.match(await ask.innerText(), /Darf ich das ausführen\?[\s\S]*git push origin main/);
  assert.equal(await page.locator('.chat-head .dot').getAttribute('data-status'), 'waiting');
  await ask.getByRole('button', { name: 'Erlauben' }).click();
  await ask.waitFor({ state: 'detached' });
  assert.deepEqual(lastCall('/chats/answer').body, { path: P, requestId: 'r1', answer: { kind: 'permission', decision: 'allow' } });

  // Esc on the focused card denies.
  await play([{ type: 'chat.updated', chat: { ...history, pending: [{ id: 'r2', kind: 'permission', tool: 'Bash', summary: 'rm -rf build', at: t0 }], messages: history.messages } }]);
  await ask.waitFor();
  await ask.focus();
  await page.keyboard.press('Escape');
  await ask.waitFor({ state: 'detached' });
  assert.equal(lastCall('/chats/answer').body.answer.decision, 'deny');

  // 5. Questions: single choice sends at once, several need "Antworten senden".
  const q1 = { question: 'Welcher Zweig?', options: [{ label: 'main' }, { label: 'dev' }] };
  await play([{ type: 'chat.updated', chat: { ...history, pending: [{ id: 'r3', kind: 'question', questions: [q1], at: t0 }], messages: history.messages } }]);
  await ask.getByRole('radio', { name: 'dev' }).click();
  await ask.waitFor({ state: 'detached' });
  assert.deepEqual(lastCall('/chats/answer').body.answer, { kind: 'question', answers: [['dev']] });

  const q2 = { question: 'Welche Spalten?', multiSelect: true, options: [{ label: 'Name' }, { label: 'Pfad' }] };
  await play([{ type: 'chat.updated', chat: { ...history, pending: [{ id: 'r4', kind: 'question', questions: [q1, q2], at: t0 }], messages: history.messages } }]);
  await ask.getByText('0 von 2 beantwortet').waitFor();
  await ask.getByRole('radio', { name: 'main' }).click();
  await ask.getByRole('checkbox', { name: 'Name' }).click();
  await ask.getByRole('checkbox', { name: 'Pfad' }).click();
  await ask.getByText('2 von 2 beantwortet').waitFor();
  await ask.getByRole('button', { name: 'Antworten senden' }).click();
  await ask.waitFor({ state: 'detached' });
  assert.deepEqual(lastCall('/chats/answer').body.answer, { kind: 'question', answers: [['main'], ['Name', 'Pfad']] });

  // 6. Model menu patches the chat; rights submenu; rights chip shows once they differ from the default.
  await page.getByRole('button', { name: 'Modell und Rechte' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Opus' }).click();
  await eventually(() => lastCall('/chats/meta')?.body?.model === 'opus', 3000, 'PATCH meta model');
  await page.getByRole('button', { name: 'Modell und Rechte' }).click();
  await page.getByRole('menuitem', { name: /^Rechte/ }).click();
  await page.getByRole('menuitemcheckbox', { name: /Alles erlaubt/ }).click();
  await eventually(() => lastCall('/chats/meta')?.body?.permission === 'full', 3000, 'PATCH meta permission');
  await page.getByRole('button', { name: 'Rechte: Alles erlaubt' }).waitFor();
  await page.getByRole('button', { name: 'Modell und Rechte' }).click();
  await page.getByRole('menuitem', { name: /^KI/ }).click();
  assert.ok(await page.getByRole('menuitemcheckbox', { name: /Codex/ }).isDisabled(), 'unavailable provider is greyed out');
  await page.getByRole('menuitemcheckbox', { name: /^Demo/ }).click();
  await eventually(() => lastCall('/chats/meta')?.body?.provider === 'demo', 3000, 'PATCH meta provider');
  await page.getByText('Gewechselt zu Demo · deine nächste Nachricht nimmt den Verlauf mit').waitFor();

  // 7. Slash menu and sending; Enter sends, Shift+Enter does not.
  const box = page.getByRole('textbox', { name: 'Nachricht' });
  await box.click();
  await box.fill('/');
  const pop = page.getByRole('listbox', { name: 'Befehle' });
  await pop.waitFor();
  for (const c of ['/clear', '/model', '/review', '/copy', '/stop', '/help']) assert.ok(await pop.getByText(c, { exact: false }).count(), c);
  await box.fill('/rev');
  await page.keyboard.press('Enter');
  assert.match(await box.inputValue(), /^Prüfe die noch nicht committeten Änderungen/);
  await box.fill('/cl');
  await page.keyboard.press('Enter');
  await eventually(() => lastCall('/chats/clear'), 3000, 'POST clear');
  assert.equal(await box.inputValue(), '');

  await box.fill('Hallo');
  await box.press('Shift+Enter');
  await box.pressSequentially('Welt');
  assert.equal(await box.inputValue(), 'Hallo\nWelt');
  await box.press('Enter');
  await eventually(() => lastCall('/chats/send'), 3000, 'POST send');
  assert.equal(lastCall('/chats/send').body.text, 'Hallo\nWelt');
  await eventually(async () => (await box.inputValue()) === '', 3000, 'box cleared after send');

  // 8. Working chat: text turns the stop button into "Einreihen"; queued rows can be removed.
  await play([{ type: 'chat.updated', chat: { ...history, messages: [...history.messages, { id: 'a4', role: 'assistant', status: 'working', text: 'x', startedAt: Date.now() }], queue: [{ id: 'q1', text: 'danach das', at: t0 }] } }]);
  await page.getByText('danach das').waitFor();
  await box.fill('noch etwas');
  await page.getByRole('button', { name: 'Einreihen' }).waitFor();
  await page.getByRole('button', { name: 'Aus der Warteschlange nehmen' }).click();
  assert.deepEqual(lastCall('/chats/queue/remove').body, { path: P, id: 'q1' });
  await page.getByText('danach das').waitFor({ state: 'detached' });
  await box.fill('');
  await page.getByRole('button', { name: 'Stopp' }).waitFor();
  await play([{ type: 'chat.status', status: 'done', messageId: 'a4' }]);

  // 9. Draft stays per chat across a tab switch.
  await box.fill('Entwurf bleibt');
  await tree.getByRole('treeitem', { name: /Zweiter/ }).click();
  await page.getByText(/Woran arbeiten wir/).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Nachricht' }).inputValue(), '');
  await tree.getByRole('treeitem', { name: /Verlauf/ }).click();
  await eventually(async () => (await page.getByRole('textbox', { name: 'Nachricht' }).inputValue()) === 'Entwurf bleibt', 3000, 'draft restored');

  // 10. Empty chat: start screen suggestion fills the box without sending.
  await tree.getByRole('treeitem', { name: /Zweiter/ }).click();
  const before2 = calls.length;
  await page.getByRole('button', { name: 'Führ mich durch dieses Projekt' }).click();
  await eventually(async () => (await page.getByRole('textbox', { name: 'Nachricht' }).inputValue()).startsWith('Führ mich'), 3000, 'suggestion in box');
  assert.equal(calls.length, before2, 'nothing sent');

  // 11. Back in the first chat: ↑ brings the last message, @ tags a vault entry, a skill becomes a chip,
  // an attachment is uploaded into <chat folder>/Anhänge, /model switches, fill requests land in the box.
  await tree.getByRole('treeitem', { name: /Verlauf/ }).click();
  await box.fill('');
  await box.press('ArrowUp');
  assert.equal(await box.inputValue(), 'Wie geht das?', 'last own message comes back');
  await box.fill('Schau in @Zwei');
  const at = page.getByRole('listbox', { name: 'Vault' });
  await at.getByText('Zweiter', { exact: true }).waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await box.inputValue(), 'Schau in @Zweiter ');
  await box.press('End');
  await box.press('Shift+Enter');
  await box.pressSequentially('/rel');
  await page.getByRole('listbox', { name: 'Befehle' }).getByText('/release-notes').waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.skill-chip', { hasText: '/release-notes' }).waitFor();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Datei anhängen' }).click();
  await (await chooser).setFiles({ name: 'notiz.txt', mimeType: 'text/plain', buffer: Buffer.from('Hallo Anhang') });
  await page.locator('.composer .tile-name', { hasText: /notiz/ }).waitFor();
  await eventually(async () => (await fs.readdir(path.join(app.vault, 'Chats', 'Anhänge'))).some((f) => f.startsWith('notiz')), 5000, 'attachment uploaded');
  await eventually(async () => !(await page.locator('.composer .tile[data-busy]').count()), 5000, 'upload finished');
  await box.press('Enter');
  await eventually(() => calls.filter((c) => c.url.endsWith('/chats/send')).length >= 2, 3000, 'second send');
  const sent = lastCall('/chats/send').body.text;
  assert.match(sent, /^Schau in @Zweiter/);
  assert.match(sent, /<skill name="release-notes">\nSchreibe Release-Notizen\.\n<\/skill>/);
  assert.match(sent, /Anhang: Chats\/Anhänge\/notiz[^\n]*\.txt/);
  assert.match(sent, /Bezug: Chat Chats\/Zweiter\.chat/);

  await eventually(async () => (await box.inputValue()) === '', 3000, 'box cleared after second send');
  await box.fill('/model opus');
  await box.press('Enter');
  await eventually(() => lastCall('/chats/meta')?.body?.model === 'opus', 3000, 'PATCH meta via /model');

  await page.evaluate((p) => window.__tesseraChats.store.getState().fillComposer(p, 'Von außen gefüllt'), P);
  await eventually(async () => (await box.inputValue()).includes('Von außen gefüllt'), 3000, 'fill-composer');

  console.log('chat: ok');
} finally {
  await browser.close();
  await app.stop();
}
