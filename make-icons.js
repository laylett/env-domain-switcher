// Generates the extension's PNG icons with no external dependencies.
// Concept: "swap arrows" (⇄) — switch the current page between environments.
// Anti-aliased via 4x supersampling.
// Run: node make-icons.js  (output: icons/icon{16,32,48,128}.png)
"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

// ---- Minimal PNG encoder (RGBA, 8-bit) ------------------------------------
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
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "latin1");
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

// ---- Drawing primitives (operate on a supersampled canvas of dim D) -------
const SS = 4;
const DARK_GREY = [55, 60, 68, 255]; // #373c44
const ORANGE = [255, 149, 0, 255]; // #ff9500
const WHITE = [255, 255, 255, 255];

function set(c, D, x, y, col) {
  if (x < 0 || y < 0 || x >= D || y >= D) return;
  const i = (y * D + x) * 4;
  c[i] = col[0]; c[i + 1] = col[1]; c[i + 2] = col[2]; c[i + 3] = col[3];
}
function inRR(px, py, x0, y0, x1, y1, r) {
  if (px < x0 || px > x1 || py < y0 || py > y1) return false;
  const corners = [
    [x0 + r, y0 + r, px < x0 + r && py < y0 + r],
    [x1 - r, y0 + r, px > x1 - r && py < y0 + r],
    [x0 + r, y1 - r, px < x0 + r && py > y1 - r],
    [x1 - r, y1 - r, px > x1 - r && py > y1 - r],
  ];
  for (const [cx, cy, hit] of corners) {
    if (hit) return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
  }
  return true;
}
function fillRR(c, D, x0, y0, x1, y1, r, col) {
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++)
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++)
      if (inRR(x + 0.5, y + 0.5, x0, y0, x1, y1, r)) set(c, D, x, y, col);
}
function fillCircle(c, D, cx, cy, rad, col) {
  for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++)
    for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++)
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= rad * rad) set(c, D, x, y, col);
}
function fillTri(c, D, ax, ay, bx, by, cx, cy, col) {
  const minX = Math.floor(Math.min(ax, bx, cx)), maxX = Math.ceil(Math.max(ax, bx, cx));
  const minY = Math.floor(Math.min(ay, by, cy)), maxY = Math.ceil(Math.max(ay, by, cy));
  const sign = (px, py, x1, y1, x2, y2) => (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const d1 = sign(px, py, ax, ay, bx, by);
      const d2 = sign(px, py, bx, by, cx, cy);
      const d3 = sign(px, py, cx, cy, ax, ay);
      if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) set(c, D, x, y, col);
    }
}
// rounded-cap thick line
function thickLine(c, D, x1, y1, x2, y2, w, col) {
  const dx = x2 - x1, dy = y2 - y1, steps = Math.ceil(Math.hypot(dx, dy));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(c, D, x1 + dx * t, y1 + dy * t, w / 2, col);
  }
}

function downsample(c, size, D) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * D + (x * SS + sx)) * 4;
          r += c[i]; g += c[i + 1]; b += c[i + 2]; a += c[i + 3];
        }
      const n = SS * SS, o = (y * size + x) * 4;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n); out[o + 3] = Math.round(a / n);
    }
  return out;
}

// ---- Icon ----------------------------------------------------------------
function drawSwapIcon(size) {
  const D = size * SS;
  const c = Buffer.alloc(D * D * 4);

  // Rounded tile split along the bottom-left → top-right diagonal (x + y = D):
  // top-left half dark grey, bottom-right half orange.
  const x0 = 0.02 * D, y0 = 0.02 * D, x1 = 0.98 * D, y1 = 0.98 * D, r = 0.2 * D;
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++)
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      const px = x + 0.5, py = y + 0.5;
      if (inRR(px, py, x0, y0, x1, y1, r)) set(c, D, x, y, px + py > D ? ORANGE : DARK_GREY);
    }

  const w = 0.075 * D;
  // Top arrow → right.
  thickLine(c, D, 0.30 * D, 0.40 * D, 0.62 * D, 0.40 * D, w, WHITE);
  fillTri(c, D, 0.62 * D, 0.30 * D, 0.62 * D, 0.50 * D, 0.74 * D, 0.40 * D, WHITE);
  // Bottom arrow ← left.
  thickLine(c, D, 0.38 * D, 0.62 * D, 0.70 * D, 0.62 * D, w, WHITE);
  fillTri(c, D, 0.38 * D, 0.52 * D, 0.38 * D, 0.72 * D, 0.26 * D, 0.62 * D, WHITE);

  return downsample(c, size, D);
}

const outDir = path.join(__dirname, "icons");
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const png = encodePng(size, drawSwapIcon(size));
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), png);
  console.log(`wrote icons/icon${size}.png (${png.length} bytes)`);
}
