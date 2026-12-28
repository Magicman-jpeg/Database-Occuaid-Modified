/* Occuaid motion effects (V8). Plain script: window.OccuFx.
 * Completion burst (one canvas, <=35 particles, ~1.5s), checkmark + role mascot bounce + toast, KPI number ticker,
 * error shake, peek hydration, page enter stagger. GPU-friendly only (canvas, transform, opacity).
 * Every effect is skipped under prefers-reduced-motion; state changes (numbers, text) still land instantly.
 * Pure helpers are exported through the CommonJS guard for tests/fx.test.mjs. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined' && window.document) {
    var inst = api.create({ window: window, document: window.document });
    for (var k in api) if (Object.prototype.hasOwnProperty.call(api, k) && !(k in inst)) inst[k] = api[k];
    window.OccuFx = inst;
  }
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var MAX_PARTICLES = 35;
  var BURST_MS = 1500;
  var TICK_MS = 400;
  var STAGGER_BUDGET_MS = 250;
  var MAX_STAGGER_ROWS = 12;

  var LINES = { admit: 'Admitted', placed: 'Placed', ready: 'Room ready', maintenance: 'Room paused', sanitized: 'Sanitized', discharged: 'Discharged' };
  var ROLE_CHAR = { admitting_staff: 'doe', supervisor_nurse: 'mii', hospital_admin: 'pip' };
  var KIND_CHAR = { admit: 'doe', placed: 'mii', ready: 'pip', maintenance: 'pip', sanitized: 'pip', discharged: 'mii' };
  var FAULT_LINE = "Something broke\u2014no worries, we're fixing it.";

  /* ---- pure helpers ---- */

  /** Particle list for a burst. Count is clamped to 0..35. rand is injectable (returns 0..1). Colors cycle through the given palette. */
  function makeParticles(count, rand, colors) {
    var n = Math.max(0, Math.min(MAX_PARTICLES, Math.floor(Number(count) || 0)));
    var r = typeof rand === 'function' ? rand : Math.random;
    var pal = colors && colors.length ? colors : ['#0a0a0a'];
    var out = [];
    for (var i = 0; i < n; i++) {
      var angle = (Math.PI * 2 * i) / Math.max(n, 1) + (r() - 0.5) * 0.5;
      var speed = 140 + r() * 260;
      out.push({
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 120,
        size: 3 + r() * 4,
        rot: r() * Math.PI * 2,
        spin: (r() - 0.5) * 10,
        color: pal[i % pal.length],
        round: r() < 0.4,
      });
    }
    return out;
  }

  /** Position and opacity of a particle t ms into the burst (simple gravity, linear fade over the last 40%). */
  function particleAt(p, x, y, t) {
    var s = Math.max(0, Math.min(t, BURST_MS)) / 1000;
    var life = Math.max(0, Math.min(t, BURST_MS)) / BURST_MS;
    var drag = Math.exp(-2.2 * s);
    return {
      x: x + p.vx * (1 - drag) / 2.2,
      y: y + p.vy * (1 - drag) / 2.2 + 520 * s * s / 2,
      rot: p.rot + p.spin * s,
      alpha: life < 0.6 ? 1 : Math.max(0, 1 - (life - 0.6) / 0.4),
    };
  }

  /** Ticker value at elapsed ms: integer interpolation with ease-out; always exactly `to` at or after the duration. */
  function tickValue(from, to, elapsed, duration) {
    var a = Number(from), b = Number(to), d = duration == null ? TICK_MS : duration;
    if (!isFinite(a) || !isFinite(b)) return to;
    if (elapsed >= d || d <= 0) return b;
    if (elapsed <= 0) return a;
    var k = elapsed / d;
    var e = 1 - Math.pow(1 - k, 3);
    return Math.round(a + (b - a) * e);
  }

  /** Delays (ms) for n staggered items so the last one never starts later than the budget. */
  function staggerDelays(n, budget) {
    var b = budget == null ? STAGGER_BUDGET_MS : budget;
    var count = Math.max(0, Math.floor(Number(n) || 0));
    var out = [];
    if (!count) return out;
    var step = count > 1 ? Math.min(40, b / (count - 1)) : 0;
    for (var i = 0; i < count; i++) out.push(Math.round(i * step));
    return out;
  }

  var PLUS_MS = 900;
  /** Streak/XP-style tick copy: '+1', '+5'. Anything that is not a positive whole number falls back to '+1'. */
  function plusLabel(n) { n = Math.floor(Number(n)); return '+' + (isFinite(n) && n > 0 ? Math.min(n, 999) : 1); }

  function lineFor(kind) { return LINES[kind] || null; }
  function characterFor(kind, role) { return ROLE_CHAR[role] || KIND_CHAR[kind] || 'bog'; }

  /* ---- DOM layer ---- */

  function create(env) {
    env = env || {};
    var win = env.window;
    var doc = env.document;
    var burstTimer = null;
    var canvasEl = null;
    var raf = env.raf || (win && win.requestAnimationFrame && win.requestAnimationFrame.bind(win));
    var caf = env.caf || (win && win.cancelAnimationFrame && win.cancelAnimationFrame.bind(win));
    var now = env.now || function () { return (win && win.performance ? win.performance.now() : Date.now()); };

    function reduced() {
      try { return !!(win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
    }

    function cssVar(name, fallback) {
      try {
        var v = win.getComputedStyle(doc.documentElement).getPropertyValue(name);
        v = v && v.trim();
        return v || fallback;
      } catch (e) { return fallback; }
    }

    function destroyBurst() {
      if (burstTimer) { clearTimeout(burstTimer); burstTimer = null; }
      if (canvasEl) {
        if (canvasEl.__fxRaf && caf) caf(canvasEl.__fxRaf);
        if (canvasEl.parentNode) canvasEl.parentNode.removeChild(canvasEl);
        canvasEl = null;
      }
    }

    /** One canvas at a time. Returns the canvas, or null when motion is reduced or canvas is unavailable. */
    function burst(x, y) {
      if (!doc || !win || reduced() || !raf) return null;
      destroyBurst();
      var w = win.innerWidth || 800, h = win.innerHeight || 600;
      if (x == null) x = w / 2;
      if (y == null) y = h / 2;
      var c = doc.createElement('canvas');
      c.setAttribute('data-fx', 'burst');
      c.setAttribute('aria-hidden', 'true');
      var dpr = Math.min(2, win.devicePixelRatio || 1);
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:35';
      var ctx = c.getContext && c.getContext('2d');
      (doc.body || doc.documentElement).appendChild(c);
      canvasEl = c;
      burstTimer = setTimeout(destroyBurst, BURST_MS + 50);
      if (!ctx) return c;
      var accent = cssVar('--accent', '#2563eb');
      var ink = cssVar('--ink', '#0a0a0a');
      var gray = cssVar('--gray-5', '#a3a3a3');
      var parts = makeParticles(MAX_PARTICLES, null, [accent, ink, gray, accent, gray]);
      c.__particles = parts.length;
      var start = now();
      ctx.scale(dpr, dpr);
      (function frame() {
        var t = now() - start;
        if (!canvasEl || canvasEl !== c) return;
        if (t >= BURST_MS) { destroyBurst(); return; }
        ctx.clearRect(0, 0, w, h);
        for (var i = 0; i < parts.length; i++) {
          var p = parts[i], s = particleAt(p, x, y, t);
          ctx.globalAlpha = s.alpha;
          ctx.fillStyle = p.color;
          ctx.save();
          ctx.translate(s.x, s.y);
          ctx.rotate(s.rot);
          if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2); ctx.fill(); }
          else ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
          ctx.restore();
        }
        c.__fxRaf = raf(frame);
      }());
      return c;
    }

    function centreOf(el) {
      if (el && el.getBoundingClientRect) {
        var r = el.getBoundingClientRect();
        if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      return { x: (win.innerWidth || 800) / 2, y: (win.innerHeight || 600) / 2 };
    }

    function fxToast(text, kind) {
      var old = doc.querySelector('.fx-toast');
      if (old && old.remove) old.remove();
      var el = doc.createElement('div');
      el.className = 'fx-toast' + (kind === 'maintenance' ? ' fx-toast--warn' : '');
      el.setAttribute('data-fx', 'toast');
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<svg class="fx-check" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path class="fx-check__path" pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg><span class="fx-toast__text">' + String(text).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }) + '</span>';
      (doc.body || doc.documentElement).appendChild(el);
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2600);
      return el;
    }

    function bounceMascot(character) {
      var target = doc.querySelector('.pet--' + character + ' .pet__body') || doc.querySelector('.pet--' + character) || doc.querySelector('.role-mascot');
      if (!target || !target.animate || reduced()) return false;
      target.animate(
        [{ transform: 'translateY(0) scale(1,1)' }, { transform: 'translateY(-14px) scale(.96,1.06)', offset: 0.4 }, { transform: 'translateY(0) scale(1.06,.94)', offset: 0.7 }, { transform: 'translateY(0) scale(1,1)' }],
        { duration: 520, easing: 'cubic-bezier(.3,.7,.4,1)' }
      );
      return true;
    }

    /** kind: admit | placed | ready | maintenance | sanitized | discharged. opts: { el, role }. */
    function complete(kind, opts) {
      opts = opts || {};
      var line = lineFor(kind);
      if (!line || !doc) return false;
      var role = opts.role || null;
      var rm = reduced();
      if (!rm) {
        var at = centreOf(opts.el);
        burst(at.x, at.y);
        bounceMascot(characterFor(kind, role));
      }
      var t = fxToast(line, kind);
      if (rm) t.classList.add('fx-toast--static');
      return true;
    }

    /** Small '+1' tick that floats up from el (a counter, a pat). Skipped under reduced motion. Returns the node or null. */
    function plusOne(el, n) {
      if (!doc || !win || reduced()) return null;
      var at = centreOf(el);
      var tick = doc.createElement('span');
      tick.className = 'fx-plus';
      tick.setAttribute('data-fx', 'plus');
      tick.setAttribute('aria-hidden', 'true');
      tick.textContent = plusLabel(n);
      tick.style.cssText = 'left:' + Math.round(at.x) + 'px;top:' + Math.round(at.y) + 'px';
      (doc.body || doc.documentElement).appendChild(tick);
      setTimeout(function () { if (tick.parentNode) tick.parentNode.removeChild(tick); }, PLUS_MS + 60);
      return tick;
    }

    function shake(el) {
      if (!el) return false;
      el.classList.add('fx-fault-line');
      if (reduced() || !el.animate) return false;
      el.animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(0)' }],
        { duration: 420, easing: 'ease-out' }
      );
      return true;
    }

    /** Animate only the numeric text node of el. Ends on exactly `to`. Keeps any trailing whitespace of the node (before a unit span). */
    function ticker(el, from, to) {
      if (!el) return;
      var node = el.firstChild;
      while (node && node.nodeType !== 3) node = node.nextSibling;
      if (!node) return;
      var tail = (/\s*$/.exec(node.nodeValue) || [''])[0];
      var final = String(to) + tail;
      if (reduced() || !raf || Number(from) === Number(to) || !isFinite(Number(from)) || !isFinite(Number(to))) { node.nodeValue = final; return; }
      var start = now();
      (function frame() {
        var t = now() - start;
        if (t >= TICK_MS) { node.nodeValue = final; return; }
        node.nodeValue = String(tickValue(from, to, t, TICK_MS)) + tail;
        raf(frame);
      }());
      node.nodeValue = String(from) + tail;
    }

    /** Add the hover-peek host, mascot slot and border beam to the first tile of a metric grid. */
    function decorate(scope) {
      if (!scope || !scope.querySelectorAll) return;
      var cards = scope.querySelectorAll('.metric-card');
      for (var i = 0; i < cards.length; i++) {
        var c = cards[i];
        if (c.closest && c.closest('table')) continue;
        c.classList.add('peek-host');
        if (!c.querySelector('.peek-slot')) {
          var slot = doc.createElement('span');
          slot.className = 'peek-slot';
          slot.setAttribute('data-peek-mascot', 'bog_peek');
          c.appendChild(slot);
        }
        if (i === 0 && !c.querySelector('.fx-beam')) {
          var beam = doc.createElement('span');
          beam.className = 'fx-beam';
          beam.setAttribute('aria-hidden', 'true');
          c.appendChild(beam);
        }
      }
    }

    function enter(main) {
      if (!main || reduced()) return;
      main.classList.add('fx-enter');
      setTimeout(function () { main.classList.remove('fx-enter'); }, 900);
    }

    function hydratePeek(host) {
      if (!host || !host.querySelector) return null;
      var slot = host.querySelector('.peek-slot');
      if (!slot || slot.__fxPeek) return slot && slot.__fxPeek || null;
      var key = slot.getAttribute('data-peek-mascot');
      var M = win.Mascots;
      if (!key || !M || !M.render) return null;
      var wrap = doc.createElement('span');
      wrap.className = 'peek-mascot';
      wrap.setAttribute('aria-hidden', 'true');
      try { wrap.appendChild(M.render(key, { decorative: true, size: 56, bob: false, tilt: false })); } catch (e) { return null; }
      slot.appendChild(wrap);
      slot.__fxPeek = wrap;
      return wrap;
    }

    function peekHostOf(t) {
      var h = t && t.closest ? t.closest('.peek-host') : null;
      if (!h || (h.closest && h.closest('table'))) return null;
      return h;
    }

    function wirePeek() {
      var canHover = function () { try { return win.matchMedia('(hover: hover)').matches; } catch (e) { return false; } };
      var on = function (e) { if (reduced() || !canHover()) return; var h = peekHostOf(e.target); if (!h) return; hydratePeek(h); h.classList.add('is-peeking'); };
      var off = function (e) { var h = peekHostOf(e.target); if (!h) return; if (e.relatedTarget && h.contains && h.contains(e.relatedTarget)) return; h.classList.remove('is-peeking'); };
      doc.addEventListener('pointerover', on);
      doc.addEventListener('pointerout', off);
      doc.addEventListener('focusin', on);
      doc.addEventListener('focusout', off);
    }

    var api = {
      burst: burst, complete: complete, plusOne: plusOne, shake: shake, ticker: ticker, reduced: reduced,
      decorate: decorate, enter: enter, hydratePeek: hydratePeek, destroyBurst: destroyBurst,
      active: function () { return canvasEl; },
    };
    if (doc && doc.addEventListener && !env.noWire) wirePeek();
    return api;
  }

  return {
    create: create,
    makeParticles: makeParticles,
    particleAt: particleAt,
    tickValue: tickValue,
    staggerDelays: staggerDelays,
    lineFor: lineFor,
    plusLabel: plusLabel,
    PLUS_MS: PLUS_MS,
    characterFor: characterFor,
    MAX_PARTICLES: MAX_PARTICLES,
    BURST_MS: BURST_MS,
    TICK_MS: TICK_MS,
    STAGGER_BUDGET_MS: STAGGER_BUDGET_MS,
    MAX_STAGGER_ROWS: MAX_STAGGER_ROWS,
    FAULT_LINE: FAULT_LINE,
  };
}));
