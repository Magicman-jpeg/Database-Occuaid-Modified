/* OccuPets: the desktop pet layer. One #pet-root mounted once on document.body, outside #app, so route changes never
 * re-render it. Pets roam slowly along the bottom edge, can be dragged and dropped (they snap to the nearest viewport
 * edge), and can be patted. Plain script: window.OccuPets. Node/CommonJS: module.exports = OccuPets, with
 * OccuPets.create(env) for tests. Never throws.
 * Storage: localStorage occuaid_pets ('1' default / '0'), occuaid_pet_pats_<char>, occuaid_pet_pos_<char>;
 * sessionStorage occuaid_bog_nap = '1' suppresses every pet (sandbox spawns excepted). Bog pats use Mascots.pat(). */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.OccuPets = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var ENABLED_KEY = 'occuaid_pets';
  var NAP_KEY = 'occuaid_bog_nap';
  var PAT_PREFIX = 'occuaid_pet_pats_';
  var POS_PREFIX = 'occuaid_pet_pos_';
  var CHARACTERS = ['aida', 'bog', 'doe', 'mii', 'pip'];
  var NAMES = { aida: 'Aida', bog: 'Bog', doe: 'Doe', mii: 'Mii', pip: 'Pip' };
  var SIZE = 72;
  var SPEED = 26;            // px per second, a slow stroll
  var DRAG_PX = 6;           // movement below this is a click, not a drag
  var BUBBLE_MS = 2500;
  var BOG_TIP = 'BOG-01 // SYSTEMS NOMINAL';
  var LINES = {
    aida: ['Beds are looking calm today.', 'Capacity check? I am on it.', 'Thank you, that felt nice.'],
    bog: ['Systems nominal. Pat registered.', 'Logs are clean. You are doing great.', 'Bzzt. That was a good one.'],
    doe: ['Intake is smooth with you around.', 'Forms are friendlier with a pat.', 'Ready when you are.'],
    mii: ['Steady shifts, steady hearts.', 'Rounds feel lighter now.', 'Mii approves this pat.'],
    pip: ['Admin day? We have got this.', 'Numbers look good from here.', 'Pat received, spirits up.']
  };

  // ---------------------------------------------------------------- pure logic
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  /** Tilt in degrees from horizontal velocity (px per second), clamped to +-12. */
  function clampTilt(vx) { vx = Number(vx); return isFinite(vx) ? clamp(vx / 80, -12, 12) : 0; }
  /** Snaps a dropped pet (top-left x,y, square size) to the nearest viewport edge. Returns { edge, x, y }. */
  function nearestEdge(x, y, w, h, size) {
    size = size || SIZE;
    var cx = x + size / 2, cy = y + size / 2;
    var d = { left: cx, right: w - cx, top: cy, bottom: h - cy };
    var edge = 'bottom';
    ['left', 'right', 'top', 'bottom'].forEach(function (k) { if (d[k] < d[edge]) edge = k; });
    var maxX = Math.max(0, w - size), maxY = Math.max(0, h - size);
    var px = clamp(x, 0, maxX), py = clamp(y, 0, maxY);
    if (edge === 'left') px = 0; else if (edge === 'right') px = maxX; else if (edge === 'top') py = 0; else py = maxY;
    return { edge: edge, x: px, y: py };
  }
  /** Next stroll along the bottom: { x, dir (-1|1), dist, ms, pause }. rng() returns [0,1). */
  function nextRoamTarget(rng, x, w, size) {
    rng = rng || Math.random; size = size || SIZE;
    var lo = 8, hi = Math.max(lo, w - size - 8);
    var dir = rng() < 0.5 ? -1 : 1;
    if (x <= lo + 40) dir = 1; else if (x >= hi - 40) dir = -1;
    var dist = 80 + rng() * 220;
    var tx = clamp(x + dir * dist, lo, hi);
    var real = Math.abs(tx - x);
    return { x: tx, dir: tx >= x ? 1 : -1, dist: real, ms: Math.round(real / SPEED * 1000), pause: Math.round(1500 + rng() * 3500) };
  }
  var PAD = 6;               // clear air kept between a pet box and any button, link, input or text block
  var AVOID_SELECTOR = 'button, a, input, select, textarea, h1, h2, h3, h4, p, label, footer, [data-pet-avoid]';
  /** True when two { left, top, right, bottom } rects overlap once a is grown by pad on every side. */
  function rectsOverlap(a, b, pad) {
    pad = pad || 0;
    return a.left - pad < b.right && a.right + pad > b.left && a.top - pad < b.bottom && a.bottom + pad > b.top;
  }
  function boxAt(x, y, size) { return { left: x, top: y, right: x + size, bottom: y + size }; }
  /** Overlap area between the pet box at (x,y) and the rect list (0 means clear). */
  function overlapArea(x, y, size, rects, pad) {
    var b = boxAt(x - pad, y - pad, size + 2 * pad), total = 0;
    (rects || []).forEach(function (r) {
      var w = Math.min(b.right, r.right) - Math.max(b.left, r.left), h = Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top);
      if (w > 0 && h > 0) total += w * h;
    });
    return total;
  }
  /** True when a pet box at (x,y) touches none of the rects. */
  function isClear(x, y, size, rects, pad) { return overlapArea(x, y, size || SIZE, rects, pad == null ? PAD : pad) === 0; }
  /** Safe resting spot. Scans lanes from the bottom margin upward and, in each lane, from the bottom right corner leftward,
   *  starting `index` pet slots in so pets stagger. Returns { x, y, rise, ok }; ok is false when nothing is clear, and then the
   *  spot with the least overlap wins. rise is the distance above the bottom lane (0 for the bottom margin lane). */
  function pickSafeSpot(rects, w, h, size, index, opts) {
    size = size || SIZE; opts = opts || {};
    var pad = opts.pad == null ? PAD : opts.pad, margin = opts.margin == null ? 16 : opts.margin;
    var laneY = opts.laneY == null ? Math.max(0, h - size - 24) : opts.laneY;
    var maxX = Math.max(0, w - size), slot = size + 8, step = 12, rowStep = 24;
    var idx = Math.max(0, Math.floor(Number(index)) || 0);
    var start = clamp(maxX - margin - idx * slot, 0, maxX);
    var best = null;
    for (var rise = 0; laneY - rise >= 0; rise += rowStep) {
      var y = laneY - rise;
      for (var pass = 0; pass < 2; pass++) {
        // pass 0: from the staggered start leftward. pass 1: the stretch to the right of the start.
        for (var x = pass ? start + step : start; pass ? x <= maxX : x >= 0; x += pass ? step : -step) {
          var area = overlapArea(x, y, size, rects, pad);
          if (area === 0) return { x: x, y: y, rise: rise, ok: true };
          if (!best || area < best.area) best = { x: x, y: y, rise: rise, ok: false, area: area };
        }
      }
    }
    best = best || { x: start, y: laneY, rise: 0, ok: false, area: 0 };
    return { x: best.x, y: best.y, rise: best.rise, ok: false };
  }
  /** Like nextRoamTarget, but never ends on, or walks across, a rect. Tries a few times, else stays put (dist 0). */
  function pickRoamTarget(rng, x, y, w, size, rects, tries) {
    rng = rng || Math.random; size = size || SIZE;
    for (var i = 0; i < (tries || 6); i++) {
      var t = nextRoamTarget(rng, x, w, size);
      var lo = Math.min(x, t.x), hi = Math.max(x, t.x);
      var swept = !(rects || []).some(function (r) { return rectsOverlap({ left: lo, top: y, right: hi + size, bottom: y + size }, r, PAD); });
      if (swept) return t;
    }
    return { x: x, dir: 1, dist: 0, ms: 0, pause: Math.round(1500 + rng() * 3500) };
  }
  function patKey(c) { return PAT_PREFIX + c; }
  function posKey(c) { return POS_PREFIX + c; }
  /** Speech bubble copy: label like 'PIP // PAT 3' (mono) and a friendly line (Nunito). */
  function patLine(character, count) {
    var c = CHARACTERS.indexOf(character) >= 0 ? character : 'aida';
    var lines = LINES[c];
    var n = Math.max(1, Math.floor(Number(count)) || 1);
    return { label: NAMES[c].toUpperCase() + ' // PAT ' + n, line: lines[(n - 1) % lines.length] };
  }
  function isSuppressed(session) {
    try { return !!session && session.getItem(NAP_KEY) === '1'; } catch (e) { return false; }
  }
  function charOf(mascotKey) { return String(mascotKey || '').split('_')[0]; }

  // ---------------------------------------------------------------- layer
  function create(env) {
    env = env || {};
    var doc = env.document || null, win = env.window || null;
    var store = env.localStorage || null, session = env.sessionStorage || null;
    var rng = env.rng || Math.random;
    var setT = env.setTimeout || function () { return 0; }, clearT = env.clearTimeout || function () {};
    var matchMedia = env.matchMedia || null, CE = env.CustomEvent || null;
    var pets = {};      // character -> pet record
    var mount = null, roleChar = null;

    function Mascots() { return env.Mascots || null; }
    function reduced() { try { return !!matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
    function desktop() { try { return !!matchMedia && matchMedia('(min-width: 1024px)').matches; } catch (e) { return false; } }
    function vw() { return (win && win.innerWidth) || 1280; }
    function vh() { return (win && win.innerHeight) || 800; }
    function enabled() { try { return !(store && store.getItem(ENABLED_KEY) === '0'); } catch (e) { return true; } }
    function suppressed() { return isSuppressed(session); }
    function fire(name, detail) { try { if (win && CE && win.dispatchEvent) win.dispatchEvent(new CE(name, { detail: detail })); } catch (e) { /* ignore */ } }

    function ensureMount() {
      if (mount || !doc || !doc.body) return mount;
      var existing = doc.getElementById ? doc.getElementById('pet-root') : null;
      if (existing) { mount = existing; return mount; }
      mount = doc.createElement('div');
      mount.id = 'pet-root';
      mount.setAttribute('aria-live', 'off');
      doc.body.appendChild(mount);
      mountTray();
      return mount;
    }

    // ---- tray: a small per-character spawn/dismiss menu. Lives on body next to #pet-root, never inside it.
    var tray = null;
    function mountTray() {
      if (tray || !doc || !doc.body || !doc.createElement) return;
      tray = { root: doc.createElement('div'), btn: doc.createElement('button'), panel: doc.createElement('div'), items: {}, open: false };
      tray.root.id = 'pet-tray';
      tray.btn.type = 'button'; tray.btn.id = 'pet-tray-btn'; tray.btn.className = 'pet-tray__btn';
      tray.btn.setAttribute('aria-haspopup', 'true'); tray.btn.setAttribute('aria-expanded', 'false');
      tray.btn.setAttribute('aria-controls', 'pet-tray-panel'); tray.btn.setAttribute('aria-label', 'Desktop pets menu');
      tray.btn.textContent = 'Pets';
      tray.panel.id = 'pet-tray-panel'; tray.panel.className = 'pet-tray__panel'; tray.panel.setAttribute('role', 'group');
      tray.panel.setAttribute('aria-label', 'Desktop pets'); tray.panel.hidden = true;
      CHARACTERS.forEach(function (c) {
        var b = doc.createElement('button');
        b.type = 'button'; b.className = 'pet-tray__item'; b.setAttribute('data-pet-toggle', c);
        b.setAttribute('aria-pressed', 'false'); b.textContent = NAMES[c];
        b.addEventListener('click', function () { if (pets[c]) despawn(c); else spawn(c, { sandbox: true }); });
        tray.items[c] = b; tray.panel.appendChild(b);
      });
      tray.btn.addEventListener('click', function () { setTrayOpen(!tray.open); });
      tray.root.addEventListener('keydown', function (e) { if (e && e.key === 'Escape' && tray.open) { setTrayOpen(false); try { tray.btn.focus(); } catch (err) { /* ignore */ } } });
      tray.root.appendChild(tray.btn); tray.root.appendChild(tray.panel);
      doc.body.appendChild(tray.root);
      syncTray();
    }
    function setTrayOpen(v) {
      if (!tray) return;
      tray.open = !!v;
      tray.panel.hidden = !tray.open;
      tray.btn.setAttribute('aria-expanded', String(tray.open));
    }
    function syncTray() {
      if (!tray) return;
      CHARACTERS.forEach(function (c) { tray.items[c].setAttribute('aria-pressed', String(!!pets[c])); });
    }

    function place(p, x, y, ms, ease) {
      p.x = x; p.y = y;
      p.el.style.transition = ms ? 'transform ' + ms + 'ms ' + (ease || 'linear') : 'none';
      p.el.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
    }
    function setFace(p, dir) { p.dir = dir; p.flip.style.transform = dir < 0 ? 'scaleX(-1)' : 'none'; }
    function setSprite(p, key) {
      var M = Mascots();
      if (!M || p.spriteKey === key) return;
      p.spriteKey = key;
      while (p.flip.firstChild) p.flip.removeChild(p.flip.firstChild);
      p.flip.appendChild(M.render(key, { decorative: true, size: SIZE, bob: false, tilt: false, animate: !reduced() }));
    }
    function walkKey(p) { return p.character === 'bog' ? 'bog_walk' : p.character + '_idle'; }
    function idleKey(p) { return p.character + '_idle'; }

    function savePos(p) { try { if (store) store.setItem(posKey(p.character), JSON.stringify({ edge: p.edge, x: Math.round(p.x), y: Math.round(p.y) })); } catch (e) { /* ignore */ } }
    function loadPos(c) {
      try { var v = store && store.getItem(posKey(c)); return v ? JSON.parse(v) : null; } catch (e) { return null; }
    }

    // ---- roaming
    function stopTimer(p) { if (p.timer) { clearT(p.timer); p.timer = null; } }
    function bottomY() { return Math.max(0, vh() - SIZE - 24); } // sprite art overhangs its 72px box by about 26px
    function laneY(p) { return Math.max(0, bottomY() - (p.rise || 0)); } // bottom lane, lifted when the lane is blocked
    /** Rects of buttons, links, inputs, headings and text blocks in the viewport, plus other pets. Never throws. */
    function avoidRects(except) {
      var out = [];
      try {
        if (doc && doc.querySelectorAll) {
          var list = doc.querySelectorAll(AVOID_SELECTOR);
          for (var i = 0; i < list.length; i++) {
            var e = list[i];
            if (e.closest && e.closest('#pet-root')) continue;
            var r = e.getBoundingClientRect();
            if (!r || !(r.right - r.left > 0) || !(r.bottom - r.top > 0)) continue;
            if (r.bottom < 0 || r.top > vh() || r.right < 0 || r.left > vw()) continue;
            out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
          }
        }
      } catch (err) { /* ignore */ }
      Object.keys(pets).forEach(function (c) {
        if (pets[c] !== except && !pets[c].dragging) out.push(boxAt(pets[c].x, pets[c].y, SIZE));
      });
      return out;
    }
    function safeSpot(p, index) { return pickSafeSpot(avoidRects(p), vw(), vh(), SIZE, index); }
    function roam(p) {
      stopTimer(p);
      if (p.dead || p.dragging || reduced() || p.edge !== 'bottom') return;
      var ly = laneY(p);
      var t = pickRoamTarget(rng, p.x, ly, vw(), SIZE, avoidRects(p));
      if (t.dist < 8) { p.timer = setT(function () { roam(p); }, t.pause); return; }
      setFace(p, t.dir);
      setSprite(p, walkKey(p));
      place(p, t.x, ly, t.ms, 'linear');
      p.timer = setT(function () {
        if (p.dead) return;
        setSprite(p, idleKey(p));
        p.timer = setT(function () { roam(p); }, t.pause);
      }, t.ms);
    }

    // ---- speech bubble and pats
    function showBubble(p, label, line) {
      if (p.bubbleTimer) clearT(p.bubbleTimer);
      p.bubbleLabel.textContent = label;
      p.bubbleLine.textContent = line;
      p.bubble.setAttribute('data-show', 'true');
      p.bubble.setAttribute('data-below', p.y < 90 ? 'true' : 'false');
      p.bubbleTimer = setT(function () { p.bubble.removeAttribute('data-show'); p.bubbleTimer = null; }, BUBBLE_MS);
    }
    function squash(p) {
      if (reduced() || !p.lean.animate) return;
      try {
        p.lean.animate([{ scale: '1 1' }, { scale: '1.22 0.78', offset: 0.25 }, { scale: '0.9 1.12', offset: 0.55 }, { scale: '1 1' }],
          { duration: 420, easing: 'ease-out' });
      } catch (e) { /* ignore */ }
    }
    function pats(c) { try { return Math.max(0, parseInt(store && store.getItem(patKey(c)), 10) || 0); } catch (e) { return 0; } }
    function pat(p) {
      var c = p.character, n;
      var M = Mascots();
      if (c === 'bog' && M && M.pat) n = M.pat();   // keeps the every-5 bog.resolved rule
      else {
        n = pats(c) + 1;
        try { if (store) store.setItem(patKey(c), String(n)); } catch (e) { /* ignore */ }
      }
      var l = patLine(c, n);
      showBubble(p, l.label, l.line);
      squash(p);
      try { var F = env.Fx || (win && win.OccuFx); if (F && F.plusOne) F.plusOne(p.el, 1); } catch (e) { /* effects are optional */ }
      if (c === 'bog' && M && M.openDrawer) M.openDrawer();
      return n;
    }

    // ---- keep pets inside the viewport (resize, orientation change) and keyboard moves
    function edgePos(p) {
      var maxX = Math.max(0, vw() - SIZE), maxY = Math.max(0, vh() - SIZE);
      var x = clamp(p.x, 0, maxX), y = clamp(p.y, 0, maxY);
      if (p.edge === 'right') x = maxX; else if (p.edge === 'left') x = 0; else if (p.edge === 'top') y = 0;
      else if (p.edge === 'bottom') y = laneY(p);
      return { x: x, y: y };
    }
    function reclamp(p) {
      if (p.dragging) return;
      var t = edgePos(p);
      place(p, t.x, t.y, 0);
      savePos(p);
    }
    // A pet resting at the bottom lane moves aside when scrolling or a new page puts a button or text under it.
    var dodgeTimer = null;
    function dodgeAll() {
      dodgeTimer = null;
      Object.keys(pets).forEach(function (c) {
        var p = pets[c];
        if (p.dragging || p.edge !== 'bottom' || p.dead) return;
        if (isClear(p.x, p.y, SIZE, avoidRects(p))) return;
        var s = safeSpot(p, Object.keys(pets).indexOf(c));
        if (!s.ok) return;
        stopTimer(p);
        p.rise = s.rise;
        place(p, s.x, s.y, 400, 'ease-out');
        setSprite(p, idleKey(p));
        p.timer = setT(function () { roam(p); }, 1200);
      });
    }
    function scheduleDodge() { if (!dodgeTimer && !reduced()) dodgeTimer = setT(dodgeAll, 200); }
    function reclampAll() { Object.keys(pets).forEach(function (c) { reclamp(pets[c]); }); }
    var STEP = 16, BIG_STEP = 48;
    var ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    function moveBy(p, dx, dy) {
      stopTimer(p);
      var nx = clamp(p.x + dx, 0, Math.max(0, vw() - SIZE)), ny = clamp(p.y + dy, 0, Math.max(0, vh() - SIZE));
      place(p, nx, ny, 0);
      p.edge = nearestEdge(nx, ny, vw(), vh(), SIZE).edge;
      p.rise = 0;
      savePos(p);
      return { x: nx, y: ny };
    }

    // ---- drag and drop
    function wire(p) {
      var el = p.el, start = null, last = null;
      el.addEventListener('pointerdown', function (e) {
        if (e.button != null && e.button !== 0) return;
        var r = el.getBoundingClientRect();
        start = { px: e.clientX, py: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, moved: false };
        last = { x: e.clientX, t: now() };
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      });
      el.addEventListener('pointermove', function (e) {
        if (!start) return;
        if (!start.moved) {
          if (Math.abs(e.clientX - start.px) + Math.abs(e.clientY - start.py) < DRAG_PX) return;
          start.moved = true; p.dragging = true;
          stopTimer(p);
          var r = el.getBoundingClientRect();
          place(p, r.left, r.top, 0);
          el.classList.add('pet--lifted', 'pet--dragging');
          if (p.character === 'bog') setSprite(p, 'bog_dangle');
        }
        var nx = clamp(e.clientX - start.ox, 0, Math.max(0, vw() - SIZE)), ny = clamp(e.clientY - start.oy, 0, Math.max(0, vh() - SIZE));
        place(p, nx, ny, 0);
        var t = now(), dt = Math.max(1, t - last.t);
        p.lean.style.transform = 'rotate(' + clampTilt((e.clientX - last.x) / dt * 1000).toFixed(1) + 'deg)';
        last = { x: e.clientX, t: t };
      });
      function release(e) {
        if (!start) return;
        var moved = start.moved; start = null;
        try { el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (!moved) return;
        p.justDragged = true;
        setT(function () { p.justDragged = false; }, 0);
        p.dragging = false;
        el.classList.remove('pet--lifted', 'pet--dragging');
        p.lean.style.transform = '';
        setSprite(p, idleKey(p));
        snap(p);
      }
      el.addEventListener('keydown', function (e) {
        var d = e && ARROWS[e.key];
        if (!d) return;
        if (e.preventDefault) e.preventDefault();
        var k = e.shiftKey ? BIG_STEP : STEP;
        moveBy(p, d[0] * k, d[1] * k);
      });
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('click', function () {
        if (p.justDragged) { p.justDragged = false; return; }
        pat(p);
      });
    }
    function now() { return env.now ? env.now() : Date.now(); }
    function snap(p) {
      var from = { x: p.x, y: p.y };
      var s = nearestEdge(p.x, p.y, vw(), vh(), SIZE);
      p.edge = s.edge;
      if (s.edge === 'bottom') s.y = bottomY();
      p.rise = 0;
      place(p, s.x, s.y, 0);
      savePos(p);
      if (!reduced() && p.el.animate) {
        var inward = { left: [6, 0], right: [-6, 0], top: [0, 6], bottom: [0, -6] }[s.edge];
        var T = function (x, y) { return 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)'; };
        try {
          p.el.animate([{ transform: T(from.x, from.y) }, { transform: T(s.x, s.y), offset: 0.55 },
            { transform: T(s.x + inward[0], s.y + inward[1]), offset: 0.78 }, { transform: T(s.x, s.y) }],
            { duration: 380, easing: 'ease-out' });
        } catch (e) { /* ignore */ }
      }
      if (s.edge === 'bottom') p.timer = setT(function () { roam(p); }, 1200);
    }

    // ---- spawn and despawn
    function build(character) {
      var p = { character: character, el: null, x: 0, y: 0, dir: 1, edge: 'bottom', timer: null, bubbleTimer: null, dragging: false, justDragged: false, spriteKey: null, sandbox: false, role: false };
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'pet pet--' + character + (character === 'bog' ? ' pet--bog-char' : '');
      b.setAttribute('data-pet', character);
      b.setAttribute('aria-label', character === 'bog'
        ? 'Bog, ' + BOG_TIP + '. Pat to open diagnostics.'
        : NAMES[character] + ', your desk buddy. Pat for a hello.');
      p.shadow = doc.createElement('span'); p.shadow.className = 'pet__shadow'; p.shadow.setAttribute('aria-hidden', 'true');
      p.lean = doc.createElement('span'); p.lean.className = 'pet__lean';
      p.body = doc.createElement('span'); p.body.className = 'pet__body';
      p.flip = doc.createElement('span'); p.flip.className = 'pet__flip';
      p.bubble = doc.createElement('span'); p.bubble.className = 'pet__bubble'; p.bubble.setAttribute('role', 'status');
      p.bubbleLabel = doc.createElement('span'); p.bubbleLabel.className = 'pet__label';
      p.bubbleLine = doc.createElement('span'); p.bubbleLine.className = 'pet__line';
      p.bubble.appendChild(p.bubbleLabel); p.bubble.appendChild(p.bubbleLine);
      p.body.appendChild(p.flip); p.lean.appendChild(p.body);
      b.appendChild(p.shadow); b.appendChild(p.lean); b.appendChild(p.bubble);
      p.el = b;
      return p;
    }
    function spawn(character, opts) {
      opts = opts || {};
      character = String(character || '').toLowerCase();
      if (CHARACTERS.indexOf(character) < 0 || !doc) return null;
      var sandbox = !!opts.sandbox;
      if (!sandbox && (!enabled() || suppressed() || !desktop())) return null;
      if (pets[character]) return pets[character].el;
      if (!ensureMount()) return null;
      var p = build(character);
      p.sandbox = sandbox; p.role = !!opts.role;
      if (sandbox) p.el.setAttribute('data-sandbox', 'true');
      pets[character] = p;
      mount.appendChild(p.el);
      wire(p);
      syncTray();
      setSprite(p, idleKey(p));
      var saved = loadPos(character);
      var index = Object.keys(pets).length - 1;
      var savedBottom = !saved || !saved.edge || saved.edge === 'bottom';
      // Default rest: a clear spot in the bottom margin lane, staggered from the bottom right corner by spawn index.
      // A saved bottom x is kept when it is clear; otherwise (or with no save) the safe spot is used.
      var spot = safeSpot(p, index);
      if (savedBottom && saved && isClear(clamp(saved.x, 0, Math.max(0, vw() - SIZE)), bottomY(), SIZE, avoidRects(p))) {
        spot = { x: clamp(saved.x, 0, Math.max(0, vw() - SIZE)), y: bottomY(), rise: 0, ok: true };
      }
      p.rise = spot.rise;
      var y = spot.y;
      if (reduced()) {
        // Static: no roaming, no entry walk. Rest at the saved spot or the safe spot.
        var sx = savedBottom ? spot.x : clamp(saved.x, 0, Math.max(0, vw() - SIZE));
        p.edge = saved && saved.edge ? saved.edge : 'bottom';
        place(p, sx, savedBottom ? y : clamp(saved.y, 0, Math.max(0, vh() - SIZE)), 0);
      } else if (saved && saved.edge && saved.edge !== 'bottom') {
        p.edge = saved.edge;
        place(p, clamp(saved.x, 0, Math.max(0, vw() - SIZE)), clamp(saved.y, 0, Math.max(0, vh() - SIZE)), 0);
      } else {
        var sx2 = spot.x;
        place(p, sx2, vh() + SIZE, 0);                     // off-screen below the bottom edge
        if (p.el.getBoundingClientRect) p.el.getBoundingClientRect(); // commit the start position before the entry walk
        setSprite(p, walkKey(p));
        place(p, sx2, y, 1800, 'cubic-bezier(.22,.8,.3,1)');
        p.timer = setT(function () { setSprite(p, idleKey(p)); p.timer = setT(function () { roam(p); }, 1200); }, 1800);
      }
      return p.el;
    }
    function despawn(character) {
      var p = pets[character];
      if (!p) return false;
      p.dead = true;
      stopTimer(p);
      if (p.bubbleTimer) clearT(p.bubbleTimer);
      if (p.el.remove) p.el.remove();
      delete pets[character];
      syncTray();
      if (roleChar === character) roleChar = null;
      return true;
    }
    function despawnAll(keepSandbox, onlySandbox) {
      Object.keys(pets).forEach(function (c) {
        if (keepSandbox && pets[c].sandbox) return;
        if (onlySandbox && !pets[c].sandbox) return;
        despawn(c);
      });
    }
    function setEnabled(v) {
      v = !!v;
      try { if (store) store.setItem(ENABLED_KEY, v ? '1' : '0'); } catch (e) { /* ignore */ }
      if (!v) despawnAll(false);
      else if (currentRole) setRole(currentRole);
      fire('occuaid:pets', { enabled: v });
      return v;
    }

    // ---- role mascot
    var currentRole = null;
    function setRole(role) {
      currentRole = role || null;
      var M = Mascots();
      var key = currentRole && M && M.roleMascot ? M.roleMascot(currentRole) : null;
      var want = key ? charOf(key) : null;
      if (roleChar && roleChar !== want) despawn(roleChar);
      if (!want) { roleChar = null; return null; }
      if (pets[want]) { roleChar = want; return want; }
      if (spawn(want, { role: true })) { roleChar = want; return want; }
      return null;
    }
    function onRoute(detail) {
      // Nap or toggle off: every non-sandbox pet leaves. Otherwise keep the role mascot in step with the signed-in role.
      if (!enabled() || suppressed()) despawnAll(true);
      setRole(detail && detail.role);
    }
    // The tray is hidden under 1024px, so a tray-spawned pet could no longer be dismissed there: send sandbox pets home.
    function onResize() {
      if (!desktop()) despawnAll(false, true);
      reclampAll();
      scheduleDodge();
    }
    if (win && win.addEventListener) {
      win.addEventListener('routechange', function (e) { onRoute(e && e.detail); scheduleDodge(); });
      win.addEventListener('resize', onResize);
      win.addEventListener('scroll', scheduleDodge, true);
      win.addEventListener('orientationchange', onResize);
    }

    return {
      create: create,
      mount: ensureMount,
      CHARACTERS: CHARACTERS,
      ENABLED_KEY: ENABLED_KEY,
      enabled: enabled,
      setEnabled: setEnabled,
      suppressed: suppressed,
      spawn: spawn,
      despawn: despawn,
      list: function () { return Object.keys(pets); },
      reclampAll: reclampAll,
      moveBy: function (c, dx, dy) { return pets[c] ? moveBy(pets[c], dx, dy) : null; },
      toggleTray: setTrayOpen,
      setRole: setRole,
      pats: pats,
      isReduced: reduced,
      nearestEdge: nearestEdge,
      clampTilt: clampTilt,
      nextRoamTarget: nextRoamTarget,
      rectsOverlap: rectsOverlap,
      isClear: isClear,
      pickSafeSpot: pickSafeSpot,
      pickRoamTarget: pickRoamTarget,
      patLine: patLine,
      patKey: patKey,
      posKey: posKey,
      isSuppressed: isSuppressed
    };
  }

  var env = { rng: Math.random };
  try { env.document = root && root.document; } catch (e) { /* ignore */ }
  try { env.window = root && root.addEventListener ? root : null; } catch (e) { /* ignore */ }
  try { env.localStorage = root && root.localStorage; } catch (e) { /* ignore */ }
  try { env.sessionStorage = root && root.sessionStorage; } catch (e) { /* ignore */ }
  try { env.matchMedia = root && root.matchMedia ? root.matchMedia.bind(root) : null; } catch (e) { /* ignore */ }
  try { env.CustomEvent = root && root.CustomEvent; } catch (e) { /* ignore */ }
  try {
    env.setTimeout = root.setTimeout.bind(root); env.clearTimeout = root.clearTimeout.bind(root);
  } catch (e) { /* ignore */ }
  try { env.Mascots = root && root.Mascots; } catch (e) { /* ignore */ }
  try { env.Fx = root && root.OccuFx; } catch (e) { /* ignore */ }
  var inst = create(env);
  inst.create = create;
  // Mount the layer once, at load, outside #app.
  try { if (env.document && env.document.body) inst.mount(); else if (env.document && env.document.addEventListener) env.document.addEventListener('DOMContentLoaded', function () { inst.mount(); }); } catch (e) { /* ignore */ }
  return inst;
});
