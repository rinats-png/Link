// Farbwelt: hovering a tile changes only the preview, a click applies and stores it, Morgen switches to the light
// theme, it survives a reload, the hue slider makes an own world, "Auf Standard zurücksetzen" brings back Nordlicht.
import assert from 'node:assert/strict';
import { eventually, scenario } from './harness.mjs';

await scenario('palette', async ({ app, browser, step }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.baseUrl);
  const appBg = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  const previewBg = () => page.locator('.pal-preview').evaluate((e) => getComputedStyle(e).getPropertyValue('--bg').trim());
  const stored = async () => (await app.apiOk('GET', '/api/settings')).palette;
  const settings = page.getByRole('dialog', { name: 'Einstellungen' });
  const open = async () => {
    await page.getByRole('button', { name: 'Einstellungen' }).click();
    await settings.getByRole('button', { name: 'Aussehen' }).click();
    await page.locator('.pal-preview').waitFor();
  };

  step('Standard ist Nordlicht');
  await open();
  assert.equal(await appBg(), '#07110f');
  assert.equal(await settings.getByRole('radio', { name: /Nordlicht/ }).getAttribute('aria-checked'), 'true');

  step('Überfahren zeigt Horizont nur in der Vorschau');
  await settings.getByRole('radio', { name: /Horizont/ }).hover();
  await eventually(async () => (await previewBg()) === '#0a1220', 3000, 'preview shows horizont');
  assert.equal(await appBg(), '#07110f', 'app unchanged on hover');

  step('Klick wendet Horizont an und speichert');
  await settings.getByRole('radio', { name: /Horizont/ }).click();
  await eventually(async () => (await appBg()) === '#0a1220', 3000, 'app shows horizont');
  await eventually(async () => (await stored())?.id === 'horizont', 3000, 'horizont stored');

  step('Tastatur: Pfeil zeigt in der Vorschau, Enter wendet an');
  await page.keyboard.press('ArrowRight');
  await eventually(async () => (await previewBg()) === '#140d0a', 3000, 'preview shows glut');
  assert.equal(await appBg(), '#0a1220');
  await page.keyboard.press('Enter');
  await eventually(async () => (await appBg()) === '#140d0a', 3000, 'app shows glut');

  step('Morgen ist die helle Welt: wählt das helle Thema, die dunkle Wahl bleibt');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await eventually(async () => (await appBg()) === '#eef3f2', 3000, 'app shows morgen');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.equal((await app.apiOk('GET', '/api/settings')).theme, 'light');
  await settings.getByRole('button', { name: 'Dunkel', exact: true }).click();
  await eventually(async () => (await appBg()) === '#140d0a', 3000, 'dark theme shows glut again');

  step('Nach dem Neuladen bleibt die Farbwelt');
  await page.reload();
  await eventually(async () => (await appBg()) === '#140d0a', 5000, 'glut after reload');

  step('Farbton-Regler erzeugt eine eigene Farbwelt');
  await open();
  const hue = settings.getByLabel('Farbton der eigenen Farbwelt');
  await hue.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await eventually(async () => (await stored())?.id === 'eigene', 3000, 'own world stored');
  const own = await stored();
  assert.equal(typeof own.hue, 'number');
  await eventually(async () => (await appBg()) !== '#140d0a', 3000, 'app shows the own world');
  assert.equal(await settings.getByRole('radio', { name: /Eigene/ }).getAttribute('aria-checked'), 'true');

  step('Zurücksetzen stellt Nordlicht her');
  await settings.getByRole('button', { name: 'Auf Standard zurücksetzen' }).click();
  await eventually(async () => (await appBg()) === '#07110f', 3000, 'nordlicht again');
  await eventually(async () => (await stored())?.id === 'nordlicht', 3000, 'nordlicht stored');
});
