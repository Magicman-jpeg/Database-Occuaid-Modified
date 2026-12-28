'use strict';
/* Occuaid front end: one hash-routed single page app for all roles.
   Every screen reads and writes through api(method, path, body). By default that is the
   in-browser store (store.js, static hosting). With docs/config.js set to mode 'api' it is
   the PHP backend instead. Either way the data layer decides what each role may do;
   this file only hides controls a role cannot use. */

const ROLES = {
  admitting_staff: 'Admitting Staff',
  supervisor_nurse: 'Supervisor Nurse',
  hospital_admin: 'Admin Officer',
};
const WELCOME = {
  admitting_staff: 'Admitting Staff',
  supervisor_nurse: 'Supervisor Nurse',
  hospital_admin: 'Administrative Officer',
};
const LOCK_USER_KEY = 'occuaid_lock_user';
const ROUTES = {
  home: { label: 'Home', roles: ['admitting_staff', 'supervisor_nurse', 'hospital_admin'] },
  capacity: { label: 'Capacity', roles: ['admitting_staff', 'supervisor_nurse', 'hospital_admin'] },
  patients: { label: 'Patients', roles: ['admitting_staff', 'supervisor_nurse'] },
  admissions: { label: 'Admissions', roles: ['admitting_staff', 'supervisor_nurse'] },
  rooms: { label: 'Room Management', roles: ['hospital_admin'] },
  staff: { label: 'Staff Accounts', roles: ['hospital_admin'] },
  audit: { label: 'Audit Log', roles: ['admitting_staff', 'supervisor_nurse', 'hospital_admin'] },
};
const REFRESH_MS = 15000;

const state = { user: null, view: null, token: 0, timer: null, types: null, apiFault: null, loading: false };
const appEl = document.getElementById('app');
const dialogRoot = document.getElementById('dialog-root');
const toastRegion = document.getElementById('toast-region');

// ------------------------------------------------------------------ helpers

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// Sound and touch feedback (docs/audio.js). Every call is safe when the module is missing, muted or unsupported.
// A specific cue (success, error, toggle...) always wins over the generic press click: snd() stamps lastCueAt
// and the generic click, deferred by one tick, is dropped when a specific cue played during the same activation.
let lastCueAt = 0;
function snd(name, arg) {
  if (name !== 'click' && name !== 'denied') lastCueAt = performance.now();
  try { if (window.OccuAudio && typeof window.OccuAudio[name] === 'function') window.OccuAudio[name](arg); } catch (e) { /* sound is optional */ }
  if (name === 'error') haptic(25);
}
function haptic(ms) {
  try { if (window.OccuAudio && typeof window.OccuAudio.haptic === 'function') window.OccuAudio.haptic(ms); } catch (e) { /* haptics are optional */ }
}
const soundOn = () => { try { return !(window.OccuAudio && window.OccuAudio.isMuted()); } catch (e) { return true; } };
function soundToggleHtml() {
  const on = soundOn();
  return `<button type="button" class="button button--secondary sound-toggle" data-sound-toggle aria-pressed="${on}">Sound: ${on ? 'On' : 'Off'}</button>`;
}
function paintSoundToggles() {
  const on = soundOn();
  $$('[data-sound-toggle]').forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.textContent = `Sound: ${on ? 'On' : 'Off'}`; });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-sound-toggle]');
  if (!b || !window.OccuAudio) return;
  window.OccuAudio.toggleMuted();
  paintSoundToggles();
  snd('toggle', soundOn());
});
// Another tab or the toggle itself changed the mute state.
try { if (window.OccuAudio) window.OccuAudio.onChange(paintSoundToggles); } catch (e) { /* sound is optional */ }

// Background music (docs/audio.js). On by default after the first gesture unless the user saved an explicit off.
// The button stores the choice; audio.js starts it. While the browser still blocks audio a small hint says how to start it.
const musicOn = () => { try { return !!(window.OccuAudio && window.OccuAudio.isMusicOn && window.OccuAudio.isMusicOn()); } catch (e) { return false; } };
const musicBlocked = () => { try { return !!(window.OccuAudio && window.OccuAudio.isMusicBlocked && window.OccuAudio.isMusicBlocked()); } catch (e) { return false; } };
// Icon is an inline SVG (no text) so the button text stays exactly "Music: On" or "Music: Off". A slash marks Off.
const musicLabel = (on) => `<svg class="music-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12V3l7-1.5V10"/><circle cx="4.5" cy="12" r="1.6"/><circle cx="11.5" cy="10" r="1.6"/>${on ? '' : '<path d="M2 2l12 12"/>'}</svg>Music: ${on ? 'On' : 'Off'}`;
function musicToggleHtml() {
  const on = musicOn();
  return `<button type="button" class="button button--secondary music-toggle" data-music-toggle aria-pressed="${on}" style="min-height:44px;min-width:44px">${musicLabel(on)}</button><span class="music-hint" data-music-hint role="status" aria-live="polite" style="font-size:.8125rem;color:var(--muted)"${musicBlocked() ? '' : ' hidden'}>${musicBlocked() ? 'Tap anywhere to start music' : ''}</span>`;
}
function paintMusicToggles() {
  const on = musicOn();
  $$('[data-music-toggle]').forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.innerHTML = musicLabel(on); });
  const blocked = musicBlocked();
  $$('[data-music-hint]').forEach((h) => { h.hidden = !blocked; h.textContent = blocked ? 'Tap anywhere to start music' : ''; });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-music-toggle]');
  if (!b) return;
  try { if (window.OccuAudio && window.OccuAudio.toggleMusic) window.OccuAudio.toggleMusic(); } catch (err) { /* music is optional */ }
  paintMusicToggles();
  snd('toggle', musicOn());
});
try { if (window.OccuAudio && window.OccuAudio.onMusicChange) window.OccuAudio.onMusicChange(paintMusicToggles); } catch (e) { /* music is optional */ }
try { if (window.OccuAudio && window.OccuAudio.onMusicBlockedChange) window.OccuAudio.onMusicBlockedChange(paintMusicToggles); } catch (e) { /* music is optional */ }

// Theme: System (follow the OS), Light or Dark. Stored in occuaid_theme; the inline script in index.html applies it
// before first paint, this keeps it in sync afterwards. System removes data-theme so the CSS media query decides.
const THEME_KEY = 'occuaid_theme';
const THEMES = ['system', 'light', 'dark'];
const THEME_LABEL = { system: 'System', light: 'Light', dark: 'Dark' };
function currentTheme() {
  try { const t = localStorage.getItem(THEME_KEY); return THEMES.includes(t) ? t : 'system'; } catch (e) { return 'system'; }
}
function applyTheme(t) {
  const root = document.documentElement;
  if (t === 'light' || t === 'dark') root.setAttribute('data-theme', t); else root.removeAttribute('data-theme');
  // Browser chrome colour follows a forced theme; System restores the media-matched pair.
  $$('meta[name="theme-color"]').forEach((m) => {
    if (!m.dataset.content) m.dataset.content = m.getAttribute('content');
    m.setAttribute('content', t === 'dark' ? '#0c0c0f' : t === 'light' ? '#ffffff' : m.dataset.content);
  });
}
function themeToggleAttrs(t) {
  const next = THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
  return { label: `Theme: ${THEME_LABEL[t]}`, aria: `Theme: ${THEME_LABEL[t]}. Activate to switch to ${THEME_LABEL[next]}.` };
}
function themeToggleHtml() {
  const t = currentTheme();
  const a = themeToggleAttrs(t);
  return `<button type="button" class="button button--secondary theme-toggle" data-theme-toggle data-theme-state="${t}" aria-label="${esc(a.aria)}">${esc(a.label)}</button>`;
}
function paintThemeToggles() {
  const t = currentTheme();
  const a = themeToggleAttrs(t);
  $$('[data-theme-toggle]').forEach((b) => { b.dataset.themeState = t; b.setAttribute('aria-label', a.aria); b.textContent = a.label; });
}
function setTheme(t) {
  try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* private mode: applies for this page only */ }
  applyTheme(t);
  paintThemeToggles();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-theme-toggle]');
  if (!b) return;
  const t = THEMES[(THEMES.indexOf(b.dataset.themeState || currentTheme()) + 1) % THEMES.length];
  setTheme(t);
  snd('toggle', t);
});
// Another tab changed the theme.
window.addEventListener('storage', (e) => { if (e.key === THEME_KEY) { applyTheme(currentTheme()); paintThemeToggles(); } });
applyTheme(currentTheme());
document.addEventListener('change', (e) => {
  if (e.target && e.target.matches && e.target.matches('select')) snd('pop');
});

// Universal press feedback: one delegated set of listeners for every activatable control.
const CHOICE_LABEL = 'label:has(input[type="checkbox"], input[type="radio"])';
const PRESSABLE = `button, [role="button"], [role="tab"], a[href], summary, ${CHOICE_LABEL}, .dup-row--disabled`;
const isDenied = (el) => el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('dup-row--disabled')
  || (el.matches(CHOICE_LABEL) && !!el.querySelector('input:disabled'));
const isBusy = (el) => el.getAttribute('aria-busy') === 'true';
const PRESS_MIN_MS = 90; // keep the pressed look visible long enough to register on a quick tap
let pressedEl = null;
let pressedAt = 0;
function releasePress(now) {
  const el = pressedEl;
  if (!el) return;
  pressedEl = null;
  const wait = now ? 0 : Math.max(0, PRESS_MIN_MS - (performance.now() - pressedAt));
  setTimeout(() => el.classList.remove('is-pressed'), wait);
}
function startPress(el) {
  releasePress(true);
  pressedEl = el;
  pressedAt = performance.now();
  el.classList.add('is-pressed');
}
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest && e.target.closest(PRESSABLE);
  if (!el) return;
  if (isDenied(el)) { if (!isBusy(el)) snd('denied'); return; }
  startPress(el);
  haptic(10);
}, true);
['pointerup', 'pointercancel'].forEach((t) => document.addEventListener(t, () => releasePress(false), true));
document.addEventListener('pointerout', (e) => {
  if (pressedEl && pressedEl.contains(e.target) && !pressedEl.contains(e.relatedTarget)) releasePress(false);
}, true);
document.addEventListener('keydown', (e) => {
  if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
  const el = e.target.closest && e.target.closest('button, [role="button"], [role="tab"], a[href], summary');
  if (el && !isDenied(el)) startPress(el);
}, true);
document.addEventListener('keyup', () => releasePress(false), true);
window.addEventListener('blur', () => releasePress(true));
document.addEventListener('click', (e) => {
  const t = e.target;
  if (!t || !t.closest) return;
  if (t.matches('input[type="checkbox"]')) { snd('toggle', t.checked); return; }
  if (t.matches('input[type="radio"]')) { snd('toggle', true); return; }
  const el = t.closest(PRESSABLE);
  if (!el || el.matches(CHOICE_LABEL)) return; // the input's own click makes the sound
  if (isDenied(el)) { if (e.detail === 0 && !isBusy(el)) snd('denied'); return; }
  const at = performance.now();
  setTimeout(() => { if (lastCueAt < at) snd('click'); }, 0);
}, true);

const fx = (fn) => { try { if (window.OccuFx) fn(window.OccuFx); } catch (e) { /* effects never break the app */ } };
function toast(message, kind = 'ok') {
  snd(kind === 'err' ? 'error' : 'success');
  const el = document.createElement('div');
  el.className = 'toast toast--' + (kind === 'err' ? 'err' : 'ok');
  el.textContent = message;
  toastRegion.appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 7000 : 4000);
}

let USE_API = !!(window.OCCUAID_CONFIG && window.OCCUAID_CONFIG.mode === 'api');
// SHARED: the site runs on a shared-storage function (api/health says shared:true). Detected at boot when the mode is 'store'.
let SHARED = false;

async function detectShared() {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 2500);
  try {
    const res = await fetch('api/health', { cache: 'no-store', credentials: 'same-origin', signal: ctl.signal });
    if (res.status !== 200) return false;
    const data = await res.json();
    return !!data && data.shared === true;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(t);
  }
}
// Reset Demo Data and Load Simulated Data are offered only where the site declares a demo environment. The server checks again.
const IS_DEMO = !!(window.OCCUAID_CONFIG && window.OCCUAID_CONFIG.env === 'demo');

// Mascots and the fault boundary are optional: the app works the same if mascots.js is blocked.
const M = window.Mascots || null;
function noteApi(out, method, ms) {
  if (!M) return;
  M.setSource(USE_API ? 'server' : 'local');
  M.noteRoundTrip(ms);
  const dbSetup = out.status === 503 && out.data && out.data.error === 'database_not_configured';
  if (out.status === 200 && method === 'GET') M.noteRefresh();
  if (dbSetup || out.status === 401) return; // handled by the setup and sign-in screens
  // Only the requests that load a page can break it. Lookups (a 404 such as an unknown badge), the 15s poll and
  // mutations are handled by their callers, and unknown routes are reported by navigate().
  if (!state.loading || !state.user || out.status === 404) return;
  const info = M.fault.report({ status: out.status });
  if (info) state.apiFault = info;
}

async function api(method, path, body) {
  let res;
  let data;
  const t0 = performance.now();
  if (USE_API) {
    const headers = {};
    if (method !== 'GET') headers['X-Requested-With'] = 'occuaid';
    const opts = { method, headers, credentials: 'same-origin', cache: 'no-store' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    try {
      // Relative URL so the app also works under a sub-path.
      res = await fetch(path.replace(/^\//, ''), opts);
    } catch (e) {
      return { status: 0, data: { error: 'Cannot reach the server. Check your connection and try again.' }, handled: false };
    }
    data = await res.json().catch(() => ({}));
  } else {
    res = await window.OccuaidStore.request(method, path, body);
    data = res.data;
  }
  const out = { status: res.status, data, handled: false };
  noteApi(out, method, performance.now() - t0);
  if (res.status === 503 && data.error === 'database_not_configured') {
    out.handled = true;
    renderSetup();
  } else if (res.status === 401 && path !== '/api/auth/login' && state.user) {
    out.handled = true;
    state.user = null;
    renderLogin('Your session has ended. Sign in again.');
  }
  return out;
}

const errMsg = (r) => {
  if (r.data && (r.data.message || r.data.error)) return r.data.message || r.data.error;
  if (r.status === 404) return 'Hmm, we could not find that. Redeploy the site, then hard-refresh (Ctrl+Shift+R).';
  if (r.status >= 500) return `Hmm, the server hit a snag (error ${r.status}). Try again in a moment, or open /api/health?deep=1 on this site for details.`;
  if (r.status >= 400) return `Hmm, that did not go through (error ${r.status}). Hard-refresh (Ctrl+Shift+R) and try again.`;
  return 'Hmm, that did not go through. Try again in a moment.';
};

function badgeFor(status) {
  const map = {
    Available: ['available', '\u2713'],
    'Near Full': ['warning', '\u25D0'],
    Full: ['full', '\u25A0'],
    'Under Maintenance': ['maintenance', '\u2692'],
  };
  const [cls, glyph] = map[status] || ['maintenance', '\u2022'];
  return `<span class="status-badge status-badge--${cls}"><span class="status-glyph" aria-hidden="true">${glyph}</span>${esc(status)}</span>`;
}
function cardClass(status) {
  return { Available: 'available', 'Near Full': 'warning', Full: 'full', 'Under Maintenance': 'maintenance' }[status] || 'maintenance';
}
function patientStatusBadge(status) {
  const map = {
    AWAITING_PLACEMENT: ['awaiting', '\u29D7', 'Awaiting Placement'],
    ADMITTED: ['admitted', '\u2713', 'Admitted'],
    DISCHARGED: ['done', '\u2192', 'Discharged'],
  };
  const [cls, glyph, label] = map[status] || ['done', '\u2022', status];
  return `<span class="status-badge status-badge--${cls}"><span class="status-glyph" aria-hidden="true">${glyph}</span>${label}</span>`;
}
function admissionBadges(a) {
  const map = {
    AWAITING_PLACEMENT: ['awaiting', '\u29D7', 'Awaiting Placement'],
    ADMITTED: ['admitted', '\u2713', 'Active'],
    DISCHARGED: ['done', '\u2192', 'Discharged'],
  };
  const [cls, glyph, label] = map[a.status] || ['done', '\u2022', a.status];
  let html = `<span class="status-badge status-badge--${cls}"><span class="status-glyph" aria-hidden="true">${glyph}</span>${label}</span>`;
  if (a.moved_count > 0) {
    html += ` <span class="status-badge status-badge--moved"><span class="status-glyph" aria-hidden="true">\u21C4</span>Moved${a.moved_count > 1 ? ' x' + a.moved_count : ''}</span>`;
  }
  return html;
}
const fullName = (p) => `${p.first_name} ${p.last_name}`;
const yesNo = (b) => (b ? 'Yes' : 'No');
const splitAmenities = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const dash = (v) => (v === null || v === undefined || v === '' ? '\u2014' : esc(v));

async function roomTypes() {
  if (state.types) return state.types;
  const r = await api('GET', '/api/room-types');
  if (r.status === 200) state.types = r.data;
  return state.types || [];
}

// ------------------------------------------------------------------ dialogs

let activeDialog = null;

function openDialog({ title, html, wide = false, alert = false }) {
  if (activeDialog) activeDialog.close(false);
  snd('pop');
  const opener = document.activeElement;
  const shell = document.createElement('div');
  shell.className = 'modal-shell';
  shell.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal-panel${wide ? ' modal-panel--wide' : ''}" role="${alert ? 'alertdialog' : 'dialog'}" aria-modal="true" aria-labelledby="dlg-title">
      <div class="modal-header">
        <h2 class="modal-title" id="dlg-title">${esc(title)}</h2>
        <button type="button" class="icon-button" data-close aria-label="Close dialog">\u00D7</button>
      </div>
      <div class="dlg-body">${html}</div>
    </div>`;
  const panel = $('.modal-panel', shell);
  panel.setAttribute('tabindex', '-1');
  dialogRoot.appendChild(shell);
  appEl.inert = true;
  appEl.setAttribute('aria-hidden', 'true');

  const focusables = () => $$('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])', panel)
    .filter((el) => el.offsetParent !== null);
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); dlg.close(); return; }
    if (e.key !== 'Tab') return;
    const f = focusables();
    if (!f.length) { e.preventDefault(); panel.focus(); return; }
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey);
  const dlg = {
    shell,
    panel,
    body: $('.dlg-body', panel),
    focusFirst() { const f = focusables().filter((el) => !el.hasAttribute('data-close')); (f[0] || panel).focus(); },
    close(restore = true) {
      document.removeEventListener('keydown', onKey);
      shell.remove();
      appEl.inert = false;
      appEl.removeAttribute('aria-hidden');
      if (activeDialog === dlg) activeDialog = null;
      if (restore && opener && document.contains(opener)) opener.focus();
    },
  };
  $('[data-close]', panel).addEventListener('click', () => dlg.close());
  activeDialog = dlg;
  return dlg;
}

function setFieldErrors(panel, errors) {
  $$('.field-error[data-err]', panel).forEach((p) => { p.textContent = ''; p.hidden = true; });
  $$('[aria-invalid]', panel).forEach((el) => { el.removeAttribute('aria-invalid'); });
  const loose = [];
  for (const [key, msg] of Object.entries(errors || {})) {
    const p = $(`.field-error[data-err="${key}"]`, panel);
    if (p) {
      p.textContent = msg;
      p.hidden = false;
      const input = $(`[name="${key}"]`, panel);
      if (input) input.setAttribute('aria-invalid', 'true');
    } else {
      loose.push(msg);
    }
  }
  if (Object.keys(errors || {}).length) { snd('error'); fx((f) => f.shake(panel.closest('.modal-panel') || panel)); }
  const first = $('[aria-invalid="true"]', panel);
  if (first) first.focus();
  return loose;
}
const errSlot = (key) => `<p class="field-error" data-err="${key}" role="alert" hidden></p>`;

/** Password input with a Show/Hide eye button. The button is a real toggle (aria-pressed) with a 44px target. */
function passwordField(label, name, id, autocomplete, hint = '') {
  return `<div class="field-label"><label for="${id}">${esc(label)}</label>
    <div class="pw-wrap">
      <input class="field-control" name="${name}" id="${id}" type="password" autocomplete="${autocomplete}" required />
      <button type="button" class="pw-toggle" data-pw-toggle="${id}" aria-pressed="false" aria-label="Show password">
        <svg class="pw-eye" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="pw-slash" d="M4 4l16 16"/></svg>
      </button>
    </div>
    ${hint ? `<small class="subtle">${hint}</small>` : ''}${errSlot(name)}</div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-pw-toggle]');
  if (!b) return;
  const input = document.getElementById(b.dataset.pwToggle);
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.setAttribute('aria-pressed', String(show));
  b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  snd('toggle', show);
});

function setAlert(panel, kind, html) {
  const box = $('[data-alert]', panel);
  if (!box) return;
  if (!html) { box.className = ''; box.innerHTML = ''; return; }
  box.className = 'alert alert--' + kind;
  if (kind === 'err') fx((f) => f.shake(box));
  box.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  box.innerHTML = html;
}

function setPending(btn, pending, label) {
  btn.disabled = pending;
  if (label) btn.textContent = label;
  btn.setAttribute('aria-busy', pending ? 'true' : 'false');
}

// ------------------------------------------------------------------ top level screens

function stopPolling() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  clearTimeout(pollTimer);
  pollTimer = null;
}

function renderSetup() {
  stopPolling();
  if (activeDialog) activeDialog.close(false);
  appEl.innerHTML = `
    <main id="main-content" class="auth-wrap" tabindex="-1">
      <section class="auth-card" aria-labelledby="setup-title">
        <span class="brand"><span class="brand-mark" aria-hidden="true">+</span><span>Occu<span class="brand-word-accent">aid</span></span></span>
        <h1 id="setup-title">Database setup required</h1>
        <p class="page-intro">The server cannot reach its MySQL database, so nobody can sign in yet. An administrator needs to set these environment variables on the host and redeploy:</p>
        <ol class="setup-list">
          <li>DB_HOST</li><li>DB_PORT</li><li>DB_NAME</li><li>DB_USER</li><li>DB_PASS</li><li>DB_SSL_CA (if the database requires TLS)</li>
        </ol>
        <p class="page-intro">The database schema must be loaded from <span class="font-mono">schema.mysql.sql</span>. The README has the full steps.</p>
        <button type="button" class="button button--primary" id="setup-retry">Try again</button>
      </section>
    </main>`;
  $('#setup-retry').addEventListener('click', boot);
}

// signin-rule:start (pure message builder, loaded by tests/signin-rule.test.mjs; mirrors LOGIN_MAX_FAILURES and LOGIN_LOCK_SECONDS in docs/store.js and php/auth.php)
const SIGNIN_MAX_FAILURES = 5;
const SIGNIN_LOCK_SECONDS = 30;
const SIGNIN_RULE_HINT = `${SIGNIN_MAX_FAILURES} wrong tries within 15 minutes pause sign-in for ${SIGNIN_LOCK_SECONDS} seconds. New staff passwords have 10 to 100 characters, with an upper case letter, a lower case letter, a digit and a symbol.`;
function signInRuleMessage(misses) {
  const base = 'That username and password did not match.';
  const left = SIGNIN_MAX_FAILURES - misses;
  // Tries made before this page opened or on another device also count on the server, so this is an upper bound.
  if (!(misses >= 1) || left < 1) return `${base} ${SIGNIN_MAX_FAILURES} wrong tries within 15 minutes start a ${SIGNIN_LOCK_SECONDS} second pause.`;
  return `${base} At most ${left} ${left === 1 ? 'try' : 'tries'} left before a ${SIGNIN_LOCK_SECONDS} second pause.`;
}
function signInLockMessage(left) {
  return `Too many failed sign-in attempts. Try again in ${left} second${left === 1 ? '' : 's'}. Sign-in pauses for ${SIGNIN_LOCK_SECONDS} seconds, then you can try again.`;
}
// signin-rule:end

function renderLogin(notice) {
  stopPolling();
  if (activeDialog) activeDialog.close(false);
  state.types = null;
  appEl.innerHTML = `
    <main id="main-content" class="auth-wrap" tabindex="-1">
      <section class="auth-card" aria-labelledby="login-title">
        <span class="brand brand--lockup"><span class="brand-mark" aria-hidden="true">+</span><span class="auth-mascot" data-mascot="aida_emblem"></span><span>Occu<span class="brand-word-accent">aid</span></span></span>
        <h1 id="login-title">Sign in</h1>
        <p class="page-intro">Hospital room and bed management for authorized staff.</p>
        <form id="login-form" class="form-stack" novalidate>
          <div data-alert></div>
          <label class="field-label">Username or email
            <input class="field-control" name="username" id="login-username" autocomplete="username" autocapitalize="none" spellcheck="false" required />
            ${errSlot('username')}
          </label>
          ${passwordField('Password', 'password', 'login-password', 'current-password', `<span id="login-rule-hint">${esc(SIGNIN_RULE_HINT)}</span>`)}
          <button type="submit" class="button button--primary" id="login-submit">Sign in</button>
        </form>
        <div class="auth-aux">
          <button type="button" class="button button--secondary" id="staff-reg-open">Register staff account</button>
          ${soundToggleHtml()}
          ${themeToggleHtml()}
          ${musicToggleHtml()}
        </div>
        ${IS_DEMO ? `<form id="badge-form" class="auth-badge" novalidate>
          <label class="field-label" for="badge-uid">Quick Tap badge (demo)</label>
          <div class="badge-row">
            <input class="field-control" id="badge-uid" name="uid" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Badge UID" aria-describedby="badge-hint" />
            <button type="submit" class="button button--secondary" id="badge-submit">Find username</button>
          </div>
          <p class="subtle" id="badge-hint">Fills in your username only. You still enter your password.</p>
        </form>` : ''}
      </section>
    </main>`;
  if (window.OccuLanding) { try { window.OccuLanding.mount(appEl, { mode: USE_API ? 'api' : SHARED ? 'shared' : 'static' }); } catch (e) { /* the plain card still works */ } }
  const form = $('#login-form');
  if (notice) setAlert(form, 'info', esc(notice));
  $('#login-username').focus();
  form.password.setAttribute('aria-describedby', 'login-rule-hint');
  let misses = 0;
  let missUser = '';
  $('#staff-reg-open').addEventListener('click', () => registerStaffDialog((message, username) => {
    form.username.value = username;
    setAlert(form, 'info', esc(message));
    form.password.focus();
  }));
  const badgeForm = $('#badge-form');
  if (badgeForm) {
    badgeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const uid = $('#badge-uid').value.trim();
      if (!uid) { setAlert(form, 'err', esc('Enter the badge UID first.')); snd('error'); return; }
      const r = await api('POST', '/api/auth/badge', { uid });
      if (r.handled) return;
      if (r.status === 200 && r.data.username) {
        setAlert(form, 'info', esc('Badge found. Enter your password to sign in.'));
        form.username.value = r.data.username;
        form.password.focus();
        snd('success');
      } else {
        setAlert(form, 'err', esc(r.status === 404 ? 'We could not find that badge. Check the number and try again.' : errMsg(r)));
        snd('error');
      }
    });
  }

  // Sign-in lock: the button stays disabled and the message counts down until the lock ends.
  let lockTimer = null;
  const remember = (name) => { try { name ? localStorage.setItem(LOCK_USER_KEY, name) : localStorage.removeItem(LOCK_USER_KEY); } catch (e) { /* storage unavailable */ } };
  function endLock() {
    clearInterval(lockTimer);
    lockTimer = null;
    remember('');
    setAlert(form, 'err', '');
    setPending($('#login-submit'), false, 'Sign in');
  }
  function startLock(seconds, username) {
    clearInterval(lockTimer);
    remember(username);
    misses = 0;
    let announced = false;
    const deadline = Date.now() + seconds * 1000;
    const btn = $('#login-submit');
    snd('error');
    const tick = () => {
      const left = Math.ceil((deadline - Date.now()) / 1000);
      if (left <= 0) { endLock(); return; }
      setPending(btn, true, 'Sign in');
      setAlert(form, 'err', esc(signInLockMessage(left)));
      // Announce the start of the lock once (assertive); later ticks update silently as a timer.
      if (announced) { const box = $('[data-alert]', form); box.setAttribute('role', 'timer'); box.removeAttribute('aria-live'); }
      announced = true;
    };
    tick();
    lockTimer = setInterval(tick, 250);
  }
  async function restoreLock(username) {
    if (!username) return;
    const r = await api('GET', '/api/auth/lockout?username=' + encodeURIComponent(username));
    if (r.status === 200 && r.data.locked && r.data.retry_after_seconds > 0) startLock(r.data.retry_after_seconds, username);
    else if (r.status === 200 && lockTimer === null) remember('');
  }
  let remembered = '';
  try { remembered = localStorage.getItem(LOCK_USER_KEY) || ''; } catch (e) { /* storage unavailable */ }
  if (remembered) { form.username.value = remembered; restoreLock(remembered); }
  form.username.addEventListener('change', () => { if (lockTimer === null) restoreLock(form.username.value.trim()); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = form.username.value.trim();
    const password = form.password.value;
    const errors = {};
    if (!username) errors.username = 'Enter your username or email.';
    if (!password) errors.password = 'Enter your password.';
    setAlert(form, 'err', '');
    const loose = setFieldErrors(form, errors);
    if (Object.keys(errors).length) return;
    const btn = $('#login-submit');
    if (btn.disabled) return;
    setPending(btn, true, 'Signing in...');
    const r = await api('POST', '/api/auth/login', { username, password });
    if (r.handled) return;
    if (r.status === 200) {
      clearInterval(lockTimer);
      remember('');
      misses = 0;
      state.user = r.data.user;
      snd('success');
      startApp();
      return;
    }
    snd('error');
    form.password.value = '';
    if (r.status === 429 && r.data.retry_after_seconds > 0) { startLock(r.data.retry_after_seconds, username); form.password.focus(); return; }
    setPending(btn, false, 'Sign in');
    if (r.status === 401) {
      if (missUser !== username.toLowerCase()) { missUser = username.toLowerCase(); misses = 0; }
      misses += 1;
      setAlert(form, 'err', esc(signInRuleMessage(misses)));
      // A wrong password is not urgent: announce politely instead of the default assertive alert.
      const box = $('[data-alert]', form);
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
    } else setAlert(form, 'err', esc(errMsg(r)));
    if (loose.length) setAlert(form, 'err', esc(loose[0]));
    form.password.value = '';
    form.password.focus();
  });
}

function renderShell() {
  const u = state.user;
  const links = Object.entries(ROUTES).filter(([, r]) => r.roles.includes(u.role))
    .map(([key, r]) => `<li><a href="#${key}" data-route="${key}">${esc(r.label)}</a></li>`).join('');
  appEl.innerHTML = `
    <header class="site-header">
      <div class="site-header__bar">
        <span class="brand"><span class="brand-mark" aria-hidden="true">+</span><span>Occu<span class="brand-word-accent">aid</span></span></span>
        <div class="user-box">
          <span class="user-name" id="user-name">${esc(u.full_name)}</span>
          <span class="role-badge" id="role-badge">${esc(ROLES[u.role] || u.role)}</span>
          ${soundToggleHtml()}
          ${themeToggleHtml()}
          ${musicToggleHtml()}
          <button type="button" class="button button--secondary" id="logout-btn">Log out</button>
        </div>
      </div>
      <nav class="site-nav" aria-label="Main navigation"><ul>${links}</ul></nav>
    </header>
    <main id="main-content" class="view" tabindex="-1"></main>
    ${SHARED ? '<p class="shared-note" id="shared-note" aria-label="Data is shared across devices">Shared across devices</p>' : ''}`;
  if (window.OccuLayout) window.OccuLayout.mount({ role: u.role, routes: ROUTES });
  $('#logout-btn').addEventListener('click', async () => {
    await api('POST', '/api/auth/logout', {});
    state.user = null;
    history.replaceState(null, '', location.pathname);
    renderLogin();
  });
}

function startApp() {
  renderShell();
  if (!location.hash || location.hash === '#') history.replaceState(null, '', '#home');
  navigate();
  stopPolling();
  if (SHARED) { startVersionPolling(); return; }
  state.timer = setInterval(() => {
    if (state.user && !document.hidden && state.view && state.view.refresh) state.view.refresh(true);
  }, REFRESH_MS);
}

// Shared mode: poll the cheap version endpoint, refresh the open view only when it changed.
const POLL_MS = 4000;
const POLL_IDLE_MS = 30000;
const IDLE_AFTER_MS = 120000;
let lastVersion = null;
let lastInput = Date.now();
let pollBusy = false;
let pollTimer = null;

async function pollVersion() {
  if (pollBusy || !SHARED || !state.user || document.hidden) return;
  pollBusy = true;
  try {
    const r = await api('GET', '/api/version');
    if (r.handled || r.status !== 200 || !r.data) return;
    const v = r.data.version;
    if (lastVersion !== null && v !== lastVersion && state.user && state.view && state.view.refresh) state.view.refresh(true);
    lastVersion = v;
  } finally {
    pollBusy = false;
  }
}
function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = null;
  if (!SHARED || !state.user) return;
  const idle = Date.now() - lastInput > IDLE_AFTER_MS;
  pollTimer = setTimeout(async () => {
    await pollVersion();
    schedulePoll();
  }, idle ? POLL_IDLE_MS : POLL_MS);
}
function startVersionPolling() {
  lastVersion = null;
  lastInput = Date.now();
  pollVersion().then(schedulePoll);
}
function noteInput() {
  const wasIdle = Date.now() - lastInput > IDLE_AFTER_MS;
  lastInput = Date.now();
  if (wasIdle && SHARED && state.user) { pollVersion().then(schedulePoll); }
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, noteInput, { passive: true, capture: true }));
function pollNow() {
  if (!SHARED || !state.user || document.hidden) return;
  pollVersion().then(schedulePoll);
}
window.addEventListener('focus', pollNow);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollNow(); });

async function boot() {
  appEl.innerHTML = '<p class="table-loading">Loading Occuaid...</p>';
  if (!USE_API && !SHARED && await detectShared()) { USE_API = true; SHARED = true; }
  const r = await api('GET', '/api/auth/me');
  if (r.handled) return;
  if (r.status === 200) {
    state.user = r.data.user;
    startApp();
  } else if (r.status === 401) {
    renderLogin();
  } else {
    appEl.innerHTML = `<main id="main-content" class="auth-wrap"><section class="auth-card"><h1>We could not load Occuaid</h1>
      <p class="page-intro">${esc(errMsg(r))}</p>${r.data && r.data.code ? `<p class="page-intro">Error code: ${esc(r.data.code)}. Open /api/health?deep=1 on this site for details.</p>` : ''}<button type="button" class="button button--primary" id="boot-retry">Try again</button></section></main>`;
    $('#boot-retry').addEventListener('click', boot);
  }
}

// ------------------------------------------------------------------ routing

function faultPanel(main, info, retry) {
  const c = M.COPY[info.kind] || M.COPY.script;
  main.innerHTML = `
    <section class="fault-panel halftone" role="alert" aria-labelledby="fault-title">
      <span class="fault-panel__mascot" data-mascot="${c.mascot}"></span>
      <h1 class="page-title" id="fault-title">${esc(c.title)}</h1>
      <p class="page-intro">${esc(c.body)}</p>
      <p class="fault-panel__bog">${esc(window.OccuFx && window.OccuFx.FAULT_LINE ? window.OccuFx.FAULT_LINE : "Something broke\u2014no worries, we're fixing it.")}</p>
      <button type="button" class="button button--primary" id="fault-retry">${esc(M.COPY.retry)}</button>
    </section>`;
  M.hydrate(main);
  $('#fault-retry', main).addEventListener('click', retry);
  fx((f) => f.shake($('.fault-panel', main)));
  state.view = null;
}

function showFault(input, retry) {
  if (!M || !state.user) return;
  const info = M.fault.report(input);
  const main = $('#main-content');
  if (!info || !main) return;
  state.token++;
  state.loading = false;
  closeDialogs();
  faultPanel(main, info, retry || navigate);
  main.focus({ preventScroll: true });
}

function closeDialogs() { if (activeDialog) activeDialog.close(false); }

function patchedNote(main) {
  const el = document.createElement('p');
  el.className = 'bog-patched';
  el.setAttribute('role', 'status');
  el.innerHTML = '<span data-mascot="bog_patched"></span><span>All patched up. Bog fixed it.</span>';
  M.hydrate(el);
  main.prepend(el);
  M.fault.onPatchedEnd(() => el.remove());
}

function navigate() {
  if (!state.user) return;
  const raw = (location.hash || '#home').slice(1);
  let name = raw;
  const unknown = !ROUTES[name];
  if (unknown && M && raw && raw !== 'home') {
    // An unknown route is a 404: say so instead of silently showing Home.
    $$('.site-nav a').forEach((a) => a.removeAttribute('aria-current'));
    document.title = 'Page not found - Occuaid';
    if (window.OccuLayout) window.OccuLayout.route(null);
    state.apiFault = null;
    showFault({ status: 404 }, () => { location.hash = '#home'; });
    return;
  }
  if (unknown) name = 'home';
  if (!ROUTES[name].roles.includes(state.user.role)) {
    toast(`${ROUTES[name].label} is not part of your role. Pick a page from the menu.`, 'err');
    name = 'home';
    history.replaceState(null, '', '#home');
  }
  $$('.site-nav a').forEach((a) => {
    if (a.dataset.route === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (window.OccuLayout) window.OccuLayout.route(name);
  const main = $('#main-content');
  state.token++;
  const token = state.token;
  state.apiFault = null;
  state.loading = true;
  document.title = `${ROUTES[name].label} - Occuaid`;
  try {
    fx((f) => f.enter(main));
    const view = VIEWS[name](main, state.token);
    state.view = view;
    const done = Promise.resolve(view.refresh(false)).then(() => {
      if (stale(token)) return;
      state.loading = false;
      if (!M) return;
      if (state.apiFault) { const f = state.apiFault; state.apiFault = null; showFault({ status: f.kind === 'offline' ? 0 : f.kind === 'notfound' ? 404 : 500 }); return; }
      if (M.fault.recover()) patchedNote(main);
    });
    done.catch((e) => { if (!stale(token)) showFault({ script: true, error: e }); else console.error(e); });
  } catch (e) {
    state.loading = false;
    if (!M) throw e;
    showFault({ script: true, error: e });
    return;
  }
  main.focus({ preventScroll: true });
  if (M) window.dispatchEvent(new CustomEvent('routechange', { detail: { name, role: state.user ? state.user.role : null } }));
}
window.addEventListener('hashchange', navigate);
if (M) {
  // Offline is only a problem when data comes from the server. Say so without wiping the page or any open form.
  window.addEventListener('offline', () => { if (USE_API && state.user) toast('You are offline. Changes will not save until you reconnect.', 'err'); });
  window.addEventListener('online', () => { if (USE_API && state.user) toast('Back online.'); if (M.fault.current() && state.user) navigate(); });
  // Only real script errors replace the page. Benign notices (no e.error) and stray rejected promises just get a toast.
  window.addEventListener('error', (e) => { if (state.user && e.error instanceof Error) showFault({ script: true, error: e.error }); });
  window.addEventListener('unhandledrejection', (e) => { if (state.user) toast('Something went wrong in the background. Your page is unchanged.', 'err'); });
  M.favicon();
}

const stale = (token) => token !== state.token || !state.user;

// ------------------------------------------------------------------ registration

function manilaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
}
function validateRegistration(v) {
  const e = {};
  const nameRe = /^[\p{L}\p{M}][\p{L}\p{M}' \u2019.-]*$/u;
  for (const [key, label] of [['first_name', 'First name'], ['last_name', 'Last name']]) {
    const s = v[key].trim().replace(/\s+/g, ' ');
    if (!s) e[key] = `${label} is required.`;
    else if (s.length > 60) e[key] = `${label} must be 60 characters or fewer.`;
    else if (!nameRe.test(s)) e[key] = `${label} may contain letters, spaces, periods, hyphens and apostrophes only.`;
  }
  const b = v.birth_date.trim();
  if (!b) e.birth_date = 'Birth date is required.';
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(b) || Number.isNaN(Date.parse(b + 'T00:00:00Z')) || new Date(b + 'T00:00:00Z').toISOString().slice(0, 10) !== b) e.birth_date = 'Enter a valid birth date (YYYY-MM-DD).';
  else if (b > manilaToday()) e.birth_date = 'Birth date cannot be in the future.';
  else if (b < '1900-01-01') e.birth_date = 'Birth date cannot be before 1900.';
  if (v.sex !== 'Male' && v.sex !== 'Female') e.sex = 'Select Male or Female.';
  const c = v.contact_number.replace(/[\s\-().]/g, '');
  if (!c) e.contact_number = 'Contact number is required.';
  else if (!/^09\d{9}$/.test(c) && !/^\+?639\d{9}$/.test(c)) e.contact_number = 'Enter a valid mobile number, for example 09171234567. Digits only.';
  return e;
}

// ------------------------------------------------------------------ condition component

/** The one condition control used by Register Patient and Move Patient. Three checkboxes with icon and text:
    Stable (green), Contagious / Infectious (orange), Critical (red). Rules live in wireCondition. */
function conditionFieldset(flags, legend) {
  const f = flags || {};
  const opt = (key, cls, icon, title, hint) => `
    <label class="cond-option cond-option--${cls}">
      <input type="checkbox" name="${key}" data-cond-input="${key}" ${f[key] ? 'checked' : ''} />
      <span class="cond-icon" aria-hidden="true">${icon}</span>
      <span class="cond-text"><span class="cond-title">${title}</span><small>${hint}</small></span>
    </label>`;
  return `<fieldset class="cond" name="condition" tabindex="-1" data-condition>
    <legend>${esc(legend || 'Patient condition')}</legend>
    <div class="cond-grid">
      ${opt('is_stable', 'stable', '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>', 'Stable Condition', 'Routine care. Clears the other two.')}
      ${opt('is_contagious', 'contagious', '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" focusable="false"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="9"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/></svg>', 'Contagious / Infectious Condition', 'Can be combined with Critical.')}
      ${opt('is_critical', 'critical', '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M12 4v16M4 12h16"/></svg>', 'Critical Condition', 'Can be combined with Contagious.')}
    </div>
    ${errSlot('condition')}
  </fieldset>`;
}

/** Applies the exclusion rules. Stable checked: the two flags are cleared and disabled. Either flag checked: Stable is
    cleared and disabled. Both flags can be on together. Nothing checked: all three are enabled and none is chosen. */
function wireCondition(root, onChange) {
  const set = $('[data-condition]', root);
  const st = $('[name="is_stable"]', set);
  const co = $('[name="is_contagious"]', set);
  const cr = $('[name="is_critical"]', set);
  const apply = (changed) => {
    if (changed === st && st.checked) { co.checked = false; cr.checked = false; }
    if ((changed === co || changed === cr) && (co.checked || cr.checked)) st.checked = false;
    st.disabled = co.checked || cr.checked;
    co.disabled = st.checked;
    cr.disabled = st.checked;
    set.removeAttribute('aria-invalid');
  };
  set.addEventListener('change', (e) => {
    apply(e.target);
    $('[data-err="condition"]', set).hidden = true;
    if (onChange) onChange(api_.get());
  });
  const api_ = {
    get: () => ({ is_stable: st.checked, is_contagious: co.checked, is_critical: cr.checked }),
    chosen: () => st.checked || co.checked || cr.checked,
  };
  apply(null);
  return api_;
}

const DUPLICATE_WARNING = 'A patient with the same name and date of birth already exists. Please verify whether this is an existing patient or a different individual.';

function registerPatientDialog(onDone) {
  const dlg = openDialog({
    title: 'Register Patient',
    html: `
      <p class="modal-help">Registration creates an admission that waits for a nurse to assign a room and bed.</p>
      <form id="reg-form" class="form-stack" novalidate>
        <div data-alert></div>
        <div class="form-grid">
          <label class="field-label">First name<input class="field-control" name="first_name" autocomplete="off" required />${errSlot('first_name')}</label>
          <label class="field-label">Last name<input class="field-control" name="last_name" autocomplete="off" required />${errSlot('last_name')}</label>
          <label class="field-label">Birth date<input class="field-control" type="date" name="birth_date" min="1900-01-01" required />${errSlot('birth_date')}</label>
          <label class="field-label">Sex
            <select class="field-control" name="sex" required><option value="">Select</option><option>Male</option><option>Female</option></select>
            ${errSlot('sex')}
          </label>
        </div>
        <label class="field-label">Contact number<input class="field-control" name="contact_number" inputmode="tel" autocomplete="off" placeholder="09171234567" required />${errSlot('contact_number')}</label>
        ${conditionFieldset(null, 'Patient condition')}
        <div id="dup-step" hidden></div>
        <div class="form-actions">
          <button type="button" class="button button--secondary" data-cancel>Cancel</button>
          <button type="submit" class="button button--primary" id="reg-submit">Register Patient</button>
        </div>
      </form>`,
  });
  const form = $('#reg-form', dlg.panel);
  const cond = wireCondition(form);
  const submit = $('#reg-submit', dlg.panel);
  const step = $('#dup-step', dlg.panel);
  let dupMatches = null; // set while the duplicate resolution step is shown
  let dupMode = null; // null (nothing chosen), 'existing' or 'new'. Only this mode decides what is sent.
  let dupPick = null; // the chosen existing patient's numeric id, only ever set in 'existing' mode
  const hideDup = () => {
    if (!dupMatches) return;
    dupMatches = null;
    dupMode = null;
    dupPick = null;
    step.hidden = true;
    step.innerHTML = '';
    submit.disabled = false;
    submit.textContent = 'Register Patient';
    setAlert(form, 'info', '');
  };
  /** Confirm stays disabled until a mode is chosen, and in 'existing' mode until one record is picked. */
  const syncDup = () => {
    submit.disabled = !dupMode || (dupMode === 'existing' && !dupPick);
    const wrap = $('#dup-list', step);
    wrap.hidden = dupMode !== 'existing';
    $$('input[name=dup_match]', step).forEach((r) => { r.checked = dupMode === 'existing' && Number(r.value) === dupPick; });
    $$('.dup-row', step).forEach((row) => row.classList.toggle('dup-row--selected', !!row.querySelector('input:checked')));
  };
  const setDupMode = (mode) => {
    if (mode !== dupMode) dupPick = null; // switching modes never carries a selection across
    dupMode = mode;
    setAlert(form, 'err', '');
    syncDup();
  };
  /** Resolution step: warning, then the two choices, then (only for Select an Existing Patient) the matching patients. */
  const showDup = (data) => {
    snd('warning');
    dupMatches = data.matches;
    dupMode = null;
    dupPick = null;
    const pickable = data.matches.some((m) => !m.has_open_admission);
    const n = data.matches.length;
    step.innerHTML = `
      <fieldset class="form-fieldset dup-step">
        <legend>Possible duplicate patient</legend>
        <p class="alert alert--warn" role="status">${esc(data.warning || DUPLICATE_WARNING)}</p>
        <div class="option-list dup-choices" role="radiogroup" aria-label="How to register this patient">
          <label class="option${pickable ? '' : ' option--disabled'}"><input type="radio" name="dup_action" value="existing"${pickable ? '' : ' disabled'} />
            <span><strong>Select an Existing Patient</strong><br><span class="subtle">Reuses the patient ID of the record you pick and starts a new admission.</span></span></label>
          <label class="option"><input type="radio" name="dup_action" value="new" />
            <span><strong>Register as a New Patient</strong><br><span class="subtle">Creates a separate record with a new patient ID.</span></span></label>
        </div>
        <div id="dup-list" class="dup-list" hidden>
          <p class="dup-list__title" id="dup-list-title">${n === 1 ? '1 matching patient' : `${n} matching patients`}. Select one.</p>
          <div class="dup-matches" id="dup-matches" role="radiogroup" aria-labelledby="dup-list-title">
            ${data.matches.map((m) => `<${m.has_open_admission ? 'div' : 'label'} class="dup-row${m.has_open_admission ? ' dup-row--disabled' : ''}">
              <input type="radio" name="dup_match" value="${esc(m.id)}"${m.has_open_admission ? ' disabled' : ''} aria-label="${esc(m.patient_id)} ${esc(m.first_name)} ${esc(m.last_name)}" />
              <span class="dup-row__body">
                <strong class="dup-row__name">${esc(m.patient_id)}: ${esc(m.first_name)} ${esc(m.last_name)}</strong>
                <span class="dup-row__meta">Birth date ${esc(m.birth_date)}</span>
                <span class="dup-row__meta">Contact ${esc(m.contact_number)}</span>
                <span class="dup-row__status">${m.has_open_admission
    ? '<span class="chip chip--open">Open Admission</span><span class="dup-row__meta">Already admitted, cannot be selected.</span>'
    : '<span class="chip">No open admission</span>'}</span>
              </span></${m.has_open_admission ? 'div' : 'label'}>`).join('')}
          </div>
        </div>
      </fieldset>`;
    step.hidden = false;
    submit.textContent = 'Confirm';
    syncDup();
    $('input[name=dup_action]:not(:disabled)', step).focus();
  };
  step.addEventListener('change', (e) => {
    if (e.target.name === 'dup_action') setDupMode(e.target.value);
    else if (e.target.name === 'dup_match') { dupPick = Number(e.target.value); setAlert(form, 'err', ''); syncDup(); }
  });
  form.addEventListener('input', (e) => { if (!step.contains(e.target)) hideDup(); });
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const values = {
      first_name: form.first_name.value, last_name: form.last_name.value, birth_date: form.birth_date.value,
      sex: form.sex.value, contact_number: form.contact_number.value,
    };
    const errors = validateRegistration(values);
    if (!cond.chosen()) errors.condition = 'Select Stable, Contagious / Infectious, Critical, or both of the last two.';
    setAlert(form, 'err', '');
    setFieldErrors(form, errors);
    if (Object.keys(errors).length) return;
    const body = {
      ...values,
      first_name: values.first_name.trim(), last_name: values.last_name.trim(), contact_number: values.contact_number.trim(),
      ...cond.get(),
    };
    if (dupMatches) {
      // Send only the fields of the active mode: the id for 'existing', nothing else for 'new'.
      if (!dupMode) { setAlert(form, 'err', esc('Choose Select an Existing Patient or Register as a New Patient.')); return; }
      if (dupMode === 'existing' && !dupPick) { setAlert(form, 'err', esc('Select the existing patient from the list.')); return; }
      setAlert(form, 'err', '');
      body.resolution = dupMode;
      if (dupMode === 'existing') body.existing_patient_id = dupPick;
    }
    const label = dupMatches ? 'Confirm' : 'Register Patient';
    setPending(submit, true, 'Registering...');
    const r = await api('POST', '/api/patients', body);
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 201) {
      dlg.close();
      toast(`Registered ${fullName(r.data.patient)} (${r.data.patient_code}). Awaiting placement.`);
      fx((f) => f.complete('admit', { role: state.user && state.user.role }));
      onDone();
      return;
    }
    setPending(submit, false, label);
    if (dupMatches) syncDup();
    if (r.status === 422 && r.data.errors) {
      const loose = setFieldErrors(form, r.data.errors);
      if (loose.length) setAlert(form, 'err', esc(loose.join(' ')));
    } else if (r.status === 409 && r.data.code === 'duplicate_patient') {
      showDup(r.data);
    } else if (r.status === 409 && r.data.error === 'duplicate_active') {
      setAlert(form, 'err', esc(r.data.message || 'This patient already has an open admission.'));
    } else {
      setAlert(form, 'err', esc(errMsg(r)));
    }
  });
  dlg.focusFirst();
}

// ------------------------------------------------------------------ assign / move / discharge

function placementDialog(row, mode, onDone) {
  const moving = mode === 'move';
  const dlg = openDialog({
    title: moving ? 'Move Patient' : 'Assign Room',
    wide: true,
    html: `
      <dl class="dl">
        <dt>Patient</dt><dd>${esc(fullName(row))}</dd>
        <dt>Age and sex</dt><dd>${esc(row.age)}, ${esc(row.sex)}</dd>
        <dt>${moving ? 'Saved condition' : 'Condition'}</dt><dd>${esc(conditionLabel(row))}</dd>
        ${moving ? `<dt>Current</dt><dd>Room ${esc(row.room_number)}, Bed ${esc(row.bed_number)}</dd>` : ''}
      </dl>
      <form id="place-form" class="form-stack" novalidate>
        <div data-alert></div>
        ${moving ? conditionFieldset({ is_stable: !row.is_contagious && !row.is_critical, is_contagious: !!row.is_contagious, is_critical: !!row.is_critical }, 'Step 1. Reassess condition') : ''}
        <fieldset class="form-fieldset">
          <legend>${moving ? 'Step 2. Choose a room' : 'Step 1. Choose a room'}</legend>
          <div class="option-list" id="room-options"><p class="empty-note">Loading rooms...</p></div>
          ${errSlot('room_id')}
        </fieldset>
        <label class="field-label">${moving ? 'Step 3' : 'Step 2'}. Choose a vacant bed
          <select class="field-control" name="bed_id" id="bed-select" disabled><option value="">Select a room first</option></select>
          ${errSlot('bed_id')}
        </label>
        <div id="room-warn"></div>
        <div id="room-policy"></div>
        <div class="form-actions">
          <button type="button" class="button button--secondary" data-cancel>Cancel</button>
          <button type="submit" class="button button--primary" id="place-submit" disabled>${moving ? 'Move Patient' : 'Assign Room'}</button>
        </div>
      </form>`,
  });
  const form = $('#place-form', dlg.panel);
  const submit = $('#place-submit', dlg.panel);
  const bedSel = $('#bed-select', dlg.panel);
  const idleLabel = moving ? 'Move Patient' : 'Assign Room';
  let rooms = [];
  let confirmCodes = null;
  let loadSeq = 0;
  const cond = moving ? wireCondition(form, () => { resetConfirm(); setAlert(form, 'err', ''); loadRooms(selectedRoom() && selectedRoom().id); }) : null;
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());

  const selectedRoom = () => {
    const el = $('input[name="room"]:checked', form);
    return el ? rooms.find((r) => String(r.id) === el.value) : null;
  };
  const resetConfirm = () => {
    confirmCodes = null;
    submit.textContent = idleLabel;
    $('#room-warn', dlg.panel).innerHTML = '';
  };
  const syncBeds = () => {
    const room = selectedRoom();
    if (!room) { bedSel.disabled = true; bedSel.innerHTML = '<option value="">Select a room first</option>'; submit.disabled = true; return; }
    const vacant = room.beds.filter((b) => !b.occupied);
    bedSel.innerHTML = '<option value="">Select a bed</option>' + vacant.map((b) => `<option value="${b.id}">Bed ${esc(b.bed_number)}</option>`).join('');
    bedSel.disabled = false;
    submit.disabled = true;
    $('#room-warn', dlg.panel).innerHTML = room.warnings.length
      ? `<p class="alert alert--warn"><strong>Heads up for this room.</strong> You will be asked to confirm.</p>` : '';
  };
  async function loadRooms(keepChoice) {
    const box = $('#room-options', dlg.panel);
    const seq = ++loadSeq;
    let q = `admission_id=${row.admission_id}`;
    if (moving) {
      if (!cond.chosen()) {
        rooms = [];
        box.innerHTML = '<p class="empty-note">Select the patient\'s current condition to see eligible rooms.</p>';
        $('#room-policy', dlg.panel).innerHTML = '';
        syncBeds();
        return;
      }
      const c = cond.get();
      q += `&is_stable=${c.is_stable}&is_contagious=${c.is_contagious}&is_critical=${c.is_critical}`;
    }
    const r = await api('GET', `/api/rooms/eligible?${q}`);
    if (seq !== loadSeq) return;
    if (r.handled) { dlg.close(false); return; }
    if (r.status !== 200) { box.innerHTML = ''; setAlert(form, 'err', esc(errMsg(r))); return; }
    rooms = r.data;
    $('#room-policy', dlg.panel).innerHTML = `<p class="modal-help">${esc(policyNote({ ...row, ...(moving ? cond.get() : {}) }))}</p>`;
    if (!rooms.length) { box.innerHTML = '<p class="empty-note"><span class="empty-mascot" data-mascot="aida_available"></span>No room has a vacant bed right now.</p>'; if (M) M.hydrate(box); syncBeds(); return; }
    const prev = keepChoice;
    box.innerHTML = rooms.map((room) => `
      <label class="option">
        <input type="radio" name="room" value="${room.id}" ${String(room.id) === String(prev) ? 'checked' : ''} />
        <span><strong>Room ${esc(room.room_number)}</strong> ${esc(room.type_name)}
          <small>${room.free} of ${room.bed_capacity} beds vacant${room.recommended ? ', suits this patient' : ', needs confirmation (' + room.warnings.length + ' warning' + (room.warnings.length > 1 ? 's' : '') + ')'}</small></span>
      </label>`).join('');
    syncBeds();
  }
  form.addEventListener('change', (e) => {
    setAlert(form, 'err', '');
    setFieldErrors(form, {});
    if (e.target.name === 'room') { resetConfirm(); syncBeds(); }
    else if (e.target.name === 'bed_id') { resetConfirm(); submit.disabled = !bedSel.value; }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    if (moving && !cond.chosen()) { setFieldErrors(form, { condition: 'Select the patient\'s current condition first.' }); return; }
    const room = selectedRoom();
    if (!room) { setFieldErrors(form, { room_id: 'Select a room first.' }); return; }
    if (!bedSel.value) { setFieldErrors(form, { bed_id: 'Select a vacant bed in the room.' }); return; }
    const body = { room_id: room.id, bed_id: Number(bedSel.value), ...(moving ? cond.get() : {}) };
    if (confirmCodes) { body.confirm_warnings = true; body.warning_codes = confirmCodes; }
    setPending(submit, true, 'Saving...');
    const r = await api('POST', `/api/admissions/${row.admission_id}/${moving ? 'move' : 'assign'}`, body);
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 200) {
      dlg.close();
      toast(`${fullName(row)} ${moving ? 'moved to' : 'assigned to'} Room ${room.room_number}, Bed ${r.data.bed_number}.`);
      fx((f) => f.complete('placed', { role: state.user && state.user.role }));
      onDone();
      return;
    }
    setPending(submit, false);
    if (r.status === 409 && r.data.requires_confirmation) {
      confirmCodes = r.data.warnings.map((w) => w.code).sort();
      snd('warning');
      submit.textContent = 'Confirm and place anyway';
      $('#room-warn', dlg.panel).innerHTML = `<div class="alert alert--warn" role="alert"><strong>Please review before placing.</strong><ul>${r.data.warnings.map((w) => `<li>${esc(w.message)}</li>`).join('')}</ul></div>`;
      submit.focus();
      return;
    }
    submit.textContent = idleLabel;
    confirmCodes = null;
    if (r.status === 422 && r.data.errors) setFieldErrors(form, r.data.errors);
    else setAlert(form, 'err', esc(errMsg(r)));
    if (r.status === 409 || r.status === 404) await loadRooms(room.id);
  });
  loadRooms(null).then(() => dlg.focusFirst());
}

function dischargeDialog(row, onDone) {
  const dlg = openDialog({
    title: 'Discharge Patient',
    alert: true,
    html: `
      <p class="modal-help">Discharge <strong>${esc(fullName(row))}</strong> from Room ${esc(row.room_number)}, Bed ${esc(row.bed_number)}? The bed becomes free and the record is kept.</p>
      <div data-alert></div>
      <div class="form-actions">
        <button type="button" class="button button--secondary" data-cancel>Cancel</button>
        <button type="button" class="button button--primary" id="dis-submit">Discharge</button>
      </div>`,
  });
  const form = dlg.panel;
  $('[data-cancel]', form).addEventListener('click', () => dlg.close());
  const btn = $('#dis-submit', form);
  btn.addEventListener('click', async () => {
    setPending(btn, true, 'Discharging...');
    const r = await api('POST', `/api/admissions/${row.admission_id}/discharge`, {});
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 200) { dlg.close(); toast(`${fullName(row)} discharged.`); fx((f) => f.complete('discharged', { role: state.user && state.user.role })); onDone(); return; }
    setPending(btn, false, 'Discharge');
    setAlert(form, 'err', esc(errMsg(r)));
  });
  $('[data-cancel]', form).focus();
}

/** Plain-language list of the room groups a patient may and may not be placed in. Mirrors the backend policy. */
function policyNote(p) {
  if (p.is_contagious && p.is_critical) return 'Contagious and critical: only single ICU and Private rooms are listed. Nothing is chosen for you.';
  if (p.is_contagious) return 'Contagious: only Isolation and Private rooms are listed.';
  if (p.is_critical) return 'Critical: only three-bed ICU and Private rooms are listed.';
  const sex = p.sex === 'Female' ? 'female' : 'male';
  if (Number(p.age) <= 18) return `Stable, aged 18 or younger: Private, Semi-Private and the ${sex} pediatric ward are listed. Adult wards, ICU and Isolation are not allowed.`;
  return `Stable: Private, Semi-Private and the ${sex} ward are listed. Pediatric wards, ICU, Isolation and the ${p.sex === 'Female' ? 'male' : 'female'} ward are not allowed.`;
}

/** Text for a saved condition: Stable, Contagious / Infectious, Critical, or both flags. */
function conditionLabel(x) {
  if (x.is_contagious && x.is_critical) return 'Contagious / Infectious and Critical';
  if (x.is_contagious) return 'Contagious / Infectious';
  if (x.is_critical) return 'Critical';
  return 'Stable';
}

const HISTORY_STATUS = { AWAITING_PLACEMENT: 'Awaiting placement', ADMITTED: 'Active', DISCHARGED: 'Discharged' };

/** Every admission episode of one patient, with where they were placed and any moves. */
async function historyDialog(patient) {
  const dlg = openDialog({
    title: 'Admission History',
    wide: true,
    html: `
      <p class="modal-help">${esc(fullName(patient))}, Patient ID ${esc(patient.patient_code)}. Times are Asia/Manila (PHT).</p>
      <div id="hx"><p class="empty-note">Loading history...</p></div>
      <div class="form-actions"><button type="button" class="button button--secondary" data-cancel>Close</button></div>`,
  });
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  $('[data-cancel]', dlg.panel).focus();
  const r = await api('GET', `/api/patients/${patient.id}/history`);
  const box = $('#hx', dlg.panel);
  if (!box) return;
  if (r.status !== 200) { box.innerHTML = `<p class="alert alert--err">${esc(errMsg(r))}</p>`; return; }
  box.innerHTML = `<ol class="history">${r.data.map((e) => `<li>
    <strong>Episode ${esc(e.episode_number)}: ${esc(e.patient_name)}</strong> ${esc(HISTORY_STATUS[e.status] || e.status)}
    <dl class="dl">
      <dt>Admitted</dt><dd>${dash(e.admitted_at)}</dd>
      <dt>Room type</dt><dd>${dash(e.room_type)}</dd>
      <dt>Room number</dt><dd>${dash(e.room_number)}</dd>
      <dt>Bed number</dt><dd>${dash(e.bed_number)}</dd>
      <dt>Placed</dt><dd>${dash(e.placed_at)}</dd>
      <dt>Previous placements</dt><dd>${e.previous_placements.length ? e.previous_placements.map((x) => `Room ${esc(x.room_number)} (${esc(x.room_type)}), Bed ${esc(x.bed_number)}${x.condition ? ', ' + esc(x.condition) : ''}, ${esc(x.placed_at)} to ${dash(x.ended_at)}`).join('<br>') : 'None'}</dd>
      <dt>Times moved</dt><dd>${esc(e.move_count)}</dd>
      <dt>Discharged</dt><dd>${dash(e.discharged_at)}</dd>
    </dl></li>`).join('')}</ol>`;
}

async function detailsDialog(row) {
  const dlg = openDialog({
    title: 'Patient Details',
    wide: true,
    html: `
      <dl class="dl">
        <dt>Patient ID</dt><dd>${esc(row.patient_code)}</dd>
        <dt>Full name</dt><dd>${esc(fullName(row))}</dd>
        <dt>Birth date</dt><dd>${esc(row.birth_date)} (age ${esc(row.age)})</dd>
        <dt>Sex</dt><dd>${esc(row.sex)}</dd>
        <dt>Contact</dt><dd>${esc(row.contact_number)}</dd>
        <dt>Condition</dt><dd>${esc(conditionLabel(row))}</dd>
        <dt>Status</dt><dd>${patientStatusBadge(row.status)}</dd>
        <dt>Current room</dt><dd>${row.room_number ? esc(row.room_number) : 'Not Assigned'}</dd>
        <dt>Current bed</dt><dd>${row.bed_number ? esc(row.bed_number) : 'Not Assigned'}</dd>
        <dt>Admissions</dt><dd>${esc(row.admissions_count)}</dd>
      </dl>
      <h3 class="filter-panel__title">Placement history (latest admission)</h3>
      <ul class="history" id="hist"><li>Loading...</li></ul>
      <div class="form-actions"><button type="button" class="button button--secondary" data-cancel>Close</button></div>`,
  });
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  $('[data-cancel]', dlg.panel).focus();
  const r = await api('GET', `/api/admissions/${row.admission_id}/placements`);
  const list = $('#hist', dlg.panel);
  if (!list) return;
  if (r.status !== 200) { list.innerHTML = `<li>${esc(errMsg(r))}</li>`; return; }
  const label = { AWAITING_PLACEMENT: 'Awaiting placement', ACTIVE: 'Active', MOVED: 'Moved', DISCHARGED: 'Discharged' };
  list.innerHTML = r.data.map((p) => `<li><strong>${esc(label[p.status] || p.status)}</strong>${p.room_number ? ` in Room ${esc(p.room_number)}, Bed ${esc(p.bed_number)}` : ''}${p.condition ? `, condition: ${esc(p.condition)}` : ''}<br>
    <span class="subtle">${esc(p.placed_at)}${p.ended_at ? ' to ' + esc(p.ended_at) : ''}</span></li>`).join('') || '<li>No placements yet.</li>';
}

// ------------------------------------------------------------------ views

const VIEWS = {};

function roleMascotHtml(role) {
  const key = M && M.roleMascot(role);
  if (!key) return '';
  return `<span class="role-mascot" data-mascot="${key}" data-alt="${esc(M.roleName(key))}, mascot for ${esc(ROLES[role] || 'staff')}"></span>`;
}

VIEWS.home = (main, token) => {
  main.innerHTML = `
    <header class="page-header halftone">
      <div>
        <p class="eyebrow">Hospital operations</p>
        <h1 class="page-title">Welcome, ${esc(WELCOME[state.user.role] || ROLES[state.user.role] || 'Staff')}!</h1>
        <p class="page-intro">Live room and bed capacity, patient placement and admission records. Figures update every 15 seconds and whenever you change page.</p>
        ${roleMascotHtml(state.user.role)}
      </div>
      <div class="page-actions">
        ${IS_DEMO ? '<button type="button" class="button button--secondary" id="load-sample">Load Simulated Data</button>' : ''}
        <a class="button button--primary" href="#capacity">View Current Capacity</a>
      </div>
    </header>
    <section aria-label="Hospital totals"><div class="metric-grid" id="metrics"></div></section>
    <section aria-labelledby="flow-title">
      <h2 class="section-title" id="flow-title">How it works</h2>
      <ol class="flow">
        <li><span class="flow__num" aria-hidden="true">1</span><h3>Capacity Monitoring</h3><p>See every room, its beds, amenities and live status.</p></li>
        <li><span class="flow__num" aria-hidden="true">2</span><h3>Patient Placement</h3><p>Admitting staff register patients. Supervisor nurses assign, move and discharge them.</p></li>
        <li><span class="flow__num" aria-hidden="true">3</span><h3>Admission Records</h3><p>Every admission keeps its placement history with Manila time stamps.</p></li>
      </ol>
    </section>`;
  if (M) M.hydrate(main);
  const tiles = [
    ['Total Rooms', 'total_rooms', 'blue'], ['Total Beds', 'total_beds', 'blue'], ['Occupied', 'occupied_beds', 'red'],
    ['Under Maintenance', 'maintenance_rooms', ''], ['Available', 'available_beds', 'green'], ['Awaiting Placement', 'awaiting_placement', 'amber'],
  ];
  const view = {
    async refresh() {
      const r = await api('GET', '/api/summary');
      if (stale(token) || r.handled) return;
      const box = $('#metrics', main);
      if (r.status === 200 && window.OccuLayout) window.OccuLayout.publish({ summary: r.data });
      if (r.status !== 200) { box.innerHTML = `<p class="alert alert--err">${esc(errMsg(r))}</p>`; return; }
      const before = {};
      $$('.metric-card', box).forEach((card, i) => { const v = $('.metric__value', card); if (v) before[tiles[i] && tiles[i][1]] = v.firstChild && v.firstChild.nodeValue.trim(); });
      box.innerHTML = tiles.map(([label, key, tone], i) => `
        <div class="metric-card metric--${tone === 'amber' ? 'blue' : tone} ${tone === 'amber' ? 'metric-card--amber' : ''}">
          <div class="metric__top"><p class="metric__label">${esc(label)}</p><span class="metric__index" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span></div>
          <p class="metric__value">${esc(r.data[key])}${key === 'maintenance_rooms' ? ` <span class="metric__unit">${Number(r.data[key]) === 1 ? 'Room' : 'Rooms'}</span>` : ''}</p>
        </div>`).join('');
      fx((f) => {
        f.decorate(box);
        $$('.metric-card', box).forEach((card, i) => {
          const key = tiles[i][1], old = before[key];
          if (old !== undefined && old !== '' && String(old) !== String(r.data[key])) f.ticker($('.metric__value', card), old, r.data[key]);
        });
      });
    },
  };
  const loadBtn = $('#load-sample', main);
  if (loadBtn) loadBtn.addEventListener('click', () => loadSampleDialog(() => view.refresh(true)));
  return view;
};

VIEWS.capacity = (main, token) => {
  const canRegister = state.user.role === 'admitting_staff';
  main.innerHTML = `
    <header class="page-header">
      <div><p class="eyebrow">Capacity monitoring</p><h1 class="page-title">Capacity</h1>
        <p class="page-intro">Rooms and beds as they stand now. Status is worked out from occupied beds.</p></div>
      ${canRegister ? '<div class="page-actions"><button type="button" class="button button--primary" id="reg-btn">Register Patient</button></div>' : ''}
    </header>
    <div class="filter-row">
      <label class="field-label">Room Type<select class="field-control" id="f-type"><option value="">All room types</option></select></label>
      <label class="field-label">Status<select class="field-control" id="f-status">
        <option value="">All statuses</option><option>Available</option><option>Near Full</option><option>Full</option><option>Under Maintenance</option></select></label>
    </div>
    <p class="section-note" id="cap-count" aria-live="polite"></p>
    <div class="room-grid" id="room-grid"><p class="table-loading">Loading rooms...</p></div>`;
  let rooms = [];
  const paint = () => {
    const type = $('#f-type', main).value;
    const status = $('#f-status', main).value;
    const shown = rooms.filter((r) => (!type || r.type_name === type) && (!status || r.status === status));
    $('#cap-count', main).textContent = `Showing ${shown.length} of ${rooms.length} rooms`;
    $('#room-grid', main).innerHTML = shown.length ? shown.map(roomCard).join('') : '<p class="empty-note halftone"><span class="empty-mascot" data-mascot="aida_empty_1"></span>No rooms match these filters.</p>';
    if (M) M.hydrate($('#room-grid', main));
    if (window.OccuLayout) window.OccuLayout.afterPaint('capacity', main, shown);
  };
  roomTypes().then((types) => {
    if (stale(token)) return;
    const sel = $('#f-type', main);
    types.forEach((t) => { const o = document.createElement('option'); o.value = t.name; o.textContent = t.name; sel.appendChild(o); });
  });
  $('#f-type', main).addEventListener('change', paint);
  $('#f-status', main).addEventListener('change', paint);
  const view = {
    async refresh() {
      const r = await api('GET', '/api/rooms');
      if (stale(token) || r.handled) return;
      if (r.status !== 200) { $('#room-grid', main).innerHTML = `<p class="alert alert--err">${esc(errMsg(r))}</p>`; return; }
      rooms = r.data;
      if (window.OccuLayout) window.OccuLayout.publish({ rooms });
      paint();
    },
  };
  if (canRegister) $('#reg-btn', main).addEventListener('click', () => registerPatientDialog(() => view.refresh(true)));
  return view;
};

function roomCard(r) {
  const pips = r.beds.map((b) => `<span class="bed-pip${b.occupied ? ' bed-pip--on' : ''}"></span>`).join('');
  const occupants = r.beds.filter((b) => b.occupant).map((b) => {
    const o = b.occupant;
    return `<li class="patient-row${o.is_contagious ? ' patient-row--contagious' : ''}"><span class="patient-info">Bed ${esc(b.bed_number)}: ${esc(o.name)}${o.is_contagious ? ' <span class="contagion-badge">Contagious</span>' : ''}${o.is_critical ? ' <span class="chip">Critical</span>' : ''}</span></li>`;
  }).join('');
  return `
    <article class="room-card room-card--${cardClass(r.status)}" aria-label="Room ${esc(r.room_number)}">
      <div class="room-card__header">
        <div><h2 class="room-card__title">${esc(r.room_number)}</h2><p class="room-card__meta">${esc(r.type_name)}</p></div>
        ${badgeFor(r.status)}
      </div>
      <p class="capacity-note">Beds: <strong>${r.bed_capacity}</strong> &middot; Occupied: <strong>${r.occupied}</strong> &middot; Available: <strong>${r.free}</strong></p>
      <div class="bed-pips" aria-hidden="true">${pips}</div>
      <div class="room-amenities">${splitAmenities(r.amenities).map((a) => `<span class="amenity-badge">${esc(a)}</span>`).join('')}</div>
      ${occupants ? `<ul class="patient-list">${occupants}</ul>` : ''}
    </article>`;
}

VIEWS.patients = (main, token) => {
  const role = state.user.role;
  main.innerHTML = `
    <header class="page-header">
      <div><p class="eyebrow">Patient placement</p><h1 class="page-title">Patients</h1>
        <p class="page-intro">${role === 'supervisor_nurse' ? 'Assign rooms to waiting patients, move or discharge admitted patients.' : 'Register patients and follow where they are.'}</p></div>
      ${role === 'admitting_staff' ? '<div class="page-actions"><button type="button" class="button button--primary" id="reg-btn">Register Patient</button></div>' : ''}
    </header>
    <div class="filter-row">
      <label class="field-label grow">Search by name<input class="field-control" type="search" id="f-q" autocomplete="off" placeholder="Search patients" /></label>
      <label class="field-label">Status<select class="field-control" id="f-status">
        <option value="">All statuses</option><option value="AWAITING_PLACEMENT">Awaiting Placement</option><option value="ADMITTED">Admitted</option><option value="DISCHARGED">Discharged</option></select></label>
    </div>
    <div class="table-wrap" role="region" aria-label="Patients table" tabindex="0">
      <table class="data-table"><thead><tr>
        <th scope="col">Patient ID</th><th scope="col">Full Name</th><th scope="col">Birth Date</th><th scope="col">Contact</th><th scope="col">Status</th>
        <th scope="col">Current Room</th><th scope="col">Current Bed</th><th scope="col">Admissions</th><th scope="col">Actions</th>
      </tr></thead><tbody id="pt-body"><tr><td colspan="9" class="table-loading">Loading patients...</td></tr></tbody></table>
    </div>`;
  let rows = [];
  const paint = () => {
    const q = $('#f-q', main).value.trim().toLowerCase();
    const st = $('#f-status', main).value;
    const shown = rows.filter((p) => (!st || p.status === st) && (!q || fullName(p).toLowerCase().includes(q)));
    $('#pt-body', main).innerHTML = shown.length ? shown.map((p) => {
      const acts = [];
      if (role === 'supervisor_nurse' && p.status === 'AWAITING_PLACEMENT') acts.push(`<button type="button" class="button button--primary" data-act="assign" data-i="${p.admission_id}">Assign Room</button>`);
      if (role === 'supervisor_nurse' && p.status === 'ADMITTED') {
        acts.push(`<button type="button" class="button button--secondary" data-act="move" data-i="${p.admission_id}">Move</button>`);
        acts.push(`<button type="button" class="button button--danger-quiet" data-act="discharge" data-i="${p.admission_id}">Discharge</button>`);
      }
      acts.push(`<button type="button" class="button button--quiet" data-act="details" data-i="${p.admission_id}">View Details</button>`);
      return `<tr>
        <td class="nowrap">${esc(p.patient_code)}</td>
        <td><span class="pt-name">${esc(fullName(p))}</span>${p.is_contagious ? ' <span class="contagion-badge">Contagious</span>' : ''}${p.is_critical ? ' <span class="chip">Critical</span>' : ''}</td>
        <td class="nowrap">${esc(p.birth_date)}</td><td class="nowrap">${esc(p.contact_number)}</td><td>${patientStatusBadge(p.status)}</td>
        <td>${p.room_number ? esc(p.room_number) : 'Not Assigned'}</td><td>${p.bed_number ? esc(p.bed_number) : 'Not Assigned'}</td>
        <td>${esc(p.admissions_count)}</td><td><div class="table-actions">${acts.join('')}</div></td></tr>`;
    }).join('') : '<tr><td colspan="9" class="table-loading">No patients match.</td></tr>';
    if (window.OccuLayout) window.OccuLayout.afterPaint('patients', main, shown);
  };
  const view = {
    async refresh() {
      const r = await api('GET', '/api/patients');
      if (stale(token) || r.handled) return;
      if (r.status !== 200) { $('#pt-body', main).innerHTML = `<tr><td colspan="9" class="table-loading">${esc(errMsg(r))}</td></tr>`; return; }
      rows = r.data;
      paint();
    },
  };
  $('#f-q', main).addEventListener('input', paint);
  $('#f-status', main).addEventListener('change', paint);
  $('#pt-body', main).addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const row = rows.find((p) => String(p.admission_id) === btn.dataset.i);
    if (!row) return;
    const done = () => view.refresh(true);
    if (btn.dataset.act === 'assign') placementDialog(row, 'assign', done);
    else if (btn.dataset.act === 'move') placementDialog(row, 'move', done);
    else if (btn.dataset.act === 'discharge') dischargeDialog(row, done);
    else detailsDialog(row);
  });
  const reg = $('#reg-btn', main);
  if (reg) reg.addEventListener('click', () => registerPatientDialog(() => view.refresh(true)));
  return view;
};

VIEWS.admissions = (main, token) => {
  main.innerHTML = `
    <header class="page-header">
      <div><p class="eyebrow">Admission records</p><h1 class="page-title">Admissions</h1>
        <p class="page-intro">Newest activity first. All times are Asia/Manila (PHT), as recorded.</p></div>
    </header>
    <div class="filter-row">
      <label class="field-label">Status<select class="field-control" id="f-status">
        <option value="">All statuses</option><option value="AWAITING_PLACEMENT">Awaiting Placement</option><option value="ADMITTED">Active</option>
        <option value="MOVED">Moved</option><option value="DISCHARGED">Discharged</option></select></label>
    </div>
    <div class="table-wrap" role="region" aria-label="Admissions table" tabindex="0">
      <table class="data-table"><thead><tr>
        <th scope="col">Patient</th><th scope="col">Room Type</th><th scope="col">Room Number</th><th scope="col">Bed Number</th>
        <th scope="col">Original Admission Date</th><th scope="col">Placement Date/Time</th><th scope="col">Discharge Date/Time</th><th scope="col">Status</th><th scope="col">Actions</th>
      </tr></thead><tbody id="ad-body"><tr><td colspan="9" class="table-loading">Loading admissions...</td></tr></tbody></table>
    </div>`;
  let rows = [];
  const paint = () => {
    const st = $('#f-status', main).value;
    const shown = rows.filter((a) => !st || (st === 'MOVED' ? a.moved_count > 0 : a.status === st));
    $('#ad-body', main).innerHTML = shown.length ? shown.map((a) => `<tr>
      <td><span class="pt-name">${esc(fullName(a.patient))}</span></td>
      <td>${dash(a.room_type)}</td><td>${dash(a.room_number)}</td><td>${dash(a.bed_number)}</td>
      <td class="nowrap">${esc(String(a.admitted_at).slice(0, 10))}</td>
      <td class="nowrap">${dash(a.placed_at)}</td><td class="nowrap">${dash(a.discharged_at)}</td>
      <td>${admissionBadges(a)}</td>
      <td><button type="button" class="button button--quiet" data-act="history" data-pid="${a.patient.id}">View History</button></td></tr>`).join('') : '<tr><td colspan="9" class="table-loading">No admissions match.</td></tr>';
    if (window.OccuLayout) window.OccuLayout.afterPaint('admissions', main, shown);
  };
  $('#ad-body', main).addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act="history"]');
    const a = btn && rows.find((x) => String(x.patient.id) === btn.dataset.pid);
    if (a) historyDialog(a.patient);
  });
  $('#f-status', main).addEventListener('change', paint);
  return {
    async refresh() {
      const r = await api('GET', '/api/admissions');
      if (stale(token) || r.handled) return;
      if (r.status !== 200) { $('#ad-body', main).innerHTML = `<tr><td colspan="9" class="table-loading">${esc(errMsg(r))}</td></tr>`; return; }
      rows = r.data;
      if (window.OccuLayout) window.OccuLayout.publish({ admissions: rows });
      paint();
    },
  };
};

VIEWS.rooms = (main, token) => {
  main.innerHTML = `
    <header class="page-header">
      <div><p class="eyebrow">Administration</p><h1 class="page-title">Room Management</h1>
        <p class="page-intro">Add rooms, edit amenities and set maintenance. Patient details are not shown here.</p></div>
      <div class="page-actions">
        ${IS_DEMO ? '<button type="button" class="button button--danger-quiet" id="reset-demo">Reset Demo Data</button>' : ''}
        <button type="button" class="button button--primary" id="add-room">Add Room</button>
      </div>
    </header>
    <div class="table-wrap" role="region" aria-label="Rooms table" tabindex="0" style="margin-top:1.5rem">
      <table class="data-table"><thead><tr>
        <th scope="col">Room</th><th scope="col">Room Type</th><th scope="col">Beds</th><th scope="col">Occupied</th><th scope="col">Amenities</th><th scope="col">Status</th><th scope="col">Actions</th>
      </tr></thead><tbody id="rm-body"><tr><td colspan="7" class="table-loading">Loading rooms...</td></tr></tbody></table>
    </div>
    <section aria-labelledby="audit-title" style="margin-top:2rem">
      <h2 class="section-title" id="audit-title">Audit Log</h2>
      <p class="page-intro">The latest 50 room changes and demo resets, newest first. No patient details are recorded.</p>
      <div class="table-wrap" role="region" aria-label="Audit log table" tabindex="0">
        <table class="data-table"><thead><tr>
          <th scope="col">When (Manila)</th><th scope="col">Staff</th><th scope="col">Action</th><th scope="col">Detail</th>
        </tr></thead><tbody id="audit-body"><tr><td colspan="4" class="table-loading">Loading audit log...</td></tr></tbody></table>
      </div>
    </section>`;
  let rooms = [];
  const view = {
    async refresh() {
      const r = await api('GET', '/api/rooms');
      if (stale(token) || r.handled) return;
      if (r.status !== 200) { $('#rm-body', main).innerHTML = `<tr><td colspan="7" class="table-loading">${esc(errMsg(r))}</td></tr>`; return; }
      rooms = r.data;
      if (window.OccuLayout) window.OccuLayout.publish({ rooms });
      $('#rm-body', main).innerHTML = rooms.map((room) => {
        const occupied = room.occupied > 0;
        const maint = room.is_maintenance;
        const reason = !maint && occupied ? `<span class="subtle" id="why-${room.id}">Occupied: move or discharge patients first.</span>` : '';
        return `<tr>
          <th scope="row" class="font-mono">${esc(room.room_number)}</th><td>${esc(room.type_name)}</td><td>${room.bed_capacity}</td><td>${room.occupied}</td>
          <td>${esc(room.amenities)}</td><td>${badgeFor(room.status)}</td>
          <td><div class="table-actions">
            <button type="button" class="button button--secondary" data-act="amen" data-id="${room.id}">Edit Amenities</button>
            <button type="button" class="button button--secondary" data-act="maint" data-id="${room.id}" ${!maint && occupied ? `disabled aria-describedby="why-${room.id}"` : ''}>${maint ? 'Mark Available' : 'Set Under Maintenance'}</button>
            <button type="button" class="button button--danger-quiet" data-act="remove" data-id="${room.id}">Remove</button>
          </div>${reason}</td></tr>`;
      }).join('') || '<tr><td colspan="7" class="table-loading">No rooms.</td></tr>';
      const log = await api('GET', '/api/admin/audit-log?limit=50');
      if (stale(token) || log.handled) return;
      if (log.status === 200 && window.OccuLayout) window.OccuLayout.publish({ audit: log.data });
      $('#audit-body', main).innerHTML = log.status !== 200
        ? `<tr><td colspan="4" class="table-loading">${esc(errMsg(log))}</td></tr>`
        : log.data.map((a) => `<tr><td class="nowrap">${esc(a.created_at)}</td><td>${esc(a.username)}</td><td class="font-mono">${esc(a.action)}</td><td>${esc(a.detail)}</td></tr>`).join('')
          || '<tr><td colspan="4" class="table-loading">No entries yet.</td></tr>';
    },
  };
  $('#add-room', main).addEventListener('click', () => addRoomDialog(() => view.refresh(true)));
  const resetBtn = $('#reset-demo', main);
  if (resetBtn) resetBtn.addEventListener('click', () => resetDemoDialog(() => view.refresh(true)));
  $('#rm-body', main).addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || btn.disabled) return;
    const room = rooms.find((r) => String(r.id) === btn.dataset.id);
    if (!room) return;
    if (btn.dataset.act === 'amen') amenitiesDialog(room, () => view.refresh(true));
    else if (btn.dataset.act === 'remove') removeRoomDialog(room, () => view.refresh(true));
    else {
      setPending(btn, true);
      const r = await api('PATCH', `/api/rooms/${room.id}/status`, { status: room.is_maintenance ? 'available' : 'maintenance' });
      if (r.handled) return;
      if (r.status === 200) { toast(`Room ${room.room_number} is now ${r.data.status}.`); fx((f) => f.complete(room.is_maintenance ? 'ready' : 'maintenance', { el: btn, role: state.user && state.user.role })); } else toast(errMsg(r), 'err');
      view.refresh(true);
    }
  });
  return view;
};

async function addRoomDialog(onDone) {
  const types = await roomTypes();
  const dlg = openDialog({
    title: 'Add Room',
    html: `
      <form id="room-form" class="form-stack" novalidate>
        <div data-alert></div>
        <div class="form-grid">
          <label class="field-label">Room number<input class="field-control" name="room_number" autocomplete="off" required />${errSlot('room_number')}</label>
          <label class="field-label">Room type<select class="field-control" name="room_type_id" required>
            ${types.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>${errSlot('room_type_id')}</label>
        </div>
        <label class="field-label">Bed capacity (1 to 8)<input class="field-control" type="number" name="bed_capacity" min="1" max="8" step="1" required />${errSlot('bed_capacity')}</label>
        <label class="field-label">Amenities, separated by commas<input class="field-control" name="amenities" autocomplete="off" />${errSlot('amenities')}</label>
        <div class="form-actions">
          <button type="button" class="button button--secondary" data-cancel>Cancel</button>
          <button type="submit" class="button button--primary" id="room-submit">Add Room</button>
        </div>
      </form>`,
  });
  const form = $('#room-form', dlg.panel);
  const submit = $('#room-submit', dlg.panel);
  const applyType = () => {
    const t = types.find((x) => String(x.id) === form.room_type_id.value);
    if (!t) return;
    form.bed_capacity.value = t.default_beds;
    form.amenities.value = t.default_amenities || '';
  };
  form.room_type_id.addEventListener('change', applyType);
  applyType();
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const errors = {};
    const num = form.room_number.value.trim();
    if (!num) errors.room_number = 'Room number is required.';
    else if (num.length > 20 || !/^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(num)) errors.room_number = 'Use up to 20 letters, digits, spaces or hyphens.';
    const cap = Number(form.bed_capacity.value);
    if (!Number.isInteger(cap) || cap < 1 || cap > 8) errors.bed_capacity = 'Bed capacity must be a whole number from 1 to 8.';
    if (form.amenities.value.trim().length > 255) errors.amenities = 'Amenities must be 255 characters or fewer.';
    setAlert(form, 'err', '');
    setFieldErrors(form, errors);
    if (Object.keys(errors).length) return;
    setPending(submit, true, 'Adding...');
    const r = await api('POST', '/api/rooms', { room_number: num, room_type_id: Number(form.room_type_id.value), bed_capacity: cap, amenities: form.amenities.value.trim() });
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 201) { dlg.close(); toast(`Room ${r.data.room_number} added with ${r.data.bed_capacity} beds.`); onDone(); return; }
    setPending(submit, false, 'Add Room');
    if ((r.status === 422 || r.status === 409) && r.data.errors) { const loose = setFieldErrors(form, r.data.errors); if (loose.length) setAlert(form, 'err', esc(loose.join(' '))); }
    else setAlert(form, 'err', esc(errMsg(r)));
  });
  dlg.focusFirst();
}

function amenitiesDialog(room, onDone) {
  const dlg = openDialog({
    title: `Edit Amenities, Room ${room.room_number}`,
    html: `
      <form id="am-form" class="form-stack" novalidate>
        <div data-alert></div>
        <label class="field-label">Amenities, separated by commas<input class="field-control" name="amenities" value="${esc(room.amenities)}" autocomplete="off" required />${errSlot('amenities')}</label>
        <div class="form-actions">
          <button type="button" class="button button--secondary" data-cancel>Cancel</button>
          <button type="submit" class="button button--primary" id="am-submit">Save</button>
        </div>
      </form>`,
  });
  const form = $('#am-form', dlg.panel);
  const submit = $('#am-submit', dlg.panel);
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const text = form.amenities.value.trim();
    const errors = {};
    if (!text) errors.amenities = 'Amenities are required.';
    else if (text.length > 255) errors.amenities = 'Amenities must be 255 characters or fewer.';
    setFieldErrors(form, errors);
    if (Object.keys(errors).length) return;
    setPending(submit, true, 'Saving...');
    const r = await api('PATCH', `/api/rooms/${room.id}/amenities`, { amenities: text });
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 200) { dlg.close(); toast(`Amenities updated for Room ${room.room_number}.`); onDone(); return; }
    setPending(submit, false, 'Save');
    if (r.status === 422 && r.data.errors) setFieldErrors(form, r.data.errors); else setAlert(form, 'err', esc(errMsg(r)));
  });
  dlg.focusFirst();
}

function removeRoomDialog(room, onDone) {
  const dlg = openDialog({
    title: 'Remove Room',
    alert: true,
    html: `
      <p class="modal-help">Remove Room <strong>${esc(room.room_number)}</strong>? A room that never held a patient is deleted. A room with placement history is deactivated and hidden, and its history is kept. Rooms with patients in them cannot be removed.</p>
      <div data-alert></div>
      <div class="form-actions">
        <button type="button" class="button button--secondary" data-cancel>Cancel</button>
        <button type="button" class="button button--primary" id="rm-submit">Remove Room</button>
      </div>`,
  });
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  const btn = $('#rm-submit', dlg.panel);
  btn.addEventListener('click', async () => {
    setPending(btn, true, 'Removing...');
    const r = await api('DELETE', `/api/rooms/${room.id}`);
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 200) { dlg.close(); toast(`Room ${room.room_number} ${r.data.result === 'deleted' ? 'deleted' : 'deactivated; history kept'}.`); onDone(); return; }
    setPending(btn, false, 'Remove Room');
    setAlert(dlg.panel, 'err', esc(errMsg(r)));
  });
  $('[data-cancel]', dlg.panel).focus();
}

/** Confirm, then fill an empty system with the sample patients. Any role; the server refuses when a patient exists or outside a demo environment. */
function loadSampleDialog(onDone) {
  const dlg = openDialog({
    title: 'Load Simulated Data',
    alert: true,
    html: `
      <p class="modal-help">This adds a set of sample patients with admissions, bed placements and placement history. It works only while the system has no patients. Rooms, maintenance settings and staff accounts are not changed.</p>
      <p class="modal-help">The load is recorded in the audit log under your name.</p>
      <div data-alert></div>
      <div class="form-actions">
        <button type="button" class="button button--secondary" data-cancel>Cancel</button>
        <button type="button" class="button button--primary" id="load-submit">Load Simulated Data</button>
      </div>`,
  });
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  const btn = $('#load-submit', dlg.panel);
  btn.addEventListener('click', async () => {
    setPending(btn, true, 'Loading...');
    const r = await api('POST', '/api/demo/load-sample', {});
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 200) {
      const n = r.data.loaded;
      dlg.close();
      toast(`Simulated data loaded: ${n.patients} patients, ${n.admissions} admissions and ${n.placements} placements.`);
      onDone();
      return;
    }
    setPending(btn, false, 'Load Simulated Data');
    setAlert(dlg.panel, 'err', esc(errMsg(r)));
  });
  $('[data-cancel]', dlg.panel).focus();
}

/** Two steps: read what is cleared and kept, then confirm. Admin only; the server enforces role and environment too. */
function resetDemoDialog(onDone) {
  const dlg = openDialog({
    title: 'Reset Demo Data',
    alert: true,
    html: `
      <div data-step="1">
        <p class="modal-help"><strong>Cleared:</strong> all patients, admissions and bed placements, including placement history. Every bed becomes free.</p>
        <p class="modal-help"><strong>Kept:</strong> rooms, room types, bed capacities, amenities, maintenance settings, staff accounts and the audit log.</p>
        <div class="form-actions">
          <button type="button" class="button button--secondary" data-cancel>Cancel</button>
          <button type="button" class="button button--primary" id="reset-next">Continue</button>
        </div>
      </div>
      <div data-step="2" hidden>
        <p class="modal-help"><strong>This cannot be undone.</strong> All patient records will be removed. The reset is recorded in the audit log under your name.</p>
        <div data-alert></div>
        <div class="form-actions">
          <button type="button" class="button button--secondary" data-cancel>Cancel</button>
          <button type="button" class="button button--primary" id="reset-submit">Yes, reset demo data</button>
        </div>
      </div>`,
  });
  const step1 = $('[data-step="1"]', dlg.panel);
  const step2 = $('[data-step="2"]', dlg.panel);
  $$('[data-cancel]', dlg.panel).forEach((b) => b.addEventListener('click', () => dlg.close()));
  $('#reset-next', dlg.panel).addEventListener('click', () => {
    step1.hidden = true;
    step2.hidden = false;
    $('#reset-submit', dlg.panel).focus();
  });
  const btn = $('#reset-submit', dlg.panel);
  btn.addEventListener('click', async () => {
    setPending(btn, true, 'Resetting...');
    const r = await api('POST', '/api/admin/reset-demo', {});
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 200) {
      const c = r.data.cleared;
      dlg.close();
      toast(`Demo data reset: ${c.patients} patients, ${c.admissions} admissions and ${c.placements} placements cleared.`);
      onDone();
      return;
    }
    setPending(btn, false, 'Yes, reset demo data');
    setAlert(dlg.panel, 'err', esc(errMsg(r)));
  });
  $('[data-cancel]', dlg.panel).focus();
}

// ------------------------------------------------------------------ staff registration

const REG_PENDING_MESSAGE = 'Your registration was submitted. An Administrative Officer must approve it before you can sign in.';
const GOV_ID_TYPES = ['PhilHealth', 'SSS', 'Pag-IBIG', 'TIN', 'National ID', 'Passport', "Driver's License"];
const GOV_ID_HINTS = {
  PhilHealth: '12 digits. Spaces and hyphens are allowed.', SSS: '10 digits. Hyphens are allowed, for example 34-1234567-8.', 'Pag-IBIG': '12 digits. Spaces and hyphens are allowed.', TIN: '9 or 12 digits. Spaces and hyphens are allowed.',
  'National ID': '6 to 20 letters or digits.', Passport: '6 to 20 letters or digits.', "Driver's License": '6 to 20 letters or digits.',
};

/** Public self-registration. The account stays pending until an Administrative Officer approves it. onDone(message, username) runs after a successful submit. */
function registerStaffDialog(onDone) {
  const field = (label, name, extra = '', hint = '') => `
    <label class="field-label">${label}
      <input class="field-control" name="${name}" ${extra} />
      ${hint ? `<small class="subtle">${hint}</small>` : ''}${errSlot(name)}
    </label>`;
  const dlg = openDialog({
    title: 'Register staff account',
    wide: true,
    html: `
      <p class="modal-help">Use your hospital details. Your account is created as pending and cannot sign in until an Administrative Officer approves it.</p>
      <form id="staff-reg-form" class="form-stack" novalidate>
        <div data-alert></div>
        <div class="form-grid">
          ${field('Employee ID', 'employee_id', 'autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="EMP-2026-0004"', 'Format EMP-YYYY-NNNN.')}
          <label class="field-label">Role
            <select class="field-control" name="role">${Object.entries(WELCOME).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
            ${errSlot('role')}
          </label>
          ${field('Full name', 'full_name', 'autocomplete="name"')}
          ${field('Work email', 'email', 'type="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="name@occuaid-hospital.ph"', 'Ends with @occuaid-hospital.ph.')}
        </div>
        <div class="form-grid" id="staff-prc" hidden>
          ${field('PRC license number', 'prc_license_no', 'inputmode="numeric" autocomplete="off" placeholder="0087654"', '7 digits. Required for Supervisor Nurse.')}
          ${field('PRC license expiry', 'prc_expiry_date', 'type="date" autocomplete="off"', 'Must not be expired.')}
        </div>
        <div class="form-grid">
          <label class="field-label">Government ID type
            <select class="field-control" name="gov_id_type"><option value="">Select ID type</option>${GOV_ID_TYPES.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select>
            ${errSlot('gov_id_type')}
          </label>
          <label class="field-label">Government ID number
            <input class="field-control" name="gov_id_number" autocomplete="off" spellcheck="false" aria-describedby="gov-hint" />
            <small class="subtle" id="gov-hint">Choose an ID type first.</small>${errSlot('gov_id_number')}
          </label>
        </div>
        <div class="form-grid">
          ${field('Username', 'username', 'autocomplete="username" autocapitalize="none" spellcheck="false"', '3 to 30 characters: lower case letters, digits, dot, underscore, hyphen.')}
          ${passwordField('Password', 'password', 'staff-reg-password', 'new-password', '10 to 100 characters with a lower case letter, an upper case letter, a digit and a symbol.')}
        </div>
        ${field('Badge RFID UID (optional)', 'badge_rfid_uid', 'autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="04A3F21B04"', '8 to 20 hex characters.')}
        <label class="check-row"><input type="checkbox" name="two_factor_enabled" /> <span>Two-factor (coming soon, stored as a setting only)</span></label>
        <div class="form-actions">
          <button type="button" class="button button--secondary" data-cancel>Cancel</button>
          <button type="submit" class="button button--primary" id="staff-reg-submit">Submit registration</button>
        </div>
      </form>`,
  });
  const form = $('#staff-reg-form', dlg.panel);
  const prcBox = $('#staff-prc', dlg.panel);
  const syncRole = () => { prcBox.hidden = form.role.value !== 'supervisor_nurse'; };
  syncRole();
  form.role.addEventListener('change', syncRole);
  form.gov_id_type.addEventListener('change', () => { $('#gov-hint', dlg.panel).textContent = GOV_ID_HINTS[form.gov_id_type.value] || 'Choose an ID type first.'; });
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#staff-reg-submit', dlg.panel);
    if (btn.disabled) return;
    const nurse = form.role.value === 'supervisor_nurse';
    const body = {
      employee_id: form.employee_id.value.trim(), role: form.role.value, full_name: form.full_name.value.trim(), email: form.email.value.trim(),
      gov_id_type: form.gov_id_type.value, gov_id_number: form.gov_id_number.value.trim(), username: form.username.value.trim(),
      password: form.password.value, badge_rfid_uid: form.badge_rfid_uid.value.trim(), two_factor_enabled: form.two_factor_enabled.checked,
      prc_license_no: nurse ? form.prc_license_no.value.trim() : '', prc_expiry_date: nurse ? form.prc_expiry_date.value.trim() : '',
    };
    setAlert(form, 'err', '');
    setPending(btn, true, 'Submitting...');
    const r = await api('POST', '/api/register', body);
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 201) {
      dlg.close();
      snd('success');
      onDone(r.data.message || REG_PENDING_MESSAGE, body.username.toLowerCase());
      return;
    }
    setPending(btn, false, 'Submit registration');
    if ((r.status === 422 || r.status === 409) && r.data.errors) {
      const loose = setFieldErrors(form, r.data.errors);
      if (loose.length) setAlert(form, 'err', esc(loose.join(' ')));
    } else {
      snd('error');
      const wait = r.status === 429 && r.data.retry_after_seconds > 0 ? ` Try again in about ${Math.ceil(r.data.retry_after_seconds / 60)} minutes.` : '';
      setAlert(form, 'err', esc(errMsg(r) + wait));
    }
  });
  dlg.focusFirst();
}

// ------------------------------------------------------------------ staff accounts (administrator)

VIEWS.staff = (main, token) => {
  main.innerHTML = `
    <header class="page-header">
      <div><p class="eyebrow">Administration</p><h1 class="page-title">Staff Accounts</h1>
        <p class="page-intro">Approve or reject staff registrations. Government ID numbers are shown masked.</p></div>
    </header>
    <div class="filter-row">
      <label class="field-label">Show<select class="field-control" id="st-filter">
        <option value="">All accounts</option><option value="pending">Pending approval</option><option value="active">Active</option></select></label>
    </div>
    <div class="table-wrap" role="region" aria-label="Staff accounts table" tabindex="0">
      <table class="data-table"><thead><tr>
        <th scope="col">Employee ID</th><th scope="col">Name</th><th scope="col">Username</th><th scope="col">Role</th><th scope="col">Work email</th>
        <th scope="col">PRC license</th><th scope="col">Government ID</th><th scope="col">Badge</th><th scope="col">Status</th><th scope="col">Actions</th>
      </tr></thead><tbody id="st-body"><tr><td colspan="10" class="table-loading">Loading staff accounts...</td></tr></tbody></table>
    </div>`;
  let rows = [];
  const paint = () => {
    const f = $('#st-filter', main).value;
    const shown = rows.filter((u) => !f || u.status === f);
    $('#st-body', main).innerHTML = shown.map((u) => {
      const pending = u.status === 'pending';
      const status = pending
        ? '<span class="status-badge status-badge--awaiting"><span class="status-glyph" aria-hidden="true">\u29D7</span>Pending</span>'
        : '<span class="status-badge status-badge--admitted"><span class="status-glyph" aria-hidden="true">\u2713</span>Active</span>';
      const prc = u.prc_license_no ? `${esc(u.prc_license_no)}<br><small class="subtle">expires ${esc(u.prc_expiry_date)}</small>` : '\u2014';
      const gov = u.gov_id_type ? `${esc(u.gov_id_type)}<br><span class="font-mono">${esc(u.gov_id_masked)}</span>` : '\u2014';
      const actions = pending
        ? `<div class="table-actions"><button type="button" class="button button--primary" data-act="approve" data-id="${u.id}">Approve</button>
           <button type="button" class="button button--danger-quiet" data-act="reject" data-id="${u.id}">Reject</button></div>` : '';
      return `<tr data-staff="${esc(u.username)}"><th scope="row" class="font-mono">${dash(u.employee_id)}</th><td>${esc(u.full_name)}</td><td>${esc(u.username)}</td>
        <td>${esc(WELCOME[u.role] || u.role)}</td><td>${esc(u.email)}</td><td>${prc}</td><td>${gov}</td><td class="font-mono">${dash(u.badge_rfid_uid)}</td><td>${status}</td><td>${actions}</td></tr>`;
    }).join('') || '<tr><td colspan="10" class="table-loading">No staff accounts to show.</td></tr>';
  };
  const view = {
    async refresh() {
      const r = await api('GET', '/api/admin/staff');
      if (stale(token) || r.handled) return;
      if (r.status !== 200) { $('#st-body', main).innerHTML = `<tr><td colspan="10" class="table-loading">${esc(errMsg(r))}</td></tr>`; return; }
      rows = r.data;
      paint();
    },
  };
  $('#st-filter', main).addEventListener('change', paint);
  $('#st-body', main).addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const u = rows.find((x) => String(x.id) === btn.dataset.id);
    if (u) staffDecisionDialog(u, btn.dataset.act, () => view.refresh(true));
  });
  return view;
};

function staffDecisionDialog(u, act, onDone) {
  const approve = act === 'approve';
  const dlg = openDialog({
    title: approve ? 'Approve staff account' : 'Reject staff account',
    alert: true,
    html: `
      <p class="modal-help">${approve
        ? `Approve <strong>${esc(u.full_name)}</strong> (${esc(u.employee_id)}) as ${esc(WELCOME[u.role] || u.role)}? They can sign in right away.`
        : `Reject the registration of <strong>${esc(u.full_name)}</strong> (${esc(u.employee_id)})? The pending account is deleted. The audit log keeps the record.`}</p>
      <div data-alert></div>
      <div class="form-actions">
        <button type="button" class="button button--secondary" data-cancel>Cancel</button>
        <button type="button" class="button ${approve ? 'button--primary' : 'button--danger-quiet'}" id="st-confirm">${approve ? 'Approve' : 'Reject'}</button>
      </div>`,
  });
  $('[data-cancel]', dlg.panel).addEventListener('click', () => dlg.close());
  const btn = $('#st-confirm', dlg.panel);
  btn.addEventListener('click', async () => {
    setPending(btn, true, approve ? 'Approving...' : 'Rejecting...');
    const r = await api('POST', `/api/admin/staff/${u.id}/${act}`, {});
    if (r.handled) { dlg.close(false); return; }
    if (r.status === 200) { dlg.close(); toast(`${u.full_name} ${approve ? 'approved' : 'rejected'}.`); onDone(); return; }
    setPending(btn, false, approve ? 'Approve' : 'Reject');
    setAlert(dlg.panel, 'err', esc(errMsg(r)));
    snd('error');
  });
  $('[data-cancel]', dlg.panel).focus();
}

// ------------------------------------------------------------------ audit log (every role)

const AUDIT_TYPES = [
  ['LOGIN', 'Sign in'], ['LOGOUT', 'Sign out'], ['REGISTER_STAFF', 'Staff registration'], ['APPROVE_STAFF', 'Staff approved'], ['REJECT_STAFF', 'Staff rejected'],
  ['ADMIT_PATIENT', 'Patient admitted'], ['ASSIGN_ROOM', 'Room assigned'], ['MOVE_PATIENT', 'Patient moved'], ['DISCHARGE', 'Patient discharged'],
  ['ROOM_ADD', 'Room added'], ['ROOM_UPDATE', 'Room updated'], ['ROOM_MAINTENANCE', 'Room maintenance'], ['ROOM_REMOVE', 'Room removed'],
  ['LOAD_SAMPLE', 'Sample data loaded'], ['RESET_DEMO', 'Demo data reset'],
];

/** One CSV cell. Values that start with = + - @ (or a tab or CR) get a leading quote so a spreadsheet never runs them as a formula. */
function csvCell(v) {
  let t = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}
function auditCsv(rows) {
  const cols = [['log_id', 'Log ID'], ['timestamp', 'Timestamp'], ['actor_name', 'Actor'], ['username', 'Username'], ['actor_role', 'Role'],
    ['employee_id', 'Employee ID'], ['action_type', 'Action'], ['target_entity', 'Target'], ['detail', 'Details']];
  return [cols.map((c) => csvCell(c[1])).join(',')].concat(rows.map((r) => cols.map((c) => csvCell(r[c[0]])).join(','))).join('\r\n') + '\r\n';
}

VIEWS.audit = (main, token) => {
  main.innerHTML = `
    <header class="page-header">
      <div><p class="eyebrow">Accountability</p><h1 class="page-title">Audit Log</h1>
        <p class="page-intro">Who changed, removed or reset what, newest first. Every role can read it. Patient names are not recorded here.</p></div>
      <div class="page-actions"><button type="button" class="button button--secondary" id="au-export">Export CSV</button></div>
    </header>
    <div class="filter-row">
      <label class="field-label grow">Search<input class="field-control" type="search" id="au-q" autocomplete="off" placeholder="Patient code, room number, employee ID, username, details" /></label>
      <label class="field-label">Role<select class="field-control" id="au-role">
        <option value="">All roles</option>${Object.entries(WELCOME).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
      <label class="field-label">Action<select class="field-control" id="au-type">
        <option value="">All actions</option>${AUDIT_TYPES.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
    </div>
    <p class="page-intro" id="au-count" role="status" aria-live="polite"></p>
    <div class="table-wrap" role="region" aria-label="Audit log table" tabindex="0">
      <table class="data-table" id="au-table"><thead><tr>
        <th scope="col">Log ID</th><th scope="col">When (Manila)</th><th scope="col">Actor</th><th scope="col">Role</th><th scope="col">Employee ID</th>
        <th scope="col">Action</th><th scope="col">Target</th><th scope="col">Details</th>
      </tr></thead><tbody id="au-body"><tr><td colspan="8" class="table-loading">Loading audit log...</td></tr></tbody></table>
    </div>`;
  let rows = [];
  let seq = 0;
  const view = {
    async refresh() {
      const my = ++seq;
      const qs = new URLSearchParams({ limit: '200' });
      const q = $('#au-q', main).value.trim();
      if (q) qs.set('q', q);
      if ($('#au-role', main).value) qs.set('actor_role', $('#au-role', main).value);
      if ($('#au-type', main).value) qs.set('action_type', $('#au-type', main).value);
      const r = await api('GET', '/api/audit-log?' + qs.toString());
      if (stale(token) || r.handled || my !== seq) return;
      if (r.status !== 200) { $('#au-body', main).innerHTML = `<tr><td colspan="8" class="table-loading">${esc(errMsg(r))}</td></tr>`; return; }
      rows = r.data;
      $('#au-count', main).textContent = `Showing ${rows.length} most recent ${rows.length === 1 ? 'entry' : 'entries'}${q || $('#au-role', main).value || $('#au-type', main).value ? ' that match the filters' : ''}.`;
      $('#au-body', main).innerHTML = rows.map((a) => `<tr>
        <td class="font-mono nowrap">${esc(a.log_id)}</td><td class="nowrap">${esc(a.created_at)}</td>
        <td>${esc(a.actor_name || a.username)}${a.username && a.actor_name !== a.username ? `<br><small class="subtle">${esc(a.username)}</small>` : ''}</td>
        <td>${esc(WELCOME[a.actor_role] || a.actor_role || '')}</td><td class="font-mono nowrap">${dash(a.employee_id)}</td>
        <td class="font-mono">${esc(a.action_type)}</td><td>${dash(a.target_entity)}</td><td>${dash(a.detail)}</td></tr>`).join('')
        || '<tr><td colspan="8" class="table-loading">No entries match.</td></tr>';
    },
  };
  let debounce = null;
  $('#au-q', main).addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => view.refresh(true), 250); });
  $('#au-role', main).addEventListener('change', () => view.refresh(true));
  $('#au-type', main).addEventListener('change', () => view.refresh(true));
  $('#au-export', main).addEventListener('click', () => {
    if (!rows.length) { toast('There are no audit entries to export yet.', 'err'); return; }
    const blob = new Blob(['\ufeff' + auditCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `occuaid-audit-log-${manilaToday()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Exported ${rows.length} audit ${rows.length === 1 ? 'entry' : 'entries'}.`);
  });
  return view;
};

// ------------------------------------------------------------------ start

// Data is shared through localStorage, so changes made in another tab show up here.
let storageTimer = null;
window.addEventListener('storage', (e) => {
  if (USE_API || (e.key !== null && e.key !== window.OccuaidStore.STATE_KEY)) return;
  clearTimeout(storageTimer);
  storageTimer = setTimeout(() => {
    if (state.user && state.view && state.view.refresh && !document.hidden) state.view.refresh(true);
  }, 150);
});

boot();
