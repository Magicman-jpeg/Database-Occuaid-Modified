// Pet layer unit test with a stub DOM. Run: node tests/pets.test.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { check, finish } from './helpers.mjs';
const require = createRequire(import.meta.url);
const mod = require('../docs/pets.js');
const css = readFileSync(new URL('../docs/pets.css', import.meta.url), 'utf8');

function stubStorage(init = {}) {
  const m = { ...init };
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; }, m };
}
function el(tag) {
  const l = {};
  const n = {
    tag, id: '', className: '', attrs: {}, children: [], style: {}, removed: false, firstChild: null,
    classList: { add(...c) { n.className += ' ' + c.join(' '); }, remove(...c) { n.className = n.className.split(' ').filter((x) => !c.includes(x)).join(' '); } },
    setAttribute(k, v) { n.attrs[k] = String(v); }, getAttribute(k) { return k in n.attrs ? n.attrs[k] : null; }, removeAttribute(k) { delete n.attrs[k]; },
    appendChild(c) { n.children.push(c); n.firstChild = n.children[0]; return c; },
    removeChild(c) { n.children = n.children.filter((x) => x !== c); n.firstChild = n.children[0] || null; },
    addEventListener(t, f) { (l[t] = l[t] || []).push(f); },
    fire(t, e = {}) { (l[t] || []).slice().forEach((f) => f({ clientX: 0, clientY: 0, pointerId: 1, ...e })); },
    getBoundingClientRect() { const m = /translate3d\((-?\d+)px,(-?\d+)px/.exec(n.style.transform || ''); return { left: m ? +m[1] : 0, top: m ? +m[2] : 0 }; },
    setPointerCapture() {}, releasePointerCapture() {},
    animate(k) { n.anims = (n.anims || []).concat([k]); },
    remove() { n.removed = true; },
  };
  return n;
}
function rig({ storage = {}, session = {}, desktop = true, reduce = false } = {}) {
  const body = el('body');
  const doc = { body, createElement: el, getElementById: () => null };
  const st = stubStorage(storage), ss = stubStorage(session);
  const timers = [];
  const events = [];
  const handlers = {};
  const win = { innerWidth: 1280, innerHeight: 800, addEventListener(t, f) { handlers[t] = f; }, dispatchEvent(e) { events.push(e); } };
  class CE { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  let n = 0;
  const M = {
    pat: () => ++n, openDrawer: () => { M.opened = true; }, opened: false,
    roleMascot: (r) => ({ admitting_staff: 'doe_idle', supervisor_nurse: 'mii_idle', hospital_admin: 'pip_idle' }[r] || null),
    render: (key) => { const i = el('img'); i.key = key; return i; },
  };
  const matchMedia = (q) => ({ matches: /reduced/.test(q) ? reduce : desktop });
  const pets = mod.create({ document: doc, window: win, localStorage: st, sessionStorage: ss, matchMedia, CustomEvent: CE, Mascots: M,
    rng: () => 0.5, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {} });
  return { pets, body, doc, st, ss, M, events, handlers, timers };
}

// ---- pure logic
check('nearestEdge: left', mod.nearestEdge(10, 300, 1000, 800, 72).edge === 'left' && mod.nearestEdge(10, 300, 1000, 800, 72).x === 0);
check('nearestEdge: right snaps to w-size', (() => { const s = mod.nearestEdge(900, 300, 1000, 800, 72); return s.edge === 'right' && s.x === 928; })());
check('nearestEdge: top', mod.nearestEdge(400, 5, 1000, 800, 72).edge === 'top' && mod.nearestEdge(400, 5, 1000, 800, 72).y === 0);
check('nearestEdge: bottom', (() => { const s = mod.nearestEdge(400, 700, 1000, 800, 72); return s.edge === 'bottom' && s.y === 728; })());
check('clampTilt clamps to +-12 and is 0 at rest', mod.clampTilt(99999) === 12 && mod.clampTilt(-99999) === -12 && mod.clampTilt(0) === 0 && mod.clampTilt('x') === 0);
{
  const t = mod.nextRoamTarget(() => 0.5, 600, 1280, 72);
  check('nextRoamTarget stays inside the viewport and has a pause', t.x >= 8 && t.x <= 1280 - 72 - 8 && t.pause >= 1500 && t.ms > 0);
  const edge = mod.nextRoamTarget(() => 0.0, 8, 1280, 72);
  check('nextRoamTarget turns around at the left edge', edge.dir === 1 && edge.x > 8);
}
check('patLine label is CHAR // PAT n', mod.patLine('pip', 3).label === 'PIP // PAT 3' && mod.patLine('bog', 1).label === 'BOG // PAT 1' && mod.patLine('mii', 2).line.length > 0);
check('storage key helpers', mod.patKey('doe') === 'occuaid_pet_pats_doe' && mod.ENABLED_KEY === 'occuaid_pets');
check('isSuppressed reads the nap key', mod.isSuppressed(stubStorage({ occuaid_bog_nap: '1' })) === true && mod.isSuppressed(stubStorage()) === false && mod.isSuppressed(null) === false);

// ---- layer
{
  const { pets, body } = rig();
  check('enabled by default', pets.enabled() === true);
  for (const c of ['aida', 'bog', 'doe', 'mii', 'pip']) pets.spawn(c);
  check('all 5 characters spawn', pets.list().length === 5, pets.list().join(','));
  const root = body.children.filter((c) => c.id === 'pet-root');
  check('one #pet-root on body', root.length === 1 && root[0].children.length === 5);
  check('spawning twice does not duplicate', pets.spawn('pip') && root[0].children.length === 5);
  check('unknown character is refused', pets.spawn('nobody') === null);
  pets.despawn('pip');
  check('despawn removes one pet', pets.list().length === 4 && !pets.list().includes('pip'));
}
check('css: container pointer-events none, z-index 35, sprite auto',
  /#pet-root\s*\{[^}]*pointer-events:\s*none/.test(css) && /#pet-root\s*\{[^}]*z-index:\s*35/.test(css) && /\.pet\s*\{[^}]*pointer-events:\s*auto/.test(css));
{
  const { pets, st, events } = rig();
  pets.spawn('doe');
  pets.setEnabled(false);
  check('setEnabled(false) persists 0, despawns all, dispatches occuaid:pets', st.m.occuaid_pets === '0' && pets.list().length === 0 && events.some((e) => e.type === 'occuaid:pets' && e.detail.enabled === false));
  check('disabled: spawn refused', pets.spawn('mii') === null && pets.enabled() === false);
  pets.setEnabled(true);
  check('setEnabled(true) persists 1', st.m.occuaid_pets === '1' && pets.spawn('mii') !== null);
}
{
  const { pets } = rig({ session: { occuaid_bog_nap: '1' } });
  check('nap key suppresses all pets', pets.suppressed() === true && pets.spawn('bog') === null && pets.spawn('pip') === null);
  check('sandbox spawn bypasses nap', pets.spawn('aida', { sandbox: true }) !== null && pets.list().join() === 'aida');
}
{
  const r = rig({ desktop: false });
  check('no pets below 1024px unless sandbox', r.pets.spawn('doe') === null && r.pets.spawn('doe', { sandbox: true }) !== null);
}
{
  const r = rig({ reduce: true });
  const b = r.pets.spawn('mii', { sandbox: true });
  check('reduced motion: placed statically, no roam timers', b.style.transition === 'none' && r.timers.length === 0);
}
{
  const r = rig();
  const b = r.pets.spawn('pip');
  b.fire('pointerdown', { clientX: 10, clientY: 10 }); b.fire('pointerup', { clientX: 10, clientY: 10 }); b.fire('click');
  check('click increments occuaid_pet_pats_pip and shows a bubble', r.st.m.occuaid_pet_pats_pip === '1' && b.children[2].attrs['data-show'] === 'true');
  check('bubble label uses the counter', b.children[2].children[0].textContent === 'PIP // PAT 1');
  b.fire('click');
  check('second pat counts 2', r.st.m.occuaid_pet_pats_pip === '2');
  const t = r.timers.find((x) => x.ms === 2500);
  check('bubble auto-dismiss is 2.5s', !!t);
}
{
  const r = rig();
  const b = r.pets.spawn('bog');
  for (let i = 0; i < 5; i++) b.fire('click');
  check('Bog pats go through Mascots.pat and open the drawer', r.M.opened === true && !('occuaid_pet_pats_bog' in r.st.m));
}
{
  const r = rig();
  const b = r.pets.spawn('doe');
  const g = b.getBoundingClientRect();
  b.fire('pointerdown', { clientX: g.left + 10, clientY: g.top + 10 });
  b.fire('pointermove', { clientX: g.left + 30, clientY: g.top - 90 });
  check('dragging lifts the pet', /pet--lifted/.test(b.className));
  b.fire('pointermove', { clientX: 20, clientY: 400 });
  b.fire('pointerup', { clientX: 20, clientY: 400 });
  check('release removes lift, snaps to the left edge and animates a bounce', !/pet--lifted/.test(b.className) && /translate3d\(0px/.test(b.style.transform) && b.anims && b.anims.length === 1);
  check('resting position persists', JSON.parse(r.st.m.occuaid_pet_pos_doe).edge === 'left');
  b.fire('click');
  check('click right after a drag is not a pat', !('occuaid_pet_pats_doe' in r.st.m));
}
{
  const r = rig();
  r.handlers.routechange({ detail: { name: 'home', role: 'hospital_admin' } });
  check('routechange spawns the role mascot (Pip for hospital_admin)', r.pets.list().join() === 'pip');
  r.handlers.routechange({ detail: { name: 'home', role: 'supervisor_nurse' } });
  check('role change swaps the pet', r.pets.list().join() === 'mii');
  r.ss.setItem('occuaid_bog_nap', '1');
  r.handlers.routechange({ detail: { name: 'home', role: 'supervisor_nurse' } });
  check('nap despawns pets on the next route', r.pets.list().length === 0);
}
// ---- V8 polish: tray, keyboard, resize clamp, touch-safe css
{
  const r = rig();
  r.pets.mount();
  const tray = r.body.children.find((c) => c.id === 'pet-tray');
  check('tray mounts on body (not inside #pet-root)', !!tray && r.body.children.filter((c) => c.id === 'pet-root').every((x) => x.children.every((k) => k.id !== 'pet-tray')));
  const panel = tray.children[1];
  check('tray has 5 aria-pressed character buttons, panel closed by default', panel.children.length === 5 && panel.hidden === true && panel.children.every((b) => b.attrs['aria-pressed'] === 'false'));
  tray.children[0].fire('click');
  check('tray button toggles aria-expanded', tray.children[0].attrs['aria-expanded'] === 'true' && panel.hidden === false);
  const pipBtn = panel.children.find((b) => b.attrs['data-pet-toggle'] === 'pip');
  pipBtn.fire('click');
  check('tray click spawns the character and sets aria-pressed', r.pets.list().includes('pip') && pipBtn.attrs['aria-pressed'] === 'true');
  pipBtn.fire('click');
  check('tray click again dismisses it', !r.pets.list().includes('pip') && pipBtn.attrs['aria-pressed'] === 'false');
  tray.fire('keydown', { key: 'Escape' });
  check('Escape closes the tray', panel.hidden === true);
}
{
  const r = rig();
  const b = r.pets.spawn('aida', { sandbox: true });
  b.fire('keydown', { key: 'ArrowLeft', preventDefault() {} });
  b.fire('keydown', { key: 'ArrowUp', shiftKey: true, preventDefault() {} });
  const pos = JSON.parse(r.st.m.occuaid_pet_pos_aida);
  check('arrow keys move the focused pet and persist the position', typeof pos.x === 'number' && /translate3d/.test(b.style.transform));
  r.pets.moveBy('aida', -99999, -99999);
  check('keyboard move is clamped to the viewport', /translate3d\(0px,0px/.test(b.style.transform));
  b.fire('keydown', { key: 'Enter' });
  check('non-arrow keys are ignored by the mover', !('occuaid_pet_pats_aida' in r.st.m));
}
{
  const r = rig({ storage: { occuaid_pet_pos_mii: JSON.stringify({ edge: 'right', x: 5000, y: 9000 }) } });
  const b = r.pets.spawn('mii');
  check('saved position is re-clamped on restore', /translate3d\(1208px,728px/.test(b.style.transform), b.style.transform);
}
{
  const r = rig({ reduced: true, storage: { occuaid_pet_pos_doe: JSON.stringify({ edge: 'right', x: 1208, y: 300 }) } });
  const b = r.pets.spawn('doe');
  check('restored at right edge', /translate3d\(1208px,300px/.test(b.style.transform), b.style.transform);
  check('resize and orientationchange listeners are registered', typeof r.handlers.resize === 'function' && typeof r.handlers.orientationchange === 'function');
}
{
  const body = el('body');
  const doc = { body, createElement: el, getElementById: () => null };
  const handlers = {};
  const win = { innerWidth: 1280, innerHeight: 800, addEventListener(t, f) { handlers[t] = f; }, dispatchEvent() {} };
  const pets = mod.create({ document: doc, window: win, localStorage: stubStorage({ occuaid_pet_pos_pip: JSON.stringify({ edge: 'right', x: 1208, y: 300 }) }), sessionStorage: stubStorage(),
    matchMedia: (q) => ({ matches: /reduced/.test(q) ? true : true }), CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } }, Mascots: { render: () => el('img'), pat: () => 1, roleMascot: () => null },
    setTimeout: () => 1, clearTimeout() {} });
  const b = pets.spawn('pip');
  win.innerWidth = 600; win.innerHeight = 500;
  handlers.resize();
  check('resize re-clamps a right-edge pet inside the new viewport', /translate3d\(528px,300px/.test(b.style.transform), b.style.transform);
  win.innerWidth = 400; win.innerHeight = 300;
  handlers.orientationchange();
  check('orientationchange re-clamps y too', /translate3d\(328px,228px/.test(b.style.transform), b.style.transform);
}
{
  const r = rig();
  const b = r.pets.spawn('pip');
  const plus = [];
  r.pets.spawn('mii');
  b.fire('click');
  check('a pat without OccuFx still works', r.st.m.occuaid_pet_pats_pip === '1' && plus.length === 0);
}
{
  let wide = true;
  const body = el('body');
  const handlers = {};
  const win = { innerWidth: 1280, innerHeight: 800, addEventListener(t, f) { handlers[t] = f; }, dispatchEvent() {} };
  const pets = mod.create({ document: { body, createElement: el, getElementById: () => null }, window: win, localStorage: stubStorage(), sessionStorage: stubStorage(),
    matchMedia: (q) => ({ matches: /reduced/.test(q) ? true : wide }), CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } }, Mascots: { render: () => el('img'), pat: () => 1, roleMascot: () => null },
    setTimeout: () => 1, clearTimeout() {} });
  pets.spawn('pip', { sandbox: true });
  handlers.resize();
  check('resize keeps a sandbox pet while the viewport is still desktop', pets.list().includes('pip'));
  wide = false; win.innerWidth = 800;
  handlers.resize();
  check('resize below 1024px dismisses tray-spawned pets (no tray left to dismiss them)', !pets.list().includes('pip'));
}

// ---- safe placement helpers (pets must not rest on buttons, links, inputs, headings or text)
{
  const R = (left, top, right, bottom) => ({ left, top, right, bottom });
  check('rectsOverlap: touching with padding counts, far apart does not', mod.rectsOverlap(R(0, 0, 10, 10), R(12, 0, 20, 10), 4) && !mod.rectsOverlap(R(0, 0, 10, 10), R(30, 0, 40, 10), 4));
  check('isClear: false on top of a rect, true away from it', !mod.isClear(100, 100, 72, [R(120, 120, 200, 160)]) && mod.isClear(400, 400, 72, [R(120, 120, 200, 160)]));
  const free = mod.pickSafeSpot([], 1280, 800, 72, 0);
  check('pickSafeSpot: empty page rests in the bottom margin lane at the right corner', free.ok && free.y === 800 - 72 - 24 && free.rise === 0 && free.x === 1280 - 72 - 16);
  const staggered = [0, 1, 2, 3, 4].map((i) => mod.pickSafeSpot([], 1280, 800, 72, i).x);
  check('pickSafeSpot: five pets stagger to five distinct slots, none overlapping', new Set(staggered).size === 5 && staggered.every((x, i) => i === 0 || staggered[i - 1] - x >= 72));
  const btn = R(1100, 700, 1260, 760);   // a SPAWN button sitting where the corner pet would rest
  const dodge = mod.pickSafeSpot([btn], 1280, 800, 72, 0);
  check('pickSafeSpot: moves off a button at the default corner', dodge.ok && mod.isClear(dodge.x, dodge.y, 72, [btn]));
  const wall = R(0, 600, 1280, 800);     // whole bottom lane blocked: lift to a clear row above
  const lifted = mod.pickSafeSpot([wall], 1280, 800, 72, 0);
  check('pickSafeSpot: lifts above a blocked lane', lifted.ok && lifted.rise > 0 && lifted.y + 72 + 6 <= 600);
  const all = mod.pickSafeSpot([R(0, 0, 1280, 800)], 1280, 800, 72, 0);
  check('pickSafeSpot: fallback when there is no space still returns an in-viewport spot with ok false', !all.ok && all.x >= 0 && all.x <= 1208 && all.y >= 0 && all.y <= 704);
  const rngSeq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
  const block = R(300, 690, 420, 770);
  const t = mod.pickRoamTarget(rngSeq([0.9, 0.5, 0.5, 0.1, 0.2, 0.5]), 500, 704, 1280, 72, [block]);
  check('pickRoamTarget: skips a stroll that would cross a rect', t.dist === 0 || Math.min(500, t.x) > 420 + 6 || Math.max(500, t.x) + 72 < 300 - 6);
  const stuck = mod.pickRoamTarget(rngSeq([0.1]), 500, 704, 1280, 72, [R(0, 690, 1280, 770)]);
  check('pickRoamTarget: stays put when every stroll is blocked', stuck.dist === 0 && stuck.x === 500);
}
{
  // Spawn through the gallery sandbox path: the pet must rest clear of a card button, not on it.
  const r = rig();
  const btnRect = { left: 1000, top: 690, right: 1270, bottom: 750 };
  r.doc.querySelectorAll = () => [{ getBoundingClientRect: () => btnRect, closest: () => null }];
  const b = r.pets.spawn('aida', { sandbox: true });
  const fin = /translate3d\((-?\d+)px,(-?\d+)px/.exec(b.style.transform || '');
  check('sandbox spawn rests clear of a page button at the default corner', !!fin && mod.isClear(+fin[1], +fin[2], 72, [btnRect]));
}
const styleCss = readFileSync(new URL('../docs/style.css', import.meta.url), 'utf8');
check('css: pets have no always-on dark #pet-root .mascot drop-shadow filter (sticker art carries the outline)', !/#pet-root \.mascot\s*\{[^}]*filter\s*:[^}]*drop-shadow/.test(css));
check('css: style.css keeps the .mascot--nosticker fallback outline', /\.mascot--nosticker\s*\{[^}]*filter\s*:[^}]*drop-shadow/.test(styleCss));
check('css: touch-action none on the sprite only, tray targets are 44px, tray hidden under 1024',
  /\.pet\s*\{[^}]*touch-action:\s*none/.test(css) && !/#pet-root\s*\{[^}]*touch-action/.test(css) && /min-height:\s*44px/.test(css) && /#pet-tray\s*\{\s*display:\s*none/.test(css));
check('css: tray has no glass or blur behind it', !/backdrop-filter/.test(css));
finish();
