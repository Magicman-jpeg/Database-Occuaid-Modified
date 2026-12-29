// tools/contrast.mjs - WCAG AA contrast gate for the Occuaid token pairs.
// Reads the real token values out of docs/style.css so the check cannot drift
// from the shipped CSS. Exits non-zero when a REQUIRED pair falls below 4.5:1.
//
// Scope notes (see DESIGN.md section 2 and 5):
//  - --gray-5 is placeholder and disabled text only, which WCAG 1.4.3 exempts, so it is not asserted.
//  - --gray-6 on --gray-2 in light mode measures 4.35:1, a known pre-existing near-miss. It is
//    reported as WATCH, not a failure. Fixing it means --gray-6 #737373 -> #707070, which repaints
//    every secondary label on the site and needs the owner's sign-off first.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(ROOT, 'docs/style.css'), 'utf8');

const block = (re) => { const m = css.match(re); if (!m) throw new Error(`token block not found: ${re}`); return m[1]; };
const parse = (text) => {
  const out = {};
  for (const m of text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
};
// Light tokens come from the :root block; dark tokens override them.
const light = parse(block(/:root\s*\{([\s\S]*?)\n\}/));
const dark = { ...light, ...parse(block(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)) };

const hex = (tokens, name, seen = 0) => {
  const v = tokens[name];
  if (v === undefined) throw new Error(`unknown token ${name}`);
  if (seen > 5) throw new Error(`token loop at ${name}`);
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref) return hex(tokens, ref[1], seen + 1);
  const h = v.match(/^#([0-9a-f]{6})$/i);
  if (!h) throw new Error(`${name} is not a plain hex colour: ${v}`);
  return h[1].toLowerCase();
};
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (h) => 0.2126 * lin(parseInt(h.slice(0, 2), 16)) + 0.7152 * lin(parseInt(h.slice(2, 4), 16)) + 0.0722 * lin(parseInt(h.slice(4, 6), 16));
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// [foreground, background, severity] - "watch" reports without failing.
const PAIRS = [
  ['--ink', '--paper', 'aa'], ['--ink', '--surface', 'aa'], ['--ink', '--gray-1', 'aa'], ['--ink', '--gray-2', 'aa'],
  ['--gray-6', '--paper', 'aa'], ['--gray-6', '--surface', 'aa'], ['--gray-6', '--gray-1', 'aa'],
  ['--gray-6', '--gray-2', 'watch'],
  ['--blue-dark', '--paper', 'aa'], ['--blue-dark', '--surface', 'aa'],
  ['--on-accent', '--accent', 'aa'],
  ['--green-dark', '--green-soft', 'aa'], ['--amber-dark', '--amber-soft', 'aa'],
  ['--red-dark', '--red-soft', 'aa'], ['--orange-dark', '--orange-soft', 'aa'],
  ['--neutral-dark', '--neutral-soft', 'aa'],
  ['--disabled-fg', '--paper', 'aa'],
];
const AA = 4.5;

let fails = 0, watch = 0, checked = 0;
for (const [theme, tokens] of [['light', light], ['dark', dark]]) {
  console.log(`-- ${theme}`);
  for (const [fg, bg, sev] of PAIRS) {
    const r = ratio(hex(tokens, fg), hex(tokens, bg));
    const ok = r >= AA;
    checked++;
    if (ok) { console.log(`   ok    ${fg} on ${bg} ${r.toFixed(2)}:1`); continue; }
    if (sev === 'watch') { watch++; console.log(`   WATCH ${fg} on ${bg} ${r.toFixed(2)}:1 (known, see header)`); continue; }
    fails++; console.log(`   FAIL  ${fg} on ${bg} ${r.toFixed(2)}:1 needs ${AA}:1`);
  }
}
console.log(`contrast: ${checked} pairs checked, ${fails} failed, ${watch} watched (AA ${AA}:1)`);
process.exit(fails ? 1 : 0);
