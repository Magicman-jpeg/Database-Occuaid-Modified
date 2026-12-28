#!/usr/bin/env node
// Cuts the owner's mascot artwork (docs/assets/mascots/*.jpeg|png|gif) into web assets in docs/assets/mascots/art/
// and points mascotRegistry.json at them. The in-house SVGs stay as the `fallback` / `fallbackFrames` of each entry.
//
// No npm dependencies: all pixel work runs in headless Chromium (canvas drawImage for crops, WebCodecs ImageDecoder
// for GIF frames, an edge flood-fill to remove the white or light-gray sheet background, a connected-components pass that
// keeps the largest island, canvas.toDataURL for WebP). Output follows the V7.1 sprite spec (see SPEC below).
//
//   HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_art.mjs [--contact out.png] [--before-after out.png] [--verify]
//
//   --contact       sheet of every sprite on white / gray / near-black with the ground (Y=236) and center (X=128) guides
//   --before-after  previous art (git main) next to the rebuilt art for ~12 poses
//   --verify        decode every sprite and check size, transparency, ground row, centering, single island; exit 1 on failure
//
// Env: CHROME (Chromium binary), PLAYWRIGHT_CORE (playwright-core module path). The uploaded originals are only read.
//
// AI-generated poses (tools/generate_mascot_poses.mjs): raw images with a flat #00FF00 background live in GEN_DIR (env GEN_DIR,
// default docs/assets/mascots/generated/), each with a <key>.json sidecar {key, file, model, date}. They become extra ART rows
// (`chroma: true`): the chroma key in tools/chroma_key.mjs replaces the white flood-fill, then the same largest-island, bbox,
// scale/anchor and WebP encode steps run as for every other panel. Keys listed in GEN_DIR/rejects.txt are skipped. Registry
// entries get a `provenance` string ("ai-generated, <model>, <date>"), and <char>_walk (frames walk_1, walk_2) is added when both
// walk frames were built in the same run.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { chromaKey } from './chroma_key.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'docs', 'assets', 'mascots');
const OUT = path.join(DIR, 'art');
const GEN_DIR = path.resolve(process.env.GEN_DIR || path.join(DIR, 'generated'));
const CHROME = process.env.CHROME || '/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome';
const PW = process.env.PLAYWRIGHT_CORE || '/projects/sandbox/.pw/playwright-core';
const contactArg = process.argv.indexOf('--contact');
const CONTACT = contactArg > 0 ? process.argv[contactArg + 1] : null;
const baArg = process.argv.indexOf('--before-after');
const BEFORE_AFTER_OUT = baArg > 0 ? process.argv[baArg + 1] : null;
const VERIFY = process.argv.includes('--verify');
// --only <regex>: build just the ART rows whose key matches (e.g. --only '_turn_'). Existing art files are left untouched
// (nothing is deleted) and only the matching registry entries are added or updated.
const onlyArg = process.argv.indexOf('--only');
const ONLY = onlyArg > 0 ? new RegExp(process.argv[onlyArg + 1]) : null;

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
  // Cropped single-pose PNGs (2000x2000, opaque white sheet panels, no alpha)
  aidaHappy: 'Aida Happy Available.png',
  aidaConfused: 'Aida Confused Overworked.png',
  aidaError: 'Aida Error State.png',
  aidaCelebrate: 'Aida Celebrating Shift Done.png',
  aidaCross: 'Aida Holding Hospital Cross.png',
  aidaEmpty: 'Aida Empty State.png',
  aidaFront: 'Aida Front View.png',
  aidaThreeQ: 'Aida 3-4 Profile.png',
  aidaBack: 'Aida Back view.png',
  bogError: 'Bog Error System Down.png',
  bogDebug: 'Bog Debugging Inspecting.png',
  bogCrash: 'Bog Startled Sudden Crash.png',
  bogPatched: 'Bog Fixed Patched.png',
  bogPeek: 'Bog Easter Egg Peeking.png',
  bogWalk: 'Bog Desktop pet Walking.png',
  bogNap: 'Bog Desktop Pet Napping.png',
  bogDangle: 'Bog Desktop Pet Dangling.png',
  bogFront: 'Bog Front view.png',
  bogThreeQ: 'Bog 3-4 View.png',
  bogSide: 'Bog Side Profile.png',
  bogBack: 'Bog Back View.png',
  doeHappy: 'Doe Happy Confirmed.png',
  doeConfused: 'Doe Confused Triage Check.png',
  doeCelebrate: 'Doe Celebrating Admitted.png',
  doeError: 'Doe Error State Missing Info.png',
  doeReady: 'Doe Ready Intake Form.png',
  doeRates: 'Doe Reviewing Room Rates.png',
  doeFront: 'Doe Front View.png',
  doeThreeQ: 'Doe 3-4 View.png',
  doeSide: 'Doe Side Profile.png',
  doeBack: 'Doe Back View.png',
  pipWave: 'Pipr Ready Room Prep.png',
  pipHappy: 'Pip Happy Sanitized and Ready.png',
  pipConfused: 'Pip Confused Sensor Check.png',
  pipError: 'Pip Error State Maintenance.png',
  pipCelebrate: 'Pip Celebrating Turnover Done.png',
  pipInspect: 'Pip Inspecting Checklist.png',
  pipFront: 'Pip Front View.png',
  pipThreeQ: 'Pip 3-4 View.png',
  pipSide: 'Pip Side Profile.png',
  pipBack: 'Pip Back View.png',
};

// ------------------------------------------------------------------ crop table
// rect:  [x0, y0, x1, y1] in source pixels (inside the panel border).
// bottomTrimPct / inset: percent of the rect trimmed off the bottom (caption strip) and off every side BEFORE keying
//        and bbox detection (defaults 14 / 2.5). 0 where the rect already ends above the caption or the GIF has none.
// dilate: (option, unused by every row) grow the alpha mask by N px before island labeling so a part attached by a thin gap is kept (labels are
//        applied to the original alpha). Everything not in the largest island is dropped.
// gif:   3 GIF frame indices (spread across the 30-frame loop) -> <key>_1..3, one shared scale and anchor.
// breathe: a single pose that needs 3 frames -> <key>_1..3 with a small squash/stretch (the CSS bob/tilt adds the rest).
// card: N (px at source scale) for sheet-panel PNGs: detect the card's outer bbox and whiten N px inside its edge so the border ring and rounded corners do not survive; the caption strip below its top rule is whitened too.
// erase: [x0, y0, x1, y1] source areas painted white before keying (UI pills that are not part of the pose).
// square: favicon head crop, centered (not ground anchored).
// keys:  registry keys that use this file (default: the key itself).
// svg:   SVG fallback for a key that has no in-house SVG of its own.
// tol:   center tolerance override for asymmetric poses (default 6).
// maxDropPx: opaque px the largest-island rule may discard for this panel (default DEFAULT_MAX_DROP_PX). The build fails when a
//        panel drops more, so a lost limb or prop is caught. Set it to the expected loss plus about 20%.
// The trailing comment on each row records what is dropped and kept (the README points here).
// dilate: no row uses it today. Every needed prop and limb is already attached to the body.
const ART = [
  // Aida
  { bottomTrimPct: 0, key: 'aida_idle', svg: 'assets/mascots/aida_available.svg', src: 'aidaGif', gif: [0, 10, 20], rect: [0, 0, 360, 528], from: 'Aida idle.gif, frames 0/10/20 (the "01 - AIDA" caption below is cut off)' }, // dropped: none. kept: whole figure.
  { bottomTrimPct: 0, inset: 0, maxDropPx: 79000, key: 'aida_available', src: 'aidaHappy', rect: [0, 0, 2000, 2000], from: 'Aida Happy Available.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 61000, key: 'aida_confused', src: 'aidaConfused', rect: [0, 0, 2000, 2000], from: 'Aida Confused Overworked.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 70000, key: 'aida_error', src: 'aidaError', rect: [0, 0, 2000, 2000], from: 'Aida Error State.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 51000, key: 'aida_celebrate', src: 'aidaCelebrate', rect: [0, 0, 2000, 2000], from: 'Aida Celebrating Shift Done.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 51000, key: 'aida_emblem', src: 'aidaCross', rect: [0, 0, 2000, 2000], from: 'Aida Holding Hospital Cross.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 46000, key: 'aida_empty', keys: ['aida_empty_1', 'aida_empty_2', 'aida_empty_3'], src: 'aidaEmpty', rect: [0, 0, 2000, 2000], from: 'Aida Empty State.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 10000, key: 'aida_wordmark', src: 'aidaFront', rect: [0, 0, 2000, 2000], from: 'Aida Front View.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, key: 'aida_favicon', src: 'aidaPng', rect: [150, 50, 600, 500], square: true, png: [32, 180], from: 'Aida.png, head' }, // dropped: none.
  // Bog
  { bottomTrimPct: 0, key: 'bog_idle', src: 'bogGif', gif: [0, 5, 15], rect: [0, 0, 640, 360], from: 'Bog.gif, frames 0/5/15 (eyes open)' }, // dropped: none in all 3 frames.
  { bottomTrimPct: 0, key: 'bog_wave', src: 'bogExpr', breathe: true, rect: [74, 299, 1015, 1044], erase: [[738, 300, 990, 370]], from: 'Bog expression sample sheet, 01 HAPPY / AVAILABLE (waving; AVAILABLE pill removed)' }, // dropped: none in all 3 frames.
  { bottomTrimPct: 0, maxDropPx: 2100, key: 'bog_resolved', src: 'bogExpr', breathe: true, rect: [1032, 1140, 1974, 1935], from: 'Bog expression sample sheet, 04 CELEBRATING / RESOLVED' }, // dropped: confetti (12 islands). kept: party popper (attached).
  { bottomTrimPct: 0, inset: 0, maxDropPx: 40000, card: 24, key: 'bog_error', src: 'bogError', breathe: true, rect: [0, 0, 2000, 2000], from: 'Bog Error System Down.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 1000, card: 24, key: 'bog_404', src: 'bogDebug', breathe: true, rect: [0, 0, 2000, 2000], from: 'Bog Debugging Inspecting.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 43000, card: 24, key: 'bog_crash', src: 'bogCrash', breathe: true, rect: [0, 0, 2000, 2000], from: 'Bog Startled Sudden Crash.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, key: 'bog_peek', src: 'bogSheet', rect: [1432, 774, 1747, 944], erase: [[1432, 934, 1494, 944], [1686, 934, 1747, 944]], from: 'Bog character sheet, panel 04 EASTER EGG / PEEKING (inside the window mock)' }, // dropped: none (window-frame line erased by hand, see erase).
  { bottomTrimPct: 0, maxDropPx: 4500, key: 'bog_chill', src: 'bogSheet', rect: [1823, 719, 2189, 1001], from: 'Bog character sheet, panel 05 EASTER EGG / CHILLING' }, // dropped: steam/coffee cups and floor shadow bits (7 islands). leftover: pale ground shadow touching the feet stays.
  { bottomTrimPct: 0, inset: 0, maxDropPx: 91000, card: 24, key: 'bog_patched', src: 'bogPatched', breathe: true, rect: [0, 0, 2000, 2000], from: 'Bog Fixed Patched.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 12000, card: 24, erase: [[400, 1372, 850, 1404], [1150, 1372, 1650, 1404]], key: 'bog_walk', src: 'bogWalk', breathe: true, rect: [0, 0, 2000, 2000], from: 'Bog Desktop pet Walking.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, maxDropPx: 700, key: 'bog_nap', src: 'bogSheet', breathe: true, rect: [1823, 1102, 2189, 1340], from: 'Bog character sheet, panel 08 DESKTOP PET / NAPPING (on the window title bar)' }, // dropped: floating "z z" (2 islands). kept: window title bar under Bog.
  { bottomTrimPct: 0, key: 'bog_dangle', src: 'bogSheet', rect: [2266, 1128, 2582, 1386], erase: [[2266, 1140, 2351, 1156], [2386, 1140, 2458, 1156], [2494, 1140, 2582, 1156]], from: 'Bog character sheet, panel 09 DESKTOP PET / DANGLING (inside the window mock)' }, // dropped: window-bar dots (4 islands, 196 px). kept: both paws.
  // Doe
  { bottomTrimPct: 0, key: 'doe_idle', src: 'doeGif', gif: [0, 10, 20], rect: [0, 0, 360, 640], from: 'Doe.gif, frames 0/10/20' }, // dropped: none in all 3 frames.
  { bottomTrimPct: 0, inset: 0, maxDropPx: 149000, key: 'doe_wave', src: 'doeHappy', breathe: true, rect: [0, 0, 2000, 2000], from: 'Doe Happy Confirmed.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 105000, card: 24, key: 'doe_confused', src: 'doeConfused', rect: [0, 0, 2000, 2000], from: 'Doe Confused Triage Check.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 125000, card: 24, key: 'doe_celebrate', src: 'doeCelebrate', rect: [0, 0, 2000, 2000], from: 'Doe Celebrating Admitted.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 122000, card: 24, key: 'doe_error', svg: 'assets/mascots/doe_idle_1.svg', src: 'doeError', rect: [0, 0, 2000, 2000], from: 'Doe Error State Missing Info.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 67000, card: 24, key: 'doe_ready', svg: 'assets/mascots/doe_idle_1.svg', src: 'doeReady', rect: [0, 0, 2000, 2000], from: 'Doe Ready Intake Form.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 86000, card: 24, key: 'doe_rates', svg: 'assets/mascots/doe_idle_1.svg', src: 'doeRates', rect: [0, 0, 2000, 2000], from: 'Doe Reviewing Room Rates.png (cropped PNG)' }, // NEW
  // Mii
  { bottomTrimPct: 0, key: 'mii_idle', src: 'miiGif', gif: [0, 10, 20], rect: [0, 0, 360, 640], from: 'Mii idle.gif, frames 0/10/20' }, // dropped: none in all 3 frames.
  { bottomTrimPct: 0, maxDropPx: 6800, key: 'mii_wave', src: 'miiSheet', breathe: true, rect: [1466, 457, 1774, 822], from: 'Mii character sheet, 01 READY / FLOOR PLAN (raised flipper)' }, // dropped: floating grid/UI tile near the raised flipper (5597 px, detached). kept: the flipper (attached).
  { bottomTrimPct: 0, key: 'mii_confused', src: 'miiSheet', rect: [2275, 970, 2593, 1336], from: 'Mii character sheet, 06 CHECKING / WARD TABLET (puzzled)' }, // dropped: none.
  { bottomTrimPct: 0, maxDropPx: 4100, key: 'mii_celebrate', src: 'miiSheet', rect: [1831, 960, 2181, 1336], from: 'Mii character sheet, 05 CELEBRATING / ALL CLEAR' }, // dropped: confetti (17 islands). kept: party hat (attached).
  // Pip
  { bottomTrimPct: 0, key: 'pip_idle', src: 'pipGif', gif: [0, 10, 20], rect: [0, 0, 640, 360], from: 'Pip Idle.gif, frames 0/10/20 (eyes open)' }, // dropped: one 1 px speck.
  { bottomTrimPct: 0, inset: 0, maxDropPx: 62000, key: 'pip_wave', src: 'pipWave', breathe: true, rect: [0, 0, 2000, 2000], from: 'Pipr Ready Room Prep.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 61000, key: 'pip_confused', src: 'pipConfused', rect: [0, 0, 2000, 2000], from: 'Pip Confused Sensor Check.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 93000, key: 'pip_error', src: 'pipError', rect: [0, 0, 2000, 2000], from: 'Pip Error State Maintenance.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 109000, key: 'pip_celebrate', src: 'pipCelebrate', rect: [0, 0, 2000, 2000], from: 'Pip Celebrating Turnover Done.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 67000, key: 'pip_inspect', src: 'pipInspect', rect: [0, 0, 2000, 2000], from: 'Pip Inspecting Checklist.png (cropped PNG)' }, // NEW
  { bottomTrimPct: 0, inset: 0, maxDropPx: 167000, key: 'pip_happy', svg: 'assets/mascots/pip_idle_1.svg', src: 'pipHappy', rect: [0, 0, 2000, 2000], from: 'Pip Happy Sanitized and Ready.png (cropped PNG)' }, // NEW
];

// Turnaround panels (FRONT / 3/4 / SIDE / BACK) of the five character sheets. All five sheets really have all four views.
// Rects were measured on a 2576 px wide preview of the 2688 px sheets, so sc() scales them to source pixels.
const sc = (r) => r.map((v) => Math.round(v * 2688 / 2576));
const TURN_SVG = { aida: 'assets/mascots/aida_available.svg', bog: 'assets/mascots/bog_idle_1.svg', doe: 'assets/mascots/doe_idle_1.svg', mii: 'assets/mascots/mii_idle_1.svg', pip: 'assets/mascots/pip_idle_1.svg' }; // in-house SVG fallback per character
const TURN = { front: 'FRONT VIEW', three_quarter: '3/4 VIEW', side: 'SIDE PROFILE', back: 'BACK VIEW' };
const TURN_RECTS = {
  aida: { src: 'aidaSheet', name: 'Aida', r: { front: [75, 575, 375, 1085], three_quarter: [385, 575, 680, 1085], side: [690, 575, 944, 1085], back: [946, 575, 1250, 1085] } },
  bog: { src: 'bogSheet', name: 'Bog', r: { front: [60, 565, 372, 1060], three_quarter: [378, 565, 672, 1060], side: [680, 565, 936, 1060], back: [938, 565, 1245, 1060] } },
  doe: { src: 'doeSheet', name: 'Doe', r: { front: [88, 515, 385, 1180], three_quarter: [400, 515, 685, 1180], side: [690, 515, 940, 1180], back: [942, 515, 1245, 1180] } },
  mii: { src: 'miiSheet', name: 'Mii', r: { front: [215, 422, 610, 816], three_quarter: [700, 422, 1122, 816], side: [215, 918, 625, 1308], back: [700, 918, 1100, 1308] } },
  pip: { src: 'pipSheet', name: 'Pip', r: { front: [215, 422, 610, 816], three_quarter: [700, 422, 1122, 816], side: [215, 918, 625, 1308], back: [700, 918, 1100, 1308] } },
};
// New cropped PNG per char/view (2000x2000 full rect). aida side and every mii view have no PNG and keep the sheet crop.
const TURN_PNG = {
  aida: { front: 'aidaFront', three_quarter: 'aidaThreeQ', back: 'aidaBack' },
  bog: { front: 'bogFront', three_quarter: 'bogThreeQ', side: 'bogSide', back: 'bogBack' },
  doe: { front: 'doeFront', three_quarter: 'doeThreeQ', side: 'doeSide', back: 'doeBack' },
  pip: { front: 'pipFront', three_quarter: 'pipThreeQ', side: 'pipSide', back: 'pipBack' },
};
for (const [ch, t] of Object.entries(TURN_RECTS)) for (const [view, r] of Object.entries(t.r)) {
  const png = TURN_PNG[ch]?.[view];
  if (png) { ART.push({ bottomTrimPct: 0, inset: 0, maxDropPx: 30000, tol: 40, key: `${ch}_turn_${view}`, svg: TURN_SVG[ch], src: png, rect: [0, 0, 2000, 2000], from: `${t.name} ${TURN[view]} cropped PNG` }); continue; } // NEW
  ART.push({ bottomTrimPct: 0, maxDropPx: 6000, tol: 40, key: `${ch}_turn_${view}`, svg: TURN_SVG[ch], src: t.src, rect: sc(r), from: `${t.name} character sheet, turnaround ${TURN[view]}` }); // dropped: neighbor whisker tips, floor shadow/grid bits.
}

// V7.1 sprite spec: every sprite is a transparent 256x256 canvas. The lowest visible pixel sits on GROUND_Y, the
// bbox is centered on CENTER_X, and the sprite is scaled proportionally to fit MAX_W x MAX_H. Frames of one
// animation share one scale and anchor, so a ping-pong loop does not jump.
const SPEC = { SIZE: 256, GROUND_Y: 236, CENTER_X: 128, MAX_W: 232, MAX_H: 220, BOTTOM_TRIM_PCT: 14, INSET_PCT: 2.5, FAV_FIT: 240 };
// Keying: a pixel connected to the crop edge is background when every channel is within TOL of white, or when it is
// a neutral light gray (grid lines). Pixels inside an outline are never reached, so white fur, bellies and caps stay.
const KEY = { TOL: 28, GRAY_MIN: 196, GRAY_SPREAD: 12 };
const QUALITY = [1.0, 0.95, 0.9, 0.85, 0.8]; // canvas WebP quality, first one that fits BUDGET (true lossless is not exposed)
// Dropped-island safeguard: opaque px (at the source crop scale) that the largest-island rule may discard per panel.
// A row can set maxDropPx for its expected loss (confetti, badges). The build exits 1 when a panel drops more, since a
// lost limb or prop is far larger than debris.
const DEFAULT_MAX_DROP_PX = 300;
const BUDGET = 58 * 1024; // tests/mascot.test.mjs caps every WebP at 60 KB
// ------------------------------------------------------------------ AI-generated poses (optional, see header)
const GEN_GROUPS = {}; // '<char>_walk' -> ['<char>_walk_1', '<char>_walk_2']
{
  const genRejects = existsSync(path.join(GEN_DIR, 'rejects.txt'))
    ? new Set(readFileSync(path.join(GEN_DIR, 'rejects.txt'), 'utf8').split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)) : new Set();
  const sidecars = existsSync(GEN_DIR) ? readdirSync(GEN_DIR).filter((f) => /^[a-z]+_[a-z0-9_]+\.json$/.test(f)).sort() : [];
  for (const f of sidecars) {
    let meta; try { meta = JSON.parse(readFileSync(path.join(GEN_DIR, f), 'utf8')); } catch { continue; }
    const ch = String(meta.key || '').split('_')[0], raw = meta.file && path.join(GEN_DIR, path.basename(meta.file));
    if (!TURN_SVG[ch] || genRejects.has(meta.key) || !raw || !existsSync(raw)) continue;
    SRC['gen_' + meta.key] = raw; // absolute path: the loader below uses path.resolve(DIR, file)
    ART.push({ bottomTrimPct: 0, inset: 0, chroma: true, maxDropPx: 6000, tol: 40, key: meta.key, svg: TURN_SVG[ch], src: 'gen_' + meta.key, rect: null, provenance: `ai-generated, ${meta.model}, ${meta.date}`, from: `${path.basename(raw)} (AI-generated, chroma key)` });
    const m = /^(.+_walk)_[12]$/.exec(meta.key);
    if (m) (GEN_GROUPS[m[1]] = GEN_GROUPS[m[1]] || []).push(meta.key);
  }
}

// Representative poses for --before-after.
const BEFORE_AFTER = ['aida_celebrate', 'aida_empty', 'aida_turn_back', 'bog_404_1', 'bog_nap_1', 'bog_peek', 'bog_dangle', 'bog_turn_side', 'doe_celebrate', 'doe_wave_1', 'doe_error', 'pip_celebrate', 'pip_wave_1', 'bog_walk_1'];

// ------------------------------------------------------------------ in-page worker
async function pageBuild({ job, KEY, SPEC, QUALITY, BUDGET, CHROMA_SRC }) {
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
  // Edge flood-fill from the crop border. Interior whites (fur, caps, eyes) are never reached.
  function key(d, w, h) {
    const N = w * h, bg = new Uint8Array(N), q = new Int32Array(N);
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
  }
  // Keep only the largest 8-connected island. With dilate > 0 the mask is grown by that many px before labeling so
  // parts attached through a thin gap stay; the labels are applied to the ORIGINAL alpha (nothing is thickened).
  // Returns the number of islands dropped, their total opaque area in px (original crop scale) and the kept area.
  function largestIsland(d, w, h, dilate) {
    const N = w * h, on = new Uint8Array(N);
    for (let p = 0; p < N; p++) on[p] = d[p * 4 + 3] > 0 ? 1 : 0;
    let m = on;
    if (dilate > 0) {
      const tmp = new Uint8Array(N); m = new Uint8Array(N);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on[y * w + x]) {
        for (let k = Math.max(0, x - dilate); k <= Math.min(w - 1, x + dilate); k++) tmp[y * w + k] = 1;
      }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (tmp[y * w + x]) {
        for (let k = Math.max(0, y - dilate); k <= Math.min(h - 1, y + dilate); k++) m[k * w + x] = 1;
      }
    }
    const lab = new Int32Array(N), st = new Int32Array(N);
    const sizes = [0]; let n = 0;
    for (let s = 0; s < N; s++) {
      if (!m[s] || lab[s]) continue;
      n++; let sp = 0, cnt = 0; st[sp++] = s; lab[s] = n;
      while (sp) {
        const p = st[--sp], x = p % w, y = (p / w) | 0;
        if (on[p]) cnt++;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const np = ny * w + nx;
          if (m[np] && !lab[np]) { lab[np] = n; st[sp++] = np; }
        }
      }
      sizes[n] = cnt;
    }
    let best = 1; for (let i = 1; i <= n; i++) if (sizes[i] > sizes[best]) best = i;
    let dropped = 0, droppedPx = 0; for (let i = 1; i <= n; i++) if (i !== best && sizes[i] > 0) { dropped++; droppedPx += sizes[i]; }
    for (let p = 0; p < N; p++) if (lab[p] !== best) d[p * 4 + 3] = 0;
    return { dropped, droppedPx, kept: sizes[best] };
  }
  // 1px feather: edge pixels next to removed background fade by how light they are (anti-aliased fringe).
  function feather(d, w, h) {
    const al = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) al[p] = d[p * 4 + 3] === 0 ? 1 : 0;
    for (let p = 0; p < w * h; p++) {
      if (al[p]) continue;
      const x = p % w, y = (p / w) | 0;
      if (!((x > 0 && al[p - 1]) || (x < w - 1 && al[p + 1]) || (y > 0 && al[p - w]) || (y < h - 1 && al[p + w]))) continue;
      const i = p * 4, mn = Math.min(d[i], d[i + 1], d[i + 2]);
      d[i + 3] = Math.round(255 * Math.max(0.35, Math.min(1, (255 - mn) / 60)));
    }
  }
  function bbox(d, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 24) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? [0, 0, w, h] : [x0, y0, x1 + 1, y1 + 1];
  }

  // AI-generated raw: the whole image is the panel, the green background is keyed by chromaKey (tools/chroma_key.mjs).
  if (job.chroma) { const b = (await frameOf(job.src, null)); job.rect = [0, 0, b.width, b.height]; }
  const chromaKey = job.chroma ? new Function('return ' + CHROMA_SRC)() : null;
  // 1. crop: rect, then trim the caption strip off the bottom and inset every side, BEFORE bbox detection.
  const [rx0, ry0, rx1, ry1] = job.rect, rw = rx1 - rx0, rh = ry1 - ry0;
  const bt = (job.bottomTrimPct ?? SPEC.BOTTOM_TRIM_PCT) / 100, ins = (job.inset ?? SPEC.INSET_PCT) / 100;
  const ix0 = Math.round(rw * ins), iy0 = Math.round(rh * ins), ix1 = rw - Math.round(rw * ins);
  const iy1 = rh - Math.max(Math.round(rh * ins), Math.round(rh * bt));
  const cw = ix1 - ix0, ch = iy1 - iy0;
  const indices = job.gif || [null];
  const keyed = [], notes = [], areas = [], kept = [];
  for (const idx of indices) {
    const src = await frameOf(job.src, idx);
    const c = new OffscreenCanvas(cw, ch), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, rx0 + ix0, ry0 + iy0, cw, ch, 0, 0, cw, ch);
    x.fillStyle = '#ffffff';
    for (const [ex0, ey0, ex1, ey1] of job.erase || []) x.fillRect(ex0 - rx0 - ix0, ey0 - ry0 - iy0, ex1 - ex0, ey1 - ey0);
    let img = x.getImageData(0, 0, cw, ch);
    if (job.card) { // sheet panel card: find its outer bbox, then whiten everything within `card` px of its edge (border, caption strip stays as a separate island)
      const raw = new Uint8ClampedArray(img.data), t = new Uint8ClampedArray(img.data);
      key(t, cw, ch);
      const [cx0, cy0, cx1, cy1] = bbox(t, cw, ch), m = job.card;
      // caption strip: its top rule is a row where more than 60% of the card width is inked (a figure never is). Cut from 3 px above it.
      let cut = cy1 - m;
      for (let yy = cy0 + Math.round((cy1 - cy0) * 0.5); yy < cy1 - m; yy++) {
        let n = 0; for (let xx = cx0 + m; xx < cx1 - m; xx++) { const q = (yy * cw + xx) * 4; if (Math.min(raw[q], raw[q + 1], raw[q + 2]) < 225) n++; } // ink, not alpha: the card interior is enclosed by its border, so key() never clears it
        if (n > 0.6 * (cx1 - cx0)) { cut = yy - 3; break; }
      }
      for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) if (xx < cx0 + m || xx >= cx1 - m || yy < cy0 + m || yy >= cut) { const q = (yy * cw + xx) * 4; raw[q] = raw[q + 1] = raw[q + 2] = 255; raw[q + 3] = 255; }
      img = new ImageData(raw, cw, ch);
    }
    if (chromaKey) chromaKey(img.data, cw, ch); else key(img.data, cw, ch);
    const r = largestIsland(img.data, cw, ch, job.dilate || 0);
    notes.push(r.dropped); areas.push(r.droppedPx); kept.push(r.kept);
    if (!chromaKey) feather(img.data, cw, ch); // chromaKey feathers its own edge
    x.putImageData(img, 0, 0);
    keyed.push({ c, box: bbox(img.data, cw, ch) });
  }
  // 2. one shared box for every frame: shared scale and anchor, no jump in the loop.
  let [bx0, by0, bx1, by1] = keyed[0].box;
  for (const k of keyed) { bx0 = Math.min(bx0, k.box[0]); by0 = Math.min(by0, k.box[1]); bx1 = Math.max(bx1, k.box[2]); by1 = Math.max(by1, k.box[3]); }
  const tw = bx1 - bx0, th = by1 - by0;
  const slack = job.breathe ? 1.02 : 1; // the squash/stretch frames grow by up to 2%
  const scale = job.square ? SPEC.FAV_FIT / Math.max(tw, th) : Math.min(SPEC.MAX_W / (tw * slack), SPEC.MAX_H / (th * slack));
  const variants = job.breathe ? [[1, 1], [1.02, 0.985], [0.985, 1.02]] : keyed.map(() => [1, 1]);
  const out = [];
  for (let i = 0; i < variants.length; i++) {
    const k = keyed[Math.min(i, keyed.length - 1)], [sx, sy] = variants[i];
    const dw = Math.round(tw * scale * sx), dh = Math.round(th * scale * sy);
    const dx = Math.round(SPEC.CENTER_X - dw / 2);
    // Lowest pixel row = GROUND_Y. GIF frames keep their own lowest pixel on the ground (the source bobs a few px),
    // while scale and horizontal anchor stay shared.
    const dy0 = job.square ? Math.round((SPEC.SIZE - dh) / 2) : SPEC.GROUND_Y + 1 - (job.gif ? Math.round((k.box[3] - by0) * scale) : dh);
    const render = (shift, snap) => {
      const o = document.createElement('canvas'); o.width = o.height = SPEC.SIZE;
      const x = o.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high';
      x.drawImage(k.c, bx0, by0, tw, th, dx, dy0 - shift, dw, dh);
      if (snap) { // hard-snap near-transparent alpha so the lossy encoder has no faint halo to smear
        const im = x.getImageData(0, 0, SPEC.SIZE, SPEC.SIZE);
        for (let p = 3; p < im.data.length; p += 4) if (im.data[p] < 40) im.data[p] = 0;
        x.putImageData(im, 0, 0);
      }
      return o;
    };
    // Encode, decode the encoded bytes back (createImageBitmap, like tests/sprites.test.mjs) and check the contract.
    // If the decoded sprite breaks it (compression bleed below the ground, extra islands), retry with a fix.
    const encode = (o) => { let u = ''; for (const q of QUALITY) { u = o.toDataURL('image/webp', q); if (u.length * 0.75 < BUDGET) break; } return u; };
    const tol = job.tol || 6;
    const decodedProblems = async (u) => {
      const bin = Uint8Array.from(atob(u.split(',')[1]), (ch) => ch.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin]));
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      const cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
      const w = c.width, h = c.height, d = cx.getImageData(0, 0, w, h).data, bad = [];
      let minX = w, maxX = -1, maxY = -1;
      const op = new Uint8Array(w * h);
      for (let p = 0; p < w * h; p++) if (d[p * 4 + 3] >= 16) { op[p] = 1; const px = p % w, py = (p - px) / w; if (px < minX) minX = px; if (px > maxX) maxX = px; if (py > maxY) maxY = py; }
      if (w !== SPEC.SIZE || h !== SPEC.SIZE) bad.push(`size ${w}x${h}`);
      if (maxY < 0) return bad.concat('empty');
      if (Math.abs(maxY - SPEC.GROUND_Y) > 1) bad.push(`lowest row ${maxY}`);
      if (maxY >= SPEC.GROUND_Y + 1) bad.push(`opaque at row ${maxY}`);
      if (Math.abs((minX + maxX) / 2 - SPEC.CENTER_X) > tol) bad.push('center');
      const seen = new Uint8Array(w * h); let islands = 0;
      for (let s0 = 0; s0 < w * h; s0++) {
        if (!op[s0] || seen[s0]) continue;
        islands++; const st = [s0]; seen[s0] = 1;
        while (st.length) {
          const p = st.pop(), px = p % w, py = (p - px) / w;
          for (let ddy = -1; ddy <= 1; ddy++) for (let ddx = -1; ddx <= 1; ddx++) {
            const nx = px + ddx, ny = py + ddy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const q = ny * w + nx; if (op[q] && !seen[q]) { seen[q] = 1; st.push(q); }
          }
        }
      }
      if (islands !== 1) bad.push(`${islands} islands`);
      return bad;
    };
    let o = null, webp = '', fix = '', last = [];
    const tries = job.square ? [[0, false]] : [[0, false], [0, true], [1, false], [1, true], [2, true]];
    for (const [shift, snap] of tries) {
      o = render(shift, snap); webp = encode(o);
      last = job.square ? [] : await decodedProblems(webp);
      fix = shift || snap ? `shift${shift}${snap ? '+snap' : ''}` : '';
      if (!last.length) break;
    }
    const entry = { webp, w: SPEC.SIZE, h: SPEC.SIZE, png: {}, scale, dropped: notes[Math.min(i, notes.length - 1)], droppedPx: areas[Math.min(i, areas.length - 1)], keptPx: kept[Math.min(i, kept.length - 1)], crop: [cw, ch], fix, problems: last };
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
  const T = 168, L = 18, BGS = ['#FFFFFF', '#8A8F98', '#0C0C0F'], PER = 6, S = T / 256;
  const rows = Math.ceil(items.length / PER);
  const c = document.createElement('canvas'); c.width = PER * (3 * T + 12); c.height = rows * (T + L + 10);
  const x = c.getContext('2d'); x.fillStyle = '#e9e9ee'; x.fillRect(0, 0, c.width, c.height);
  x.font = '13px monospace';
  for (let n = 0; n < items.length; n++) {
    const it = items[n], ox = (n % PER) * (3 * T + 12), oy = Math.floor(n / PER) * (T + L + 10);
    const img = new Image(); img.src = it.url; await img.decode();
    const s = Math.min(T / img.naturalWidth, T / img.naturalHeight), sprite = img.naturalWidth === 256 && !it.favicon;
    BGS.forEach((bg, i) => {
      x.fillStyle = bg; x.fillRect(ox + i * T, oy + L, T, T);
      x.drawImage(img, ox + i * T, oy + L, img.naturalWidth * s, img.naturalHeight * s);
      if (!sprite) return;
      x.lineWidth = 1; x.strokeStyle = 'rgba(255,0,200,0.85)'; // ground line Y=236 and center line X=128
      x.beginPath(); x.moveTo(ox + i * T, oy + L + 236.5 * S); x.lineTo(ox + (i + 1) * T, oy + L + 236.5 * S);
      x.moveTo(ox + i * T + 128 * S, oy + L); x.lineTo(ox + i * T + 128 * S, oy + L + T); x.stroke();
    });
    x.fillStyle = '#111'; x.fillText(`${it.name} ${it.w}x${it.h} ${Math.round(it.bytes / 1024)}KB`, ox + 2, oy + 13);
  }
  return c.toDataURL('image/png');
}

// before/after: left = previous art (git main), right = V7.1 art, both on the same neutral backdrop with the guides.
async function pageBeforeAfter(items) {
  const T = 256, PER = 3, GAP = 10, L = 18, CW = 2 * T + GAP * 2;
  const rows = Math.ceil(items.length / PER);
  const c = document.createElement('canvas'); c.width = PER * CW; c.height = rows * (T + L + GAP);
  const x = c.getContext('2d'); x.fillStyle = '#e9e9ee'; x.fillRect(0, 0, c.width, c.height);
  x.font = '13px monospace';
  for (let n = 0; n < items.length; n++) {
    const it = items[n], ox = (n % PER) * CW, oy = Math.floor(n / PER) * (T + L + GAP);
    x.fillStyle = '#111'; x.fillText(`${it.name}  before ${it.before.w}x${it.before.h} | after`, ox + 2, oy + 13);
    for (const [i, side] of [[0, it.before], [1, it.after]]) {
      const img = new Image(); img.src = side.url; await img.decode();
      const s = Math.min(T / img.naturalWidth, T / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s;
      const bx = ox + i * (T + GAP), by = oy + L;
      x.fillStyle = '#8A8F98'; x.fillRect(bx, by, T, T);
      x.drawImage(img, bx + (side.fit ? (T - w) / 2 : 0), by + (side.fit ? (T - h) / 2 : 0), w, h);
      x.strokeStyle = 'rgba(255,0,200,0.85)'; x.lineWidth = 1; x.beginPath();
      x.moveTo(bx, by + 236.5); x.lineTo(bx + T, by + 236.5); x.moveTo(bx + 128, by); x.lineTo(bx + 128, by + T); x.stroke();
    }
  }
  return c.toDataURL('image/png');
}

// --verify: decode each produced webp and check the sprite contract. alpha < 16 counts as empty.
async function pageVerify(items) {
  const res = [];
  for (const it of items) {
    const bmp = await createImageBitmap(await (await fetch(it.url)).blob()); // the encoded bytes, decoded as the sprite test does
    const w = bmp.width, h = bmp.height, fails = [];
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
    const d = x.getImageData(0, 0, w, h).data, A = (p) => d[p * 4 + 3];
    if (w !== 256 || h !== 256) fails.push(`size ${w}x${h}`);
    let low = -1, minX = w, maxX = -1, transparent = false, count = 0;
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const a = A(y * w + xx);
      if (a < 255) transparent = true;
      if (a >= 16) { count++; low = y; if (xx < minX) minX = xx; if (xx > maxX) maxX = xx; }
    }
    if (!transparent) fails.push('no transparency');
    if (Math.abs(low - 236) > 1) fails.push(`lowest opaque row ${low}`);
    for (let y = 237; y < h; y++) for (let xx = 0; xx < w; xx++) if (A(y * w + xx) >= 16) { fails.push(`opaque below 237 (row ${y})`); y = h; break; }
    const cx = (minX + maxX + 1) / 2;
    if (Math.abs(cx - 128) > (it.tol || 6)) fails.push(`center ${cx} (tol ${it.tol || 6})`);
    const seen = new Uint8Array(w * h); let islands = 0;
    for (let s = 0; s < w * h; s++) {
      if (seen[s] || A(s) < 16) continue;
      islands++; const st = [s]; seen[s] = 1;
      while (st.length) {
        const p = st.pop(), px = p % w, py = (p / w) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx, ny = py + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const np = ny * w + nx; if (!seen[np] && A(np) >= 16) { seen[np] = 1; st.push(np); }
        }
      }
    }
    if (islands !== 1) fails.push(`${islands} islands`);
    res.push({ name: it.name, low, cx, islands, fails });
  }
  return res;
}

// ------------------------------------------------------------------ main
// A missing browser or module is a setup problem: say how to fix it instead of printing a stack trace (works on Windows paths too).
const fatal = (msg) => { console.error(msg); process.exit(2); };
if (!existsSync(CHROME)) fatal(`Chromium not found at ${CHROME}. Set CHROME to a Chrome, Edge or Chromium executable (PowerShell: $env:CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe").`);
let chromium;
try { ({ chromium } = require(PW)); } catch { fatal(`playwright-core not found at ${PW}. Set PLAYWRIGHT_CORE to its folder (PowerShell: $env:PLAYWRIGHT_CORE = "C:\\path\\to\\node_modules\\playwright-core"; install it with: npm install playwright-core --prefix "$env:USERPROFILE\\pw").`); }
const browser = await chromium.launch({ executablePath: CHROME });
const files = {}; // registry key -> [relative paths]
const report = [];
let verifyFailed = false, dropFailed = false;
try {
  const page = await browser.newPage();
  // WebCodecs needs a secure context; a file:// page is one (about:blank is not). Sources are passed as bytes.
  await page.goto(pathToFileURL(path.join(DIR, 'README.md')).href);
  for (const [name, file] of Object.entries(SRC)) {
    const b64 = readFileSync(path.resolve(DIR, file)).toString('base64');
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
  if (!ONLY) for (const f of readdirSync(OUT)) if (/\.(webp|png)$/.test(f)) unlinkSync(path.join(OUT, f));
  const log = [];
  for (const job of ART) {
    if (ONLY && !ONLY.test(job.key)) continue;
    const res = await page.evaluate(pageBuild, { job, KEY, SPEC, QUALITY, BUDGET, CHROMA_SRC: chromaKey.toString() });
    const names = res.length === 1 ? [job.key] : res.map((_, i) => `${job.key}_${i + 1}`);
    const rel = [];
    res.forEach((r, i) => {
      const f = `${names[i]}.webp`;
      writeFileSync(path.join(OUT, f), Buffer.from(r.webp.split(',')[1], 'base64'));
      rel.push(`assets/mascots/art/${f}`);
      report.push({ name: f, w: r.w, h: r.h, bytes: statSync(path.join(OUT, f)).size, url: r.webp, favicon: !!job.square, tol: job.tol });
      for (const [size, url] of Object.entries(r.png)) {
        const pf = `${names[i]}_${size}.png`;
        writeFileSync(path.join(OUT, pf), Buffer.from(url.split(',')[1], 'base64'));
        report.push({ name: pf, w: +size, h: +size, bytes: statSync(path.join(OUT, pf)).size, url, favicon: true });
      }
    });
    const allow = job.maxDropPx ?? DEFAULT_MAX_DROP_PX, worstDrop = Math.max(...res.map((r) => r.droppedPx));
    if (worstDrop > allow) { dropFailed = true; log.push(`DROP TOO LARGE ${job.key}: ${worstDrop} px dropped, allowance ${allow} px (maxDropPx). Check --contact/--before-after for a lost part, then raise maxDropPx or fix the crop`); }
    log.push(`${job.key.padEnd(16)} crop ${res[0].crop.join('x')} scale ${res[0].scale.toFixed(3)} islands dropped ${res.map((r) => r.dropped).join('/')} (${res.map((r) => r.droppedPx).join('/')} px of ${res.map((r) => r.keptPx).join('/')} kept)${res.some((r) => r.fix) ? ' encode-fix ' + res.map((r) => r.fix || '-').join('/') : ''}${res.some((r) => r.problems.length) ? ' STILL BAD ' + res.map((r) => r.problems.join(',')).join('/') : ''}`);
    for (const k of job.keys || [job.key]) files[k] = { rel, svg: job.svg, provenance: job.provenance };
  }
  console.log(log.join('\n'));
  if (CONTACT) {
    const url = await page.evaluate(pageContact, report.map(({ name, w, h, bytes, url, favicon }) => ({ name, w, h, bytes, url, favicon })));
    mkdirSync(path.dirname(CONTACT), { recursive: true });
    writeFileSync(CONTACT, Buffer.from(url.split(',')[1], 'base64'));
  }
  if (BEFORE_AFTER_OUT) {
    const items = [];
    for (const name of BEFORE_AFTER) {
      const rep = report.find((r) => r.name === `${name}.webp`) || report.find((r) => r.name === `${name.replace(/_\d$/, '')}.webp`);
      const file = rep.name;
      let buf;
      try { buf = execFileSync('git', ['show', `main:docs/assets/mascots/art/${file}`], { cwd: ROOT, maxBuffer: 1 << 26 }); } catch { continue; }
      const dim = await page.evaluate(async (u) => { const i = new Image(); i.src = u; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, 'data:image/webp;base64,' + buf.toString('base64'));
      items.push({ name: file, before: { url: 'data:image/webp;base64,' + buf.toString('base64'), w: dim[0], h: dim[1], fit: true }, after: { url: rep.url, w: 256, h: 256 } });
    }
    const url = await page.evaluate(pageBeforeAfter, items);
    mkdirSync(path.dirname(BEFORE_AFTER_OUT), { recursive: true });
    writeFileSync(BEFORE_AFTER_OUT, Buffer.from(url.split(',')[1], 'base64'));
  }
  if (VERIFY) {
    const res = await page.evaluate(pageVerify, report.filter((r) => /\.webp$/.test(r.name) && !r.favicon).map(({ name, url, tol }) => ({ name, url, tol })));
    for (const r of res) console.log(`${r.fails.length ? 'FAIL' : 'ok  '} ${r.name.padEnd(22)} low=${r.low} cx=${r.cx} islands=${r.islands} ${r.fails.join('; ')}`);
    verifyFailed = res.some((r) => r.fails.length);
    console.log(verifyFailed ? 'verify: FAILED' : `verify: ${res.length} sprites ok`);
  }
} finally {
  await browser.close();
}

// ------------------------------------------------------------------ registry
// Art goes in src/frames; the SVG from tools/build_mascots.mjs moves to fallback/fallbackFrames.
const regPath = path.join(DIR, 'mascotRegistry.json');
const reg = JSON.parse(readFileSync(regPath, 'utf8'));
const M = reg.mascots;
// Cache-bust version: docs/mascots.js appends ?v=<version> to art URLs. Keep equal to MASCOT_ART_VERSION in docs/mascots.js.
reg.version = 4;
const CHAR = { aida: 1, bog: 2, doe: 2, mii: 2, pip: 2 };
for (const [k, { rel, svg, provenance }] of Object.entries(files)) {
  const entries = rel.length === 3 ? [[k, rel], [`${k}_1`, [rel[0]]], [`${k}_2`, [rel[1]]], [`${k}_3`, [rel[2]]]] : [[k, rel]];
  for (const [key, list] of entries) {
    const e = M[key] || (M[key] = { tier: CHAR[key.split('_')[0]], character: key.split('_')[0] });
    if (!e.fallback && e.src && /\.svg$/.test(e.src)) e.fallback = e.src;
    if (!e.fallbackFrames && e.frames && e.frames.every((f) => /\.svg$/.test(f))) e.fallbackFrames = e.frames;
    if (!e.fallback && svg) e.fallback = svg;
    e.src = list[0];
    if (list.length === 3) e.frames = list; else delete e.frames;
    if (provenance) e.provenance = provenance; else delete e.provenance;
  }
}
// AI-generated walk cycle: <char>_walk plays walk_1, walk_2 (a 2-frame ping-pong), like bog_walk does for Bog.
for (const [group, keys] of Object.entries(GEN_GROUPS)) {
  const [a, b] = [`${group}_1`, `${group}_2`];
  if (!(keys.includes(a) && keys.includes(b) && files[a] && files[b])) continue;
  const ch = group.split('_')[0];
  M[group] = { src: M[a].src, tier: CHAR[ch], character: ch, frames: [M[a].src, M[b].src], fallback: files[a].svg, provenance: files[a].provenance };
}
// reg.aliases (spec name -> real key) is hand-maintained and is written back untouched.
reg.mascots = Object.fromEntries(Object.keys(M).sort().map((k) => [k, M[k]]));
writeFileSync(regPath, JSON.stringify(reg, null, 1) + '\n');

const total = report.reduce((s, r) => s + r.bytes, 0);
for (const r of report) console.log(`${r.name.padEnd(26)} ${String(r.w).padStart(4)}x${String(r.h).padEnd(4)} ${(r.bytes / 1024).toFixed(1).padStart(5)} KB`);
console.log(`wrote ${report.length} files (${(total / 1024).toFixed(0)} KB) to docs/assets/mascots/art/ and updated ${Object.keys(files).length} registry groups`);
if (verifyFailed || dropFailed) process.exit(1);
// A full build deletes every art file, sticker variants included: rebuild them from the fresh sprites (--only leaves them alone).
if (!ONLY) execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build_mascot_stickers.mjs')], { stdio: 'inherit', env: process.env });
