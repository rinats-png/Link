// Motion and robustness of the polish round (docs/reviews/bewegung.md): what the keyboard opens appears without
// motion, what the pointer opens grows from where it was opened, panels leave before they are removed, reduced
// motion moves nothing, drags cancel with Esc, and long names / long menus stay inside the window.
import assert from 'node:assert/strict';
import { eventually, frames, scenario, treeRow } from './harness.mjs';

const now = Date.now();
const LONG = 'Quartalsplanung Team Infrastruktur und Plattform – Entwurf v12 final (überarbeitet, mit Kommentaren der Rechtsabteilung)';
const WORD = 'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenherstellungsbetriebsgenehmigungsverfahren';
const chat = (id, messages) => ({ version: 1, id, provider: 'demo', permission: 'ask', messages, createdAt: now, updatedAt: now });
const steps = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, kind: 'read', label: `liest teil-${i}.ts`, ok: true, at: now + i, endedAt: now + i + 400 }));

await scenario(
  'polish',
  {
    seed: {
      'P/Schritte.chat': chat('steps', [
        { id: 'u1', role: 'user', text: `Bitte ${WORD} prüfen` },
        { id: 'a1', role: 'assistant', status: 'done', text: `Erledigt: ${WORD}`, steps },
      ]),
      [`P/${LONG}.chat`]: chat('long', [{ id: 'u1', role: 'user', text: 'Hallo' }]),
      [`P/${LONG}.md`]: `# ${LONG}\n\n${WORD}\n`,
    },
  },
  async ({ app, browser, step }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('tessera.debug', '1');
      } catch {}
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(app.baseUrl);
    await page.locator('.app').waitFor();
    await treeRow(page, 'P').click();
    const animations = (sel) => page.evaluate((s) => document.querySelector(s)?.getAnimations({ subtree: true }).length ?? -1, sel);

    await step('the command palette opens and closes without any transition', async () => {
      await page.keyboard.press('Control+k');
      const dialog = page.getByRole('dialog', { name: 'Befehlspalette' });
      await dialog.waitFor();
      assert.equal(await animations('.palette-overlay'), 0, 'palette animates');
      const dur = await dialog.evaluate((el) => getComputedStyle(el).transitionDuration);
      assert.match(dur, /^0s(, 0s)*$/);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached', timeout: 500 });
      await frames(page); // focus returns one frame after a modal closes
    });

    await step('a menu opened by right click grows from the click point', async () => {
      const box = await treeRow(page, 'P/Schritte.chat').boundingBox();
      const at = { x: box.x + 40, y: box.y + 12 };
      await page.mouse.click(at.x, at.y, { button: 'right' });
      const menu = page.locator('.menu.fixed').first();
      await menu.waitFor();
      const info = await menu.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const [ox, oy] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat);
        return { enter: el.dataset.enter, left: el.offsetLeft, top: el.offsetTop, ox, oy, w: r.width };
      });
      assert.equal(info.enter, 'true', 'pointer menu should animate');
      assert.ok(Math.abs(info.left + info.ox - at.x) <= 2 && Math.abs(info.top + info.oy - at.y) <= 2, `origin ${JSON.stringify(info)} vs ${JSON.stringify(at)}`);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
    });

    await step('the same menu opened with Shift+F10 appears without motion', async () => {
      await treeRow(page, 'P/Schritte.chat').focus();
      await page.keyboard.press('Shift+F10');
      const menu = page.locator('.menu.fixed').first();
      await menu.waitFor();
      assert.equal(await menu.getAttribute('data-enter'), null);
      assert.equal(await animations('.menu.fixed'), 0);
      await page.keyboard.press('Escape');
    });

    await step('a very long menu scrolls inside the window instead of running out of it', async () => {
      await page.mouse.click(700, 60);
      await page.evaluate(() =>
        window.__tesseraOverlays.openMenu({ clientX: 600, clientY: 880 }, Array.from({ length: 80 }, (_, i) => ({ label: `Eintrag ${i + 1}`, onSelect() {} }))),
      );
      const r = await page.locator('.menu.fixed').evaluate((el) => ({ top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight, scroll: el.scrollHeight > el.clientHeight }));
      assert.ok(r.top >= 0 && r.bottom <= 900, JSON.stringify(r));
      assert.ok(r.scroll, 'menu should scroll');
      await page.keyboard.press('Escape');
    });

    await step('a side panel slides out and leaves the DOM only after its exit', async () => {
      await page.mouse.click(700, 60);
      await page.evaluate(() => window.__tesseraPanels.openPanel('usage'));
      const panel = page.locator('.panel');
      await panel.waitFor();
      await eventually(() => panel.evaluate((el) => el.getAnimations().length === 0), 2000, 'panel settled');
      await page.mouse.click(300, 600); // the scrim beside the panel
      const during = await panel.evaluate((el) => ({ state: el.dataset.state, running: el.getAnimations().length }));
      assert.deepEqual(during, { state: 'closed', running: 1 });
      assert.equal(await page.locator('[data-panel-host]').count(), 0, 'host marker goes at once (Esc handling elsewhere)');
      await panel.waitFor({ state: 'detached', timeout: 2000 });
    });

    await step('opened from the keyboard, the panel neither slides in nor out', async () => {
      await page.keyboard.press('Shift'); // not counted as input
      await page.locator('.sidebar-search input').focus();
      await page.keyboard.press('Escape');
      await page.evaluate(() => window.__tesseraPanels.openPanel('usage'));
      const panel = page.locator('.panel');
      await panel.waitFor();
      assert.equal(await panel.getAttribute('data-instant'), 'true');
      assert.equal(await animations('.panel'), 0);
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached', timeout: 300 });
    });

    await step('steps unfold with the pointer and fold back before they unmount', async () => {
      await treeRow(page, 'P/Schritte.chat').click();
      const row = page.locator('.fold-row').first();
      await row.click();
      const body = page.locator('.fold-body');
      await body.waitFor();
      await eventually(() => body.evaluate((el) => el.getAnimations().length === 0), 2000, 'fold settled');
      await row.click();
      assert.equal(await body.getAttribute('data-state'), 'closed');
      await body.waitFor({ state: 'detached', timeout: 2000 });
    });

    await step('Esc cancels a sidebar drag and restores the width', async () => {
      const before = await page.locator('.sidebar').evaluate((el) => el.offsetWidth);
      const h = await page.locator('.sidebar-resizer').boundingBox();
      await page.mouse.move(h.x + h.width / 2, 400);
      await page.mouse.down();
      await page.mouse.move(h.x + 120, 400, { steps: 4 });
      assert.ok((await page.locator('.sidebar').evaluate((el) => el.offsetWidth)) > before + 60, 'drag follows the pointer');
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await frames(page);
      assert.equal(await page.locator('.sidebar').evaluate((el) => el.offsetWidth), before);
    });

    await step('long names and unbreakable words cause no horizontal overflow (1440 / 900 / 390)', async () => {
      const overflow = () =>
        page.evaluate(() => {
          const W = innerWidth;
          const bad = [];
          for (const el of document.querySelectorAll('.app *, .m-app *')) {
            const r = el.getBoundingClientRect();
            if (r.width && r.height && r.right > W + 1 && !el.closest('.tabbar-tabs, .canvas-world, svg')) bad.push(el.className);
          }
          return bad.slice(0, 5);
        });
      for (const rel of [`P/${LONG}.chat`, `P/${LONG}.md`, 'P/Schritte.chat']) {
        await treeRow(page, rel).click();
        await frames(page);
        for (const w of [1440, 900]) {
          await page.setViewportSize({ width: w, height: 800 });
          await frames(page);
          assert.deepEqual(await overflow(), [], `${rel} at ${w}`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const p2 = await phone.newPage();
      await p2.goto(app.baseUrl);
      await p2.locator('.m-app').waitFor();
      const bad = await p2.evaluate(() => [...document.querySelectorAll('.m-app *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).length);
      assert.equal(bad, 0);
      await phone.close();
    });

    await step('with reduced motion nothing changes place: the panel only fades', async () => {
      const red = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
      await red.addInitScript(() => {
        try {
          localStorage.setItem('tessera.debug', '1');
        } catch {} // sandboxed card frames have no storage
      });
      const p = await red.newPage();
      await p.goto(app.baseUrl);
      await p.locator('.app').waitFor();
      await p.mouse.click(700, 60);
      await p.evaluate(() => window.__tesseraPanels.openPanel('usage'));
      const panel = p.locator('.panel');
      await panel.waitFor();
      const props = await panel.evaluate((el) => {
        const t = getComputedStyle(el).transform;
        return { t, moving: el.getAnimations().filter((a) => a.transitionProperty === 'transform').length };
      });
      assert.equal(props.t, 'none');
      assert.equal(props.moving, 0);
      await p.evaluate(() => window.__tesseraOverlays.toast('Hallo'));
      const tt = await p.locator('.toast').evaluate((el) => getComputedStyle(el).transform);
      assert.equal(tt, 'none');
      await red.close();
    });

    assert.deepEqual(errors, []);
  },
);
