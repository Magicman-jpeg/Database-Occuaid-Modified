/* Occuaid layout (V8): breadcrumbs + tabs, right rail (activity, room queue, quick filters), left rail extras,
   List/Card view toggle. Plain script (window.OccuLayout); the pure helpers also export for Node tests.
   app.js calls: mount(), route(), publish(), afterPaint(). Every call is optional-guarded there. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.OccuLayout = api;
}(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  // ---------------------------------------------------------------- pure helpers
  const TABS = [
    { tab: 'overview', route: 'home', label: 'Overview' },
    { tab: 'beds', route: 'capacity', label: 'Beds & Rooms' },
    { tab: 'admissions', route: 'admissions', label: 'Admissions' },
    { tab: 'maintenance', route: 'rooms', label: 'Maintenance' },
  ];
  const SECTIONS = { home: 'Operations', capacity: 'Operations', admissions: 'Operations', patients: 'Operations', rooms: 'Administration', staff: 'Administration', audit: 'Records' };

  /** Tabs this role may open. routes is the ROUTES table ({name: {label, roles}}). */
  function tabsFor(role, routes) {
    return TABS.filter((t) => routes && routes[t.route] && routes[t.route].roles.includes(role));
  }
  /** [{label, href?}] for Occuaid / Section / Page. Unknown route: just the first crumb. */
  function breadcrumbs(name, routes) {
    const crumbs = [{ label: 'Occuaid', href: '#home' }];
    if (!name || !routes || !routes[name]) return crumbs;
    crumbs.push({ label: SECTIONS[name] || 'Workspace' });
    crumbs.push({ label: routes[name].label });
    return crumbs;
  }
  /** 'YYYY-MM-DD HH:MM:SS' (Asia/Manila as stored) to 'MM-DD HH:MM'. */
  function shortTime(s) {
    const m = /^\d{4}-(\d\d-\d\d)[ T](\d\d:\d\d)/.exec(String(s || ''));
    return m ? `${m[1]} ${m[2]}` : '';
  }
  /** Newest-first feed from data the pages already fetched. Items: {when, text, kind}. */
  function buildActivity(data, limit = 8) {
    const d = data || {};
    const items = [];
    (Array.isArray(d.audit) ? d.audit : []).forEach((a) => {
      if (a && a.created_at) items.push({ at: String(a.created_at), kind: 'audit', text: `${a.username || 'Staff'}: ${String(a.action || '').toLowerCase().replace(/_/g, ' ')}${a.detail ? ` (${a.detail})` : ''}` });
    });
    (Array.isArray(d.admissions) ? d.admissions : []).forEach((a) => {
      if (!a || !a.patient) return;
      const who = `${a.patient.first_name || ''} ${a.patient.last_name || ''}`.trim() || 'Patient';
      if (a.discharged_at) items.push({ at: String(a.discharged_at), kind: 'discharge', text: `${who} discharged${a.room_number ? ` from ${a.room_number}` : ''}` });
      if (a.placed_at) items.push({ at: String(a.placed_at), kind: 'place', text: `${who} placed${a.room_number ? ` in ${a.room_number}` : ''}${a.bed_number ? `, bed ${a.bed_number}` : ''}` });
      else if (a.admitted_at && a.status === 'AWAITING_PLACEMENT') items.push({ at: String(a.admitted_at), kind: 'wait', text: `${who} is waiting for a room` });
    });
    items.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));
    return items.slice(0, limit).map((i) => ({ when: shortTime(i.at) || String(i.at).slice(0, 10), text: i.text, kind: i.kind }));
  }
  /** Rooms that need eyes: maintenance first, then Full, then Near Full. */
  function buildQueue(rooms, limit = 8) {
    const rank = (r) => (r.is_maintenance || r.status === 'Under Maintenance' ? 0 : r.status === 'Full' ? 1 : r.status === 'Near Full' ? 2 : 9);
    return (Array.isArray(rooms) ? rooms : []).filter((r) => rank(r) < 9)
      .sort((a, b) => rank(a) - rank(b) || String(a.room_number).localeCompare(String(b.room_number), undefined, { numeric: true }))
      .slice(0, limit)
      .map((r) => ({ room: r.room_number, type: r.type_name, tag: rank(r) === 0 ? 'Under Maintenance' : r.status, occupied: r.occupied, beds: r.bed_capacity }));
  }
  /** Quick filters the role may use: [{label, route, value, field}] */
  function quickFilters(role, routes) {
    const ok = (n) => routes && routes[n] && routes[n].roles.includes(role);
    const out = [];
    if (ok('capacity')) ['Available', 'Near Full', 'Full', 'Under Maintenance'].forEach((v) => out.push({ label: v === 'Available' ? 'Available only' : v, route: 'capacity', field: '#f-status', value: v }));
    if (ok('admissions')) out.push({ label: 'Awaiting placement', route: 'admissions', field: '#f-status', value: 'AWAITING_PLACEMENT' });
    else if (ok('patients')) out.push({ label: 'Awaiting placement', route: 'patients', field: '#f-status', value: 'AWAITING_PLACEMENT' });
    return out;
  }
  const VIEW_KEY = 'occuaid_view_mode';
  const DEFAULT_MODE = { capacity: 'card', patients: 'list', admissions: 'list' };
  function resolveMode(stored, kind) { return stored === 'card' || stored === 'list' ? stored : (DEFAULT_MODE[kind] || 'list'); }

  // ---------------------------------------------------------------- store
  let data = {};
  const listeners = [];
  function publish(part) {
    data = Object.assign({}, data, part || {});
    listeners.forEach((f) => { try { f(data); } catch (e) { /* rail is optional */ } });
  }

  const hasDom = typeof document !== 'undefined' && document && document.getElementById;
  if (!hasDom) return { TABS, tabsFor, breadcrumbs, shortTime, buildActivity, buildQueue, quickFilters, resolveMode, publish, DEFAULT_MODE };

  // ---------------------------------------------------------------- DOM
  const doc = document;
  const $ = (s, r = doc) => r.querySelector(s);
  const $$ = (s, r = doc) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = {
    get(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { root.localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };
  const RAIL_KEY = 'occuaid_rail_open';
  let ctx = null; // {role, routes}
  let current = null;
  let pendingFilter = null;
  const wide = () => root.matchMedia && root.matchMedia('(min-width: 1280px)').matches;
  const desktop = () => root.matchMedia && root.matchMedia('(min-width: 1024px)').matches;

  function empty(text) { return `<p class="rail-empty">${esc(text)}</p>`; }

  function renderRail() {
    const rail = $('#right-rail');
    if (!rail || !ctx) return;
    const feed = buildActivity(data);
    const queue = buildQueue(data.rooms);
    const filters = quickFilters(ctx.role, ctx.routes);
    const s = data.summary;
    rail.innerHTML = `
      <section class="rail-sec" aria-labelledby="rail-act-h">
        <h2 class="rail-h" id="rail-act-h">Live activity</h2>
        ${s ? `<p class="rail-stat"><span>${esc(s.awaiting_placement)}</span> awaiting placement &middot; <span>${esc(s.available_beds)}</span> beds free</p>` : ''}
        ${feed.length ? `<ul class="rail-list">${feed.map((f) => `<li class="rail-item rail-item--${f.kind}"><time class="rail-time">${esc(f.when)}</time><span>${esc(f.text)}</span></li>`).join('')}</ul><p class="rail-note">Times are Asia/Manila (PHT).</p>` : empty('Nothing yet. Activity shows up here.')}
      </section>
      <section class="rail-sec" aria-labelledby="rail-q-h">
        <h2 class="rail-h" id="rail-q-h">Room queue</h2>
        ${queue.length ? `<ul class="rail-list">${queue.map((q) => `<li class="rail-item"><span class="rail-room">${esc(q.room)}</span><span>${esc(q.tag)}<span class="rail-sub"> &middot; ${esc(q.occupied)}/${esc(q.beds)} beds</span></span></li>`).join('')}</ul>` : empty('No rooms waiting on you. Nice.')}
      </section>
      <section class="rail-sec" aria-labelledby="rail-f-h">
        <h2 class="rail-h" id="rail-f-h">Quick filters</h2>
        ${filters.length ? `<ul class="rail-filters">${filters.map((f, i) => `<li><a class="rail-filter" href="#${f.route}" data-qf="${i}">${esc(f.label)}</a></li>`).join('')}</ul>` : empty('No filters for this role yet.')}
      </section>`;
  }

  function applyFilter(f) {
    const sel = $(f.field, $('#main-content'));
    if (!sel) return false;
    sel.value = f.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function setRail(open) {
    const rail = $('#right-rail');
    const btn = $('#rail-toggle');
    if (!rail || !btn) return;
    rail.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
    ls.set(RAIL_KEY, open ? '1' : '0');
  }

  function setDrawer(open) {
    const head = $('.site-header');
    const btn = $('#menu-btn');
    if (!head || !btn) return;
    doc.body.classList.toggle('drawer-open', open);
    btn.setAttribute('aria-expanded', String(open));
    if (open) { const first = $('.site-nav a', head); if (first) first.focus(); } else if (doc.activeElement && head.contains(doc.activeElement)) btn.focus();
  }

  function renderStage() {
    const bar = $('#stage-bar');
    if (!bar || !ctx) return;
    const crumbs = breadcrumbs(current, ctx.routes);
    const tabs = tabsFor(ctx.role, ctx.routes);
    const railOpen = ls.get(RAIL_KEY) === '1';
    bar.innerHTML = `
      <div class="stage-bar__row">
        <button type="button" class="layout-btn" id="menu-btn" aria-expanded="false" aria-controls="app-drawer">Menu</button>
        <nav class="crumbs" aria-label="Breadcrumb"><ol>${crumbs.map((c, i) => i === crumbs.length - 1 && crumbs.length > 1
    ? `<li><span aria-current="page">${esc(c.label)}</span></li>` : `<li>${c.href ? `<a href="${c.href}">${esc(c.label)}</a>` : `<span>${esc(c.label)}</span>`}</li>`).join('')}</ol></nav>
        <button type="button" class="layout-btn" id="rail-toggle" aria-expanded="${railOpen}" aria-controls="right-rail">Activity</button>
      </div>
      ${tabs.length ? `<div class="stage-tabs" role="tablist" aria-label="Workspace sections">${tabs.map((t) => {
    const sel = t.route === current;
    return `<a role="tab" class="stage-tab" href="#${t.route}" data-tab="${t.tab}" aria-selected="${sel}" tabindex="${sel ? 0 : -1}">${esc(t.label)}</a>`;
  }).join('')}</div>` : ''}`;
    const rail = $('#right-rail');
    if (rail) rail.classList.toggle('is-open', railOpen);
    // Roving tabindex: with no selected tab the first one stays reachable.
    const tl = $('.stage-tabs', bar);
    if (tl && !$('[aria-selected="true"]', tl)) $('.stage-tab', tl).tabIndex = 0;
  }

  function paintPets() {
    const b = $('#pets-toggle');
    if (!b) return;
    let on = false;
    try { on = !!(root.OccuPets && root.OccuPets.enabled()); } catch (e) { on = false; }
    b.setAttribute('aria-pressed', String(on));
    b.textContent = `Pets: ${on ? 'On' : 'Off'}`;
    b.disabled = !root.OccuPets;
  }

  function mount(opts) {
    ctx = { role: opts.role, routes: opts.routes };
    current = null;
    data = {};
    const app = $('#app');
    const head = $('.site-header', app);
    const main = $('#main-content', app);
    if (!head || !main || $('#stage-bar', app)) return;
    head.id = 'app-drawer';
    // Left rail extras: pets toggle and BGM volume go next to the existing theme/music/sound buttons.
    const box = $('.user-box', head);
    const logout = $('#logout-btn', head);
    if (box) {
      const pets = doc.createElement('button');
      pets.type = 'button'; pets.id = 'pets-toggle'; pets.className = 'button button--secondary pets-toggle'; pets.setAttribute('data-pets-toggle', '');
      box.insertBefore(pets, logout);
      let vol = null;
      try { if (root.OccuAudio && typeof root.OccuAudio.setVolume === 'function') vol = root.OccuAudio; } catch (e) { vol = null; }
      if (vol) {
        const lab = doc.createElement('label');
        lab.className = 'vol-field';
        lab.innerHTML = '<span>Music volume</span><input type="range" id="bgm-volume" min="0" max="1" step="0.05" />';
        const inp = $('input', lab);
        try { const v = typeof vol.getVolume === 'function' ? Number(vol.getVolume()) : 0.5; inp.value = String(isFinite(v) ? v : 0.5); } catch (e) { inp.value = '0.5'; }
        inp.addEventListener('input', () => { try { vol.setVolume(Number(inp.value)); } catch (e) { /* audio is optional */ } });
        box.insertBefore(lab, logout);
      }
      paintPets();
    }
    const bar = doc.createElement('div');
    bar.id = 'stage-bar'; bar.className = 'stage-bar';
    main.parentNode.insertBefore(bar, main);
    const rail = doc.createElement('aside');
    rail.id = 'right-rail'; rail.className = 'right-rail'; rail.setAttribute('aria-label', 'Activity and room queue');
    main.parentNode.insertBefore(rail, main.nextSibling);
    const scrim = doc.createElement('div');
    scrim.className = 'drawer-scrim'; scrim.id = 'drawer-scrim';
    app.appendChild(scrim);
    renderStage();
    renderRail();
  }

  function route(name) {
    current = name;
    if (!ctx) return;
    renderStage();
    if (name) $$('.site-nav a').forEach((a) => { if (a.dataset.route === name) a.setAttribute('aria-current', 'page'); });
    if (!desktop()) setDrawerClosedQuiet();
    if (pendingFilter && pendingFilter.route === name) { const f = pendingFilter; pendingFilter = null; applyFilter(f); }
    renderRail();
  }
  function setDrawerClosedQuiet() { doc.body.classList.remove('drawer-open'); const b = $('#menu-btn'); if (b) b.setAttribute('aria-expanded', 'false'); }

  listeners.push(renderRail);

  // One delegated set of listeners for the lifetime of the page.
  doc.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#menu-btn')) { setDrawer(!doc.body.classList.contains('drawer-open')); return; }
    if (t.closest('#drawer-scrim')) { setDrawer(false); return; }
    if (t.closest('#app-drawer .site-nav a') && doc.body.classList.contains('drawer-open')) { setDrawerClosedQuiet(); return; }
    if (t.closest('#rail-toggle')) { setRail(!$('#right-rail').classList.contains('is-open')); return; }
    const qf = t.closest('[data-qf]');
    if (qf && ctx) {
      const f = quickFilters(ctx.role, ctx.routes)[Number(qf.dataset.qf)];
      if (f) { if (current === f.route) { applyFilter(f); } else pendingFilter = f; }
      return;
    }
    if (t.closest('#pets-toggle')) {
      try { if (root.OccuPets) root.OccuPets.setEnabled(!root.OccuPets.enabled()); } catch (err) { /* pets are optional */ }
      paintPets();
      return;
    }
    const vb = t.closest('[data-view-mode]');
    if (vb) { ls.set(VIEW_KEY, vb.dataset.viewMode); rerender(); return; }
    const proxy = t.closest('[data-proxy]');
    if (proxy) {
      const body = $(proxy.closest('[data-cards-for]').dataset.cardsFor);
      const sel = proxy.dataset.act === 'history' ? `button[data-act="history"][data-pid="${proxy.dataset.pid}"]` : `button[data-act="${proxy.dataset.act}"][data-i="${proxy.dataset.i}"]`;
      const real = body && body.querySelector(sel);
      if (real) real.click();
    }
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (doc.body.classList.contains('drawer-open')) { setDrawer(false); return; }
      const rail = $('#right-rail');
      if (rail && rail.classList.contains('is-open') && !wide()) { setRail(false); const b = $('#rail-toggle'); if (b) b.focus(); }
      return;
    }
    if (e.key === 'Tab' && doc.body.classList.contains('drawer-open')) {
      const f = $$('#app-drawer a[href], #app-drawer button:not([disabled]), #app-drawer input').filter((x) => x.offsetParent !== null);
      const bar = $('#menu-btn');
      if (bar) f.push(bar);
      if (!f.length) return;
      const first = f[0]; const last = f[f.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    const tab = e.target && e.target.closest && e.target.closest('.stage-tab');
    if (tab && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
      const tabs = $$('.stage-tab', tab.parentNode);
      let i = tabs.indexOf(tab);
      if (e.key === 'ArrowRight') i = (i + 1) % tabs.length; else if (e.key === 'ArrowLeft') i = (i - 1 + tabs.length) % tabs.length; else if (e.key === 'Home') i = 0; else i = tabs.length - 1;
      e.preventDefault();
      tabs.forEach((x) => { x.tabIndex = -1; });
      tabs[i].tabIndex = 0;
      tabs[i].focus();
    }
  });
  doc.addEventListener('occuaid:pets', paintPets);
  if (root.addEventListener) root.addEventListener('occuaid:pets', paintPets);

  // ---------------------------------------------------------------- List / Card view
  const last = {}; // kind -> {main, rows}
  function rerender() { Object.keys(last).forEach((k) => { if (last[k].main.isConnected) afterPaint(k, last[k].main, last[k].rows); }); }

  function toggleHtml(mode) {
    return `<div class="view-toggle" role="group" aria-label="View mode">
      <button type="button" class="button button--secondary" data-view-mode="list" aria-pressed="${mode === 'list'}">List</button>
      <button type="button" class="button button--secondary" data-view-mode="card" aria-pressed="${mode === 'card'}">Card</button></div>`;
  }
  function roomListHtml(rooms) {
    const badge = (s) => (typeof root.badgeFor === 'function' ? root.badgeFor(s) : esc(s));
    return `<table class="data-table list-table"><thead><tr><th scope="col">Room</th><th scope="col">Room Type</th><th scope="col">Beds</th><th scope="col">Occupied</th><th scope="col">Free</th><th scope="col">Status</th><th scope="col">Amenities</th></tr></thead>
      <tbody id="room-list-body">${rooms.length ? rooms.map((r) => `<tr><th scope="row" class="font-mono">${esc(r.room_number)}</th><td>${esc(r.type_name)}</td><td class="num">${esc(r.bed_capacity)}</td><td class="num">${esc(r.occupied)}</td><td class="num">${esc(r.free)}</td><td>${badge(r.status)}</td><td>${esc(r.amenities)}</td></tr>`).join('') : '<tr><td colspan="7" class="table-loading">No rooms match.</td></tr>'}</tbody></table>`;
  }
  // Cards are built from the rows the table just painted, so they always match the same data and filters.
  function cardsFromTable(table, titleCol) {
    const heads = $$('thead th', table).map((th) => th.textContent.trim());
    return $$('tbody tr', table).filter((tr) => tr.children.length === heads.length).map((tr) => {
      const cells = Array.from(tr.children);
      const act = cells[heads.length - 1];
      const fields = cells.slice(0, heads.length - 1).map((c, i) => (i === titleCol ? '' : `<div class="data-card__field"><dt>${esc(heads[i])}</dt><dd>${c.innerHTML}</dd></div>`)).join('');
      const btns = $$('button[data-act]', act).map((b) => `<button type="button" class="${esc(b.className)}" data-proxy data-act="${esc(b.dataset.act)}"${b.dataset.i ? ` data-i="${esc(b.dataset.i)}"` : ''}${b.dataset.pid ? ` data-pid="${esc(b.dataset.pid)}"` : ''}>${esc(b.textContent)}</button>`).join('');
      return `<article class="data-card"><h3 class="data-card__title">${cells[titleCol].innerHTML}</h3><dl class="data-card__body">${fields}</dl><div class="table-actions">${btns}</div></article>`;
    }).join('') || '<p class="empty-note">Nothing matches these filters.</p>';
  }

  function afterPaint(kind, main, rows) {
    if (!main) return;
    last[kind] = { main, rows };
    const mode = resolveMode(ls.get(VIEW_KEY), kind);
    const filterRow = $('.filter-row', main);
    let tg = $('.view-toggle', main);
    if (filterRow && !tg) { filterRow.insertAdjacentHTML('beforeend', toggleHtml(mode)); tg = $('.view-toggle', main); }
    if (tg) $$('[data-view-mode]', tg).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.viewMode === mode)));
    if (kind === 'capacity') {
      const grid = $('#room-grid', main);
      let list = $('#room-list', main);
      if (!list && grid) { grid.insertAdjacentHTML('afterend', '<div class="table-wrap" id="room-list" role="region" aria-label="Rooms list" tabindex="0" hidden></div>'); list = $('#room-list', main); }
      if (!list || !grid) return;
      if (mode === 'list') list.innerHTML = roomListHtml(rows || []);
      grid.hidden = mode === 'list';
      list.hidden = mode !== 'list';
      return;
    }
    const body = $(kind === 'patients' ? '#pt-body' : '#ad-body', main);
    const wrap = body && body.closest('.table-wrap');
    if (!wrap) return;
    let cards = $('.card-grid', main);
    if (!cards) { wrap.insertAdjacentHTML('afterend', `<div class="card-grid" role="region" aria-label="${kind === 'patients' ? 'Patients' : 'Admissions'} cards" data-cards-for="${kind === 'patients' ? '#pt-body' : '#ad-body'}" hidden></div>`); cards = $('.card-grid', main); }
    if (mode === 'card') cards.innerHTML = cardsFromTable(body.closest('table'), kind === 'patients' ? 1 : 0);
    wrap.hidden = mode === 'card';
    cards.hidden = mode !== 'card';
  }

  return { TABS, tabsFor, breadcrumbs, shortTime, buildActivity, buildQueue, quickFilters, resolveMode, DEFAULT_MODE, publish, mount, route, afterPaint, data: () => data };
}));
