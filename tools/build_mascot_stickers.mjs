#!/usr/bin/env node
// Bakes the dark-mode "die-cut sticker" edge into the mascot art: for every sprite docs/assets/mascots/art/<name>.webp
// (favicons excluded) it writes <name>_sticker.webp, and records `sticker` / `stickerFrames` on each registry entry.
//
//   HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_stickers.mjs [--contact out.png]
//
// Each sticker is the sprite scaled by SCALE about the ground line, then
//   1. an opaque white band WHITE_PX wide that hugs the alpha silhouette (euclidean distance, so corners are rounded and the
//      edge is anti-aliased; gaps narrower than 2 * WHITE_PX fill in, as on a real die-cut sticker),
//   2. a RING_PX wide ring of #0C0C0F just outside the white band,
//   3. the original sprite composited on top.
// The result is moved so its lowest opaque row is Y=236 and it is still centred on X=128, so the sprite contract of
// tools/build_mascot_art.mjs (and tests/sprites.test.mjs) holds for the sticker files too and the per-pose fit rules in
// docs/style.css keep working. SCALE = (232 - 2 * (WHITE_PX + RING_PX)) / 232 shrinks the figure just enough that the
// widest sprite plus its edge still fits the 232 px sprite width.
// The art builder runs this tool at the end of a full build, because a full build deletes every art file first.
// Env: CHROME (Chromium binary), PLAYWRIGHT_CORE (playwright-core module path).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'docs', 'assets', 'mascots');
const OUT = path.join(DIR, 'art');
const CHROME = process.env.CHROME || '/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome';
const PW = process.env.PLAYWRIGHT_CORE || '/projects/sandbox/.pw/playwright-core';
const contactArg = process.argv.indexOf('--contact');
const CONTACT = contactArg > 0 ? process.argv[contactArg + 1] : null;

const CFG = { SIZE: 256, GROUND_Y: 236, CENTER_X: 128, MAX_W: 232, WHITE_PX: 8, RING_PX: 2, ALPHA: 16, RING_RGB: [12, 12, 15] };
CFG.SCALE = (CFG.MAX_W - 2 * (CFG.WHITE_PX + CFG.RING_PX)) / CFG.MAX_W;
const QUALITY = [1.0, 0.95, 0.9, 0.85, 0.8];
const BUDGET = 58 * 1024; // tests/mascot.test.mjs caps every WebP at 60 KB

async function pageSticker({ b64, CFG, QUALITY, BUDGET }) {
  const { SIZE, GROUND_Y, ALPHA, WHITE_PX, RING_PX, SCALE } = CFG;
  const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bin]));
  // 1. scale about the ground line (the row just below the last sprite row), x about the centre line.
  const GL = GROUND_Y + 1;
  const sc = document.createElement('canvas'); sc.width = sc.height = SIZE;
  const sx = sc.getContext('2d', { willReadFrequently: true }); sx.imageSmoothingQuality = 'high';
  sx.drawImage(bmp, CFG.CENTER_X - CFG.CENTER_X * SCALE, GL - GL * SCALE, SIZE * SCALE, SIZE * SCALE);
  const sd = sx.getImageData(0, 0, SIZE, SIZE).data;
  // 2. distance to the silhouette. Boundary pixels of the mask stamp a disc of offsets; the minimum wins.
  const N = SIZE * SIZE, on = new Uint8Array(N), dist = new Float32Array(N).fill(1e9);
  for (let p = 0; p < N; p++) on[p] = sd[p * 4 + 3] >= ALPHA ? 1 : 0;
  const reach = WHITE_PX + RING_PX + 1, offs = [];
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) { const d = Math.hypot(dx, dy); if (d <= reach + 0.5) offs.push([dx, dy, d]); }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const p = y * SIZE + x;
    if (!on[p]) continue;
    dist[p] = 0;
    const edge = x === 0 || y === 0 || x === SIZE - 1 || y === SIZE - 1 || !on[p - 1] || !on[p + 1] || !on[p - SIZE] || !on[p + SIZE];
    if (!edge) continue;
    for (const [dx, dy, d] of offs) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
      const q = ny * SIZE + nx;
      if (d < dist[q]) dist[q] = d;
    }
  }
  // 3. ring then white band, anti-aliased by the distance, then the sprite on top.
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const layer = (radius, rgb) => {
    const c = document.createElement('canvas'); c.width = c.height = SIZE;
    const x = c.getContext('2d'), im = x.createImageData(SIZE, SIZE);
    for (let p = 0; p < N; p++) {
      const a = clamp(radius + 0.5 - dist[p]);
      im.data[p * 4] = rgb[0]; im.data[p * 4 + 1] = rgb[1]; im.data[p * 4 + 2] = rgb[2]; im.data[p * 4 + 3] = Math.round(a * 255);
    }
    x.putImageData(im, 0, 0);
    return c;
  };
  const comp = document.createElement('canvas'); comp.width = comp.height = SIZE;
  const cx = comp.getContext('2d', { willReadFrequently: true });
  cx.drawImage(layer(WHITE_PX + RING_PX, CFG.RING_RGB), 0, 0);
  cx.drawImage(layer(WHITE_PX, [255, 255, 255]), 0, 0);
  cx.drawImage(sc, 0, 0);
  // 4. hard-snap the faint fringe, then move the lowest opaque row to the ground row.
  const im = cx.getImageData(0, 0, SIZE, SIZE);
  let low = -1;
  for (let p = 0; p < N; p++) {
    if (im.data[p * 4 + 3] < 40) im.data[p * 4 + 3] = 0;
    else if (im.data[p * 4 + 3] >= ALPHA) low = Math.max(low, (p / SIZE) | 0);
  }
  cx.putImageData(im, 0, 0);
  const shift = GROUND_Y - low;
  const o = document.createElement('canvas'); o.width = o.height = SIZE;
  o.getContext('2d').drawImage(comp, 0, shift);
  let webp = '';
  for (const q of QUALITY) { webp = o.toDataURL('image/webp', q); if (webp.length * 0.75 < BUDGET) break; }
  return { webp, shift };
}

async function pageContact(items) {
  const T = 200, L = 18, PER = 6, BGS = ['#FFFFFF', '#8A8F98', '#0C0C0F', '#1A1A22'];
  const W = BGS.length * T;
  const rows = Math.ceil(items.length / (PER / 2));
  const c = document.createElement('canvas'); c.width = (PER / 2) * (W + 8); c.height = rows * (T + L + 6);
  const x = c.getContext('2d'); x.fillStyle = '#e9e9ee'; x.fillRect(0, 0, c.width, c.height); x.font = '12px monospace';
  for (let n = 0; n < items.length; n++) {
    const ox = (n % (PER / 2)) * (W + 8), oy = Math.floor(n / (PER / 2)) * (T + L + 6);
    const img = new Image(); img.src = items[n].url; await img.decode();
    BGS.forEach((bg, i) => { x.fillStyle = bg; x.fillRect(ox + i * T, oy + L, T, T); x.drawImage(img, ox + i * T, oy + L, T, T); });
    x.fillStyle = '#111'; x.fillText(items[n].name, ox + 2, oy + 13);
  }
  return c.toDataURL('image/png');
}

const plain = readdirSync(OUT).filter((f) => /\.webp$/.test(f) && !/_sticker\.webp$/.test(f) && !f.startsWith('aida_favicon')).sort();
const { chromium } = require(PW);
const browser = await chromium.launch({ executablePath: CHROME });
const made = [];
try {
  const page = await browser.newPage();
  await page.goto('about:blank');
  for (const f of plain) {
    const b64 = readFileSync(path.join(OUT, f)).toString('base64');
    const { webp, shift } = await page.evaluate(pageSticker, { b64, CFG, QUALITY, BUDGET });
    const name = f.replace(/\.webp$/, '_sticker.webp');
    writeFileSync(path.join(OUT, name), Buffer.from(webp.split(',')[1], 'base64'));
    made.push({ name, url: webp, shift, bytes: statSync(path.join(OUT, name)).size });
  }
  if (CONTACT) {
    const sample = made.filter((m, i) => i % 3 === 0 || /_idle_1|_celebrate/.test(m.name)).slice(0, 36);
    const url = await page.evaluate(pageContact, sample.map(({ name, url }) => ({ name, url })));
    writeFileSync(CONTACT, Buffer.from(url.split(',')[1], 'base64'));
  }
} finally {
  await browser.close();
}

// Registry: sticker / stickerFrames next to src / frames. ART_VERSION must equal reg.version in tools/build_mascot_art.mjs,
// MASCOT_ART_VERSION in docs/mascots.js and the favicon ?v= in docs/index.html (tests/mascot.test.mjs checks the last three).
const ART_VERSION = 4;
const regPath = path.join(DIR, 'mascotRegistry.json');
const reg = JSON.parse(readFileSync(regPath, 'utf8'));
const stick = (p) => p.replace(/\.webp$/, '_sticker.webp');
const isArt = (p) => /^assets\/mascots\/art\/[a-z0-9_]+\.webp$/.test(p || '') && !/aida_favicon/.test(p);
let entries = 0;
reg.version = ART_VERSION;
for (const e of Object.values(reg.mascots)) {
  delete e.sticker; delete e.stickerFrames;
  if (!isArt(e.src)) continue;
  e.sticker = stick(e.src); entries++;
  if (e.frames && e.frames.every(isArt)) e.stickerFrames = e.frames.map(stick);
}
writeFileSync(regPath, JSON.stringify(reg, null, 1) + '\n');
const total = made.reduce((s, m) => s + m.bytes, 0);
console.log(`wrote ${made.length} sticker files (${(total / 1024).toFixed(0)} KB, largest ${(Math.max(...made.map((m) => m.bytes)) / 1024).toFixed(1)} KB) and ${entries} registry sticker entries`);
