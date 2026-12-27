// Mascot system unit test with a stub DOM, storage and fake timers. Run: node tests/mascot.test.mjs
import { createRequire } from 'node:module';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { check, finish } from './helpers.mjs';
const require = createRequire(import.meta.url);
const mod = require('../docs/mascots.js');
const registryJson = JSON.parse(readFileSync(new URL('../docs/assets/mascots/mascotRegistry.json', import.meta.url), 'utf8'));

// ---- stubs
function stubStorage(init = {}) {
  const m = { ...init };
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, m };
}
function el(tag) {
  const l = {};
  const n = {
    tag, attrs: {}, children: [], className: '', isConnected: true, removed: false,
    setAttribute(k, v) { n.attrs[k] = String(v); },
    getAttribute(k) { return k in n.attrs ? n.attrs[k] : null; },
    appendChild(c) { n.children.push(c); return c; },
    addEventListener(t, f) { (l[t] = l[t] || []).push(f); },
    fire(t, e = {}) { (l[t] || []).slice().forEach((f) => f({ preventDefault() {}, ...e })); },
    focus() { n.doc.activeElement = n; },
    remove() { n.removed = true; n.isConnected = false; n.doc.body.children = n.doc.body.children.filter((c) => c !== n); },
    find(pred) { const out = []; (function walk(x) { if (pred(x)) out.push(x); x.children.forEach(walk); })(n); return out; },
  };
  return n;
}
function stubDoc() {
  const doc = { activeElement: null, body: null };
  doc.createElement = (tag) => { const n = el(tag); n.doc = doc; return n; };
  doc.body = doc.createElement('body');
  doc.body.appendChild = (c) => { doc.body.children.push(c); return c; };
  return doc;
}
function media({ reduce = false, wide = true } = {}) {
  const q = { reduce, wide, ls: [] };
  q.fn = (query) => {
    const o = {
      addEventListener(t, f) { q.ls.push(f); },
      get matches() { return /reduce/.test(query) ? q.reduce : q.wide; },
    };
    return o;
  };
  q.set = (v) => { q.reduce = v; q.ls.forEach((f) => f()); };
  return q;
}
function fakeTimers() {
  const t = { now: 0, timeouts: [], intervals: [], nextId: 1 };
  t.setTimeout = (fn, ms) => { const id = t.nextId++; t.timeouts.push({ id, fn, at: t.now + ms }); return id; };
  t.clearTimeout = (id) => { t.timeouts = t.timeouts.filter((x) => x.id !== id); };
  t.setInterval = (fn, ms) => { const id = t.nextId++; t.intervals.push({ id, fn, ms }); return id; };
  t.clearInterval = (id) => { t.intervals = t.intervals.filter((x) => x.id !== id); };
  t.advance = (ms) => {
    t.now += ms;
    t.timeouts.filter((x) => x.at <= t.now).forEach((x) => { t.timeouts = t.timeouts.filter((y) => y !== x); x.fn(); });
  };
  t.tickIntervals = (n) => { for (let i = 0; i < n; i++) t.intervals.slice().forEach((x) => x.fn()); };
  return t;
}
function make(over = {}) {
  const timers = fakeTimers();
  const mq = over.mq || media();
  const doc = stubDoc();
  const env = {
    document: doc, localStorage: stubStorage(), sessionStorage: stubStorage(), matchMedia: mq.fn, rng: () => 0.5,
    fetch: async () => ({ ok: true, json: async () => registryJson }),
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, setInterval: timers.setInterval, clearInterval: timers.clearInterval,
    ...over,
  };
  return { m: mod.create(env), env, timers, mq, doc };
}

// ---- registry
const entries = Object.entries(registryJson.mascots);
check('registry has at least 50 entries', entries.length >= 50, String(entries.length));
check('every src is a relative assets/mascots/ .svg', entries.every(([, e]) => e.src.startsWith('assets/mascots/') && e.src.endsWith('.svg')));
check('every frame is a relative assets/mascots/ .svg', entries.every(([, e]) => !e.frames || (e.frames.length === 3 && e.frames.every((f) => f.startsWith('assets/mascots/') && f.endsWith('.svg')))));
const files = [...new Set(entries.flatMap(([, e]) => [e.src, ...(e.frames || [])]))];
const missing = files.filter((f) => !existsSync(new URL('../docs/' + f, import.meta.url)));
check('every registry file exists in docs/', missing.length === 0, missing.join(', '));
check('every mascot SVG is under 15 KB', files.every((f) => !existsSync(new URL('../docs/' + f, import.meta.url)) || statSync(new URL('../docs/' + f, import.meta.url)).size < 15000));
const frameSets = entries.filter(([, e]) => e.frames).map(([, e]) => e.frames.map((f) => readFileSync(new URL('../docs/' + f, import.meta.url), 'utf8')));
check('the 3 frames of every animation are different drawings', frameSets.every((fr) => new Set(fr).size === 3));
check('every entry names a character and tier', entries.every(([, e]) => e.character && (e.tier === 1 || e.tier === 2)));
const chars = new Set(entries.map(([, e]) => e.character));
check('all five characters are present', ['aida', 'bog', 'doe', 'mii', 'pip'].every((c) => chars.has(c)));
for (const k of ['aida_wordmark', 'aida_favicon', 'aida_available', 'aida_empty_1', 'aida_empty_2', 'aida_empty_3', 'doe_idle', 'doe_wave', 'mii_idle', 'mii_wave', 'pip_idle', 'pip_wave']) check(`registry keeps key ${k}`, !!registryJson.mascots[k]);
check('Bog has all eight states with 3 frames', ['idle', 'wave', 'nap', 'crash', 'error', 'patched', '404', 'resolved'].every((s) => (registryJson.mascots['bog_' + s] || {}).frames?.length === 3));

// ---- ping-pong and reduced motion
check('sequence is 0,1,2,1', JSON.stringify(mod.SEQUENCE) === '[0,1,2,1]');
check('frame interval is 8 FPS', mod.FRAME_MS === 125);
{
  const { m, timers } = make();
  const img = m.render('bog_idle', { alt: 'Bog' });
  await m.load(); await Promise.resolve();
  const seen = [img.src];
  for (let i = 0; i < 4; i++) { timers.tickIntervals(1); seen.push(img.src); }
  check('animates the ping-pong frames in order', JSON.stringify(seen.map((s) => s.match(/_(\d)\.svg/)?.[1])) === '["1","2","3","2","1"]', JSON.stringify(seen));
  check('resolves paths relative to the document (no leading slash)', !img.src.startsWith('/') && img.src.startsWith('assets/mascots/'));
  check('informative mascot has alt and is not aria-hidden', img.getAttribute('alt') === 'Bog' && img.getAttribute('aria-hidden') === null);
  check('mascot has bob and tilt classes', /mascot--bob/.test(img.className) && /mascot--tilt/.test(img.className));
  const deco = m.render('bog_idle');
  check('decorative mascot is aria-hidden with empty alt', deco.getAttribute('aria-hidden') === 'true' && deco.getAttribute('alt') === '');
}
{
  const mq = media({ reduce: true });
  const { m, timers } = make({ mq });
  const img = m.render('bog_idle', { alt: 'Bog' });
  await m.load(); await Promise.resolve();
  check('reduced motion shows frame 0 and starts no timer', /bog_idle_1\.svg$/.test(img.src) && timers.intervals.length === 0);
  mq.set(false);
  check('leaving reduced motion starts the animation', timers.intervals.length === 1);
  mq.set(true);
  check('entering reduced motion stops the animation and returns to frame 0', timers.intervals.length === 0 && /bog_idle_1\.svg$/.test(img.src));
}
{
  const { m } = make();
  const events = [];
  m.on((e) => events.push(e.name));
  const img = m.render('doe_idle', { alt: 'Doe' });
  await m.load(); await Promise.resolve();
  check('renders the registry SVG', /^assets\/mascots\/doe_idle_1\.svg$/.test(img.src), img.src);
  img.onerror();
  check('a missing SVG falls back to the inline SVG placeholder', img.src.startsWith('data:image/svg+xml') && img.getAttribute('data-placeholder') === 'true');
  check('a missing asset never reports a fault', events.length === 0 && m.fault.current() === null);
  const legacy = make({ fetch: async () => ({ ok: true, json: async () => ({ mascots: { pip_idle: { src: '/assets/mascots/pip_idle.webp', png: '/assets/mascots/pip_idle.png', character: 'pip', tier: 2 } } }) }) });
  const li = legacy.m.render('pip_idle');
  await legacy.m.load(); await Promise.resolve();
  check('legacy absolute paths are made relative', li.src === 'assets/mascots/pip_idle.webp', li.src);
  li.onerror();
  check('an entry with a png key tries the png before the placeholder', li.src === 'assets/mascots/pip_idle.png', li.src);
  li.onerror();
  check('then the placeholder', li.src.startsWith('data:image/svg+xml'));
  const none = make({ fetch: async () => { throw new Error('offline'); } });
  const ph = none.m.render('aida_empty_1');
  await none.m.load(); await Promise.resolve();
  check('no registry: shows the placeholder without throwing', ph.src.startsWith('data:image/svg+xml'));
  check('placeholder carries the character initials', decodeURIComponent(mod.placeholderSvg('mii_idle')).includes('>MI<'));
}

// ---- Bog spawn
{
  const t = make({ rng: () => 0.19 });
  check('rng 0.19 spawns Bog', t.m.maybeSpawn() === true && t.m.isPetPresent());
  check('only one Bog at a time', t.m.maybeSpawn() === false && t.doc.body.children.length === 1);
}
{
  const t = make({ rng: () => 0.2 });
  check('rng 0.2 does not spawn', t.m.maybeSpawn() === false && !t.m.isPetPresent());
}
{
  const t = make({ rng: () => 0, mq: media({ wide: false }) });
  check('no spawn below 1024px', t.m.maybeSpawn() === false);
}
{
  const t = make({ rng: () => 0, sessionStorage: stubStorage({ occuaid_bog_nap: '1' }) });
  check('no spawn after LET BOG NAP', t.m.maybeSpawn() === false);
}
{
  const t = make({ rng: () => 0 });
  t.m.maybeSpawn();
  const pet = t.doc.body.children[0];
  check('pet tooltip text is exact', pet.getAttribute('data-tooltip') === 'BOG-01 // SYSTEMS NOMINAL' && pet.find((n) => n.textContent === 'BOG-01 // SYSTEMS NOMINAL').length === 1);
  pet.fire('click');
  const dlg = t.doc.body.children.find((c) => c.getAttribute && c.getAttribute('role') === 'dialog');
  check('click opens a modal dialog', !!dlg && dlg.getAttribute('aria-modal') === 'true' && t.m.isDrawerOpen());
  check('drawer shows latency, cache timestamp and pats', ['bog-latency', 'bog-cache', 'bog-pats'].every((id) => dlg.find((n) => n.id === id).length === 1));
  check('focus moves into the drawer', t.doc.activeElement && t.doc.activeElement.textContent === 'Close');
  dlg.fire('keydown', { key: 'Escape' });
  check('Esc closes the drawer', !t.m.isDrawerOpen());
  check('focus returns to the pet', t.doc.activeElement === pet);
  pet.fire('click');
  const d2 = t.doc.body.children.find((c) => c.getAttribute && c.getAttribute('role') === 'dialog');
  const nap = d2.find((n) => n.textContent === 'Let Bog nap')[0];
  nap.fire('click');
  check('LET BOG NAP hides the pet for the session', !t.m.isPetPresent() && t.env.sessionStorage.getItem('occuaid_bog_nap') === '1' && t.m.maybeSpawn() === false);
}
{
  const t = make({ rng: () => 0 });
  t.m.noteRoundTrip(41.6); t.m.noteRefresh(1000);
  check('metrics record rounded latency and refresh time', t.m.metrics().latencyMs === 42 && t.m.metrics().refreshedAt === 1000);
  t.m.maybeSpawn(); t.doc.body.children[0].fire('click');
  const dlg = t.doc.body.children.find((c) => c.getAttribute && c.getAttribute('role') === 'dialog');
  check('drawer displays the latency reading', dlg.find((n) => n.id === 'bog-latency')[0].textContent === '42 ms');
}
{
  const t = make({ rng: () => 0 });
  t.m.setSource('server'); t.m.noteRoundTrip(12);
  t.m.maybeSpawn(); t.doc.body.children[0].fire('click');
  let dlg = t.doc.body.children.find((c) => c.getAttribute && c.getAttribute('role') === 'dialog');
  const txt = (d, id) => d.find((n) => n.id === id)[0].textContent;
  check('drawer shows the server source and its latency', txt(dlg, 'bog-source') === 'server' && txt(dlg, 'bog-latency') === '12 ms');
  t.m.closeDrawer();
  t.m.setSource('local');
  t.m.openDrawer();
  dlg = t.doc.body.children.find((c) => c.getAttribute && c.getAttribute('role') === 'dialog');
  check('drawer says local in static mode (no server latency)', /^local/.test(txt(dlg, 'bog-source')) && /^local/.test(txt(dlg, 'bog-latency')) && t.m.metrics().source === 'local');
}

// ---- pats and event bus
{
  const store = stubStorage();
  const a = make({ localStorage: store });
  const names = [];
  a.m.on((e) => names.push(e.name));
  for (let i = 1; i <= 4; i++) a.m.pat();
  check('pats 1 to 4 emit nothing', names.length === 0 && a.m.pats() === 4);
  a.m.pat();
  check('pat 5 emits bog.resolved', names.join() === 'bog.resolved');
  const b = make({ localStorage: store });
  check('pat counter persists in occuaid_bog_pats', b.m.pats() === 5 && store.m.occuaid_bog_pats === '5');
  const names2 = [];
  b.m.on((e) => names2.push(e.name));
  for (let i = 6; i <= 9; i++) b.m.pat();
  check('pats 6 to 9 emit nothing', names2.length === 0);
  b.m.pat();
  check('pat 10 emits bog.resolved', names2.join() === 'bog.resolved' && b.m.pats() === 10);
  const win = { got: [], dispatchEvent(e) { win.got.push(e); } };
  class CE { constructor(type, init) { this.type = type; this.detail = init.detail; } }
  const c = make({ window: win, CustomEvent: CE });
  c.m.emit('bog.error');
  check('emit dispatches occuaid:event with detail.name', win.got.length === 1 && win.got[0].type === 'occuaid:event' && win.got[0].detail.name === 'bog.error');
}

// ---- fault classification and recovery
{
  const k = (i) => { const r = mod.classify(i); return r ? r.kind + ':' + r.event : null; };
  check('offline maps to crash', k({ online: false }) === 'offline:bog.crash' && k({ status: 0 }) === 'offline:bog.crash');
  check('500 maps to crash', k({ status: 500 }) === 'server:bog.crash');
  check('503 maps to crash', k({ status: 503 }) === 'server:bog.crash');
  check('404 maps to error', k({ status: 404 }) === 'notfound:bog.error');
  check('ordinary statuses are not faults', k({ status: 200 }) === null && k({ status: 401 }) === null && k({ status: 422 }) === null);
  check('retry label has no end punctuation', !/[.!?]$/.test(mod.COPY.retry));
  check('fault copy never uses the word user', ['offline', 'server', 'notfound', 'script'].every((x) => !/\buser/i.test(mod.COPY[x].title + ' ' + mod.COPY[x].body)));
}
{
  const t = make();
  const names = [];
  t.m.on((e) => names.push(e.name));
  t.m.fault.report({ status: 503 });
  t.m.fault.report({ status: 503 });
  check('a repeated fault emits bog.crash once', names.join() === 'bog.crash');
  t.m.fault.report({ status: 404 });
  check('a 404 emits bog.error', names.join() === 'bog.crash,bog.error');
  check('nothing to recover from no fault', make().m.fault.recover() === false);
  const ended = [];
  t.m.fault.onPatchedEnd(() => ended.push(t.timers.now));
  check('recover emits bog.patched', t.m.fault.recover() === true && names[names.length - 1] === 'bog.patched');
  check('patched state is on right after recovery', t.m.fault.isPatched() && t.m.fault.current() === null);
  t.timers.advance(2999);
  check('patched state lasts past 2999 ms', t.m.fault.isPatched() && ended.length === 0);
  t.timers.advance(1);
  check('patched state ends at exactly 3000 ms', !t.m.fault.isPatched() && ended.length === 1 && ended[0] === 3000);
  check('PATCHED_MS is 3000', t.m.fault.PATCHED_MS === 3000);
}

finish();
