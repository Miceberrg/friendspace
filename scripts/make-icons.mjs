// Draws the app icons as PNG files from the same shapes as public/icon.svg.
// No extra tools needed: `node scripts/make-icons.mjs`. Re-run after changing the logo colours/shapes.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const OUT = new URL('../public/', import.meta.url);
const STOPS = [[0, [0xf5, 0x9e, 0x0b]], [0.5, [0xec, 0x48, 0x99]], [1, [0x8b, 0x5c, 0xf6]]];
const SS = 4; // 4x4 samples per pixel for smooth edges

function gradient(t) {
  for (let i = 0; i < STOPS.length - 1; i++) {
    const [t0, a] = STOPS[i], [t1, b] = STOPS[i + 1];
    if (t <= t1) { const k = (t - t0) / (t1 - t0); return a.map((v, j) => v + (b[j] - v) * k); }
  }
  return STOPS.at(-1)[1];
}

// The white marks, in the logo's 512x512 space.
const curve = [];
for (let i = 0; i <= 64; i++) {
  const t = i / 64;
  curve.push([(1 - t) ** 2 * 140 + 2 * (1 - t) * t * 256 + t ** 2 * 372, (1 - t) ** 2 * 350 + 2 * (1 - t) * t * 420 + t ** 2 * 350]);
}
function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function isMark(x, y) {
  if (Math.abs(Math.hypot(x - 200, y - 230) - 70) <= 16) return true;
  if (Math.abs(Math.hypot(x - 312, y - 230) - 70) <= 16) return true;
  if (y < 320 || y > 410 || x < 120 || x > 392) return false;
  for (let i = 0; i < curve.length - 1; i++) if (segDist(x, y, curve[i], curve[i + 1]) <= 16) return true;
  return false;
}
function inRoundRect(x, y, r) {
  const cx = Math.min(Math.max(x, r), 512 - r), cy = Math.min(Math.max(y, r), 512 - r);
  return Math.hypot(x - cx, y - cy) <= r && x >= 0 && y >= 0 && x <= 512 && y <= 512;
}

// opts: radius (0 = square), scale (logo marks size, <1 for maskable safe zone), bg (false = transparent)
function render(size, { radius = 112, scale = 1, bg = true } = {}) {
  const px = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let pxl = 0; pxl < size; pxl++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((pxl + (sx + 0.5) / SS) / size) * 512, y = ((py + (sy + 0.5) / SS) / size) * 512;
          const mx = 256 + (x - 256) / scale, my = 256 + (y - 256) / scale; // marks scaled about centre
          if (isMark(mx, my)) { r += 255; g += 255; b += 255; a += 255; continue; }
          if (bg && (radius === 0 || inRoundRect(x, y, radius))) {
            const [cr, cg, cb] = gradient((x / 512 + (1 - y / 512)) / 2);
            r += cr; g += cg; b += cb; a += 255;
          }
        }
      }
      const n = SS * SS, i = (py * size + pxl) * 4;
      const alpha = a / n;
      px[i] = alpha ? Math.round(r / n / (alpha / 255)) : 0;
      px[i + 1] = alpha ? Math.round(g / n / (alpha / 255)) : 0;
      px[i + 2] = alpha ? Math.round(b / n / (alpha / 255)) : 0;
      px[i + 3] = Math.round(alpha);
    }
  }
  return png(size, px);
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const files = {
  'icon-192.png': render(192),
  'icon-512.png': render(512),
  'icon-maskable-512.png': render(512, { radius: 0, scale: 0.8 }), // Android crops these into circles etc.
  'apple-touch-icon.png': render(180, { radius: 0 }), // iPhone rounds the corners itself
  'badge-72.png': render(72, { bg: false }), // small white mark for the Android status bar
};
for (const [name, data] of Object.entries(files)) {
  writeFileSync(new URL(name, OUT), data);
  console.log(name, data.length, 'bytes');
}

// Android app (Capacitor) icons, only when the android/ folder exists.
const RES = new URL('../android/app/src/main/res/', import.meta.url);
let put = null;
import { existsSync, mkdirSync, rmSync } from 'node:fs';
if (existsSync(RES)) {
  put = (dir, name, data) => { mkdirSync(new URL(dir + '/', RES), { recursive: true }); writeFileSync(new URL(`${dir}/${name}`, RES), data); };
  for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) rmSync(new URL(`mipmap-${d}/${f}`, RES), { force: true });
  }
  put('mipmap-xxxhdpi', 'ic_launcher.png', render(192));
  put('mipmap-xxxhdpi', 'ic_launcher_round.png', render(192, { radius: 96 }));
  // Adaptive icon layer: 108dp with the logo inside the 66dp safe circle.
  put('mipmap-xxxhdpi', 'ic_launcher_foreground.png', render(432, { radius: 0, scale: 0.58 }));
  put('drawable', 'ic_stat_notify.png', render(96, { bg: false })); // white mark for the status bar
  console.log('android icons written');
}

// Ringtone for the Android "Calls" notification channel (res/raw/ring.wav): soft two-note
// bell pattern, made here so no sound file has to be downloaded.
if (existsSync(RES)) {
  const rate = 22050, secs = 6, n = rate * secs;
  const pcm = Buffer.alloc(n * 2);
  const notes = [[0, 784], [0.18, 988], [0.36, 1175], [1.0, 784], [1.18, 988], [1.36, 1175]];
  for (let i = 0; i < n; i++) {
    const t = i / rate, cycle = t % 3;
    let v = 0;
    for (const [at, f] of notes) {
      const d = cycle - at;
      if (d >= 0 && d < 1.2) v += Math.sin(2 * Math.PI * f * d) * Math.exp(-d * 4) * 0.28 + Math.sin(4 * Math.PI * f * d) * Math.exp(-d * 7) * 0.08;
    }
    pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  put('raw', 'ring.wav', Buffer.concat([h, pcm]));
  console.log('ring.wav written');
}
