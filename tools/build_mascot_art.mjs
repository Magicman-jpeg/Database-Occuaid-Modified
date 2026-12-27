#!/usr/bin/env node
// Cuts the owner's mascot artwork (docs/assets/mascots/*.jpeg|png|gif) into web assets in docs/assets/mascots/art/
// and points mascotRegistry.json at them. The in-house SVGs stay as the `fallback` / `fallbackFrames` of each entry.
//
// No npm dependencies: all pixel work runs in headless Chromium (canvas drawImage for crops, WebCodecs ImageDecoder
// for GIF frames, an edge flood-fill to remove the white or light-gray sheet background, canvas.toDataURL for WebP).
//
//   HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_art.mjs [--contact out.png]
//
// Env: CHROME (Chromium binary), PLAYWRIGHT_CORE (playwright-core module path). The uploaded originals are only read.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, statSync } from 'node:fs';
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

// ------------------------------------------------------------------ sources (the owner's uploads, never modified)
const SRC = {
  aidaSheet: 'Aida character sheet.jpeg',
  aidaGif: 'Aida idle.gif',
  aidaPng: 'Aida.png',
  aidaBed: 'Ada on a clinic bed idle.jpeg', // WebP data despite the .jpeg name; the browser sniffs it
  bogSheet: 'Bog character sheet.jpeg',
  bogExpr: 'Bog expression sample sheet.jpeg',
  bogGif: 'Bog.gif',
  doeSheet: 'Doe Character sheet.jpeg',
  doeGif: 'Doe.gif',
  miiSheet: 'Mii character sheet.jpeg',
  miiGif: 'Mii idle.gif',
  pipSheet: 'Pip character sheet.jpeg',
  pipGif: 'Pip Idle.gif',
};

// ------------------------------------------------------------------ crop table
// rect:  [x0, y0, x1, y1] in source pixels. The crop is keyed, then trimmed to the character, so rects can be loose
//        as long as they stay inside the panel border and above the panel label.
// gif:   3 GIF frame indices (spread across the 30-frame loop) -> <key>_1..3, trimmed to one shared box so they line up.
// breathe: a single pose that needs 3 frames -> <key>_1..3 with a small squash/stretch (the CSS bob/tilt adds the rest).
// erase: [x0, y0, x1, y1] source areas painted white before keying (UI pills that are not part of the pose).
// despeckle: drop opaque islands smaller than this many source pixels (pill slivers, halftone dots).
// max:   long side of the output in px (default 480). square: pad to a square.
// keys:  registry keys that use this file (default: the key itself).
// svg:   SVG fallback for a key that has no in-house SVG of its own.
const ART = [
  // Aida
  { key: 'aida_idle', svg: 'assets/mascots/aida_available.svg', src: 'aidaGif', gif: [0, 10, 20], rect: [0, 0, 360, 528], from: 'Aida idle.gif, frames 0/10/20 (the "01 - AIDA" caption below is cut off)' },
  { key: 'aida_available', src: 'aidaSheet', rect: [1398, 384, 1771, 830], erase: [[1689, 632, 1800, 668]], despeckle: 120, from: 'Aida character sheet, panel 01 HAPPY / AVAILABLE (AVAILABLE pill removed)' },
  { key: 'aida_confused', src: 'aidaSheet', rect: [1811, 384, 2185, 830], from: 'Aida character sheet, panel 02 CONFUSED / OVERWORKED' },
  { key: 'aida_error', src: 'aidaSheet', rect: [2225, 384, 2598, 830], from: 'Aida character sheet, panel 03 ERROR STATE / SYSTEM DOWN' },
  { key: 'aida_celebrate', src: 'aidaSheet', rect: [1398, 925, 1771, 1370], from: 'Aida character sheet, panel 04 CELEBRATING / SHIFT DONE' },
  { key: 'aida_emblem', src: 'aidaSheet', rect: [1811, 925, 2185, 1370], from: 'Aida character sheet, panel 05 HOLDING HOSPITAL CROSS' },
  { key: 'aida_empty', keys: ['aida_empty_1', 'aida_empty_2', 'aida_empty_3'], src: 'aidaBed', rect: [330, 130, 1020, 625], despeckle: 60, from: 'Ada on a clinic bed idle.jpeg, Aida and the bed (card border and backdrop removed)' },
  { key: 'aida_wordmark', src: 'aidaPng', rect: [150, 50, 600, 690], max: 360, from: 'Aida.png, full figure (sits beside the HTML emblem and "occuaid" text, as in Aida with logo.jpg)' },
  { key: 'aida_favicon', src: 'aidaPng', rect: [150, 50, 600, 500], square: true, max: 192, png: [32, 180], from: 'Aida.png, head' },
  // Bog
  { key: 'bog_idle', src: 'bogGif', gif: [0, 5, 15], rect: [0, 0, 640, 360], max: 400, from: 'Bog.gif, frames 0/5/15 (eyes open)' },
  { key: 'bog_wave', src: 'bogExpr', breathe: true, rect: [74, 299, 1015, 1044], erase: [[738, 300, 990, 370]], from: 'Bog expression sample sheet, 01 HAPPY / AVAILABLE (waving; AVAILABLE pill removed)' },
  { key: 'bog_resolved', src: 'bogExpr', breathe: true, rect: [1032, 1140, 1974, 1935], from: 'Bog expression sample sheet, 04 CELEBRATING / RESOLVED' },
  { key: 'bog_error', src: 'bogSheet', breathe: true, rect: [1406, 336, 1774, 618], from: 'Bog character sheet, panel 01 ERROR / SYSTEM DOWN' },
  { key: 'bog_404', src: 'bogSheet', breathe: true, rect: [1823, 336, 2189, 618], from: 'Bog character sheet, panel 02 DEBUGGING / INSPECTING' },
  { key: 'bog_crash', src: 'bogSheet', breathe: true, rect: [2239, 336, 2608, 618], from: 'Bog character sheet, panel 03 STARTLED / SUDDEN CRASH' },
  { key: 'bog_peek', src: 'bogSheet', rect: [1432, 774, 1747, 944], from: 'Bog character sheet, panel 04 EASTER EGG / PEEKING (inside the window mock)' },
  { key: 'bog_chill', src: 'bogSheet', rect: [1823, 719, 2189, 1001], from: 'Bog character sheet, panel 05 EASTER EGG / CHILLING' },
  { key: 'bog_patched', src: 'bogSheet', breathe: true, rect: [2239, 719, 2608, 1001], from: 'Bog character sheet, panel 06 FIXED / PATCHED (PATCHED badge kept)' },
  { key: 'bog_walk', src: 'bogSheet', breathe: true, rect: [1406, 1102, 1774, 1384], erase: [[1406, 1334, 1556, 1354], [1650, 1334, 1774, 1354]], despeckle: 80, from: 'Bog character sheet, panel 07 DESKTOP PET / WALKING (ground line removed)' },
  { key: 'bog_nap', src: 'bogSheet', breathe: true, rect: [1823, 1102, 2189, 1340], from: 'Bog character sheet, panel 08 DESKTOP PET / NAPPING (on the window title bar)' },
  { key: 'bog_dangle', src: 'bogSheet', rect: [2266, 1150, 2582, 1386], from: 'Bog character sheet, panel 09 DESKTOP PET / DANGLING (inside the window mock)' },
  // Doe
  { key: 'doe_idle', src: 'doeGif', gif: [0, 10, 20], rect: [0, 0, 360, 640], from: 'Doe.gif, frames 0/10/20' },
  { key: 'doe_wave', src: 'doeSheet', breathe: true, rect: [1819, 438, 2184, 820], from: 'Doe character sheet, panel 02 HAPPY / CONFIRMED (thumbs up)' },
  { key: 'doe_confused', src: 'doeSheet', rect: [2231, 438, 2597, 820], from: 'Doe character sheet, panel 03 CONFUSED / TRIAGE CHECK' },
  { key: 'doe_celebrate', src: 'doeSheet', rect: [1819, 953, 2184, 1336], from: 'Doe character sheet, panel 05 CELEBRATING / ADMITTED' },
  // Mii
  { key: 'mii_idle', src: 'miiGif', gif: [0, 10, 20], rect: [0, 0, 360, 640], from: 'Mii idle.gif, frames 0/10/20' },
  { key: 'mii_wave', src: 'miiSheet', breathe: true, rect: [1466, 457, 1774, 822], from: 'Mii character sheet, 01 READY / FLOOR PLAN (raised flipper)' },
  { key: 'mii_confused', src: 'miiSheet', rect: [2275, 970, 2593, 1336], from: 'Mii character sheet, 06 CHECKING / WARD TABLET (puzzled)' },
  { key: 'mii_celebrate', src: 'miiSheet', rect: [1831, 960, 2181, 1336], from: 'Mii character sheet, 05 CELEBRATING / ALL CLEAR' },
  // Pip
  { key: 'pip_idle', src: 'pipGif', gif: [0, 10, 20], rect: [0, 0, 640, 360], max: 400, from: 'Pip Idle.gif, frames 0/10/20 (eyes open)' },
  { key: 'pip_wave', src: 'pipSheet', breathe: true, rect: [1421, 447, 1734, 822], from: 'Pip character sheet, READY / ROOM PREP (wrench raised)' },
  { key: 'pip_confused', src: 'pipSheet', rect: [2287, 447, 2565, 822], from: 'Pip character sheet, CONFUSED / SENSOR CHECK' },
  { key: 'pip_error', src: 'pipSheet', rect: [1421, 962, 1774, 1336], from: 'Pip character sheet, ERROR STATE / MAINTENANCE' },
  { key: 'pip_celebrate', src: 'pipSheet', rect: [1845, 944, 2179, 1302], despeckle: 80, from: 'Pip character sheet, CELEBRATING / TURNOVER DONE (floor shadow left out)' },
  { key: 'pip_inspect', src: 'pipSheet', rect: [2262, 976, 2551, 1336], from: 'Pip character sheet, INSPECTING / CHECKLIST' },
];

// Keying: a pixel connected to the crop edge is background when every channel is within TOL of white, or when it is
// a neutral light gray (grid lines). Pixels inside an outline are never reached, so white fur, bellies and caps stay.
const KEY = { TOL: 22, GRAY_MIN: 196, GRAY_SPREAD: 12 };
const QUALITY = [0.9, 0.82, 0.74];
const BUDGET = 60 * 1024;

// ------------------------------------------------------------------ in-page worker
async function pageBuild({ job, KEY, QUALITY, BUDGET }) {
  const cache = (window.__src = window.__src || {});
  async function frameOf(name, idx) {
    const s = cache[name];
    if (s.gif) {
      const d = await s.decoder;
      const r = await d.decode({ frameIndex: idx });
      const c = new OffscreenCanvas(r.image.displayWidth, r.image.displayHeight);
      c.getContext('2d').drawImage(r.image, 0, 0);
      r.image.close();
      return c;
    }
    return s.bitmap;
  }
  function key(img, w, h, opt) {
    const d = img.data, N = w * h, bg = new Uint8Array(N), q = new Int32Array(N);
    const isBg = (p) => {
      const i = p * 4, r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
      if (a < 16) return true;
      const mn = Math.min(r, g, b), mx = Math.max(r, g, b);
      return mn >= 255 - KEY.TOL || (mn >= KEY.GRAY_MIN && mx - mn <= KEY.GRAY_SPREAD);
    };
    let head = 0, tail = 0;
    const push = (p) => { if (!bg[p] && isBg(p)) { bg[p] = 1; q[tail++] = p; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (head < tail) {
      const p = q[head++], x = p % w, y = (p / w) | 0;
      if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
    }
    for (let p = 0; p < N; p++) if (bg[p]) d[p * 4 + 3] = 0;
    if (opt.despeckle) {
      const seen = new Uint8Array(N);
      for (let s = 0; s < N; s++) {
        if (bg[s] || seen[s]) continue;
        head = 0; tail = 0; q[tail++] = s; seen[s] = 1;
        while (head < tail) {
          const p = q[head++], x = p % w, y = (p / w) | 0;
          const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
          for (const n of nb) if (n >= 0 && !bg[n] && !seen[n]) { seen[n] = 1; q[tail++] = n; }
        }
        if (tail < opt.despeckle) for (let k = 0; k < tail; k++) { bg[q[k]] = 1; d[q[k] * 4 + 3] = 0; }
      }
    }
    // 1px feather: edge pixels next to removed background fade by how light they are (anti-aliased fringe).
    for (let p = 0; p < N; p++) {
      if (bg[p]) continue;
      const x = p % w, y = (p / w) | 0;
      if (!((x > 0 && bg[p - 1]) || (x < w - 1 && bg[p + 1]) || (y > 0 && bg[p - w]) || (y < h - 1 && bg[p + w]))) continue;
      const i = p * 4, mn = Math.min(d[i], d[i + 1], d[i + 2]);
      d[i + 3] = Math.round(255 * Math.max(0.25, Math.min(1, (255 - mn) / 60)));
    }
  }
  function bbox(img, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (img.data[(y * w + x) * 4 + 3] > 24) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? [0, 0, w, h] : [x0, y0, x1 + 1, y1 + 1];
  }
  async function encode(canvas) {
    let url = '';
    for (const qv of QUALITY) { url = canvas.toDataURL('image/webp', qv); if (url.length * 0.75 < BUDGET) break; }
    return url;
  }

  const [rx0, ry0, rx1, ry1] = job.rect, cw = rx1 - rx0, ch = ry1 - ry0;
  const indices = job.gif || [null];
  const keyed = [];
  for (const idx of indices) {
    const src = await frameOf(job.src, idx);
    const c = new OffscreenCanvas(cw, ch), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, rx0, ry0, cw, ch, 0, 0, cw, ch);
    x.fillStyle = '#ffffff';
    for (const [ex0, ey0, ex1, ey1] of job.erase || []) x.fillRect(ex0 - rx0, ey0 - ry0, ex1 - ex0, ey1 - ey0);
    const img = x.getImageData(0, 0, cw, ch);
    key(img, cw, ch, job);
    x.putImageData(img, 0, 0);
    keyed.push({ c, box: bbox(img, cw, ch) });
  }
  // One shared box for every frame so the animation does not jump.
  const pad = 4;
  let [bx0, by0, bx1, by1] = keyed[0].box;
  for (const k of keyed) { bx0 = Math.min(bx0, k.box[0]); by0 = Math.min(by0, k.box[1]); bx1 = Math.max(bx1, k.box[2]); by1 = Math.max(by1, k.box[3]); }
  bx0 = Math.max(0, bx0 - pad); by0 = Math.max(0, by0 - pad); bx1 = Math.min(cw, bx1 + pad); by1 = Math.min(ch, by1 + pad);
  let tw = bx1 - bx0, th = by1 - by0;
  const max = job.max || 480;
  const head = job.breathe ? 1.03 : 1; // headroom for the stretch frame
  let ow = tw, oh = Math.ceil(th * head);
  if (job.square) ow = oh = Math.max(tw, th);
  const scale = Math.min(1, max / Math.max(ow, oh));
  const W = Math.round(ow * scale), H = Math.round(oh * scale);
  const variants = job.breathe ? [[1, 1], [1.02, 0.985], [0.985, 1.02]] : keyed.map(() => [1, 1]);
  const out = [];
  for (let i = 0; i < variants.length; i++) {
    const k = keyed[Math.min(i, keyed.length - 1)], [sx, sy] = variants[i];
    const o = new OffscreenCanvas(W, H), x = o.getContext('2d');
    x.imageSmoothingQuality = 'high';
    const dw = tw * scale * sx, dh = th * scale * sy;
    x.drawImage(k.c, bx0, by0, tw, th, (W - dw) / 2, job.square ? (H - dh) / 2 : H - dh, dw, dh);
    const el = document.createElement('canvas'); el.width = W; el.height = H; el.getContext('2d').drawImage(o, 0, 0);
    const entry = { webp: await encode(el), w: W, h: H, png: {} };
    for (const size of job.png || []) {
      const p = document.createElement('canvas'); p.width = p.height = size;
      const px = p.getContext('2d'); px.imageSmoothingQuality = 'high';
      if (size >= 128) { px.fillStyle = '#ffffff'; px.fillRect(0, 0, size, size); } // apple-touch-icon must be opaque
      const inset = size >= 128 ? Math.round(size * 0.06) : 0;
      px.drawImage(o, inset, inset, size - 2 * inset, size - 2 * inset);
      entry.png[size] = p.toDataURL('image/png');
    }
    out.push(entry);
  }
  return out;
}

async function pageContact(items) {
  const T = 168, L = 18, BGS = ['#FFFFFF', '#8A8F98', '#0C0C0F'], PER = 6;
  const rows = Math.ceil(items.length / PER);
  const c = document.createElement('canvas'); c.width = PER * (3 * T + 12); c.height = rows * (T + L + 10);
  const x = c.getContext('2d'); x.fillStyle = '#e9e9ee'; x.fillRect(0, 0, c.width, c.height);
  x.font = '13px monospace';
  for (let n = 0; n < items.length; n++) {
    const it = items[n], ox = (n % PER) * (3 * T + 12), oy = Math.floor(n / PER) * (T + L + 10);
    const img = new Image(); img.src = it.url; await img.decode();
    const s = Math.min((T - 8) / img.naturalWidth, (T - 8) / img.naturalHeight);
    BGS.forEach((bg, i) => {
      x.fillStyle = bg; x.fillRect(ox + i * T, oy + L, T, T);
      x.drawImage(img, ox + i * T + (T - img.naturalWidth * s) / 2, oy + L + (T - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    });
    x.fillStyle = '#111'; x.fillText(`${it.name} ${it.w}x${it.h} ${Math.round(it.bytes / 1024)}KB`, ox + 2, oy + 13);
  }
  return c.toDataURL('image/png');
}

// ------------------------------------------------------------------ main
const { chromium } = require(PW);
const browser = await chromium.launch({ executablePath: CHROME });
const files = {}; // registry key -> [relative paths]
const report = [];
try {
  const page = await browser.newPage();
  // WebCodecs needs a secure context; a file:// page is one (about:blank is not). Sources are passed as bytes.
  await page.goto('file://' + path.join(DIR, 'README.md'));
  for (const [name, file] of Object.entries(SRC)) {
    const b64 = readFileSync(path.join(DIR, file)).toString('base64');
    await page.evaluate(async ({ name, b64, gif }) => {
      const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const cache = (window.__src = window.__src || {});
      if (gif) {
        const d = new ImageDecoder({ data: bin, type: 'image/gif' });
        cache[name] = { gif: true, decoder: d.tracks.ready.then(() => d.completed).then(() => d) };
      } else {
        cache[name] = { bitmap: await createImageBitmap(new Blob([bin])) };
      }
    }, { name, b64, gif: /\.gif$/i.test(file) });
  }
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (/\.(webp|png)$/.test(f)) unlinkSync(path.join(OUT, f));
  for (const job of ART) {
    const res = await page.evaluate(pageBuild, { job, KEY, QUALITY, BUDGET });
    const names = res.length === 1 ? [job.key] : res.map((_, i) => `${job.key}_${i + 1}`);
    const rel = [];
    res.forEach((r, i) => {
      const f = `${names[i]}.webp`;
      writeFileSync(path.join(OUT, f), Buffer.from(r.webp.split(',')[1], 'base64'));
      rel.push(`assets/mascots/art/${f}`);
      report.push({ name: f, w: r.w, h: r.h, bytes: statSync(path.join(OUT, f)).size, url: r.webp });
      for (const [size, url] of Object.entries(r.png)) {
        const pf = `${names[i]}_${size}.png`;
        writeFileSync(path.join(OUT, pf), Buffer.from(url.split(',')[1], 'base64'));
        report.push({ name: pf, w: +size, h: +size, bytes: statSync(path.join(OUT, pf)).size, url });
      }
    });
    for (const k of job.keys || [job.key]) files[k] = { rel, svg: job.svg };
  }
  if (CONTACT) {
    const url = await page.evaluate(pageContact, report.map(({ name, w, h, bytes, url }) => ({ name, w, h, bytes, url })));
    mkdirSync(path.dirname(CONTACT), { recursive: true });
    writeFileSync(CONTACT, Buffer.from(url.split(',')[1], 'base64'));
  }
} finally {
  await browser.close();
}

// ------------------------------------------------------------------ registry
// Art goes in src/frames; the SVG from tools/build_mascots.mjs moves to fallback/fallbackFrames.
const regPath = path.join(DIR, 'mascotRegistry.json');
const reg = JSON.parse(readFileSync(regPath, 'utf8'));
const M = reg.mascots;
const CHAR = { aida: 1, bog: 2, doe: 2, mii: 2, pip: 2 };
for (const [k, { rel, svg }] of Object.entries(files)) {
  const entries = rel.length === 3 ? [[k, rel], [`${k}_1`, [rel[0]]], [`${k}_2`, [rel[1]]], [`${k}_3`, [rel[2]]]] : [[k, rel]];
  for (const [key, list] of entries) {
    const e = M[key] || (M[key] = { tier: CHAR[key.split('_')[0]], character: key.split('_')[0] });
    if (!e.fallback && e.src && /\.svg$/.test(e.src)) e.fallback = e.src;
    if (!e.fallbackFrames && e.frames && e.frames.every((f) => /\.svg$/.test(f))) e.fallbackFrames = e.frames;
    if (!e.fallback && svg) e.fallback = svg;
    e.src = list[0];
    if (list.length === 3) e.frames = list; else delete e.frames;
  }
}
reg.mascots = Object.fromEntries(Object.keys(M).sort().map((k) => [k, M[k]]));
writeFileSync(regPath, JSON.stringify(reg, null, 1) + '\n');

const total = report.reduce((s, r) => s + r.bytes, 0);
for (const r of report) console.log(`${r.name.padEnd(26)} ${String(r.w).padStart(4)}x${String(r.h).padEnd(4)} ${(r.bytes / 1024).toFixed(1).padStart(5)} KB`);
console.log(`wrote ${report.length} files (${(total / 1024).toFixed(0)} KB) to docs/assets/mascots/art/ and updated ${Object.keys(files).length} registry groups`);
