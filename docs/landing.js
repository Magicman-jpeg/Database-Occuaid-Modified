/* landing.js: public sign-in landing (Z layout) and Mascot Gallery. Plain script, no build step.
   Pure data and helpers are CommonJS-exportable (tests/landing.test.mjs). The DOM part is guarded: it only runs in a browser.
   Data honesty: before sign-in only mode, online/offline and the Asia/Manila clock are shown. No capacity numbers, no patient data. */
(function (root) {
  'use strict';

  var CHARACTERS = ['aida', 'bog', 'doe', 'mii', 'pip'];
  var NAMES = { aida: 'Aida', bog: 'Bog', doe: 'Doe', mii: 'Mii', pip: 'Pip' };
  var ROLES = {
    aida: 'Capacity guide',
    bog: 'Bug-patching swamp buddy',
    doe: 'Intake helper',
    mii: 'Ward helper',
    pip: 'Inspector'
  };
  // Candidate poses per character. At runtime only the ones that exist in the mascot registry are used.
  var POSES = {
    aida: ['idle', 'available', 'celebrate', 'confused', 'error'],
    bog: ['idle', 'wave', 'walk', 'chill', 'nap', 'peek', 'dangle', 'resolved', 'patched', 'error'],
    doe: ['idle', 'wave', 'celebrate', 'confused'],
    mii: ['idle', 'wave', 'celebrate', 'confused'],
    pip: ['idle', 'wave', 'celebrate', 'confused', 'error', 'inspect']
  };
  var QUIPS = {
    aida: ['Beds are my favorite shape.', 'Every free bed is a small win.', 'Ready when you are.', 'Capacity looks calm from here.'],
    bog: ['Squelch. All patched.', 'Bugs fear me. Mostly.', 'Nap first, fix later.', 'The swamp says hello.'],
    doe: ['Intake is my happy place.', 'Forms? Tiny and friendly.', 'Hi there, come on in.', 'One step at a time.'],
    mii: ['Rounds look good today.', 'Fresh sheets, fresh start.', 'I count beds for fun.', 'Wave back, I dare you.'],
    pip: ['Inspecting the vibes.', 'Everything checks out so far.', 'Tiny clues, big smiles.', 'Spotted something nice.']
  };
  var VIEWS = [
    { id: 'front', label: 'FRONT', suffix: 'front' },
    { id: 'three_quarter', label: '3/4', suffix: 'three_quarter' },
    { id: 'side', label: 'SIDE', suffix: 'side' },
    { id: 'back', label: 'BACK', suffix: 'back' }
  ];
  var PAT_KEY = 'occuaid_gallery_pats';

  /** Next index in a cycle of length n. Wraps; tolerates bad input. */
  function nextIndex(i, n) {
    n = Math.floor(Number(n));
    if (!(n > 0)) return 0;
    i = Math.floor(Number(i));
    if (!isFinite(i) || i < 0) return 0;
    return (i + 1) % n;
  }
  function poseKey(ch, pose) { return ch + '_' + pose; }
  /** Poses that exist. has(key) -> bool. Without has(), every candidate is kept. */
  function availablePoses(ch, has) {
    var list = (POSES[ch] || []).filter(function (p) { return !has || has(poseKey(ch, p)); });
    return list.length ? list : ['idle'];
  }
  /** Views that really exist. has(key) -> bool. FRONT always exists (falls back to the idle pose). */
  function availableViews(ch, has) {
    var out = [];
    VIEWS.forEach(function (v) {
      if (v.id === 'front') { out.push({ id: 'front', label: v.label, key: has && has(ch + '_turn_front') ? ch + '_turn_front' : ch + '_idle' }); return; }
      var k = ch + '_turn_' + v.suffix;
      if (has && has(k)) out.push({ id: v.id, label: v.label, key: k });
    });
    return out;
  }
  /** Reads a pat map from a JSON string. Never throws. */
  function parsePats(s) {
    try {
      var o = JSON.parse(s || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
  }
  function addPat(map, ch) {
    var out = {};
    for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) out[k] = map[k];
    out[ch] = Math.max(0, parseInt(out[ch], 10) || 0) + 1;
    return out;
  }
  function modeLabel(mode) {
    return mode === 'api' ? 'Server mode' : mode === 'shared' ? 'Shared mode' : 'Browser mode';
  }
  function manilaTime(d) {
    try { return new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'medium' }).format(d || new Date()); } catch (e) { return ''; }
  }

  var api = {
    CHARACTERS: CHARACTERS, NAMES: NAMES, POSES: POSES, QUIPS: QUIPS, VIEWS: VIEWS, PAT_KEY: PAT_KEY,
    nextIndex: nextIndex, availablePoses: availablePoses, availableViews: availableViews,
    parsePats: parsePats, addPat: addPat, modeLabel: modeLabel, manilaTime: manilaTime
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.OccuLanding = api;

  // ------------------------------------------------------------------ DOM
  var doc = root.document;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function M() { return root.Mascots || null; }
  function has(key) {
    var m = M();
    try { if (m && typeof m.entry === 'function') return !!m.entry(key); } catch (e) { /* ignore */ }
    return false;
  }
  function viewsFor(ch) {
    var m = M();
    var out = availableViews(ch, has);
    // Optional helper from the registry work: Mascots.turnaround(character). Accepts an array of keys or {view, key} items, or an object map.
    try {
      if (m && typeof m.turnaround === 'function') {
        var t = m.turnaround(ch), list = [];
        if (Array.isArray(t)) list = t.map(function (x) { return typeof x === 'string' ? { key: x } : x; });
        else if (t && typeof t === 'object') list = Object.keys(t).map(function (k) { return { view: k, key: t[k] }; });
        list.forEach(function (x) {
          if (!x || !x.key || !has(x.key)) return;
          var id = x.view || (String(x.key).split('_turn_')[1] || '');
          var def = VIEWS.filter(function (v) { return v.id === id || v.suffix === id; })[0];
          if (!def || out.some(function (o) { return o.id === def.id; })) return;
          out.push({ id: def.id, label: def.label, key: x.key });
        });
      }
    } catch (e) { /* tolerate missing or odd turnaround */ }
    out.sort(function (a, b) {
      return VIEWS.findIndex(function (v) { return v.id === a.id; }) - VIEWS.findIndex(function (v) { return v.id === b.id; });
    });
    return out;
  }
  function paint(slot, key, label) {
    var m = M();
    slot.textContent = '';
    if (!m || typeof m.render !== 'function') return;
    slot.appendChild(m.render(key, { alt: label, size: 0, className: 'landing-sprite' }));
  }
  function loadPats() { try { return parsePats(root.localStorage.getItem(PAT_KEY)); } catch (e) { return {}; } }
  function savePats(map) { try { root.localStorage.setItem(PAT_KEY, JSON.stringify(map)); } catch (e) { /* storage unavailable */ } }

  function cardHtml(ch) {
    var n = NAMES[ch];
    return '<article class="gallery-card peek-host" data-char="' + ch + '" aria-label="' + esc(n) + '">' +
      '<span class="peek-slot" data-peek-mascot="' + ch + '_peek"></span>' +
      '<div class="gallery-stage" data-stage></div>' +
      '<h3 class="gallery-name">' + esc(n) + '</h3>' +
      '<p class="gallery-role">' + esc(ROLES[ch]) + '</p>' +
      '<p class="gallery-quip" data-quip aria-live="polite">' + esc(QUIPS[ch][0]) + '</p>' +
      '<div class="gallery-views" data-views role="group" aria-label="Turnaround views"></div>' +
      '<div class="gallery-actions">' +
        '<button type="button" class="button button--secondary" data-act="expr">Change expression</button>' +
        '<button type="button" class="button button--secondary" data-act="greet">Greet</button>' +
        '<button type="button" class="button button--secondary" data-act="pat">Pat <span class="gallery-count" data-count>0</span></button>' +
        '<button type="button" class="button button--secondary" data-act="spawn">Spawn as desktop pet</button>' +
      '</div></article>';
  }

  function wireCard(card) {
    var ch = card.getAttribute('data-char');
    var stage = card.querySelector('[data-stage]');
    var views = card.querySelector('[data-views]');
    var quip = card.querySelector('[data-quip]');
    var count = card.querySelector('[data-count]');
    var spawn = card.querySelector('[data-act="spawn"]');
    var st = { pose: 0, quip: 0, view: 'front', poses: ['idle'], vlist: [] };

    function setCount() { count.textContent = String(Math.max(0, parseInt(loadPats()[ch], 10) || 0)); }
    function showPose() { st.view = 'front'; paint(stage, poseKey(ch, st.poses[st.pose]), NAMES[ch] + ' ' + st.poses[st.pose]); markViews(); }
    function markViews() {
      Array.prototype.forEach.call(views.querySelectorAll('button'), function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-view') === st.view ? 'true' : 'false');
      });
    }
    function build() {
      st.poses = availablePoses(ch, has);
      st.pose = 0;
      st.vlist = viewsFor(ch);
      views.textContent = '';
      if (st.vlist.length > 1) {
        st.vlist.forEach(function (v) {
          var b = doc.createElement('button');
          b.type = 'button'; b.className = 'button button--secondary gallery-view'; b.setAttribute('data-view', v.id);
          b.textContent = v.label;
          b.addEventListener('click', function () { st.view = v.id; paint(stage, v.key, NAMES[ch] + ' ' + v.label); markViews(); });
          views.appendChild(b);
        });
        views.hidden = false;
      } else views.hidden = true;
      showPose();
    }
    card.querySelector('[data-act="expr"]').addEventListener('click', function () {
      st.pose = nextIndex(st.pose, st.poses.length); showPose();
    });
    card.querySelector('[data-act="greet"]').addEventListener('click', function () {
      st.quip = nextIndex(st.quip, QUIPS[ch].length); quip.textContent = QUIPS[ch][st.quip];
    });
    card.querySelector('[data-act="pat"]').addEventListener('click', function () {
      savePats(addPat(loadPats(), ch));
      if (ch === 'bog') { try { var m = M(); if (m && typeof m.pat === 'function') m.pat(); } catch (e) { /* ignore */ } }
      setCount();
      card.classList.add('is-patted');
      root.setTimeout(function () { card.classList.remove('is-patted'); }, 400);
    });
    if (root.OccuPets && typeof root.OccuPets.spawn === 'function') {
      spawn.addEventListener('click', function () { try { root.OccuPets.spawn(ch, { sandbox: true }); } catch (e) { /* ignore */ } });
    } else {
      spawn.disabled = true;
      spawn.title = 'Desktop pets are not available in this build';
    }
    setCount();
    build();
    var m = M();
    if (m && typeof m.load === 'function') { try { m.load().then(build, function () {}); } catch (e) { /* ignore */ } }
  }

  /** Restructures the rendered sign-in page (main.auth-wrap holding section.auth-card) into the Z layout.
   * The sign-in card node is moved, never rebuilt, so every id and handler stays intact. */
  function mount(appEl, ctx) {
    ctx = ctx || {};
    var main = appEl && appEl.querySelector('main.auth-wrap');
    var card = main && main.querySelector('.auth-card');
    if (!main || !card || main.classList.contains('landing')) return;
    var mode = ctx.mode || 'static';
    main.classList.add('landing');
    main.removeChild(card);
    main.innerHTML =
      '<header class="landing-top">' +
        '<div class="landing-brand"><span class="landing-emblem" data-mascot="aida_emblem"></span><span class="landing-wordmark">occuaid</span>' +
          '<span class="landing-pill"><span class="landing-pill__label">LIVE CAPACITY</span><span class="landing-pill__text">Sign in to see live capacity</span></span></div>' +
        '<div class="landing-tabs" role="tablist" aria-label="Landing view">' +
          '<button type="button" role="tab" class="landing-tab" id="landing-tab-signin" aria-controls="landing-signin" aria-selected="true" data-tab="signin">Sign in</button>' +
          '<button type="button" role="tab" class="landing-tab" id="landing-tab-gallery" aria-controls="landing-gallery" aria-selected="false" tabindex="-1" data-tab="gallery">Mascot gallery</button>' +
        '</div>' +
      '</header>' +
      '<div class="landing-body">' +
        '<section class="landing-panel" id="landing-signin" role="tabpanel" aria-labelledby="landing-tab-signin">' +
          '<div class="landing-hero">' +
            '<div class="landing-copy"><h2 class="landing-headline">Find the right bed, fast</h2>' +
            '<p class="landing-sub">Rooms, beds, and happy handoffs for hospital staff, all in one calm place.</p></div>' +
            '<div class="landing-aida" data-mascot="aida_idle" data-alt="Aida, the capacity guide"></div>' +
            '<div class="landing-card-slot" data-slot></div>' +
          '</div>' +
          '<div class="landing-bento" aria-label="What occuaid does">' +
            '<article class="bento-card"><h3>Live capacity</h3><p>Numbers show up after you sign in. We never show counts to the public.</p></article>' +
            '<article class="bento-card"><h3>Rooms and beds</h3><p>See what is free, what is cleaning, and what is next, room by room.</p></article>' +
            '<article class="bento-card"><h3>Made for staff</h3><p>Nurses, admitting, and administrative officers each get their own view.</p></article>' +
          '</div>' +
          '<div class="landing-entries" aria-label="Meet the mascots">' +
            CHARACTERS.map(function (c) { return '<button type="button" class="entry-card" data-open-gallery="' + c + '"><span class="entry-card__art" data-mascot="' + c + '_idle"></span><span class="entry-card__name">Meet ' + esc(NAMES[c]) + '</span></button>'; }).join('') +
          '</div>' +
        '</section>' +
        '<section class="landing-panel" id="landing-gallery" role="tabpanel" aria-labelledby="landing-tab-gallery" hidden>' +
          '<h2 class="landing-headline">Mascot gallery</h2>' +
          '<p class="landing-sub">Five friends, many moods. Pat them, greet them, or send one to your desktop.</p>' +
          '<div class="gallery-grid">' + CHARACTERS.map(cardHtml).join('') + '</div>' +
        '</section>' +
      '</div>' +
      '<footer class="landing-telemetry" aria-label="Status">' +
        '<span class="tele-item"><span class="tele-key">MODE</span> <span data-tele-mode>' + esc(modeLabel(mode)) + '</span></span>' +
        '<span class="tele-item"><span class="tele-key">NETWORK</span> <span data-tele-net></span></span>' +
        '<span class="tele-item"><span class="tele-key">MANILA TIME</span> <span data-tele-clock></span></span>' +
        '<span class="tele-item tele-note">Sign in to see live capacity</span>' +
      '</footer>';
    main.querySelector('[data-slot]').appendChild(card);

    var panels = { signin: main.querySelector('#landing-signin'), gallery: main.querySelector('#landing-gallery') };
    var tabs = main.querySelectorAll('.landing-tab');
    function select(name, focus) {
      Array.prototype.forEach.call(tabs, function (t) {
        var on = t.getAttribute('data-tab') === name;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        if (on && focus) t.focus();
      });
      panels.signin.hidden = name !== 'signin';
      panels.gallery.hidden = name !== 'gallery';
    }
    Array.prototype.forEach.call(tabs, function (t) {
      t.addEventListener('click', function () { select(t.getAttribute('data-tab')); });
      t.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); select(t.getAttribute('data-tab') === 'signin' ? 'gallery' : 'signin', true); }
      });
    });
    Array.prototype.forEach.call(main.querySelectorAll('[data-open-gallery]'), function (b) {
      b.addEventListener('click', function () {
        select('gallery');
        var c = main.querySelector('.gallery-card[data-char="' + b.getAttribute('data-open-gallery') + '"]');
        if (c && c.scrollIntoView) c.scrollIntoView({ block: 'center' });
      });
    });
    Array.prototype.forEach.call(main.querySelectorAll('.gallery-card'), wireCard);

    var netEl = main.querySelector('[data-tele-net]');
    var clockEl = main.querySelector('[data-tele-clock]');
    function tick() {
      if (!main.isConnected) { root.clearInterval(timer); root.removeEventListener('online', tick); root.removeEventListener('offline', tick); return; }
      netEl.textContent = root.navigator && root.navigator.onLine === false ? 'Offline' : 'Online';
      clockEl.textContent = manilaTime(new Date());
    }
    var timer = root.setInterval(tick, 1000);
    root.addEventListener('online', tick);
    root.addEventListener('offline', tick);
    tick();

    if (root.Mascots && typeof root.Mascots.hydrate === 'function') root.Mascots.hydrate(main);
    if (root.location && root.location.hash === '#gallery') select('gallery');
  }
  api.mount = mount;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
