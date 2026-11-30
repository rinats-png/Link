// App icons. The artwork is drawn by hand as SVG and kept in the repository as small PNGs, so a build needs no renderer:
//   web/public/icon.svg                 the app tile, used from 64 px up
//   desktop/icons/src/icon-N.svg        small cuts drawn on the pixel grid of N = 16, 20, 24, 32, 40, 48
//   desktop/icons/src/maskable.svg      full-bleed tile with safe zone (Android), ios.svg full-bleed tile (iOS)
//   desktop/icons/NxN.png, web/public/*.png, web/public/favicon.ico      rendered from the above
//
//   node scripts/build-icons.mjs            packs dist/icons/: NxN.png, icon.png, icon.ico, icon.icns (no dependency)
//   node scripts/build-icons.mjs --render   first renders the PNGs anew — only after the artwork changed; needs the
//                                           globally installed `playwright` (as tests/e2e does)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const srcDir = path.join(root, 'desktop', 'icons');
const webDir = path.join(root, 'web', 'public');
const outDir = path.join(root, 'dist', 'icons');
const SMALL_CUTS = [16, 20, 24, 32, 40, 48];
const SIZES = [...SMALL_CUTS, 64, 128, 256, 512, 1024];
const pngFile = (size) => path.join(srcDir, `${size}x${size}.png`);

// ── ICO (PNG entries, Vista+) ──
function ico(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(([size, data], i) => {
    const e = 6 + 16 * i;
    head[e] = size >= 256 ? 0 : size;
    head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...entries.map(([, d]) => d)]);
}

// ── ICNS (PNG entries) ──
function icns(entries) {
  const parts = entries.map(([type, data]) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, 'ascii');
    h.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([h, data]);
  });
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.write('icns', 0, 'ascii');
  h.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([h, body]);
}

/** SVG sources → PNGs in the repository (transparent, exact pixel size) and web/public/favicon.ico. */
async function render() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const shot = async (svgFile, size, file) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${fs.readFileSync(svgFile, 'utf8')}`);
    fs.writeFileSync(file, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
  };
  const tile = path.join(webDir, 'icon.svg');
  const src = (name) => path.join(srcDir, 'src', `${name}.svg`);
  for (const size of SIZES) await shot(SMALL_CUTS.includes(size) ? src(`icon-${size}`) : tile, size, pngFile(size));
  for (const size of [192, 512]) {
    await shot(tile, size, path.join(webDir, `icon-${size}.png`));
    await shot(src('maskable'), size, path.join(webDir, `icon-maskable-${size}.png`));
  }
  await shot(src('ios'), 180, path.join(webDir, 'apple-touch-icon.png'));
  await browser.close();
  fs.writeFileSync(path.join(webDir, 'favicon.ico'), ico([16, 32, 48].map((s) => [s, fs.readFileSync(pngFile(s))])));
  console.log('[build-icons] rendered desktop/icons/*.png, web/public/*.png, web/public/favicon.ico');
}

if (process.argv.includes('--render')) await render();

fs.mkdirSync(outDir, { recursive: true });
const pngs = new Map(SIZES.map((s) => [s, fs.readFileSync(pngFile(s))]));
// Loose PNGs: the sizes Electron (window, tray) and electron-builder's Linux icon set read.
const loose = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
for (const s of loose) fs.writeFileSync(path.join(outDir, `${s}x${s}.png`), pngs.get(s));
fs.writeFileSync(path.join(outDir, 'icon.png'), pngs.get(1024));
// 20 and 40 px are what Windows shows at 125 % scaling (title bar, taskbar).
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico([16, 20, 24, 32, 40, 48, 64, 128, 256].map((s) => [s, pngs.get(s)])));
fs.writeFileSync(
  path.join(outDir, 'icon.icns'),
  icns([['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]].map(([t, s]) => [t, pngs.get(s)])),
);
console.log(`[build-icons] ${path.relative(root, outDir)}: ${loose.map((s) => `${s}x${s}.png`).join(' ')} icon.png icon.ico icon.icns`);
