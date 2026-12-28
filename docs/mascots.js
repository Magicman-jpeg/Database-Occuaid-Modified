/* Occuaid mascots: registry loader, <img> renderer with inline SVG placeholders, the Bog desktop pet,
 * the occuaid:event bus and the fault boundary logic. Plain script: window.Mascots.
 * Node/CommonJS: module.exports = Mascots, with Mascots.create(env) for tests.
 * Never throws. Artwork is the owner's art cut by tools/build_mascot_art.mjs (WebP); if it fails to load the in-house SVG
 * (tools/build_mascots.mjs) is shown, then an inline SVG placeholder.
 * Registry paths are relative (assets/mascots/...) so the site works at a domain root and under a sub-path. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.Mascots = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var SEQUENCE = [0, 1, 2, 1];          // 3-frame ping-pong
  var FRAME_MS = 125;                   // 8 FPS
  var SPAWN_CHANCE = 0.2;
  var PATCHED_MS = 3000;
  var PAT_KEY = 'occuaid_bog_pats';
  var NAP_KEY = 'occuaid_bog_nap';
  var TOOLTIP = 'BOG-01 // SYSTEMS NOMINAL';
  // Cache bust for the art and the registry. Keep equal to "version" in mascotRegistry.json (the art builder writes it).
  var MASCOT_ART_VERSION = 4;
  var REGISTRY_URL = 'assets/mascots/mascotRegistry.json?v=' + MASCOT_ART_VERSION;
  var INITIALS = { aida: 'AI', bog: 'BG', doe: 'DO', mii: 'MI', pip: 'PP' };
  var ROLE_MASCOT = { admitting_staff: 'doe_idle', supervisor_nurse: 'mii_idle', hospital_admin: 'pip_idle' };
  var ROLE_NAME = { doe_idle: 'Doe', mii_idle: 'Mii', pip_idle: 'Pip' };

  var COPY = {
    offline: { mascot: 'bog_crash', title: 'We lost the connection', body: 'This device seems to be offline. Nothing was lost. Check the connection, then try again.' },
    server: { mascot: 'bog_crash', title: 'The server needs a moment', body: 'Something went wrong on our side. Nothing was lost. Try again in a moment.' },
    notfound: { mascot: 'bog_404', title: 'We could not find that page', body: 'It may have moved. Try again, or pick a page from the menu.' },
    script: { mascot: 'bog_error', title: 'Something did not load right', body: 'This page hit a snag. Nothing was lost. Try again, or pick a page from the menu.' },
    retry: 'Try again'
  };

  /** Maps an input to a fault. { online:false } or status 0 is offline, 5xx is a server fault, 404 is not found. */
  function classify(input) {
    input = input || {};
    var status = Number(input.status);
    if (input.online === false || status === 0) return { kind: 'offline', event: 'bog.crash' };
    if (status >= 500) return { kind: 'server', event: 'bog.crash' };
    if (status === 404) return { kind: 'notfound', event: 'bog.error' };
    if (input.script) return { kind: 'script', event: 'bog.crash' };
    return null;
  }

  function placeholderSvg(key, character) {
    var ch = character || String(key || '').split('_')[0];
    var ini = INITIALS[ch] || String(ch || '?').slice(0, 2).toUpperCase();
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">' +
      '<circle cx="48" cy="48" r="44" fill="#2563EB"/><circle cx="48" cy="48" r="44" fill="none" stroke="#FFFFFF" stroke-opacity=".6" stroke-width="3" stroke-dasharray="2 7" stroke-linecap="round"/>' +
      '<text x="48" y="58" text-anchor="middle" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="30" font-weight="600" fill="#FFFFFF">' + ini + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function create(env) {
    env = env || {};
    var doc = env.document || null;
    var win = env.window || null;
    var store = env.localStorage || null;
    var session = env.sessionStorage || null;
    var rng = env.rng || Math.random;
    var setT = env.setTimeout || function () { return 0; };
    var clearT = env.clearTimeout || function () {};
    var setI = env.setInterval || function () { return 0; };
    var clearI = env.clearInterval || function () {};
    var matchMedia = env.matchMedia || null;
    var CE = env.CustomEvent || null;
    var now = env.now || function () { return Date.now(); };

    var registry = null;
    var aliasMap = {};
    var registryVersion = null;
    var loading = null;
    var listeners = [];
    var metrics = { latencyMs: null, refreshedAt: null, source: null };

    // ---------------------------------------------------------------- event bus
    function emit(name) {
      var evt = { name: name };
      listeners.slice().forEach(function (fn) { try { fn(evt); } catch (e) { /* ignore */ } });
      try { if (win && CE) win.dispatchEvent(new CE('occuaid:event', { detail: evt })); } catch (e) { /* ignore */ }
      return evt;
    }
    function on(fn) {
      listeners.push(fn);
      return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
    }

    // ---------------------------------------------------------------- motion preference
    var reducedQuery = null;
    try { reducedQuery = matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null; } catch (e) { reducedQuery = null; }
    function reduced() { return !!(reducedQuery && reducedQuery.matches); }
    var animated = [];
    // ---------------------------------------------------------------- theme (dark mode shows the baked sticker art)
    // Dark = html[data-theme=dark], or no data-theme (System) with prefers-color-scheme: dark.
    var schemeQuery = null;
    try { schemeQuery = matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null; } catch (e) { schemeQuery = null; }
    function isDark() {
      try {
        var de = doc && doc.documentElement;
        if (!de || !de.getAttribute) return false;
        var t = de.getAttribute('data-theme');
        if (t === 'dark') return true;
        if (t === 'light') return false;
        return !!(schemeQuery && schemeQuery.matches);
      } catch (e) { return false; }
    }
    function onThemeChange() {
      // Forget mascots whose image left the page so a toggle does not re-point (and fetch art for) detached nodes.
      animated = animated.filter(function (a) { return !a.img || a.img.isConnected !== false; });
      animated.slice().forEach(function (a) { if (a.theme) a.theme(); }); }
    if (schemeQuery) {
      try {
        if (schemeQuery.addEventListener) schemeQuery.addEventListener('change', onThemeChange);
        else if (schemeQuery.addListener) schemeQuery.addListener(onThemeChange);
      } catch (e) { /* ignore */ }
    }
    try {
      var MOT = env.MutationObserver;
      if (MOT && doc && doc.documentElement) new MOT(onThemeChange).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    } catch (e) { /* ignore */ }
    function onMotionChange() {
      animated.slice().forEach(function (a) { a.sync(); });
    }
    if (reducedQuery) {
      try {
        if (reducedQuery.addEventListener) reducedQuery.addEventListener('change', onMotionChange);
        else if (reducedQuery.addListener) reducedQuery.addListener(onMotionChange);
      } catch (e) { /* ignore */ }
    }

    // ---------------------------------------------------------------- registry
    function resolve(src) {
      // Relative to the document so a sub-path deploy such as /Database-Occuaid-Modified/ works. Old absolute paths are made relative.
      var p = String(src || '').replace(/^\/+/, '');
      // Files in art/ keep unversioned names on disk; the registry version in the query busts stale browser copies.
      if (registryVersion && /^assets\/mascots\/art\//.test(p) && p.indexOf('?') < 0) p += '?v=' + registryVersion;
      return p;
    }
    function setRegistry(data) {
      registry = (data && data.mascots) || {};
      aliasMap = (data && data.aliases) || {};
      registryVersion = data && /^[0-9a-z]+$/i.test(String(data.version || '')) ? String(data.version) : null;
      return registry;
    }
    function load() {
      if (registry) return Promise.resolve(registry);
      if (loading) return loading;
      var f = env.fetch;
      if (!f) { setRegistry(null); return Promise.resolve(registry); }
      loading = Promise.resolve().then(function () { return f(REGISTRY_URL); })
        .then(function (res) { return res && res.ok ? res.json() : null; })
        .catch(function () { return null; })
        .then(setRegistry);
      return loading;
    }
    // Alias keys ('doe_form_check' -> 'doe_confused') point at a real registry key. A real key always wins; an alias of an alias is not followed.
    function canonical(key) {
      if (registry && registry[key]) return key;
      var a = aliasMap[key];
      return a && registry && registry[a] ? a : key;
    }
    function entry(key) { var k = canonical(key); return registry && registry[k] ? registry[k] : null; }
    function aliases() { var o = {}; Object.keys(aliasMap).forEach(function (k) { o[k] = aliasMap[k]; }); return o; }
    function keys() { return registry ? Object.keys(registry) : []; }
    function character(key) { var e = entry(key); return e ? e.character || String(canonical(key)).split('_')[0] : null; }
    // Turnaround views that really exist for a character, in order FRONT / 3/4 / SIDE / BACK: [{view, key}].
    function turnaround(ch) {
      var out = [];
      ['front', 'three_quarter', 'side', 'back'].forEach(function (v) {
        var k = ch + '_turn_' + v;
        if (registry && registry[k]) out.push({ view: v, key: k });
      });
      return out;
    }

    // ---------------------------------------------------------------- renderer
    /** Returns an <img>. Shows the registry file (optionally its png fallback), then an inline SVG placeholder.
     * A missing file is never a fault: it only swaps in the placeholder. Animates frames as a ping-pong. */
    function render(key, opts) {
      opts = opts || {};
      var img = doc.createElement('img');
      var character = String(key).split('_')[0];
      var placeholder = placeholderSvg(key, character);
      var decorative = opts.decorative !== false && !opts.alt;
      img.className = 'mascot' + (opts.bob === false ? '' : ' mascot--bob') + (opts.tilt === false ? '' : ' mascot--tilt') + (opts.className ? ' ' + opts.className : '');
      img.setAttribute('alt', decorative ? '' : (opts.alt || ''));
      if (decorative) img.setAttribute('aria-hidden', 'true');
      if (opts.size) img.setAttribute('width', String(opts.size)), img.setAttribute('height', String(opts.size));
      img.setAttribute('decoding', 'async');
      img.src = placeholder;

      // Load chain per frame: the artwork (src/frames), then the same path as .png when the entry has a png key, then
      // the in-house SVG (fallback/fallbackFrames), then the inline placeholder.
      var a = { img: img, frames: [], stickers: [], useSticker: false, stickerFailed: false, svg: [], fallback: false, idx: 0, stage: 0, timer: null, dead: false };
      function url(i) {
        var list = a.stage === 2 ? a.svg : (a.stage === 0 && a.useSticker ? a.stickers : a.frames);
        var s = list[i] || list[0];
        return resolve(a.stage === 1 ? s.replace(/\.[a-z0-9]+$/i, '.png') : s);
      }
      function show(i) { a.idx = i; img.src = url(i); }
      function stop() { if (a.timer !== null) { clearI(a.timer); a.timer = null; } }
      var seqPos = 0;
      // Dark mode: the registry's sticker art (white die-cut edge + dark ring). A sticker that fails to load falls back to the
      // plain sprite with the CSS-only outline (.mascot--nosticker in style.css).
      a.theme = function () {
        if (a.dead || a.stage !== 0) return;
        var want = a.stickers.length === a.frames.length && a.frames.length > 0 && !a.stickerFailed && isDark();
        if (want === a.useSticker) return;
        a.useSticker = want;
        if (a.frames.length) show(a.idx);
      };
      a.sync = function () {
        stop();
        if (a.dead || !a.frames.length) return;
        if (reduced() || a.frames.length < 2 || opts.animate === false) { seqPos = 0; show(0); return; }
        a.timer = setI(function () {
          if (img.isConnected === false) { stop(); return; }
          seqPos = (seqPos + 1) % SEQUENCE.length;
          show(SEQUENCE[seqPos]);
        }, FRAME_MS);
      };
      img.onerror = function () {
        if (a.dead) return;
        if (a.stage === 0 && a.useSticker) {
          a.useSticker = false; a.stickerFailed = true;
          img.className += ' mascot--nosticker';
          show(a.idx); return;
        }
        if (a.stage === 0 && a.fallback) { a.stage = 1; show(a.idx); return; }
        if (a.stage < 2 && a.svg.length) { a.stage = 2; show(a.idx); return; }
        a.dead = true; stop();
        img.src = placeholder;
        img.setAttribute('data-placeholder', 'true');
      };
      animated.push(a);
      load().then(function () {
        var e = entry(key);
        if (!e) { a.dead = true; img.setAttribute('data-placeholder', 'true'); return; }
        a.frames = e.frames && e.frames.length ? e.frames.slice() : [e.src];
        a.stickers = e.stickerFrames && e.stickerFrames.length ? e.stickerFrames.slice() : e.sticker ? [e.sticker] : [];
        a.useSticker = a.stickers.length === a.frames.length && isDark();
        a.fallback = !!e.png;
        a.svg = e.fallbackFrames && e.fallbackFrames.length ? e.fallbackFrames.slice() : e.fallback ? [e.fallback] : [];
        show(0);
        a.sync();
      });
      img.__mascot = a;
      return img;
    }

    /** Replaces every <el data-mascot="key"> under root with a rendered mascot. */
    function hydrate(rootEl) {
      if (!rootEl || !rootEl.querySelectorAll) return;
      var nodes = rootEl.querySelectorAll('[data-mascot]');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var alt = n.getAttribute('data-alt');
        var size = n.getAttribute('data-size');
        var img = render(n.getAttribute('data-mascot'), { alt: alt || '', decorative: !alt, size: size ? Number(size) : 0 });
        n.appendChild(img);
        n.removeAttribute('data-mascot');
      }
    }

    // ---------------------------------------------------------------- metrics
    function noteRoundTrip(ms) { if (typeof ms === 'number' && isFinite(ms)) metrics.latencyMs = Math.round(ms); }
    function noteRefresh(t) { metrics.refreshedAt = t === undefined ? now() : t; }
    /** 'local' (data kept in this browser, no server round trip) or 'server'. The drawer shows it. */
    function setSource(s) { metrics.source = s === 'local' || s === 'server' ? s : null; }

    // ---------------------------------------------------------------- fault boundary
    var fault = (function () {
      var current = null;
      var patched = false;
      var timer = null;
      var endListeners = [];
      function report(input) {
        var info = classify(input);
        if (!info) return null;
        if (patched) { patched = false; if (timer !== null) { clearT(timer); timer = null; } }
        if (!current || current.kind !== info.kind) emit(info.event);
        current = info;
        return info;
      }
      function recover() {
        if (!current) return false;
        current = null;
        patched = true;
        emit('bog.patched');
        if (timer !== null) clearT(timer);
        timer = setT(function () {
          patched = false; timer = null;
          endListeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
        }, PATCHED_MS);
        return true;
      }
      return {
        report: report,
        recover: recover,
        current: function () { return current; },
        isPatched: function () { return patched; },
        onPatchedEnd: function (fn) { endListeners.push(fn); },
        PATCHED_MS: PATCHED_MS
      };
    })();

    // ---------------------------------------------------------------- Bog pet
    var pet = { el: null, drawer: null, opener: null };
    function pats() {
      try { return Math.max(0, parseInt(store && store.getItem(PAT_KEY), 10) || 0); } catch (e) { return 0; }
    }
    function pat() {
      var n = pats() + 1;
      try { if (store) store.setItem(PAT_KEY, String(n)); } catch (e) { /* ignore */ }
      if (n % 5 === 0) emit('bog.resolved');
      return n;
    }
    function napping() {
      try { return !!session && session.getItem(NAP_KEY) === '1'; } catch (e) { return false; }
    }
    function desktop() {
      try { return !!matchMedia && matchMedia('(min-width: 1024px)').matches; } catch (e) { return false; }
    }
    function fmtTime(t) {
      if (t === null) return 'No refresh yet';
      try { return new Date(t).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }); } catch (e) { return String(t); }
    }

    function closeDrawer() {
      if (!pet.drawer) return;
      var opener = pet.opener;
      if (pet.drawer.remove) pet.drawer.remove();
      pet.drawer = null; pet.opener = null;
      if (opener && opener.focus && !(pet.el === null)) opener.focus();
    }
    function openDrawer() {
      if (!doc || pet.drawer) return;
      var d = doc.createElement('div');
      d.className = 'bog-drawer';
      d.setAttribute('role', 'dialog');
      d.setAttribute('aria-modal', 'true');
      d.setAttribute('aria-labelledby', 'bog-drawer-title');
      var h = doc.createElement('h2'); h.id = 'bog-drawer-title'; h.className = 'bog-drawer__title'; h.textContent = TOOLTIP;
      var list = doc.createElement('dl'); list.className = 'bog-drawer__list';
      function row(label, value, id) {
        var dt = doc.createElement('dt'); dt.textContent = label;
        var dd = doc.createElement('dd'); dd.textContent = value; if (id) dd.id = id;
        list.appendChild(dt); list.appendChild(dd);
      }
      var local = metrics.source === 'local';
      row('Data source', local ? 'local (this browser)' : metrics.source === 'server' ? 'server' : 'Not known yet', 'bog-source');
      row('Sync latency', local ? 'local, no server' : metrics.latencyMs === null ? 'No reading yet' : metrics.latencyMs + ' ms', 'bog-latency');
      row('Cache timestamp', fmtTime(metrics.refreshedAt), 'bog-cache');
      row('Pats', String(pats()), 'bog-pats');
      var nap = doc.createElement('button'); nap.type = 'button'; nap.className = 'button button--primary'; nap.textContent = 'Let Bog nap';
      var close = doc.createElement('button'); close.type = 'button'; close.className = 'button button--secondary'; close.textContent = 'Close';
      nap.addEventListener('click', function () {
        try { if (session) session.setItem(NAP_KEY, '1'); } catch (e) { /* ignore */ }
        pet.opener = null;
        closeDrawer();
        removePet();
      });
      close.addEventListener('click', closeDrawer);
      d.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { if (e.preventDefault) e.preventDefault(); closeDrawer(); return; }
        if (e.key !== 'Tab') return;
        var f = [nap, close];
        var at = f.indexOf(doc.activeElement);
        var next = e.shiftKey ? (at <= 0 ? f.length - 1 : at - 1) : (at < 0 || at === f.length - 1 ? 0 : at + 1);
        if (e.preventDefault) e.preventDefault();
        f[next].focus();
      });
      d.appendChild(h); d.appendChild(list); d.appendChild(nap); d.appendChild(close);
      doc.body.appendChild(d);
      pet.drawer = d;
      pet.opener = pet.el;
      close.focus();
    }
    function removePet() {
      if (pet.drawer) closeDrawer();
      if (pet.el && pet.el.remove) pet.el.remove();
      pet.el = null;
    }
    function buildPet() {
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'bog-pet';
      b.setAttribute('aria-label', 'Bog, ' + TOOLTIP + '. Opens diagnostics.');
      b.setAttribute('data-tooltip', TOOLTIP);
      var tip = doc.createElement('span'); tip.className = 'bog-pet__tip'; tip.setAttribute('aria-hidden', 'true'); tip.textContent = TOOLTIP;
      b.appendChild(render('bog_idle', { decorative: true, size: 72 }));
      b.appendChild(tip);
      b.addEventListener('click', function () { pat(); openDrawer(); });
      doc.body.appendChild(b);
      pet.el = b;
    }
    /** Called on every route change. Spawns Bog with a 20% chance, one at a time, on desktop only. */
    function maybeSpawn() {
      if (!doc || pet.el || napping() || !desktop()) return false;
      if (!(rng() < SPAWN_CHANCE)) return false;
      buildPet();
      return true;
    }

    /** Points the favicon link at the registry's Aida favicon once it is known to load. index.html already links it. */
    function favicon() {
      if (!doc || !doc.querySelector || !env.Image) return;
      var link = doc.querySelector('link[rel="icon"]');
      if (!link) return;
      load().then(function () {
        var e = entry('aida_favicon');
        if (!e) return;
        var probe = new env.Image();
        probe.onload = function () { link.setAttribute('href', probe.src); if (/\.webp(\?.*)?$/i.test(probe.src)) link.setAttribute('type', 'image/webp'); };
        probe.onerror = function () { probe.onerror = null; if (e.fallback) probe.src = resolve(e.fallback); };
        probe.src = resolve(e.src);
      });
    }

    if (win && win.addEventListener) {
      win.addEventListener('routechange', function () { maybeSpawn(); });
    }

    return {
      create: create,
      SEQUENCE: SEQUENCE,
      FRAME_MS: FRAME_MS,
      SPAWN_CHANCE: SPAWN_CHANCE,
      TOOLTIP: TOOLTIP,
      COPY: COPY,
      load: load,
      setRegistry: setRegistry,
      entry: entry,
      aliases: aliases,
      keys: keys,
      character: character,
      turnaround: turnaround,
      render: render,
      hydrate: hydrate,
      favicon: favicon,
      placeholderSvg: placeholderSvg,
      classify: classify,
      fault: fault,
      emit: emit,
      on: on,
      noteRoundTrip: noteRoundTrip,
      noteRefresh: noteRefresh,
      setSource: setSource,
      metrics: function () { return { latencyMs: metrics.latencyMs, refreshedAt: metrics.refreshedAt, source: metrics.source }; },
      pat: pat,
      pats: pats,
      maybeSpawn: maybeSpawn,
      isPetPresent: function () { return !!pet.el; },
      openDrawer: openDrawer,
      closeDrawer: closeDrawer,
      isDrawerOpen: function () { return !!pet.drawer; },
      roleMascot: function (role) { return ROLE_MASCOT[role] || null; },
      roleName: function (key) { return ROLE_NAME[key] || ''; },
      isReduced: reduced,
      isDark: isDark
    };
  }

  var env = { rng: Math.random };
  try { env.document = root && root.document; } catch (e) { /* ignore */ }
  try { env.window = root && root.addEventListener ? root : null; } catch (e) { /* ignore */ }
  try { env.localStorage = root && root.localStorage; } catch (e) { /* ignore */ }
  try { env.sessionStorage = root && root.sessionStorage; } catch (e) { /* ignore */ }
  try { env.matchMedia = root && root.matchMedia ? root.matchMedia.bind(root) : null; } catch (e) { /* ignore */ }
  try { env.fetch = root && root.fetch ? root.fetch.bind(root) : null; } catch (e) { /* ignore */ }
  try { env.Image = root && root.Image; } catch (e) { /* ignore */ }
  try { env.CustomEvent = root && root.CustomEvent; } catch (e) { /* ignore */ }
  try { env.MutationObserver = root && root.MutationObserver; } catch (e) { /* ignore */ }
  try {
    env.setTimeout = root.setTimeout.bind(root); env.clearTimeout = root.clearTimeout.bind(root);
    env.setInterval = root.setInterval.bind(root); env.clearInterval = root.clearInterval.bind(root);
  } catch (e) { /* ignore */ }
  var inst = create(env);
  // Hydrate [data-mascot] placeholders as soon as the app inserts them, including screens that do not call hydrate().
  try {
    var MO = root && root.MutationObserver;
    if (MO && env.document && env.document.documentElement) {
      var queued = false;
      new MO(function () {
        if (queued) return;
        queued = true;
        Promise.resolve().then(function () { queued = false; try { inst.hydrate(env.document.body); } catch (e) { /* ignore */ } });
      }).observe(env.document.documentElement, { childList: true, subtree: true });
    }
  } catch (e) { /* ignore */ }
  return inst;
});
