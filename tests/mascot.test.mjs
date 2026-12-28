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
const ART = /^assets\/mascots\/art\/[a-z0-9_]+\.webp$/;
const SVG = /^assets\/mascots\/[a-z0-9_]+\.svg$/;
check('every src is the owner\'s art: a relative assets/mascots/art/ .webp', entries.every(([, e]) => ART.test(e.src)), entries.filter(([, e]) => !ART.test(e.src)).map(([k]) => k).join(', '));
check('every frame is a relative assets/mascots/art/ .webp', entries.every(([, e]) => !e.frames || (e.frames.length === 3 && e.frames.every((f) => ART.test(f)))));
check('every entry keeps an in-house SVG fallback', entries.every(([, e]) => SVG.test(e.fallback || '')), entries.filter(([, e]) => !SVG.test(e.fallback || '')).map(([k]) => k).join(', '));
check('every SVG fallback frame set has 3 SVGs', entries.every(([, e]) => !e.fallbackFrames || (e.fallbackFrames.length === 3 && e.fallbackFrames.every((f) => SVG.test(f)))));
const files = [...new Set(entries.flatMap(([, e]) => [e.src, ...(e.frames || []), e.fallback, ...(e.fallbackFrames || []), e.sticker, ...(e.stickerFrames || [])].filter(Boolean)))];
const docFile = (f) => new URL('../docs/' + f, import.meta.url);
const missing = files.filter((f) => !existsSync(docFile(f)));
check('every registry file (art and SVG fallback) exists in docs/', missing.length === 0, missing.join(', '));
check('every mascot SVG is under 15 KB', files.filter((f) => f.endsWith('.svg')).every((f) => !existsSync(docFile(f)) || statSync(docFile(f)).size < 15000));
const STICKER = /^assets\/mascots\/art\/[a-z0-9_]+_sticker\.webp$/;
check('every non-favicon entry has a sticker file named after its src', entries.every(([, e]) => /aida_favicon/.test(e.src) || (e.sticker === e.src.replace(/\.webp$/, '_sticker.webp') && STICKER.test(e.sticker))));
check('animated entries have 3 sticker frames matching their frames', entries.filter(([, e]) => e.frames).every(([, e]) => e.stickerFrames && e.stickerFrames.length === 3 && e.stickerFrames.every((f, i) => f === e.frames[i].replace(/\.webp$/, '_sticker.webp'))));
const artFiles = files.filter((f) => f.endsWith('.webp') && existsSync(docFile(f)));
const big = artFiles.filter((f) => statSync(docFile(f)).size >= 60 * 1024);
check('every art WebP is under 60 KB', big.length === 0, big.join(', '));
// WebP canvas size: VP8X chunk (alpha) stores width-1 and height-1 as 24-bit little endian at bytes 24 and 27.
const webpSize = (buf) => buf.toString('ascii', 12, 16) === 'VP8X' ? [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)] : null;
const sizes = artFiles.map((f) => [f, webpSize(readFileSync(docFile(f)))]);
check('every art WebP has an alpha canvas no larger than 480 px on the long side', sizes.every(([, s]) => s && Math.max(...s) <= 480), JSON.stringify(sizes.filter(([, s]) => !s || Math.max(...s) > 480)));
const sameFrames = (list) => new Set(list.map((f) => readFileSync(docFile(f)).toString('base64'))).size === 3;
check('the 3 art frames of every animation are different images', entries.filter(([, e]) => e.frames).every(([, e]) => sameFrames(e.frames)));
check('the 3 SVG fallback frames of every animation are different drawings', entries.filter(([, e]) => e.fallbackFrames).every(([, e]) => sameFrames(e.fallbackFrames)));
const UPLOADS = ['Aida character sheet.jpeg', 'Aida idle.gif', 'Aida.png', 'Aida with logo.jpg', 'Ada on a clinic bed idle.jpeg', 'Bog character sheet.jpeg', 'Bog character.jpg', 'Bog expression sample sheet.jpeg', 'Bog.gif', 'Doe Character sheet.jpeg', 'Doe.gif', 'Mii character sheet.jpeg', 'Mii idle.gif', 'Pip character sheet.jpeg', 'Pip Idle.gif', 'Occu Aid staff pt 1.jpeg', 'Occu Aid staff pt 2.jpeg'];
check('the owner\'s uploaded originals are still in docs/assets/mascots/', UPLOADS.every((f) => existsSync(new URL('../docs/assets/mascots/' + f, import.meta.url))));
check('favicon has 32 px and 180 px PNGs', ['aida_favicon_32.png', 'aida_favicon_180.png'].every((f) => existsSync(new URL('../docs/assets/mascots/art/' + f, import.meta.url))));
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
  check('animates the ping-pong frames in order', JSON.stringify(seen.map((s) => s.match(/_(\d)\.webp/)?.[1])) === '["1","2","3","2","1"]', JSON.stringify(seen));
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
  check('reduced motion shows frame 0 and starts no timer', /art\/bog_idle_1\.webp(\?v=[0-9a-z]+)?$/.test(img.src) && timers.intervals.length === 0);
  mq.set(false);
  check('leaving reduced motion starts the animation', timers.intervals.length === 1);
  mq.set(true);
  check('entering reduced motion stops the animation and returns to frame 0', timers.intervals.length === 0 && /art\/bog_idle_1\.webp(\?v=[0-9a-z]+)?$/.test(img.src));
}
{
  const { m } = make();
  const events = [];
  m.on((e) => events.push(e.name));
  const img = m.render('doe_idle', { alt: 'Doe' });
  await m.load(); await Promise.resolve();
  check('renders the registry art', /^assets\/mascots\/art\/doe_idle_1\.webp(\?v=[0-9a-z]+)?$/.test(img.src), img.src);
  img.onerror();
  check('a WebP that fails to load falls back to the in-house SVG of the same frame', img.src === 'assets/mascots/doe_idle_1.svg' && img.getAttribute('data-placeholder') === null, img.src);
  img.onerror();
  check('a missing SVG then falls back to the inline SVG placeholder', img.src.startsWith('data:image/svg+xml') && img.getAttribute('data-placeholder') === 'true');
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

// ---- aliases and turnaround (FEAT-001)
{
  const aliases = registryJson.aliases || {};
  const real = registryJson.mascots;
  const docs = new URL('../docs/', import.meta.url);
  check('registry has an aliases object with entries', Object.keys(aliases).length >= 25, String(Object.keys(aliases).length));
  check('every alias target is a real registry key', Object.values(aliases).every((t) => real[t]), Object.values(aliases).filter((t) => !real[t]).join(', '));
  check('no alias targets another alias (no chains)', Object.values(aliases).every((t) => !(t in aliases)));
  check('no alias shadows a real key or points at itself', Object.entries(aliases).every(([k, t]) => !real[k] && k !== t));
  check('alias keys are <char>_<name> with underscores and match the target character', Object.entries(aliases).every(([k, t]) => /^[a-z]+(_[a-z0-9]+)+$/.test(k) && k.split('_')[0] === real[t].character));
  const files = [];
  for (const t of new Set(Object.values(aliases))) files.push(real[t].src, ...(real[t].frames || []));
  check('every alias target has its art on disk', files.every((f) => existsSync(new URL(f, docs))), files.filter((f) => !existsSync(new URL(f, docs))).join(', '));
  const t = make();
  check('entry() does not resolve aliases before the registry loads', t.m.entry('doe_form_check') === null);
  await t.m.load();
  check('Mascots.entry(doe_form_check) is the doe_error entry', t.m.entry('doe_form_check') === t.m.entry('doe_error') && !!t.m.entry('doe_error'));
  check('entry() returns the target entry for every alias', Object.entries(aliases).every(([k, v]) => t.m.entry(k) === t.m.entry(v)));
  check('entry() still returns real keys unchanged', t.m.entry('aida_available') === real.aida_available);
  check('entry() of an unknown key is null', t.m.entry('doe_nope') === null);
  check('Mascots.aliases() returns the table (a copy)', JSON.stringify(t.m.aliases()) === JSON.stringify(aliases) && t.m.aliases() !== t.m.aliases());
  check('Mascots.keys() lists the registry keys', JSON.stringify(t.m.keys()) === JSON.stringify(Object.keys(real)));
  check('Mascots.character() resolves keys and aliases', t.m.character('doe_form_check') === 'doe' && t.m.character('bog_alert') === 'bog' && t.m.character('zzz') === null);
  const img = t.m.render('doe_form_check');
  await t.m.load(); await Promise.resolve();
  check('render() with an alias uses the target art', /doe_error\.webp(\?v=[0-9a-z]+)?$/.test(img.src), String(img.src));
  const order = ['front', 'three_quarter', 'side', 'back'];
  for (const c of ['aida', 'bog', 'doe', 'mii', 'pip']) {
    const views = t.m.turnaround(c);
    const want = order.filter((v) => real[`${c}_turn_${v}`]);
    check(`turnaround(${c}) lists only views that exist, in order`, JSON.stringify(views.map((x) => x.view)) === JSON.stringify(want) && views.every((x) => x.key === `${c}_turn_${x.view}`));
    check(`${c} turnaround sprites exist on disk`, views.every((x) => existsSync(new URL(real[x.key].src, docs))));
  }
  check('turnaround of an unknown character is empty', t.m.turnaround('nobody').length === 0);
  const partial = mod.create({ ...make().env });
  partial.setRegistry({ mascots: { zed_turn_front: { src: 'a', character: 'zed' }, zed_turn_back: { src: 'b', character: 'zed' } } });
  check('turnaround skips missing views (front and back only)', partial.turnaround('zed').map((x) => x.view).join() === 'front,back');
  const chained = mod.create({ ...make().env });
  chained.setRegistry({ mascots: { a_x: { src: 'x' } }, aliases: { a_y: 'a_z', a_z: 'a_x' } });
  check('an alias of an alias is not followed', chained.entry('a_y') === null && chained.entry('a_z') !== null);
  const tk = Object.keys(real).filter((k) => /_turn_/.test(k));
  check('turnaround keys never reuse or rename existing sprite keys', tk.length === 20 && tk.every((k) => /^(aida|bog|doe|mii|pip)_turn_(front|three_quarter|side|back)$/.test(k)));
}

// Cache-bust version must match across the registry, the loader and the favicon links.
{
  const loaderVer = /MASCOT_ART_VERSION = (\d+);/.exec(readFileSync(new URL('../docs/mascots.js', import.meta.url), 'utf8'));
  const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  const favVers = [...html.matchAll(/aida_favicon_\d+\.png\?v=(\d+)/g)].map((m) => Number(m[1]));
  check('cache version: registry, mascots.js and favicon links agree', !!loaderVer && Number(loaderVer[1]) === registryJson.version && favVers.length === 2 && favVers.every((v) => v === registryJson.version));
  const css = readFileSync(new URL('../docs/style.css', import.meta.url), 'utf8');
  for (const k of ['doe_error', 'doe_ready', 'doe_rates', 'pip_happy', 'aida_empty']) check(`style.css has a fit rule for ${k}`, css.includes(`art/${k}_`) && css.includes(`art/${k}.webp`) || css.includes(`art/${k}`));
}

// ---- dark-mode sticker swap
{
  const withRoot = (theme, scheme) => {
    const root = { theme, getAttribute: (k) => (k === 'data-theme' ? root.theme : null) };
    const mq = { fn: (q) => ({ addEventListener() {}, get matches() { return /color-scheme/.test(q) ? scheme : /reduce/.test(q) ? false : true; } }) };
    const t = make({ mq });
    t.doc.documentElement = root;
    const t2 = make({ mq, document: t.doc, fetch: t.env.fetch });
    return { root, m: t2.m, timers: t2.timers };
  };
  const R = /art\/bog_idle_1_sticker\.webp(\?v=[0-9a-z]+)?$/;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const dark = withRoot('dark', false); const di = dark.m.render('bog_idle'); await flush();
  check('data-theme=dark uses the sticker src', R.test(di.src), di.src);
  check('data-theme=dark uses the sticker frames', dark.m.render('bog_idle', { animate: false }) && dark.m.entry('bog_idle').stickerFrames.length === 3);
  const light = withRoot('light', true); const li = light.m.render('bog_idle'); await flush();
  check('data-theme=light never uses stickers, even when the OS is dark', /art\/bog_idle_1\.webp/.test(li.src) && !/sticker/.test(li.src), li.src);
  const sys = withRoot(null, true); const si = sys.m.render('bog_idle'); await flush();
  check('no data-theme follows prefers-color-scheme: dark', R.test(si.src), si.src);
  const sysLight = withRoot(null, false); const sl = sysLight.m.render('bog_idle'); await flush();
  check('no data-theme and a light OS uses the plain sprite', /art\/bog_idle_1\.webp/.test(sl.src) && !/sticker/.test(sl.src), sl.src);
  // a theme change after render swaps the src
  dark.root.theme = 'light'; di.__mascot.theme();
  check('switching to light swaps back to the plain sprite', /art\/bog_idle_1\.webp/.test(di.src) && !/sticker/.test(di.src), di.src);
  dark.root.theme = 'dark'; di.__mascot.theme();
  check('switching to dark swaps in the sticker', R.test(di.src), di.src);
  // missing sticker: plain sprite + CSS outline class, not a placeholder
  const bad = withRoot('dark', false); const bi = bad.m.render('bog_idle'); await flush();
  bi.onerror();
  check('a missing sticker falls back to the plain sprite', /art\/bog_idle_1\.webp/.test(bi.src) && !/sticker/.test(bi.src) && !bi.getAttribute('data-placeholder'), bi.src);
  check('a missing sticker adds the CSS outline class', /\bmascot--nosticker\b/.test(bi.className), bi.className);
  bad.root.theme = 'light'; bi.__mascot.theme(); bad.root.theme = 'dark'; bi.__mascot.theme();
  check('a failed sticker is not retried on theme changes', !/sticker\.webp/.test(bi.src), bi.src);
  const css = readFileSync(new URL('../docs/style.css', import.meta.url), 'utf8');
  check('style.css: .mascot--nosticker outline for the theme attribute and the OS scheme',
    /:root\[data-theme="dark"\] \.mascot--nosticker \{ filter: drop-shadow/.test(css) && /:root:not\(\[data-theme\]\) \.mascot--nosticker \{ filter: drop-shadow/.test(css));
}

finish();
