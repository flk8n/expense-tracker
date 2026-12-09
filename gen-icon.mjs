// Generates icon.png (180x180) for the app — no external dependencies.
import fs from 'fs';
import zlib from 'zlib';

const W = 180, H = 180;
const px = Buffer.alloc(W * H * 4);

const lerp = (a, b, t) => Math.round(a + (b - a) * t);

// 1) diagonal gradient background (indigo -> sky)
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const t = (x + y) / (W + H);
    const i = (y * W + x) * 4;
    px[i] = lerp(79, 14, t);
    px[i + 1] = lerp(70, 165, t);
    px[i + 2] = lerp(229, 233, t);
    px[i + 3] = 255;
  }
}

function set(x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
}
function inRRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}
function fillRRect(x0, y0, x1, y1, r, c) {
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (inRRect(x, y, x0, y0, x1, y1, r)) set(x, y, c[0], c[1], c[2]);
}
function fillCircle(cx, cy, r, c) {
  for (let y = cy - r; y <= cy + r; y++)
    for (let x = cx - r; x <= cx + r; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r * r) set(x, y, c[0], c[1], c[2]);
    }
}

const WHITE = [255, 255, 255];
const INDIGO = [49, 46, 212];

// 2) banknote / wallet body
fillRRect(28, 56, 152, 142, 22, WHITE);
// 3) coin in the middle
fillCircle(90, 99, 23, INDIGO);
fillCircle(90, 99, 10, WHITE);
// 4) wallet clasp
fillRRect(120, 90, 145, 108, 9, INDIGO);

/* ---------- PNG encode ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0; // filter: none
  px.copy(raw, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 6;   // color type RGBA
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
fs.writeFileSync('icon.png', png);
console.log('icon.png written: ' + png.length + ' bytes');
