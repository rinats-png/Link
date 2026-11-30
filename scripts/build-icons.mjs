// Renders web/public/icon.svg into the app icons in dist/icons/: NxN.png (16…1024), icon.png, icon.ico, icon.icns.
// The icon consists of rounded rectangles and circles/rings only, so a small rasterizer is enough — no image library.
// Run: node scripts/build-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const svgFile = path.join(root, 'web', 'public', 'icon.svg');
const outDir = path.join(root, 'dist', 'icons');

// ── SVG: <svg viewBox>, <rect x y width height rx fill opacity>, <circle cx cy r fill stroke stroke-width opacity> ──
const svg = fs.readFileSync(svgFile, 'utf8');
const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/[\s,]+/).map(Number) ?? [0, 0, 512, 512];
const [vbX, vbY, vbW, vbH] = viewBox;
const attr = (tag, name, fallback) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : fallback;
};
const color = (value) => {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`build-icons: only #rrggbb colours are supported, got ${value}`);
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
};
/** Paint layers in document order: { inside(px, py), rgb, a }. Fill before stroke within one element. */
const layers = [];
for (const [tag, name] of svg.matchAll(/<(rect|circle)\b[^>]*>/g)) {
  const a = Number(attr(tag, 'opacity', '1'));
  const fill = attr(tag, 'fill', '#000000');
  const stroke = attr(tag, 'stroke', 'none');
  const half = Number(attr(tag, 'stroke-width', '1')) / 2;
  if (name === 'rect') {
    const rc = { x: Number(attr(tag, 'x', '0')), y: Number(attr(tag, 'y', '0')), w: Number(attr(tag, 'width', '0')), h: Number(attr(tag, 'height', '0')), r: Number(attr(tag, 'rx', '0')) };
    if (stroke !== 'none') throw new Error('build-icons: <rect stroke> is not supported');
    if (fill !== 'none') layers.push({ inside: (px, py) => inRect(rc, px, py), rgb: color(fill), a });
  } else {
    const cx = Number(attr(tag, 'cx', '0'));
    const cy = Number(attr(tag, 'cy', '0'));
    const r = Number(attr(tag, 'r', '0'));
    const dist = (px, py) => Math.hypot(px - cx, py - cy);
    if (fill !== 'none') layers.push({ inside: (px, py) => dist(px, py) <= r, rgb: color(fill), a });
    if (stroke !== 'none') layers.push({ inside: (px, py) => Math.abs(dist(px, py) - r) <= half, rgb: color(stroke), a });
  }
}
if (!layers.length) throw new Error('build-icons: nothing to draw in icon.svg');

function inRect(rc, px, py) {
  if (px < rc.x || py < rc.y || px > rc.x + rc.w || py > rc.y + rc.h) return false;
  if (rc.r <= 0) return true;
  const cx = Math.min(Math.max(px, rc.x + rc.r), rc.x + rc.w - rc.r);
  const cy = Math.min(Math.max(py, rc.y + rc.r), rc.y + rc.h - rc.r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= rc.r ** 2;
}

/** RGBA pixels, 4×4 supersampling, layers composited in document order. */
function render(size) {
  const SS = 4;
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let R = 0, G = 0, B = 0, A = 0; // premultiplied sums
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = vbX + ((x + (sx + 0.5) / SS) / size) * vbW;
          const py = vbY + ((y + (sy + 0.5) / SS) / size) * vbH;
          let r = 0, g = 0, b = 0, a = 0;
          for (const l of layers) {
            if (!l.inside(px, py)) continue;
            r = l.rgb[0] * l.a + r * (1 - l.a);
            g = l.rgb[1] * l.a + g * (1 - l.a);
            b = l.rgb[2] * l.a + b * (1 - l.a);
            a = l.a + a * (1 - l.a);
          }
          R += r; G += g; B += b; A += a;
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      const alpha = A / n;
      out[i] = alpha ? Math.round(R / n / alpha) : 0;
      out[i + 1] = alpha ? Math.round(G / n / alpha) : 0;
      out[i + 2] = alpha ? Math.round(B / n / alpha) : 0;
      out[i + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}

// ── PNG ──
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size) {
  const rgba = render(size);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8 bit, RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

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

fs.mkdirSync(outDir, { recursive: true });
const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const pngs = new Map(sizes.map((s) => [s, png(s)]));
for (const [s, data] of pngs) fs.writeFileSync(path.join(outDir, `${s}x${s}.png`), data);
fs.writeFileSync(path.join(outDir, 'icon.png'), pngs.get(1024));
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256].map((s) => [s, pngs.get(s)])));
fs.writeFileSync(
  path.join(outDir, 'icon.icns'),
  icns([['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]].map(([t, s]) => [t, pngs.get(s)])),
);
console.log(`[build-icons] ${path.relative(root, outDir)}: ${sizes.map((s) => `${s}x${s}.png`).join(' ')} icon.png icon.ico icon.icns`);
