// Mascot sprite geometry test (V7.1 spec). Decodes every art/*.webp in headless Chromium and checks size, transparency,
// ground anchor, horizontal centering and a single connected figure. Run: node tests/sprites.test.mjs
// Env: CHROME (Chromium binary), PLAYWRIGHT_CORE (playwright-core path). Needs no server and no npm packages.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { check, finish } from './helpers.mjs';
const require = createRequire(import.meta.url);
const CHROME = process.env.CHROME || '/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome';
const PW = process.env.PLAYWRIGHT_CORE || '/projects/sandbox/.pw/playwright-core';
const ART = new URL('../docs/assets/mascots/art/', import.meta.url);
const registry = JSON.parse(readFileSync(new URL('../docs/assets/mascots/mascotRegistry.json', import.meta.url), 'utf8'));

// Spec numbers. The horizontal tolerance is 6 px: the build centers the largest island's bbox on X=128 and rounds, but a
// 2-3 px dilation and the 1 px feather can move the measured bbox by a few pixels. Not widened beyond that.
// Minimum opaque pixels (alpha >= 16). A sprite that lost a limb or prop to the largest-island rule falls well below the
// smallest real figure, so this floor catches a bad crop. MIN_AREA is about half the smallest current sprite (doe_idle_2, 12584 px).
const MIN_AREA = 6000;
const SIZE = 256, GROUND = 236, GROUND_TOL = 1, BELOW = 237, CENTER = 128, CENTER_TOL = 6, ALPHA = 16;

// Runs in the page: given RGBA pixels, returns the measured facts. Kept as a source string so the same code checks the
// real art and the synthetic images.
const MEASURE_SRC = `(w, h, d, ALPHA) => {
  const op = new Uint8Array(w * h);
  let area = 0, transparent = 0, minX = w, maxX = -1, minY = h, maxY = -1;
  for (let i = 0; i < w * h; i++) {
    const a = d[i * 4 + 3];
    if (a < 255) transparent++;
    if (a >= ALPHA) {
      op[i] = 1; area++;
      const x = i % w, y = (i - x) / w;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  // 8-connected islands of opaque pixels
  const seen = new Uint8Array(w * h);
  let islands = 0;
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!op[s] || seen[s]) continue;
    islands++; seen[s] = 1; stack.push(s);
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (op[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
  }
  return { w, h, area, transparent, minX, maxX, minY, maxY, islands };
}`;

// Pure verdict on measured facts. Returns a list of problems (empty = pass).
function verdict(m) {
  const bad = [];
  if (m.w !== SIZE || m.h !== SIZE) bad.push(`size ${m.w}x${m.h}, want ${SIZE}x${SIZE}`);
  if (m.transparent === 0) bad.push('no transparent pixels');
  if (m.maxY < 0) { bad.push('no opaque pixels'); return bad; }
  if (Math.abs(m.maxY - GROUND) > GROUND_TOL) bad.push(`lowest opaque row ${m.maxY}, want ${GROUND}+-${GROUND_TOL}`);
  if (m.maxY >= BELOW) bad.push(`opaque pixels at row ${m.maxY}, nothing may be at row ${BELOW} or lower`);
  const cx = (m.minX + m.maxX) / 2;
  if (Math.abs(cx - CENTER) > CENTER_TOL) bad.push(`bbox center x ${cx}, want ${CENTER}+-${CENTER_TOL}`);
  if (m.area < MIN_AREA) bad.push(`opaque area ${m.area}px, want at least ${MIN_AREA}`);
  if (m.islands !== 1) bad.push(`${m.islands} opaque islands, want 1`);
  return bad;
}

const files = readdirSync(ART).filter((f) => /\.webp$/i.test(f) && !f.startsWith('aida_favicon')).sort();
const isFav = (p) => /aida_favicon/.test(p);

const { chromium } = require(PW);
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const page = await browser.newPage();
  await page.goto('about:blank');
  await page.evaluate(`window.__measure = ${MEASURE_SRC};
    window.__img = async (b64) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin]));
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      return window.__measure(c.width, c.height, d, ${ALPHA});
    };
    // Synthetic 256x256 image: opaque rects [x,y,w,h] on a transparent canvas, optionally with faint (alpha<16) noise.
    window.__synth = (rects, faint) => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 256;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = '#c33'; for (const r of rects) x.fillRect(...r);
      if (faint) { x.fillStyle = 'rgba(0,0,0,0.03)'; for (const r of faint) x.fillRect(...r); }
      return window.__measure(256, 256, x.getImageData(0, 0, 256, 256).data, ${ALPHA});
    };`);

  // ---- self-test of the checker on synthetic images (independent of the art)
  const synth = async (rects, faint) => page.evaluate(([r, f]) => window.__synth(r, f), [rects, faint]);
  const good = [[88, 40, 80, 197]]; // rows 40..236, x 88..167 -> center 127.5
  check('selftest: passing sprite has no problems', verdict(await synth(good)).length === 0, verdict(await synth(good)).join('; '));
  check('selftest: faint alpha<16 noise is ignored', verdict(await synth(good, [[0, 250, 256, 6], [4, 0, 2, 2]])).length === 0);
  const fails = {
    'floats above ground (lowest row 220)': [[[88, 40, 80, 181]], /lowest opaque row/],
    'sinks below ground (row 245)': [[[88, 40, 80, 206]], /lowest opaque row|nothing may be/],
    'off-center (bbox center 60)': [[[20, 40, 80, 197]], /bbox center/],
    'too little opaque area (lost limb)': [[[120, 200, 16, 37]], /opaque area/],
    'two islands (stray speck)': [[[88, 40, 80, 197], [10, 10, 4, 4]], /islands/],
  };
  for (const [name, spec] of Object.entries(fails)) {
    const probs = verdict(await synth(spec[0]));
    check(`selftest: fails when ${name}`, probs.some((p) => spec[1].test(p)), probs.join('; ') || 'passed');
  }
  const diag = verdict(await synth([[88, 40, 40, 100], [128, 140, 40, 97]])); // touch only at a corner
  check('selftest: corner-touching rects are one 8-connected island', !diag.some((p) => /islands/.test(p)), diag.join('; '));
  const opaque = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 256, 256); return window.__measure(256, 256, x.getImageData(0, 0, 256, 256).data, 16); });
  check('selftest: fully opaque image fails (no transparency)', verdict(opaque).some((p) => /transparent/.test(p)));
  const small = await page.evaluate(() => window.__measure(128, 128, new Uint8ClampedArray(128 * 128 * 4), 16));
  check('selftest: wrong size / empty image fails', verdict(small).some((p) => /size/.test(p)) && verdict(small).some((p) => /no opaque/.test(p)));

  // ---- the art
  check('art: found non-favicon webp files', files.length > 0, `${files.length} files`);
  const failing = [];
  const dims = {};
  for (const f of files) {
    const b64 = readFileSync(new URL(f, ART)).toString('base64');
    const m = await page.evaluate((b) => window.__img(b), b64);
    dims[f] = m;
    const probs = verdict(m);
    if (probs.length) failing.push(f);
    check(`sprite ${f}`, probs.length === 0, probs.join('; '));
  }
  if (failing.length) console.log(`\nFailing sprites (${failing.length}/${files.length}):\n  ${failing.join('\n  ')}\n`);

  // ---- registry: every non-favicon src and frame is a 256x256 art file
  const refs = new Set();
  for (const [key, e] of Object.entries(registry.mascots)) {
    for (const p of [e.src, ...(e.frames || [])]) if (p && /\/art\//.test(p) && !isFav(p)) refs.add(p);
  }
  const wrong = [];
  for (const p of [...refs].sort()) {
    const name = p.split('/').pop();
    const m = dims[name];
    if (!m) { wrong.push(`${p} (not in art/)`); continue; }
    if (m.w !== SIZE || m.h !== SIZE) wrong.push(`${p} (${m.w}x${m.h})`);
  }
  check('registry: src/frames of non-favicon art are 256x256', wrong.length === 0, wrong.join(', '));

  // ---- style.css per-pose compensation (--mf/--mt/--mb/--mx) is tuned to the art. These checks recompute what the rule
  // implies from the decoded sprite and fail when the art changed but the rule did not. The numbers are not generated;
  // see "style.css compensation" in docs/assets/mascots/README.md.
  const css = readFileSync(new URL('../docs/style.css', import.meta.url), 'utf8');
  const rules = {};
  for (const m of css.matchAll(/\.mascot\[src\*="art\/(\w+?)_"\], \.mascot\[src\*="art\/\w+\.webp"\] \{([^}]*)\}/g)) {
    rules[m[1]] = Object.fromEntries([...m[2].matchAll(/--(\w+): ([-\d.]+)/g)].map((a) => [a[1], +a[2]]));
  }
  const cssBad = [];
  for (const f of files) {
    if (/_turn_/.test(f)) continue; // turnaround sheets are gallery art, not rendered through the .mascot compensation rules
    const sticker = /_sticker\.webp$/.test(f), base = f.replace(/_sticker\.webp$/, '.webp').replace(/(_\d)?\.webp$/, ''), r = rules[base], m = dims[f];
    if (!r) { cssBad.push(`${f}: no rule`); continue; }
    const k = r.mf / 256, left = (m.minX) * k + r.mx, right = (256 - 1 - m.maxX) * k + r.mx;
    const top = m.minY * k + r.mt, bottom = (256 - 1 - m.maxY) * k + r.mb;
    if (Math.abs(r.mx - (1 - r.mf) / 2) > 0.003) cssBad.push(`${f}: --mx ${r.mx} is not centered for --mf ${r.mf}`);
    if (Math.abs(left - right) > 0.06) cssBad.push(`${f}: figure off-center in its box (${left.toFixed(3)} vs ${right.toFixed(3)})`);
    if (bottom < -0.02 || bottom > 0.05) cssBad.push(`${f}: feet ${bottom.toFixed(3)} from the box bottom`);
    if (top < (sticker ? -0.03 : -0.02) || top > 0.12) cssBad.push(`${f}: head ${top.toFixed(3)} from the box top`);
  }
  const ruleNames = new Set(files.filter((f) => !/_turn_/.test(f)).map((f) => f.replace(/_sticker\.webp$/, '.webp').replace(/(_\d)?\.webp$/, '')));
  for (const b of Object.keys(rules)) if (!ruleNames.has(b)) cssBad.push(`rule for missing art ${b}`);
  check('style.css: every sprite has a rule that still fits its art', cssBad.length === 0, cssBad.join('; '));

  // ---- Bog dangling from a dragged 72px pet button. The sprite box (width --mf plus both --mx side margins) must fit the
  // button, and the drawn figure, tilted by the largest drag tilt about the hang point (50% 8%), must stay inside the box.
  {
    const r = rules.bog_dangle, m = dims['bog_dangle.webp'], bad = [];
    if (!r || !m) bad.push('no rule or art');
    else {
      if (r.mf + 2 * r.mx > 1.001) bad.push(`sprite box ${(r.mf + 2 * r.mx).toFixed(3)} wider than the button`);
      if (r.mf > 1) bad.push(`--mf ${r.mf} wider than the button`);
      const k = r.mf / 256, MAXTILT = 12 * Math.PI / 180, px = 0.5, py = 0.08, DROP = 4 / 72; // DROP: the translate in style.css
      const pts = [[m.minX, m.minY], [m.maxX, m.minY], [m.minX, m.maxY], [m.maxX, m.maxY]];
      for (const [ax, ay] of pts) {
        for (const sgn of [-1, 1]) {
          const x = r.mx + (ax + 0.5) * k - px, y = r.mt + DROP + (ay + 0.5) * k - py, a = sgn * MAXTILT;
          const rx = px + x * Math.cos(a) - y * Math.sin(a), ry = py + x * Math.sin(a) + y * Math.cos(a);
          if (rx < 0 || rx > 1 || ry < -0.02 || ry > 1.02) bad.push(`corner ${ax},${ay} tilts to ${rx.toFixed(2)},${ry.toFixed(2)} outside the button`);
        }
      }
    }
    check('style.css: bog_dangle stays inside its pet button at the largest drag tilt', bad.length === 0, bad.join('; '));
    check('style.css: dangling Bog pivots from the hang point', /\.pet--bog-char\.pet--dragging \.pet__lean \{ transform-origin: 50% 8%/.test(css));
    check('style.css: CSS-only outline for a missing sticker, for the theme attribute and the OS scheme',
      /:root\[data-theme="dark"\] \.mascot--nosticker \{ filter: drop-shadow/.test(css) && /:root:not\(\[data-theme\]\) \.mascot--nosticker \{ filter: drop-shadow/.test(css));
    check('style.css: no always-on dark drop-shadow on .mascot (stickers replace it)', !/:root\[data-theme="dark"\] \.mascot \{ filter/.test(css) && !/:root:not\(\[data-theme\]\) \.mascot \{ filter/.test(css) && !/#pet-root \.mascot \{ filter: drop-shadow/.test(readFileSync(new URL('../docs/pets.css', import.meta.url), 'utf8')));
  }
} finally {
  await browser.close();
}
finish();
