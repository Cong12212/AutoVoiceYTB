// generate_icons.js — run once: node generate_icons.js
// Creates icons/icon{16,32,48,128}.png with no external dependencies.
'use strict';
const zlib = require('zlib');
const fs   = require('fs');
const path = require('path');

// CRC32
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c;
}
function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.allocUnsafe(4); len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.allocUnsafe(4); crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function makePNG(size) {
  const pixels = new Uint8Array(size * size * 4);
  const cx = size / 2 - 0.5, cy = size / 2 - 0.5;
  const r  = size / 2 - 1;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const i = (y * size + x) * 4;
      if (dist > r + 0.5) continue; // transparent outside

      const aa = dist > r - 0.5 ? (r + 0.5 - dist) : 1; // anti-alias edge

      // Dark red background
      pixels[i]   = 200;
      pixels[i+1] = 30;
      pixels[i+2] = 30;
      pixels[i+3] = Math.round(255 * aa);

      // Speaker body: left rectangle ~25-45% x, 30-70% y
      const nx = x / size, ny = y / size;
      const inBody = nx >= 0.22 && nx <= 0.42 && ny >= 0.32 && ny <= 0.68;
      // Speaker cone: triangle right of body
      const coneFrac = (nx - 0.42) / 0.22;
      const halfH   = 0.18 + coneFrac * 0.18;
      const inCone  = nx >= 0.42 && nx <= 0.64 && Math.abs(ny - 0.5) <= halfH && coneFrac >= 0;
      // Sound waves at ~70-85% x
      const wave1 = nx >= 0.68 && nx <= 0.72 && Math.abs(ny - 0.5) <= 0.14;
      const wave2 = nx >= 0.76 && nx <= 0.80 && Math.abs(ny - 0.5) <= 0.22;

      if ((inBody || inCone || wave1 || wave2) && aa > 0) {
        pixels[i]   = 255;
        pixels[i+1] = 255;
        pixels[i+2] = 255;
        pixels[i+3] = Math.round(255 * aa);
      }
    }
  }

  // Build raw scanlines (filter byte 0 per row)
  const rows = Buffer.allocUnsafe(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      const dst = y * (size * 4 + 1) + 1 + x * 4;
      rows.set(pixels.subarray(src, src + 4), dst);
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

const dir = path.join(__dirname, 'icons');
if (!fs.existsSync(dir)) fs.mkdirSync(dir);
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(dir, `icon${size}.png`), makePNG(size));
  console.log(`icons/icon${size}.png`);
}
console.log('Icons created.');
