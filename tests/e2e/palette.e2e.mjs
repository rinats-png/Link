// Farbwelt: hovering a tile changes only the preview, a click applies and stores it, it survives a reload,
// the hue slider makes an own world, "Auf Standard zurücksetzen" brings back schiefer.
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

  step('Standard ist Schiefer');
  await open();
  assert.equal(await appBg(), '#121722');
  assert.equal(await settings.getByRole('radio', { name: /Schiefer/ }).getAttribute('aria-checked'), 'true');

  step('Überfahren zeigt Moos nur in der Vorschau');
  await settings.getByRole('radio', { name: /Moos/ }).hover();
  await eventually(async () => (await previewBg()) === '#0d130f', 3000, 'preview shows moos');
  assert.equal(await appBg(), '#121722', 'app unchanged on hover');

  step('Klick wendet Moos an und speichert');
  await settings.getByRole('radio', { name: /Moos/ }).click();
  await eventually(async () => (await appBg()) === '#0d130f', 3000, 'app shows moos');
  await eventually(async () => (await stored())?.id === 'moos', 3000, 'moos stored');

  step('Tastatur: Pfeil zeigt in der Vorschau, Enter wendet an');
  await page.keyboard.press('ArrowRight');
  await eventually(async () => (await previewBg()) === '#14100d', 3000, 'preview shows kaminabend');
  assert.equal(await appBg(), '#0d130f');
  await page.keyboard.press('Enter');
  await eventually(async () => (await appBg()) === '#14100d', 3000, 'app shows kaminabend');

  step('Nach dem Neuladen bleibt die Farbwelt');
  await page.reload();
  await eventually(async () => (await appBg()) === '#14100d', 5000, 'kaminabend after reload');

  step('Farbton-Regler erzeugt eine eigene Farbwelt');
  await open();
  const hue = settings.getByLabel('Farbton der eigenen Farbwelt');
  await hue.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await eventually(async () => (await stored())?.id === 'eigene', 3000, 'own world stored');
  const own = await stored();
  assert.equal(typeof own.hue, 'number');
  await eventually(async () => (await appBg()) !== '#14100d', 3000, 'app shows the own world');
  assert.equal(await settings.getByRole('radio', { name: /Eigene/ }).getAttribute('aria-checked'), 'true');

  step('Zurücksetzen stellt Schiefer her');
  await settings.getByRole('button', { name: 'Auf Standard zurücksetzen' }).click();
  await eventually(async () => (await appBg()) === '#121722', 3000, 'schiefer again');
  await eventually(async () => (await stored())?.id === 'schiefer', 3000, 'schiefer stored');
});
