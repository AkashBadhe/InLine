// Generates the InLine PNG icons (no dependencies: a tiny PNG encoder on top of node:zlib).
// Run: node apps/web/scripts/generate-icons.mjs
// Mark: three dots forming a queue, the first one larger (the person being served).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'assets', 'icons');
const BRAND = [15, 118, 110]; // #0f766e
const WHITE = [255, 255, 255];

// ---- PNG encoder (RGBA, 8-bit) ----
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- drawing (4x4 supersampling for smooth edges) ----
const SS = 4;
/**
 * @param size     output size in px
 * @param bg       background RGB, or null for transparent
 * @param fg       glyph RGB
 * @param inset    fraction of the canvas kept free around the glyph (maskable safe zone)
 * @param rounded  corner radius fraction for the background square (0 = full bleed)
 */
function render(size, { bg, fg, inset = 0.18, rounded = 0.22 }) {
  const n = size * SS;
  const cov = new Float32Array(size * size); // glyph coverage
  const bgCov = new Float32Array(size * size); // background coverage
  const r = rounded * n;
  // glyph: 3 dots on one line, centred; radii 1 : 0.72 : 0.72
  const area = n * (1 - 2 * inset);
  const unit = area / 6.2;
  const radii = [1.25 * unit, 0.85 * unit, 0.85 * unit];
  const gap = 0.55 * unit;
  const total = radii.reduce((s, x) => s + 2 * x, 0) + 2 * gap;
  let x = (n - total) / 2;
  const cy = n / 2;
  const dots = radii.map((rad) => {
    const cx = x + rad;
    x += 2 * rad + gap;
    return { cx, cy, rad };
  });
  for (let py = 0; py < n; py++) {
    for (let px = 0; px < n; px++) {
      const sx = px + 0.5;
      const sy = py + 0.5;
      const i = Math.floor(py / SS) * size + Math.floor(px / SS);
      // rounded-square background
      const dx = Math.max(r - sx, 0, sx - (n - r));
      const dy = Math.max(r - sy, 0, sy - (n - r));
      if (dx * dx + dy * dy <= r * r) bgCov[i] += 1 / (SS * SS);
      for (const d of dots) {
        if ((sx - d.cx) ** 2 + (sy - d.cy) ** 2 <= d.rad * d.rad) {
          cov[i] += 1 / (SS * SS);
          break;
        }
      }
    }
  }
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const g = cov[i];
    let rgb, a;
    if (bg) {
      a = bgCov[i];
      rgb = bg.map((c, k) => Math.round(c * (1 - g) + fg[k] * g));
    } else {
      a = g;
      rgb = fg;
    }
    out[i * 4] = rgb[0];
    out[i * 4 + 1] = rgb[1];
    out[i * 4 + 2] = rgb[2];
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return encodePng(size, out);
}

const ICONS = [
  // app / manifest icons (rounded square)
  ['icon-192.png', 192, { bg: BRAND, fg: WHITE }],
  ['icon-512.png', 512, { bg: BRAND, fg: WHITE }],
  // maskable: full-bleed background, glyph inside the 80% safe zone
  ['maskable-512.png', 512, { bg: BRAND, fg: WHITE, rounded: 0, inset: 0.26 }],
  // iOS home screen (iOS applies its own corner mask)
  ['apple-touch-icon.png', 180, { bg: BRAND, fg: WHITE, rounded: 0 }],
  // favicon
  ['favicon-32.png', 32, { bg: BRAND, fg: WHITE, inset: 0.12 }],
  // Android notification badge: monochrome glyph on transparent
  ['badge-72.png', 72, { bg: null, fg: WHITE, inset: 0.08 }],
];

mkdirSync(OUT, { recursive: true });
for (const [name, size, opts] of ICONS) {
  writeFileSync(join(OUT, name), render(size, opts));
  console.log(`wrote ${name} (${size}x${size})`);
}
