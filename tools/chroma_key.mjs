// Chroma-green (#00FF00) background removal for AI-generated mascot poses, used by tools/build_mascot_art.mjs (in the
// headless page) and tested offline by tests/generate_poses.test.mjs.
//
// The function is SELF-CONTAINED on purpose: build_mascot_art.mjs sends `chromaKey.toString()` into the browser page, so it
// must not use anything from module scope.
//
// d: RGBA bytes (Uint8ClampedArray or Uint8Array), modified in place. w, h: size. Returns { removed, edge }.
//   1. Flood-fill from the border: a pixel is background when it is clearly green (green channel beats red and blue by at
//      least FILL_SCORE). Fill stops at the figure's outline, so green parts of a character (Bog) survive.
//   2. Enclosed holes (between an arm and the body) are cleared only when they are almost pure #00FF00.
//   3. Edge zone: every kept pixel within 2 px of the background is un-mixed from the green (alpha from its greenness, colour
//      with the green contribution subtracted) and despilled (green clamped to max(red, blue)), which feathers the edge and
//      leaves no green fringe.
export function chromaKey(d, w, h) {
  const FILL_SCORE = 70, FILL_MIN_G = 110; // flood-fill test
  const HOLE_SCORE = 170, HOLE_MIN_G = 200, HOLE_MAX_RB = 90; // enclosed holes: near pure #00FF00 only
  const EDGE_FREE = 28, ALPHA_CUT = 0.12, ALPHA_FLOOR = 0.2;
  const N = w * h, bg = new Uint8Array(N), q = new Int32Array(N);
  const score = (i) => d[i + 1] - Math.max(d[i], d[i + 2]);
  const isFill = (p) => { const i = p * 4; return d[i + 3] < 16 || (d[i + 1] >= FILL_MIN_G && score(i) >= FILL_SCORE); };
  let head = 0, tail = 0;
  const push = (p) => { if (!bg[p] && isFill(p)) { bg[p] = 1; q[tail++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (head < tail) {
    const p = q[head++], x = p % w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < N - w) push(p + w);
  }
  for (let p = 0; p < N; p++) {
    if (bg[p]) continue;
    const i = p * 4;
    if (d[i + 1] >= HOLE_MIN_G && Math.max(d[i], d[i + 2]) <= HOLE_MAX_RB && score(i) >= HOLE_SCORE) bg[p] = 1;
  }
  // distance (1 or 2 px, 4-neighbour) from the removed background
  const near = new Uint8Array(N);
  const mark = (src, val) => {
    for (let p = 0; p < N; p++) {
      if (near[p] || bg[p]) continue;
      const x = p % w;
      if ((x > 0 && src(p - 1)) || (x < w - 1 && src(p + 1)) || (p >= w && src(p - w)) || (p < N - w && src(p + w))) near[p] = val;
    }
  };
  mark((p) => bg[p] === 1, 1);
  mark((p) => near[p] === 1, 2);
  let removed = 0, edge = 0;
  for (let p = 0; p < N; p++) {
    const i = p * 4;
    if (bg[p]) { d[i + 3] = 0; removed++; continue; }
    if (!near[p]) continue;
    const s = score(i);
    if (s <= EDGE_FREE) continue;
    edge++;
    const a = Math.max(0, Math.min(1, 1 - s / 255)); // share of the pixel that is figure
    if (a < ALPHA_CUT) { d[i + 3] = 0; continue; }
    const k = Math.max(a, ALPHA_FLOOR);
    const r = Math.min(255, d[i] / k), b = Math.min(255, d[i + 2] / k);
    const g = Math.max(0, Math.min(255, (d[i + 1] - (1 - a) * 255) / k));
    d[i] = r; d[i + 2] = b; d[i + 1] = Math.min(g, Math.max(r, b)); // unmix, then despill
    d[i + 3] = Math.round(d[i + 3] * a);
  }
  return { removed, edge };
}
