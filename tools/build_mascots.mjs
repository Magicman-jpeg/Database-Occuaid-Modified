#!/usr/bin/env node
// Builds the in-house mascot and emblem SVGs into docs/assets/mascots/ and rewrites mascotRegistry.json.
// Entries that point at the owner's artwork (tools/build_mascot_art.mjs) keep it and get the SVG as their fallback.
// Drawn from the owner's reference sheets. No dependencies. Run: node tools/build_mascots.mjs
// Every character is composed from shared parts on a 240x320 canvas (feet near y=300).
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'assets', 'mascots');
const O = '#1F2430';
const NS = ' stroke="none"';
const n = (v) => +(+v).toFixed(1);

// ---------------------------------------------------------------- primitives
const P = (d, fill = 'none', x = '') => `<path d="${d}" fill="${fill}"${x}/>`;
const E = (cx, cy, rx, ry, fill, x = '') => `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${rx}" ry="${ry}" fill="${fill}"${x}/>`;
const C = (cx, cy, r, fill, x = '') => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${r}" fill="${fill}"${x}/>`;
const R = (x, y, w, h, rx, fill, a = '') => `<rect x="${n(x)}" y="${n(y)}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"${a}/>`;
const S = (c, w) => ` stroke="${c}" stroke-width="${w}"`;
const SW = (w) => ` stroke-width="${w}"`;
const G = (body, t = '') => (t ? `<g transform="${t}">${body}</g>` : body);
const T = (x, y, s, size, fill, a = '') => `<text x="${n(x)}" y="${n(y)}" font-family="Geist Mono,ui-monospace,Menlo,monospace" font-size="${size}" font-weight="700" fill="${fill}" stroke="none"${a}>${s}</text>`;
/** Mirror every absolute x,y pair across the vertical centre line x=120. */
const mx = (d) => d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (m, x, y) => `${n(240 - x)},${y}`);
const sym = (d, fill, x = '') => P(d, fill, x) + P(mx(d), fill, x);
/** Outlined capsule stroke: an outline pass then a colour pass. */
const cap = (d, col, w) => P(d, 'none', SW(w + 7)) + P(d, 'none', S(col, w));

// ---------------------------------------------------------------- face parts
function eye(kind, cx, cy, side, o = {}) {
  const iris = o.iris || '#23232E';
  switch (kind) {
    case 'sleepy': { // heavy-lidded half-closed eye, optional coloured iris on a sclera
      const lid = `M${cx - 13},${cy} Q${cx},${cy - 5} ${cx + 13},${cy} C${cx + 14},${cy + 13} ${cx + 7},${cy + 16} ${cx},${cy + 16} C${cx - 7},${cy + 16} ${cx - 14},${cy + 13} ${cx - 13},${cy}Z`;
      let s = '';
      if (o.sclera) {
        s += P(lid, o.sclera, SW(2.5));
        s += P(`M${cx - 8},${cy + 1} Q${cx},${cy - 1} ${cx + 8},${cy + 1} C${cx + 9},${cy + 11} ${cx + 5},${cy + 15} ${cx},${cy + 15} C${cx - 5},${cy + 15} ${cx - 9},${cy + 11} ${cx - 8},${cy + 1}Z`, iris, NS);
        s += E(cx, cy + 8, 4, 4.5, '#15151B', NS);
      } else s += P(lid, iris, NS);
      s += C(cx - 4, cy + 5, 3.4, '#fff', NS) + C(cx + 5, cy + 10, 1.6, '#fff', NS);
      s += P(`M${cx - 15},${cy + 1} Q${cx},${cy - 6} ${cx + 15},${cy + 1} l${3 * side},-3`, 'none', S(o.lid || O, 4.5));
      if (o.bags) s += P(`M${cx - 8},${cy + 22} Q${cx},${cy + 25} ${cx + 8},${cy + 22}`, 'none', S(o.bags, 2));
      return s;
    }
    case 'drowsy': { // even more closed (resting)
      let s = P(`M${cx - 12},${cy + 5} Q${cx},${cy + 2} ${cx + 12},${cy + 5} C${cx + 12},${cy + 13} ${cx + 6},${cy + 15} ${cx},${cy + 15} C${cx - 6},${cy + 15} ${cx - 12},${cy + 13} ${cx - 12},${cy + 5}Z`, iris, NS);
      s += C(cx - 3, cy + 9, 2.4, '#fff', NS);
      s += P(`M${cx - 15},${cy + 5} Q${cx},${cy} ${cx + 15},${cy + 5}`, 'none', S(o.lid || O, 4.5));
      if (o.bags) s += P(`M${cx - 8},${cy + 22} Q${cx},${cy + 25} ${cx + 8},${cy + 22}`, 'none', S(o.bags, 2));
      return s;
    }
    case 'big': { // big shiny eye
      const rx = o.rx || 12, ry = o.ry || 14;
      let s = E(cx, cy, rx, ry, iris, S(o.line || O, 3));
      s += E(cx, cy + 2, rx - 5, ry - 5, o.pupil || '#1B1420', NS);
      s += P(`M${cx - rx + 4},${cy + 6} Q${cx},${cy + ry + 1} ${cx + rx - 4},${cy + 6}`, 'none', S(o.shine || '#ffffff66', 2.5));
      s += C(cx - 4, cy - 5, 4.6, '#fff', NS) + C(cx + 4.5, cy + 5, 2, '#fff', NS);
      return s;
    }
    case 'happy': return P(`M${cx - 11},${cy + 6} Q${cx},${cy - 8} ${cx + 11},${cy + 6}`, 'none', S(o.lid || O, 4.5));
    case 'closed': return P(`M${cx - 12},${cy + 2} Q${cx},${cy + 11} ${cx + 12},${cy + 2}`, 'none', S(o.lid || O, 4.5));
    case 'shut': return P(`M${cx - 12},${cy + 7} Q${cx},${cy + 11} ${cx + 12},${cy + 7}`, 'none', S(o.lid || O, 4));
    case 'wide': {
      let s = C(cx, cy + 3, 13, o.sclera || '#fff', SW(3));
      s += C(cx + side * -1, cy + 4, o.sclera ? 7 : 6, o.sclera ? iris : '#23232E', NS);
      if (o.sclera) s += C(cx + side * -1, cy + 4, 3, '#15151B', NS);
      return s + C(cx - 3, cy, 2.4, '#fff', NS);
    }
    case 'swirl':
      return P(`M${cx},${cy + 3} q4,0 4,-4 q0,-6 -7,-6 q-8,0 -8,9 q0,10 11,10 q11,0 11,-12 q0,-13 -14,-13`, 'none', S(o.lid || O, 3));
    default: return '';
  }
}

function mouth(kind, x, y, col = O) {
  switch (kind) {
    case 'frown': return P(`M${x - 7},${y + 3} Q${x},${y - 4} ${x + 7},${y + 3}`, 'none', S(col, 3));
    case 'flat': return P(`M${x - 6},${y + 1} Q${x},${y - 1} ${x + 6},${y + 1}`, 'none', S(col, 3));
    case 'smile': return P(`M${x - 8},${y - 2} Q${x},${y + 6} ${x + 8},${y - 2}`, 'none', S(col, 3));
    case 'cat': return P(`M${x - 10},${y - 2} Q${x - 5},${y + 5} ${x},${y - 1} Q${x + 5},${y + 5} ${x + 10},${y - 2}`, 'none', S(col, 3));
    case 'tongue': return P(`M${x - 4},${y + 1} Q${x - 4},${y + 9} ${x},${y + 9} Q${x + 4},${y + 9} ${x + 4},${y + 1}Z`, '#E88A9C', S(O, 2)) + mouth('cat', x, y, col);
    case 'worried': return P(`M${x - 10},${y + 3} q3,-5 6,-1 q3,4 5,0 q3,-4 5,0 q3,4 4,1`, 'none', S(col, 3));
    case 'o': return E(x, y + 2, 5, 6, '#5A2232', S(O, 2.5));
    case 'open': return P(`M${x - 12},${y - 3} Q${x},${y - 1} ${x + 12},${y - 3} Q${x + 10},${y + 13} ${x},${y + 13} Q${x - 10},${y + 13} ${x - 12},${y - 3}Z`, '#7A2E3A', S(O, 3)) +
      P(`M${x - 7},${y + 8} Q${x},${y + 2} ${x + 7},${y + 8} Q${x},${y + 14} ${x - 7},${y + 8}Z`, '#F08EA0', NS);
    case 'grin': return P(`M${x - 16},${y - 3} Q${x},${y} ${x + 16},${y - 3} Q${x + 12},${y + 15} ${x},${y + 15} Q${x - 12},${y + 15} ${x - 16},${y - 3}Z`, '#7A2E3A', S(O, 3)) +
      P(`M${x - 9},${y + 9} Q${x},${y + 3} ${x + 9},${y + 9} Q${x},${y + 16} ${x - 9},${y + 9}Z`, '#F08EA0', NS);
    default: return '';
  }
}
const blush = (x, y, dx, c = '#F3A9BB') => E(x - dx, y, 10, 5.5, c, NS + ' opacity=".8"') + E(x + dx, y, 10, 5.5, c, NS + ' opacity=".8"');
const whiskers = (col) => sym('M50,140 L24,133 M50,150 L23,152', 'none', S(col, 2.5));

// ---------------------------------------------------------------- props and badges
function pill(x, y, text, bg = '#2F5FD0') {
  const w = Math.round(text.length * 7.7 + 28);
  return R(x, y, w, 24, 12, bg, S(O, 2.5)) + C(x + 13, y + 12, 3.6, '#fff', NS) + T(x + 22, y + 16.5, text, 12, '#fff', ' letter-spacing=".4"');
}
const warn = (x, y, s = 1, bg = '#2F5FD0') => G(
  P('M0,-15 Q2,-17 4,-14 L17,9 Q18,13 14,13 L-14,13 Q-18,13 -17,9 L-4,-14 Q-2,-17 0,-15Z', bg, S(O, 3)) +
  R(-2.2, -7, 4.4, 11, 2, '#fff', NS) + C(0, 8, 2.4, '#fff', NS), `translate(${x} ${y}) scale(${s})`);
const qmark = (x, y, s = 1) => G(C(0, 0, 15, '#2F5FD0', S(O, 3)) + T(-5.6, 6.5, '?', 19, '#fff'), `translate(${x} ${y}) scale(${s})`);
const sweat = (x, y, s = 1) => G(P('M0,-11 Q8,0 6,5 Q4,10 0,10 Q-4,10 -6,5 Q-8,0 0,-11Z', '#9FD3F5', S(O, 2.5)) + E(-2, 3, 1.6, 2.6, '#fff', NS), `translate(${x} ${y}) scale(${s})`);
const zz = (x, y, s = 1) => G(T(0, 0, 'z', 22, '#5B8FD6') + T(16, -16, 'z', 15, '#5B8FD6') + T(28, -28, 'z', 11, '#5B8FD6'), `translate(${x} ${y}) scale(${s})`);
const sparkle = (x, y, s = 1, c = '#4A7BE6') => G(P('M0,-10 Q1.5,-1.5 10,0 Q1.5,1.5 0,10 Q-1.5,1.5 -10,0 Q-1.5,-1.5 0,-10Z', c, S(O, 2)), `translate(${x} ${y}) scale(${s})`);
function confetti(seed, cx, cy, spread) {
  let s = '', r = seed;
  const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2, d = spread * (0.35 + rnd() * 0.65);
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.8;
    const col = i % 3 === 0 ? '#E23B3B' : (i % 3 === 1 ? '#2F5FD0' : '#7FA6F0');
    s += i % 2 ? R(x - 3, y - 5, 6, 10, 1.5, col, ` stroke="none" transform="rotate(${Math.round(rnd() * 180)} ${n(x)} ${n(y)})"`) : C(x, y, 3.2, col, NS);
  }
  return s;
}
const popper = (x, y, rot) => G(
  P('M0,0 L-12,-38 Q0,-44 12,-38Z', '#F2C14E', S(O, 3)) + P('M-5,-20 L5,-24 M-8,-30 L8,-33', 'none', S('#E23B3B', 3)) +
  E(0, -39, 12, 4, '#E8A93A', S(O, 2.5)), `translate(${x} ${y}) rotate(${rot})`);
const heart = (cx, cy, s = 1, fill = '#E23B3B') => G(
  P('M0,9 C-14,0 -9,-11 0,-4 C9,-11 14,0 0,9Z', fill, S(O, 2.5)) + R(-1.7, -4.2, 3.4, 9, 1, '#fff', NS) + R(-4.5, -1.3, 9, 3.4, 1, '#fff', NS),
  `translate(${cx} ${cy}) scale(${s})`);
const clipboard = (x, y, rot = 0, wood = '#C9925A') => G(
  R(-20, -26, 40, 52, 5, wood, S(O, 3)) + R(-14, -18, 28, 38, 2, '#fff', S(O, 2)) +
  P('M-9,-8 h18 M-9,0 h18 M-9,8 h12', 'none', S('#9AA6C4', 2.5)) + R(-9, -31, 18, 10, 3, '#B7BDC9', S(O, 2.5)), `translate(${x} ${y}) rotate(${rot})`);
const coffee = (x, y, rot = 0) => G(
  P('M-11,-12 L11,-12 L9,12 Q0,15 -9,12Z', '#fff', S(O, 3)) + P('M-10,-3 L10,-3 L9.4,4 L-9.4,4Z', '#2F5FD0', NS) +
  P('M11,-6 q8,0 7,7 q-1,5 -8,4', 'none', SW(3)) + E(0, -12, 11, 3, '#7A4A2A', S(O, 2.5)) +
  P('M-4,-20 q-3,-4 0,-8 M4,-21 q-3,-4 0,-8', 'none', S('#9AA6C4', 2.2)), `translate(${x} ${y}) rotate(${rot})`);
const book = (x, y, rot = 0, lift = 0) => G(
  P('M-34,-14 Q-17,-20 0,-12 Q17,-20 34,-14 L34,16 Q17,10 0,18 Q-17,10 -34,16Z', '#B98B55', S(O, 3)) +
  P(`M-30,-15 Q-15,-20 0,-12 L0,15 Q-15,8 -30,12Z`, '#F6EBD2', S(O, 2.5)) +
  P(`M30,${-15 - lift} Q15,${-20 - lift} 0,-12 L0,15 Q15,8 30,${12 - lift}Z`, '#F6EBD2', S(O, 2.5)) +
  P('M-24,-8 Q-14,-11 -5,-6 M-24,-1 Q-14,-4 -5,1 M5,-6 Q14,-11 24,-8 M5,1 Q14,-4 24,-1', 'none', S('#C9B58F', 2)),
  `translate(${x} ${y}) rotate(${rot})`);
const magnifier = (x, y, rot = 0) => G(
  cap('M10,10 L26,26', '#5B4632', 6) + C(0, 0, 15, '#DCEBFA', S(O, 3.5) + ' fill-opacity=".85"') + C(0, 0, 15, 'none', S('#9AA6C4', 3) + ' stroke-dasharray="0"') +
  C(0, 0, 15, 'none', SW(3.5)) + P('M-7,-6 Q-4,-10 1,-10', 'none', S('#fff', 3)), `translate(${x} ${y}) rotate(${rot})`);
const plug = (x, y, rot = 0) => G(
  R(-9, -8, 18, 16, 4, '#C9CED8', S(O, 3)) + R(-6, -16, 3.5, 9, 1.5, '#8E96A6', S(O, 2)) + R(2.5, -16, 3.5, 9, 1.5, '#8E96A6', S(O, 2)), `translate(${x} ${y}) rotate(${rot})`);
const spark = (x, y, s = 1) => G(P('M0,-8 L3,-2 L9,-3 L4,2 L6,9 L0,4 L-6,8 L-3,2 L-9,-2 L-3,-2Z', '#F6C54A', S(O, 2)), `translate(${x} ${y}) scale(${s})`);
const wrench = (x, y, rot = 0) => G(
  R(-4.5, -2, 9, 40, 4.5, '#E8B730', S(O, 3)) +
  P('M-12,-16 C-14,-4 -7,4 0,4 C7,4 14,-4 12,-16 L6,-16 L5,-7 L-5,-7 L-6,-16Z', '#E8B730', S(O, 3)) + P('M-1,8 v24', 'none', S('#F6D877', 2.5)),
  `translate(${x} ${y}) rotate(${rot})`);
const tablet = (x, y, rot = 0) => G(
  R(-32, -22, 64, 44, 7, '#C9D1DC', S(O, 3)) + R(-26, -16, 52, 32, 3, '#EAF2FB', S(O, 2)) +
  R(-21, -10, 18, 20, 2, '#A9C7E8', NS) + P('M2,-8 h18 M2,-1 h18 M2,6 h12', 'none', S('#7FA6F0', 3)), `translate(${x} ${y}) rotate(${rot})`);
const houseCheck = (x, y) => G(C(0, 0, 16, '#2F5FD0', S(O, 3)) + P('M-11,1 L0,-9 L11,1 L8,1 L8,10 L-8,10 L-8,1Z', '#fff', S(O, 2)) + P('M-4,5 L-1,8 L5,2', 'none', S('#2F5FD0', 2.5)), `translate(${x} ${y})`);

// ---------------------------------------------------------------- arms
// Presets are for the viewer-right arm; the left arm mirrors x. s = shoulder, c = elbow control, e = paw.
const ARM = {
  down: { s: [148, 194], c: [166, 214], e: [168, 240] },
  front: { s: [148, 196], c: [150, 232], e: [128, 236] },
  hold: { s: [148, 196], c: [166, 228], e: [152, 236] },
  wave1: { s: [150, 194], c: [186, 190], e: [204, 156] },
  wave2: { s: [150, 194], c: [190, 198], e: [212, 172] },
  wave3: { s: [150, 194], c: [182, 184], e: [196, 146] },
  cheer: { s: [150, 194], c: [186, 182], e: [202, 146] },
  up: { s: [150, 194], c: [170, 168], e: [170, 136] },
  thumb: { s: [150, 196], c: [178, 220], e: [178, 196], thumb: true },
  point: { s: [150, 196], c: [176, 204], e: [176, 172], point: true },
  limp: { s: [146, 200], c: [160, 230], e: [166, 262] },
};
function arm(p, side, sleeve, paw, cuff) {
  const X = (pt) => [side < 0 ? 240 - pt[0] : pt[0], pt[1]];
  const s = X(p.s), c = X(p.c), e = X(p.e);
  let out = cap(`M${s} Q${c} ${e}`, sleeve, 20);
  const dx = e[0] - c[0], dy = e[1] - c[1], L = Math.hypot(dx, dy) || 1;
  if (cuff) out += C(e[0] - (dx / L) * 7, e[1] - (dy / L) * 7, 11, cuff, SW(3));
  if (p.thumb) out += cap(`M${e[0] - 2},${e[1] - 6} L${e[0] - 2},${e[1] - 17}`, paw, 7);
  if (p.point) out += cap(`M${e[0]},${e[1] - 6} L${e[0]},${e[1] - 20}`, paw, 6);
  out += C(e[0], e[1], 10.5, paw, SW(3.5));
  return out;
}

// ---------------------------------------------------------------- cats (Aida, Bog)
const CAT_HEAD = 'M44,122 C42,74 78,54 120,54 C162,54 198,74 196,122 C196,162 164,184 120,184 C76,184 44,162 44,122Z';
const CAT_EAR = 'M52,104 Q44,52 60,16 Q92,34 110,62Z';
const CAT_EAR_IN = 'M62,84 Q58,52 66,32 Q84,44 96,62Z';
const TUFT = 'M50,130 L32,138 L48,146 L34,156 L54,160Z';

function catHead(pal, face, o = {}) {
  let s = '';
  s += sym(TUFT, pal.fur, SW(3.5));
  s += P(CAT_EAR, pal.earL || pal.fur, SW(3.5)) + P(mx(CAT_EAR), pal.fur, SW(3.5));
  s += sym(CAT_EAR_IN, pal.inner, NS);
  s += P(CAT_HEAD, pal.fur, NS);
  if (pal.patches) s += `<g clip-path="url(#hc)">${pal.patches}</g>`;
  s += P(CAT_HEAD, 'none', SW(3.5));
  s += face;
  return s;
}
function catFace(pal, f) {
  let s = '';
  const ey = f.ey || 124;
  if (f.blush !== false) s += blush(120, 152, 50, pal.blush);
  s += whiskers(pal.whisker);
  if (f.glasses) {
    s += R(60, ey - 18, 56, 42, 11, '#ffffff', S('#0B0B0F', 5.5) + ' fill-opacity=".1"') + R(124, ey - 18, 56, 42, 11, '#ffffff', S('#0B0B0F', 5.5) + ' fill-opacity=".1"');
    s += P(`M116,${ey - 2} Q120,${ey - 6} 124,${ey - 2}`, 'none', S('#0B0B0F', 4.5)) + sym(`M60,${ey - 6} L46,${ey - 12}`, 'none', S('#0B0B0F', 4));
  }
  s += eye(f.eyes, 88, ey, -1, f.eo || {}) + eye(f.eyes, 152, ey, 1, f.eo || {});
  if (f.brows) s += f.brows;
  s += P('M113,141 Q120,138 127,141 Q123,149 120,149 Q117,149 113,141Z', pal.nose, S(O, 2.5));
  s += mouth(f.mouth, 120, f.my || 158, pal.mouth || O);
  return s;
}
const nurseCap = (dy = 0) => G(P('M84,68 Q82,46 92,34 Q120,24 148,34 Q158,46 156,68 Q120,60 84,68Z', '#fff', SW(3.5)) +
  P('M86,58 Q120,51 154,58', 'none', S('#D9DCE8', 3)) + heart(120, 44, 1.05), dy ? `translate(0 ${dy})` : '');

const AIDA = {
  fur: '#E4E6F2', earL: '#B9BFD9', inner: '#D9C3CF', nose: '#8E93A8', blush: '#F3A9BB', whisker: '#7D839C',
  scrub: '#2F5FD0', trim: '#4A7BE6', shade: '#2650B8', paw: '#FFFFFF', tail: '#B9BFD9',
  patches: E(58, 70, 46, 34, '#B9BFD9', NS) + E(184, 150, 26, 20, '#B9BFD9', NS) + P('M110,54 Q120,70 130,54Z', '#B9BFD9', NS),
};
const CLIP_HEAD = `<clipPath id="hc"><path d="${CAT_HEAD}"/></clipPath>`;

function aidaBody(a) {
  const p = AIDA;
  let s = '';
  // tail
  s += cap(a.tail || 'M150,266 C188,276 210,250 200,222 C196,208 182,208 186,222', p.tail, 8);
  if (a.sit) {
    s += cap('M104,274 Q94,286 84,292', p.scrub, 24) + cap('M136,274 Q146,286 156,292', p.scrub, 24);
  } else {
    s += cap('M104,262 L102,288', p.scrub, 24) + cap('M136,262 L138,288', p.scrub, 24);
  }
  // torso
  let t = '';
  t += P('M88,178 C78,210 76,244 80,268 Q120,278 160,268 C164,244 162,210 152,178Z', p.scrub, SW(3.5));
  t += P('M148,186 C156,214 158,244 156,266 Q150,268 144,268 C148,240 148,212 140,184Z', p.shade, NS);
  t += P('M82,262 Q120,272 158,262', 'none', S(p.trim, 3));
  t += P('M96,180 L120,212 L144,180Z', p.trim, SW(3)) + P('M104,180 L120,202 L136,180Z', p.fur, SW(2.5));
  // pocket + pen
  t += R(140, 206, 4.5, 16, 2, '#1F2430', NS) + R(140, 204, 4.5, 5, 2, '#E23B3B', S(O, 1.5));
  t += P('M134,214 h20 v14 q-10,5 -20,0z', p.trim, S(O, 2.5));
  t += R(84, 230, 16, 12, 3, p.trim, S(O, 2.5));
  // stethoscope
  t += P('M102,184 C94,204 98,224 112,232', 'none', SW(4.5)) + P('M138,184 C146,198 146,210 138,218', 'none', SW(4.5));
  t += C(114, 235, 6.5, '#C9CED8', SW(3)) + C(114, 235, 2.4, '#8E96A6', NS) + C(137, 220, 3.2, O, NS);
  // feet
  if (a.sit) {
    s += E(80, 294, 15, 12, p.paw, SW(3.5)) + E(160, 294, 15, 12, p.paw, SW(3.5));
    s += E(80, 297, 6, 4.5, '#F2B6C4', NS) + E(160, 297, 6, 4.5, '#F2B6C4', NS) + C(72, 288, 2.6, '#F2B6C4', NS) + C(80, 285, 2.6, '#F2B6C4', NS) + C(88, 288, 2.6, '#F2B6C4', NS) +
      C(152, 288, 2.6, '#F2B6C4', NS) + C(160, 285, 2.6, '#F2B6C4', NS) + C(168, 288, 2.6, '#F2B6C4', NS);
  } else {
    s += E(100, 296, 16, 9, p.paw, SW(3.5)) + E(140, 296, 16, 9, p.paw, SW(3.5));
    s += P('M96,293 v5 M104,293 v5 M136,293 v5 M144,293 v5', 'none', S('#B9BFD9', 2));
  }
  return s;
}
function aida(o = {}) {
  const p = AIDA;
  const face = catFace(p, { eyes: o.eyes || 'sleepy', mouth: o.mouth || 'frown', eo: { bags: '#A3AACB', ...(o.eo || {}) }, ey: o.ey });
  const head = catHead(p, face) + nurseCap();
  let s = o.back || '';
  const up = G(head, o.headT || '') + arm(ARM[o.l || 'down'] || o.l, -1, p.scrub, p.paw, '#fff') + arm(ARM[o.r || 'down'] || o.r, 1, p.scrub, p.paw, '#fff') + (o.front || '');
  s += aidaBody(o);
  s += o.sit ? G(up, 'translate(0 14)') : up;
  return s;
}

// ---------------------------------------------------------------- emblem
const EMB = { light: { box: '#FFFFFF', line: '#0A0A0A', sq: '#0A0A0A', mid: '#2563EB' }, dark: { box: 'none', line: '#FFFFFF', sq: '#FFFFFF', mid: '#3B82F6' } };
function emblem(x, y, size, theme = 'light') {
  const t = EMB[theme], k = size / 96;
  const sq = (sx, sy, fill) => R(sx, sy, 18, 18, 4, fill, NS);
  return G(R(4, 4, 88, 88, 21, t.box, S(t.line, 6)) + sq(39, 19, t.sq) + sq(39, 59, t.sq) + sq(19, 39, t.sq) + sq(59, 39, t.sq) + sq(39, 39, t.mid), `translate(${x} ${y}) scale(${n(k)})`);
}
/** Emblem colours that follow the viewer's colour scheme (works inside <img>). */
const EMB_AUTO = `<style>.eb{fill:#fff;stroke:#0A0A0A}.es{fill:#0A0A0A}.em{fill:#2563EB}@media (prefers-color-scheme:dark){.eb{fill:#18181B;stroke:#fff}.es{fill:#fff}.em{fill:#3B82F6}}</style>`;
function emblemAuto(x, y, size) {
  const k = size / 96;
  const sq = (sx, sy, cls) => `<rect class="${cls}" x="${sx}" y="${sy}" width="18" height="18" rx="4" stroke="none"/>`;
  return G(`<rect class="eb" x="4" y="4" width="88" height="88" rx="21" stroke-width="6"/>` + sq(39, 19, 'es') + sq(39, 59, 'es') + sq(19, 39, 'es') + sq(59, 39, 'es') + sq(39, 39, 'em'), `translate(${x} ${y}) scale(${n(k)})`);
}

// ---------------------------------------------------------------- document wrapper
const STICKER = '<filter id="k" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB"><feMorphology in="SourceAlpha" operator="dilate" radius="3.5" result="d"/><feFlood flood-color="#fff"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>';
function doc(body, o = {}) {
  const vb = o.vb || '0 0 240 320';
  const [, , w, h] = vb.split(' ').map(Number);
  const defs = (o.sticker === false ? '' : STICKER) + (o.defs || '');
  const g = `<g${o.sticker === false ? '' : ' filter="url(#k)"'} stroke="${O}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">${body}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w}" height="${h}">${o.style || ''}<defs>${defs}</defs>${g}${o.after || ''}</svg>\n`;
}

// ---------------------------------------------------------------- catalogue
const files = {}; // base name -> svg
const reg = {};   // registry key -> entry
const add = (name, svg) => { files[name] = svg; };
const entry = (key, character, tier, frames) => {
  const e = { src: `assets/mascots/${frames ? frames[0] : key}.svg`, tier, character };
  if (frames) e.frames = frames.map((f) => `assets/mascots/${f}.svg`);
  reg[key] = e;
};
const single = (key, character, tier, svg) => { add(key, svg); entry(key, character, tier); };
const triple = (key, character, tier, makers) => {
  const names = makers.map((mk, i) => { const nm = `${key}_${i + 1}`; add(nm, mk()); entry(nm, character, tier); return nm; });
  entry(key, character, tier, names);
};

// ---- emblem
add('emblem', doc(emblem(0, 0, 96, 'light'), { vb: '0 0 96 96', sticker: false }));
add('emblem_dark', doc(emblem(0, 0, 96, 'dark'), { vb: '0 0 96 96', sticker: false }));

// ---- Aida
const aidaDefs = CLIP_HEAD;
const A = (o, d = {}) => doc(aida(o), { defs: aidaDefs, ...d });
single('aida_available', 'aida', 1, A({ r: 'thumb', mouth: 'smile', front: pill(4, 4, 'AVAILABLE') }));
single('aida_favicon', 'aida', 1, doc(catHead(AIDA, catFace(AIDA, { eyes: 'sleepy', mouth: 'frown', eo: { bags: '#A3AACB' } })) + nurseCap(), { vb: '28 12 184 184', defs: aidaDefs }));
{
  // Wordmark: Aida peeking over the emblem, paws on its top edge.
  const face = catFace(AIDA, { eyes: 'sleepy', mouth: 'frown', eo: { bags: '#A3AACB' } });
  let s = G(P('M80,176 C70,200 70,230 72,250 L168,250 C170,230 170,200 160,176Z', AIDA.scrub, SW(3.5)) + catHead(AIDA, face) + nurseCap(), 'translate(0 -6)');
  s += emblemAuto(62, 150, 116);
  s += C(84, 156, 11, AIDA.paw, SW(3.5)) + C(156, 156, 11, AIDA.paw, SW(3.5)) + P('M80,150 v6 M88,150 v6 M152,150 v6 M160,150 v6', 'none', S('#B9BFD9', 2));
  single('aida_wordmark', 'aida', 1, doc(s, { vb: '0 0 240 272', defs: aidaDefs, style: EMB_AUTO }));
}
single('aida_empty_1', 'aida', 1, A({ sit: true, eyes: 'drowsy', mouth: 'flat', l: 'limp', r: 'limp', headT: 'rotate(-6 120 184) translate(0 8)', tail: 'M150,268 C190,282 214,272 214,250' }));
single('aida_empty_2', 'aida', 1, A({ sit: true, eyes: 'drowsy', mouth: 'frown', l: 'front', r: 'front', headT: 'translate(0 6)', front: coffee(120, 236) }));
single('aida_empty_3', 'aida', 1, A({ sit: true, eyes: 'shut', mouth: 'flat', l: 'limp', r: 'limp', headT: 'rotate(8 120 184) translate(0 10)', front: zz(170, 60), tail: 'M150,268 C190,282 214,272 214,250' }));
single('aida_confused', 'aida', 1, A({ l: 'front', r: 'hold', eyes: 'sleepy', mouth: 'worried', front: clipboard(110, 236, -8) + coffee(170, 238) + qmark(196, 40) }));
single('aida_error', 'aida', 1, A({ l: 'hold', r: 'down', eyes: 'sleepy', mouth: 'worried', eo: { bags: '#A3AACB' }, back: cap('M88,236 C70,262 50,250 40,276', '#3A3F4E', 5), front: plug(40, 280, 200) + spark(30, 262) + warn(198, 40) + sweat(52, 86) }));
single('aida_celebrate', 'aida', 1, A({ l: 'down', r: 'up', eyes: 'closed', mouth: 'smile', front: popper(170, 138, 20) + confetti(7, 186, 60, 50) }));
{
  const s = aida({ eyes: 'sleepy', mouth: 'flat', l: 'down', r: 'down' });
  const paws = C(80, 196, 11, AIDA.paw, SW(3.5)) + C(160, 196, 11, AIDA.paw, SW(3.5)) + P('M76,190 v6 M84,190 v6 M156,190 v6 M164,190 v6', 'none', S('#B9BFD9', 2));
  single('aida_emblem', 'aida', 1, doc(s + emblem(56, 186, 128) + paws, { defs: aidaDefs }));
}


// ---------------------------------------------------------------- Bog
const BOG = {
  fur: '#2B2B30', inner: '#5E4B57', nose: '#C08C9C', blush: '#9A5A6E', whisker: '#8D8D99', mouth: '#CFD0D8',
  coat: '#34496B', coatShade: '#2A3B58', lapel: '#4D6590', shirt: '#7E9B7A', belt: '#5A4632', pants: '#CDBE9C', paw: '#2B2B30',
  patches: E(120, 164, 34, 20, '#3A3A42', NS) + E(70, 82, 30, 18, '#3A3A42', NS) + E(178, 92, 22, 14, '#3A3A42', NS),
};
const BOG_EYE = { sclera: '#F4EBD6', iris: '#5B8FD6', lid: '#0B0B0F' };
const BOG_LIGHT = { lid: '#D9DAE3', sclera: '#F4EBD6', iris: '#5B8FD6' };
const BOG_BROWS = E(84, 98, 6, 3.2, '#C9CAD3', NS) + E(156, 98, 6, 3.2, '#C9CAD3', NS);
function bogHead(f = {}) {
  const kind = f.eyes || 'sleepy';
  const eo = ['happy', 'closed', 'shut', 'swirl'].includes(kind) ? BOG_LIGHT : BOG_EYE;
  const face = catFace(BOG, { eyes: kind, mouth: f.mouth || 'cat', eo, glasses: true, brows: BOG_BROWS, ey: 126 });
  return catHead(BOG, face);
}
const BOG_LEGS = {
  stand: { l: 'M104,262 L102,288', r: 'M136,262 L138,288', fl: [100, 296], fr: [140, 296] },
  walk1: { l: 'M104,262 L94,288', r: 'M136,262 L144,286', fl: [90, 296], fr: [148, 293] },
  walk2: { l: 'M104,262 L102,288', r: 'M136,262 L138,284', fl: [100, 296], fr: [140, 291] },
  walk3: { l: 'M104,262 L110,286', r: 'M136,262 L130,288', fl: [112, 293], fr: [128, 296] },
  sit: { l: 'M104,274 Q94,286 84,292', r: 'M136,274 Q146,286 156,292', fl: [80, 294], fr: [160, 294], sit: true },
  dangle: { l: 'M106,262 L104,292', r: 'M134,262 L138,290', fl: [104, 300], fr: [140, 298], dangle: true },
};
function bogBody(o) {
  const p = BOG, L = BOG_LEGS[o.legs || 'stand'];
  let s = cap(o.tail || 'M150,264 C190,272 206,244 196,216 C192,204 180,206 184,218', p.fur, 9);
  s += cap(L.l, p.pants, 24) + cap(L.r, p.pants, 24);
  let t = P('M88,178 C78,210 76,244 80,268 Q120,278 160,268 C164,244 162,210 152,178Z', p.coat, SW(3.5));
  t += P('M148,186 C156,214 158,244 156,266 Q150,268 144,268 C148,240 148,212 140,184Z', p.coatShade, NS);
  t += P('M106,180 L134,180 L132,262 Q120,266 108,262Z', p.shirt, SW(3));
  t += R(106, 248, 28, 9, 2, p.belt, SW(2.5)) + R(115, 247, 10, 11, 2, '#D9B95A', SW(2));
  t += sym('M106,180 L98,206 L110,214 L104,262', 'none', S(p.lapel, 3.5));
  t += sym('M108,180 L100,204 L111,212 L106,262', 'none', SW(2.5));
  t += P('M113,180 L120,190 L127,180', 'none', S('#5F7A5C', 3));
  s += L.sit ? G(t, 'translate(0 14)') : t;
  const foot = (x, y) => E(x, y, 16, 9, p.paw, SW(3.5)) + P(`M${x - 4},${y - 3} v5 M${x + 4},${y - 3} v5`, 'none', S('#55555F', 2));
  s += foot(L.fl[0], L.fl[1]) + foot(L.fr[0], L.fr[1]);
  return s;
}
function bog(o = {}) {
  const p = BOG;
  const sit = (BOG_LEGS[o.legs || 'stand'] || {}).sit;
  let s = o.back || '';
  s += bogBody(o);
  const armP = (k) => (typeof k === 'string' ? ARM[k] : k);
  const arms = arm(armP(o.l || 'down'), -1, p.coat, p.paw, null) + arm(armP(o.r || 'down'), 1, p.coat, p.paw, null);
  const up = (o.armsBack ? arms : '') + G(bogHead(o), o.headT || '') + (o.armsBack ? '' : arms) + (o.front || '');
  s += sit ? G(up, 'translate(0 14)') : up;
  return G(s, o.t || '');
}
const B = (o, d = {}) => doc(bog(o), { defs: CLIP_HEAD, ...d });
const READ = { l: 'front', r: 'front' };
triple('bog_idle', 'bog', 2, [
  () => B({ ...READ, front: book(120, 230) }),
  () => B({ ...READ, headT: 'translate(0 1.5)', front: book(120, 231, 0, 2), tail: 'M150,264 C192,270 210,242 200,214 C196,202 184,204 188,216' }),
  () => B({ ...READ, headT: 'translate(0 3)', front: book(120, 232, 0, 5), tail: 'M150,264 C194,268 214,238 204,212 C200,200 188,202 192,214' }),
]);
triple('bog_wave', 'bog', 2, [1, 2, 3].map((i) => () => B({ l: 'down', r: 'wave' + i, eyes: 'happy', mouth: 'tongue', front: pill(4, 4, 'AVAILABLE') })));
triple('bog_crash', 'bog', 2, [-2.5, 0, 2.5].map((dx, i) => () => B({ l: 'cheer', r: 'cheer', eyes: 'wide', mouth: 'o', t: `translate(${dx} 0)`, front: warn(204, 42) + sweat(56, 92 + i * 4) + sweat(192, 104 + ((i + 1) % 3) * 4, 0.8) })));
triple('bog_error', 'bog', 2, [[1, 200], [1.3, 206], [0.8, 196]].map(([k, r]) => () => B({ l: 'hold', r: 'down', mouth: 'worried', back: cap('M88,236 C70,262 50,250 40,276', '#15151B', 5), front: plug(40, 280, r) + spark(28, 262, k) + spark(58, 300, 1.6 - k) + warn(204, 42) })));
triple('bog_patched', 'bog', 2, [1, 1.3, 0.8].map((k) => () => B({ l: 'down', r: 'point', mouth: 'cat', front: pill(4, 4, 'PATCHED') + sparkle(196, 150, k) + sparkle(210, 176, 1.4 - k * 0.5, '#7FA6F0') })));
triple('bog_404', 'bog', 2, [[150, 206], [162, 200], [174, 206]].map(([x, y], i) => () => B({ l: 'down', r: { s: [148, 196], c: [x + 6, y + 24], e: [x, y] }, mouth: 'flat', front: magnifier(x - 14, y - 20, -20) + qmark(206, 44), headT: `translate(${(i - 1) * 1.5} 0)` })));
triple('bog_resolved', 'bog', 2, [7, 11, 23].map((seed) => () => B({ l: 'down', r: 'cheer', eyes: 'closed', mouth: 'tongue', front: popper(202, 144, 24) + confetti(seed, 196, 70, 46) })));
{
  // Napping: curled loaf with the head resting on the paws.
  const nap = (k, zy) => {
    let s = cap('M196,276 C220,304 150,306 64,298', BOG.fur, 10);
    s += E(132, 262, 78, 34 + k, BOG.coat, SW(3.5)) + P(`M150,${232 - k} Q190,${238 - k} 206,262`, 'none', S(BOG.lapel, 3));
    s += E(178, 272, 24, 18, BOG.pants, SW(3.5));
    s += G(bogHead({ eyes: 'shut', mouth: 'flat' }), `translate(-14 ${140 - k}) scale(.8)`);
    s += E(66, 292, 15, 9, BOG.paw, SW(3.5)) + E(98, 294, 15, 9, BOG.paw, SW(3.5));
    s += zz(146, zy);
    return doc(s, { defs: CLIP_HEAD });
  };
  triple('bog_nap', 'bog', 2, [() => nap(0, 196), () => nap(1.5, 190), () => nap(3, 184)]);
}
// Extra Bog poses from the reference sheet (not used by the app yet).
single('bog_chill', 'bog', 2, B({ legs: 'sit', l: 'front', r: 'hold', front: book(104, 238, -10) + coffee(166, 230), mouth: 'cat' }));
triple('bog_walk', 'bog', 2, [1, 2, 3].map((i) => () => B({ legs: 'walk' + i, l: 'front', r: i === 2 ? 'down' : (i === 1 ? { s: [148, 194], c: [162, 216], e: [158, 238] } : { s: [148, 194], c: [170, 212], e: [176, 234] }), front: book(112, 230, -6), headT: `translate(0 ${i === 2 ? -2 : 0})` })));
{
  const edge = R(0, 0, 240, 10, 3, '#C9D1DC', SW(3));
  single('bog_dangle', 'bog', 2, doc(bog({ legs: 'dangle', l: { s: [144, 196], c: [170, 150], e: [168, 16] }, r: { s: [144, 196], c: [170, 150], e: [168, 16] }, eyes: 'wide', mouth: 'o', armsBack: true }) + edge, { defs: CLIP_HEAD }));
  // Peeking over an edge: head and paws only.
  let s = G(bogHead({ eyes: 'sleepy', mouth: 'cat' }), 'translate(0 20)') + R(0, 180, 240, 20, 4, '#C9D1DC', SW(3.5)) +
    C(78, 184, 12, BOG.paw, SW(3.5)) + C(162, 184, 12, BOG.paw, SW(3.5)) + P('M74,178 v6 M82,178 v6 M158,178 v6 M166,178 v6', 'none', S('#55555F', 2));
  single('bog_peek', 'bog', 2, doc(s, { vb: '0 0 240 204', defs: CLIP_HEAD }));
}

// ---------------------------------------------------------------- Doe (deer, admitting staff)
const DOE = { fur: '#9AA36F', shade: '#858E5C', muzzle: '#E8DDB5', inner: '#D9B98A', dress: '#2F5FD0', dressShade: '#2650B8', hoof: '#3A2E2A', antler: '#A67C52' };
const DOE_HEAD = 'M66,112 C64,70 92,50 120,50 C148,50 176,70 174,112 C174,146 152,170 120,170 C88,170 66,146 66,112Z';
const DOE_EAR = 'M74,98 Q38,74 12,92 Q36,120 78,114Z';
const DOE_EAR_IN = 'M68,101 Q42,86 24,95 Q42,112 70,109Z';
const flower = (x, y) => G([0, 72, 144, 216, 288].map((a) => C(Math.cos(a * Math.PI / 180) * 6.5, Math.sin(a * Math.PI / 180) * 6.5, 5.5, '#F2A0B0', SW(2))).join('') + C(0, 0, 3.6, '#F6D06A', SW(1.8)), `translate(${x} ${y})`);
function doeHead(f = {}) {
  const p = DOE;
  let s = cap('M100,60 L94,40', p.antler, 7) + cap('M140,60 L146,40', p.antler, 7);
  s += G(P(DOE_EAR, p.fur, SW(3.5)) + P(DOE_EAR_IN, p.inner, NS), f.earL || '') + G(P(mx(DOE_EAR), p.fur, SW(3.5)) + P(mx(DOE_EAR_IN), p.inner, NS), f.earR || '');
  s += P(DOE_HEAD, p.fur, NS);
  s += `<g clip-path="url(#dc)">${E(120, 150, 34, 24, p.muzzle, NS)}${E(168, 120, 12, 30, p.shade, NS + ' opacity=".5"')}</g>`;
  s += P(DOE_HEAD, 'none', SW(3.5));
  s += C(106, 70, 4, p.muzzle, NS) + C(120, 64, 4.5, p.muzzle, NS) + C(134, 70, 4, p.muzzle, NS) + C(113, 80, 3, p.muzzle, NS) + C(127, 80, 3, p.muzzle, NS);
  s += blush(120, 138, 44);
  const k = f.eyes || 'big', eo = { iris: '#9B86D9', pupil: '#3B2F66', rx: 11, ry: 13 };
  s += eye(k, 98, 112, -1, eo) + eye(k, 142, 112, 1, eo);
  s += C(98, 113, 17, '#fff', S('#1F2430', 3.5) + ' fill-opacity=".12"') + C(142, 113, 17, '#fff', S('#1F2430', 3.5) + ' fill-opacity=".12"') + P('M115,111 Q120,107 125,111', 'none', SW(3));
  s += E(120, 140, 7, 5, p.hoof, SW(2)) + E(118, 138.5, 2.2, 1.4, '#fff', NS);
  s += mouth(f.mouth || 'smile', 120, 154);
  s += flower(168, 86);
  return s;
}
function scallop(x0, x1, y, r) {
  let d = `M${x0},${y}`;
  for (let x = x0; x < x1 - 0.1; x += r * 2) d += ` Q${n(x + r)},${y + r * 1.8} ${n(x + r * 2)},${y}`;
  return d + ` L${x1},${y - 6} L${x0},${y - 6}Z`;
}
const DOE_ARM = {
  down: { s: [136, 196], c: [150, 222], e: [152, 246] },
  front: { s: [136, 198], c: [144, 232], e: [128, 236] },
  board: { s: [136, 198], c: [156, 234], e: [146, 238] },
  wave1: { s: [136, 196], c: [170, 190], e: [184, 158] },
  wave2: { s: [136, 196], c: [174, 198], e: [192, 174] },
  wave3: { s: [136, 196], c: [166, 184], e: [174, 150] },
  cheer: { s: [136, 196], c: [168, 180], e: [182, 146] },
  chin: { s: [136, 198], c: [150, 216], e: [132, 178] },
};
function doe(o = {}) {
  const p = DOE;
  let s = o.back || '';
  s += cap('M110,262 L108,290', p.fur, 10) + cap('M130,262 L132,290', p.fur, 10);
  s += P('M100,288 L116,288 L115,300 Q108,303 101,300Z', p.hoof, SW(3)) + P('M124,288 L140,288 L139,300 Q132,303 125,300Z', p.hoof, SW(3));
  s += P('M110,150 L108,196 L132,196 L130,150Z', p.fur, SW(3.5)) + P('M112,176 Q120,180 128,176', 'none', S(p.shade, 3));
  s += P(scallop(72, 168, 262, 6), '#fff', SW(3));
  s += P('M102,188 Q86,232 72,262 L168,262 Q154,232 138,188 Q120,196 102,188Z', p.dress, SW(3.5));
  s += P('M134,196 Q150,230 160,256 L148,258 Q140,228 128,198Z', p.dressShade, NS);
  s += P('M120,194 Q98,186 96,196 Q98,210 117,205Z', '#fff', SW(3)) + P(mx('M120,194 Q98,186 96,196 Q98,210 117,205Z'), '#fff', SW(3));
  s += G(doeHead(o), o.headT || '');
  const ap = (k) => (typeof k === 'string' ? DOE_ARM[k] : k);
  s += arm(ap(o.l || 'down'), -1, p.dress, p.fur, '#fff') + arm(ap(o.r || 'board'), 1, p.dress, p.fur, '#fff');
  s += o.front || '';
  return G(s, o.t || '');
}
const DOE_DEFS = `<clipPath id="dc"><path d="${DOE_HEAD}"/></clipPath>`;
const D = (o) => doc(doe(o), { defs: DOE_DEFS });
const board = (x = 150, y = 230, r = 6) => clipboard(x, y, r, '#C9925A');
triple('doe_idle', 'doe', 2, [
  () => D({ front: board() }),
  () => D({ front: board(150, 231), headT: 'translate(0 1.5)' }),
  () => D({ front: board(150, 232), headT: 'translate(0 2.5)', earL: 'rotate(-7 74 104)', earR: 'rotate(5 166 104)' }),
]);
triple('doe_wave', 'doe', 2, [1, 2, 3].map((i) => () => D({ l: 'front', r: 'wave' + i, eyes: 'happy', mouth: 'open', front: board(104, 234, -8) })));
single('doe_confused', 'doe', 2, D({ l: 'front', r: 'chin', mouth: 'flat', front: board(108, 236, -8) + qmark(204, 48) + sweat(60, 70) }));
single('doe_celebrate', 'doe', 2, D({ l: 'front', r: 'cheer', eyes: 'closed', mouth: 'open', front: board(104, 234, -8) + popper(182, 142, 22) + confetti(5, 190, 70, 46) }));

// ---------------------------------------------------------------- Mii (beluga, supervisor nurse)
const MII = { body: '#A9C7E8', shade: '#8FB1DA', belly: '#E6F0FA', scarf: '#3E79D6', scarfShade: '#2F5FD0' };
const MII_BODY = 'M120,60 C178,60 208,104 208,170 C208,240 172,284 120,284 C68,284 32,240 32,170 C32,104 62,60 120,60Z';
const redCross = (x, y) => G(P('M-3,-8 h6 v5 h5 v6 h-5 v5 h-6 v-5 h-5 v-6 h5z', '#E23B3B', S(O, 2)), `translate(${x} ${y})`);
function mii(o = {}) {
  const p = MII;
  let s = o.back || '';
  s += G(P('M120,272 Q102,296 74,300 Q90,314 120,302 Q150,314 166,300 Q138,296 120,272Z', p.body, SW(3.5)), o.tailT || '');
  s += P(MII_BODY, p.body, NS);
  s += `<g clip-path="url(#mc)">${E(124, 226, 60, 62, p.belly, NS)}${P('M190,110 C214,160 206,240 160,282 L214,290 L214,100Z', p.shade, NS + ' opacity=".7"')}</g>`;
  s += P(MII_BODY, 'none', SW(3.5));
  s += P('M84,78 Q120,64 156,78', 'none', S('#C3D8EF', 4));
  // cap
  s += P('M88,74 Q84,50 96,40 Q120,30 144,40 Q156,50 152,74 Q120,66 88,74Z', '#fff', SW(3.5)) + redCross(120, 52);
  // face
  const k = o.eyes || 'happy';
  s += k === 'happy' ? eye('happy', 90, 132, -1) + eye('happy', 150, 132, 1) : eye(k, 90, 130, -1, { rx: 10, ry: 12, iris: '#2C3550' }) + eye(k, 150, 130, 1, { rx: 10, ry: 12, iris: '#2C3550' });
  s += blush(120, 152, 46, '#F4A0B4');
  s += mouth(o.mouth || 'grin', 120, 156);
  // scarf
  s += P('M44,186 Q120,214 196,186 L200,202 Q120,232 40,202Z', p.scarf, SW(3.5)) + P('M46,196 Q120,222 196,196', 'none', S('#6A9BE6', 3));
  s += P('M148,206 L158,248 L174,242 L162,202Z', p.scarfShade, SW(3)) + E(152, 206, 12, 9, p.scarf, SW(3));
  // flippers
  const fl = (t) => G(P('M0,0 Q-26,6 -30,30 Q-10,32 8,14Z', p.body, SW(3.5)), t);
  s += fl(o.flL || 'translate(44 212)') + G(fl('scale(-1 1)'), o.flR || 'translate(196 212)');
  s += o.front || '';
  return G(s, o.t || '');
}
const MII_DEFS = `<clipPath id="mc"><path d="${MII_BODY}"/></clipPath>`;
const Mi = (o) => doc(mii(o), { defs: MII_DEFS });
const holdTab = (y = 246) => ({ front: tablet(120, y), flL: `translate(78 ${y - 6}) rotate(-60)`, flR: `translate(162 ${y - 6}) rotate(60)` });
triple('mii_idle', 'mii', 2, [0, 1.5, 3].map((dy, i) => () => Mi({ ...holdTab(246 + dy), tailT: `rotate(${(i - 1) * 3} 120 280)`, t: `translate(0 ${dy})` })));
triple('mii_wave', 'mii', 2, [-110, -125, -95].map((r) => () => Mi({ front: tablet(104, 248, -6), flL: 'translate(66 244) rotate(-60)', flR: `translate(194 196) rotate(${r + 120})`, mouth: 'grin' })));
single('mii_confused', 'mii', 2, Mi({ ...holdTab(248), eyes: 'big', mouth: 'worried', front: tablet(120, 248) + qmark(206, 54) + sweat(52, 104) }));
single('mii_celebrate', 'mii', 2, Mi({ flL: 'translate(48 200) rotate(30)', flR: 'translate(192 200) rotate(-30)', front: confetti(9, 120, 46, 70) + popper(196, 150, 28) }));

// ---------------------------------------------------------------- Pip (Shiba, administrative officer)
const PIP = { fur: '#F0A352', shade: '#D98A3A', cream: '#FBE7CB', shirt: '#FFFFFF', vest: '#2F5FD0', vestShade: '#2650B8', pants: '#2B3F73', shoe: '#5A3A22' };
const PIP_HEAD = 'M48,122 C46,78 80,58 120,58 C160,58 194,78 192,122 C192,160 160,184 120,184 C80,184 48,160 48,122Z';
const PIP_EAR = 'M60,106 Q42,64 48,30 Q84,40 104,66Z';
const PIP_EAR_IN = 'M66,92 Q54,64 56,44 Q78,52 92,68Z';
const PIP_MASK = 'M50,138 C58,118 84,114 100,128 Q120,140 140,128 C156,114 182,118 190,138 L200,200 L40,200Z';
function pipHead(f = {}) {
  const p = PIP;
  let s = sym('M52,132 L36,142 L52,150 L40,160 L58,164Z', p.cream, SW(3.5));
  s += P(PIP_EAR, p.fur, SW(3.5)) + P(mx(PIP_EAR), p.fur, SW(3.5)) + sym(PIP_EAR_IN, p.cream, NS);
  s += P(PIP_HEAD, p.fur, NS) + `<g clip-path="url(#pc)">${P(PIP_MASK, p.cream, NS)}</g>` + P(PIP_HEAD, 'none', SW(3.5));
  s += E(90, 104, 6, 4, p.cream, NS) + E(150, 104, 6, 4, p.cream, NS);
  s += blush(120, 152, 52);
  const k = f.eyes || 'big', eo = { iris: '#6B3E1F', pupil: '#2A160A', rx: 13, ry: 15 };
  s += eye(k, 90, 128, -1, eo) + eye(k, 150, 128, 1, eo);
  s += P('M110,142 Q120,138 130,142 Q126,151 120,151 Q114,151 110,142Z', '#1F2430', SW(2.5)) + E(116, 142.5, 2.6, 1.5, '#fff', NS);
  s += mouth(f.mouth || 'open', 120, 160);
  // captain cap
  s += P('M66,82 Q56,44 120,36 Q184,44 174,82Z', '#fff', SW(3.5));
  s += P('M66,70 Q120,60 174,70 L176,86 Q120,76 64,86Z', p.vest, SW(3.5));
  s += P('M76,86 Q120,104 164,86 Q120,92 76,86Z', '#1F2430', SW(3));
  s += G(P('M0,-9 L8,-5 L7,4 Q4,9 0,11 Q-4,9 -7,4 L-8,-5Z', '#E8B730', S(O, 2.5)) + C(0, 1, 2.5, '#fff', NS), 'translate(120 56)');
  return s;
}
const PIP_LEGS = {
  stand: { l: 'M104,262 L102,288', r: 'M136,262 L138,288', fl: [100, 296], fr: [140, 296] },
  jump: { l: 'M104,262 L92,280', r: 'M136,262 L148,280', fl: [88, 286], fr: [152, 286] },
};
function pip(o = {}) {
  const p = PIP, L = PIP_LEGS[o.legs || 'stand'];
  let s = o.back || '';
  s += G(cap('M152,250 C196,252 208,212 186,196 C170,186 152,198 162,214', p.fur, 18) + P('M186,204 C176,196 166,202 168,210', 'none', S(p.cream, 6)), o.tailT || '');
  s += cap(L.l, p.pants, 24) + cap(L.r, p.pants, 24);
  s += E(L.fl[0], L.fl[1], 16, 9, p.shoe, SW(3.5)) + E(L.fr[0], L.fr[1], 16, 9, p.shoe, SW(3.5));
  s += P('M88,178 C78,210 76,244 80,268 Q120,278 160,268 C164,244 162,210 152,178Z', p.shirt, SW(3.5));
  s += sym('M88,180 C78,212 76,244 80,266 Q100,272 116,272 L116,226 L104,182Z', p.vest, SW(3.5));
  s += P('M124,226 L124,272 Q142,272 160,266 C164,244 162,212 152,180 L136,182 Z', p.vestShade, NS + ' opacity=".5"');
  s += sym('M104,184 L116,226 L116,270', 'none', S('#fff', 3));
  s += R(80, 252, 80, 10, 3, '#5A3A22', SW(3)) + R(114, 250, 12, 14, 2, '#E8B730', SW(2.5));
  s += P('M110,182 L120,200 L130,182', 'none', S('#E23B3B', 3)) + R(112, 206, 16, 20, 3, '#fff', S(O, 2.5)) + R(112, 206, 16, 6, 2, '#2F5FD0', NS) + R(116, 214, 8, 2.5, 1, '#9AA6C4', NS) + R(116, 219, 8, 2.5, 1, '#9AA6C4', NS);
  s += G(pipHead(o), o.headT || '');
  s += arm(ARM[o.l] || o.l || ARM.down, -1, p.shirt, p.cream, '#fff') + arm(ARM[o.r] || o.r || ARM.down, 1, p.shirt, p.cream, '#fff');
  s += o.front || '';
  return G(s, o.t || '');
}
const PIP_DEFS = `<clipPath id="pc"><path d="${PIP_HEAD}"/></clipPath>`;
const Pp = (o) => doc(pip(o), { defs: PIP_DEFS });
const folder = (x, y, r = 0) => clipboard(x, y, r, '#D8B47A');
triple('pip_idle', 'pip', 2, [0, 1, 2].map((i) => () => Pp({ l: 'hold', r: 'hold', front: wrench(206, 214 - i * 2, 30 + i * 4) + folder(56, 236, -6), headT: `translate(0 ${i})`, tailT: `rotate(${i * 4} 160 230)`,
  l: { s: [148, 196], c: [166, 228], e: [156, 238] }, r: { s: [148, 196], c: [172, 222], e: [184, 230] } })));
triple('pip_wave', 'pip', 2, [0, 1, 2].map((i) => () => Pp({ l: 'down', r: 'thumb', mouth: 'grin', eyes: i === 1 ? 'happy' : 'big', front: houseCheck(206, 46 - i * 2), tailT: `rotate(${i * 5} 160 230)` })));
single('pip_confused', 'pip', 2, Pp({ l: 'down', r: { s: [148, 196], c: [176, 210], e: [170, 186] }, mouth: 'worried', front: wrench(176, 168, -20) + sweat(62, 80) + qmark(206, 50) }));
single('pip_error', 'pip', 2, Pp({ l: 'down', r: 'down', eyes: 'swirl', mouth: 'worried', front: warn(204, 42) + sparkle(46, 60, 0.8, '#F6C54A') + sparkle(196, 96, 0.7, '#F6C54A') }));
single('pip_celebrate', 'pip', 2, Pp({ legs: 'jump', t: 'translate(0 -8)', l: { s: [148, 196], c: [170, 220], e: [168, 238] }, r: 'cheer', mouth: 'grin', eyes: 'happy', front: wrench(206, 128, 20) + folder(70, 236, -10) + confetti(3, 120, 40, 64) }));
single('pip_inspect', 'pip', 2, Pp({ l: 'front', r: 'front', mouth: 'smile', front: folder(120, 234, 0) + P('M108,226 l3,3 l6,-6 M108,236 l3,3 l6,-6', 'none', S('#2F5FD0', 2.5)) }));

// ---------------------------------------------------------------- write
mkdirSync(OUT_DIR, { recursive: true });
let total = 0;
for (const [name, svg] of Object.entries(files)) {
  writeFileSync(path.join(OUT_DIR, `${name}.svg`), svg);
  total += svg.length;
  if (svg.length > 15000) console.warn(`warning: ${name}.svg is ${svg.length} bytes`);
}
// Entries already pointed at the owner's artwork (tools/build_mascot_art.mjs) keep it; the SVG becomes their fallback.
let prev = {};
try { prev = JSON.parse(readFileSync(path.join(OUT_DIR, 'mascotRegistry.json'), 'utf8')).mascots || {}; } catch (e) { prev = {}; }
for (const [k, p] of Object.entries(prev)) {
  if (!p.src || /\.svg$/.test(p.src)) continue;
  const svg = reg[k];
  reg[k] = { ...p };
  if (svg) { reg[k].fallback = svg.src; if (svg.frames) reg[k].fallbackFrames = svg.frames; else delete reg[k].fallbackFrames; }
}
const ordered = Object.fromEntries(Object.keys(reg).sort().map((k) => [k, reg[k]]));
writeFileSync(path.join(OUT_DIR, 'mascotRegistry.json'), JSON.stringify({ version: 2, mascots: ordered }, null, 1) + '\n');
console.log(`wrote ${Object.keys(files).length} SVG files (${Math.round(total / 1024)} KB) and ${Object.keys(reg).length} registry entries`);
