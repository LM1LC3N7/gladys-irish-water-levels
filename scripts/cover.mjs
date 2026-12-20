// -----------------------------------------------------------------------------
// Generates cover.png (800×534, the store size): green hills, a river, and a
// generic gauge staff in the water with its level marks, beside a small level
// chart. No logo: neither the OPW nor the State grants one (TODO.md
// "Decisions"). Plain Node (zlib), no dependency. Run: npm run cover
// -----------------------------------------------------------------------------

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const WIDTH = 800;
const HEIGHT = 534;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, Math.max(0, t))));

const SKY_TOP = [120, 170, 210];
const SKY_LOW = [200, 226, 240];
const HILL = [70, 140, 80];
const HILL_FAR = [120, 170, 120];
const WATER = [40, 100, 160];
const WATER_DEEP = [24, 66, 120];
const STAFF = [250, 250, 245];
const MARK = [30, 34, 40];
const RED = [210, 60, 50];
const PANEL = [16, 28, 44];
const LINE = [110, 200, 250];

function roundedBox(x, y, cx, cy, halfW, halfH, radius) {
  const dx = Math.max(Math.abs(x - cx) - halfW + radius, 0);
  const dy = Math.max(Math.abs(y - cy) - halfH + radius, 0);
  return Math.hypot(dx, dy) - radius;
}

// The level of the chart, as a smooth curve over the panel width.
const curve = (x) => 330 - 40 * Math.sin((x - 520) / 38) - (x - 520) * 0.18;

function pixel(x, y) {
  let color = mix(SKY_TOP, SKY_LOW, y / 300);
  const far = 250 + 30 * Math.sin(x / 90) + 12 * Math.sin(x / 31);
  if (y > far) color = HILL_FAR;
  const near = 300 + 40 * Math.sin(x / 140 + 1.3);
  if (y > near) color = HILL;
  // The river, with a few ripples.
  const surface = 360 + 6 * Math.sin(x / 40);
  if (y > surface) {
    color = mix(WATER, WATER_DEEP, (y - surface) / 170);
    if ((y - surface) % 34 < 3 && (x + y * 2) % 90 < 50) color = mix(color, [200, 230, 250], 0.5);
  }
  // The gauge staff: white, with black marks every 20 px and red every 100.
  if (x > 200 && x < 240 && y > 150 && y < 500) {
    color = y > surface ? mix(STAFF, WATER, 0.45) : STAFF;
    const step = (y - 150) % 20;
    if (step < 4 && x < 226) color = (y - 150) % 100 < 4 ? RED : MARK;
  }
  // The level chart panel.
  if (roundedBox(x, y, 610, 230, 130, 110, 16) < 0) {
    color = PANEL;
    if (x > 500 && x < 720 && y > 150 && y < 320 && (x - 500) % 44 < 1)
      color = mix(PANEL, LINE, 0.25);
    if (x > 500 && x < 720 && Math.abs(y - curve(x) + 90) < 3) color = LINE;
    if (x > 500 && x < 720 && y > curve(x) - 90 && y < 320) color = mix(color, LINE, 0.12);
  }
  return color;
}
const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
for (let y = 0; y < HEIGHT; y += 1) {
  const row = y * (WIDTH * 3 + 1);
  raw[row] = 0;
  for (let x = 0; x < WIDTH; x += 1) {
    const [r, g, b] = pixel(x, y);
    raw.set([r, g, b], row + 1 + x * 3);
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(WIDTH, 0);
header.writeUInt32BE(HEIGHT, 4);
header[8] = 8; // bit depth
header[9] = 2; // RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(new URL('../cover.png', import.meta.url), png);
console.log(`cover.png: ${WIDTH}×${HEIGHT}, ${png.length} bytes`);
