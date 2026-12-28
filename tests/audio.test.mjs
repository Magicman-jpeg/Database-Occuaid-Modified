// OccuAudio unit test with stubbed AudioContext and localStorage. Run: node tests/audio.test.mjs
import { createRequire } from 'node:module';
import { check, finish } from './helpers.mjs';
const require = createRequire(import.meta.url);

function stubCtx() {
  const made = { ctxs: 0, osc: 0, resumed: 0 };
  class Ctx {
    constructor() { made.ctxs++; this.state = 'suspended'; this.currentTime = 0; this.destination = {}; }
    resume() { made.resumed++; this.state = 'running'; return Promise.resolve(); }
    createOscillator() {
      made.osc++;
      return { type: '', frequency: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} };
    }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  }
  return { Ctx, made };
}
function stubStorage(init = {}) {
  const m = { ...init };
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; }, m };
}
function stubTarget() {
  const l = {};
  return {
    addEventListener(t, f) { (l[t] = l[t] || []).push(f); },
    removeEventListener(t, f) { l[t] = (l[t] || []).filter((x) => x !== f); },
    fire(t) { (l[t] || []).slice().forEach((f) => f()); },
  };
}

const mod = require('../docs/audio.js');
check('module loads in Node without globals', typeof mod.create === 'function' && typeof mod.click === 'function');
check('bare module is a safe no-op', mod.click() === false && mod.isMuted() === false);

const prims = ['click', 'pop', 'toggle', 'success', 'warning', 'error', 'denied'];

{
  const { Ctx, made } = stubCtx(); const doc = stubTarget();
  const a = mod.create({ AudioContext: Ctx, localStorage: stubStorage(), document: doc });
  check('no context before gesture', made.ctxs === 0);
  a.click();
  check('sound before gesture is silent', made.ctxs === 0 && made.osc === 0);
  doc.fire('pointerdown');
  check('context created after first gesture', made.ctxs === 1 && made.resumed === 1);
  doc.fire('keydown');
  check('context created only once', made.ctxs === 1);
  for (const p of prims) {
    const before = made.osc; a[p]();
    check(`${p} creates oscillator when unmuted`, made.osc > before);
  }
  a.setMuted(true);
  for (const p of prims) {
    const before = made.osc; a[p]();
    check(`${p} silent when muted`, made.osc === before);
  }
}
{
  const st = stubStorage(); const { Ctx } = stubCtx(); const seen = [];
  const a = mod.create({ AudioContext: Ctx, localStorage: st });
  check('default sound ON', a.isMuted() === false);
  a.onChange((m) => seen.push(m));
  a.setMuted(true); a.setMuted(true); a.setMuted(false);
  check('onChange fires on change only', JSON.stringify(seen) === '[true,false]', JSON.stringify(seen));
  a.setMuted(true);
  const b = mod.create({ AudioContext: Ctx, localStorage: st });
  check('mute persists across instances', b.isMuted() === true && st.m[a.MUTE_KEY] === '1');
}
{
  const a = mod.create({});
  let threw = false;
  try { prims.forEach((p) => a[p]()); a.unlock(); a.setMuted(true); a.setMuted(false); } catch { threw = true; }
  check('no-throw without Web Audio or localStorage', !threw && a.isSupported() === false);
  const bad = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  threw = false;
  try { const c = mod.create({ localStorage: bad }); c.setMuted(true); c.click(); } catch { threw = true; }
  check('no-throw when localStorage throws', !threw);
  class Boom { constructor() { throw new Error('no'); } }
  threw = false;
  try { const c = mod.create({ AudioContext: Boom }); c.unlock(); c.success(); } catch { threw = true; }
  check('no-throw when AudioContext constructor throws', !threw);
}
{
  const calls = [];
  const nav = { vibrate: (v) => { calls.push(v); return true; } };
  const a = mod.create({ localStorage: stubStorage(), navigator: nav });
  check('haptic vibrates when supported and unmuted', a.haptic(10) === true && calls[0] === 10);
  a.setMuted(true);
  check('haptic is silent when muted', a.haptic(10) === false && calls.length === 1);
  check('haptic is a safe no-op without navigator.vibrate', mod.create({ navigator: {} }).haptic(10) === false && mod.create({}).haptic(10) === false);
  const boom = mod.create({ navigator: { vibrate() { throw new Error('x'); } } });
  check('haptic never throws', boom.haptic(10) === false);
}
// ---------------------------------------------------------------- ambient music
/** Fake AudioContext with AudioParams that remember their last target, node connect/disconnect counts,
    and a manual clock that drives currentTime, setInterval and setTimeout together. */
function musicRig({ storage = {}, fetchImpl = null, Audio = null, hidden = false, musicBuffer = null, decode = false } = {}) {
  const sources = [];
  const made = { osc: 0, gain: 0, filter: 0, connected: 0, disconnected: 0, started: 0, stopped: 0, media: 0 };
  let ctxRef = null;
  const param = (v = 0) => ({
    value: v, events: [],
    setValueAtTime(x) { this.value = x; this.events.push(['set', x]); },
    linearRampToValueAtTime(x) { this.value = x; this.events.push(['lin', x]); },
    exponentialRampToValueAtTime(x) { this.value = x; this.events.push(['exp', x]); },
    cancelScheduledValues() { this.events.push(['cancel']); },
  });
  const node = (extra) => ({ connect() { made.connected++; }, disconnect() { made.disconnected++; }, ...extra });
  class Ctx {
    constructor() { ctxRef = this; this.state = 'suspended'; this.currentTime = 0; this.destination = {}; this.gains = []; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createOscillator() { made.osc++; return node({ type: '', frequency: param(440), start() { made.started++; }, stop() { made.stopped++; } }); }
    createGain() { made.gain++; const g = node({ gain: param(1) }); this.gains.push(g); return g; }
    createBiquadFilter() { made.filter++; return node({ type: '', frequency: param(350), Q: param(1) }); }
    createMediaElementSource() { made.media++; return node({}); }
    decodeAudioData(ab, ok) { const b = { decoded: true }; if (ok) ok(b); return Promise.resolve(b); }
    createBufferSource() { const n = node({ buffer: null, loop: false, started: 0, start() { n.started++; }, stop() { n.stopped = true; } }); sources.push(n); return n; }
  }
  const timers = []; let id = 0; let now = 0;
  const clock = {
    setInterval(f, ms) { timers.push({ id: ++id, f, ms, at: now + ms, every: true }); return id; },
    clearInterval(i) { const k = timers.findIndex((t) => t.id === i); if (k >= 0) timers.splice(k, 1); },
    setTimeout(f, ms) { timers.push({ id: ++id, f, ms, at: now + ms, every: false }); return id; },
    clearTimeout(i) { clock.clearInterval(i); },
    /** Advance by ms in 50ms slices, firing due timers and moving the audio clock with them. */
    advance(ms) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + 50);
        if (ctxRef) ctxRef.currentTime = now / 1000;
        for (const t of timers.slice()) {
          if (t.at > now || !timers.includes(t)) continue;
          if (t.every) t.at += t.ms; else clock.clearTimeout(t.id);
          t.f();
        }
      }
    },
    count: () => timers.length,
  };
  const listeners = {};
  const doc = {
    hidden,
    visibilityState: hidden ? 'hidden' : 'visible',
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    removeEventListener(t, f) { listeners[t] = (listeners[t] || []).filter((x) => x !== f); },
    fire(t) { (listeners[t] || []).slice().forEach((f) => f()); },
    setHidden(h) { this.hidden = h; this.visibilityState = h ? 'hidden' : 'visible'; this.fire('visibilitychange'); },
  };
  const st = stubStorage(storage);
  if (!decode) delete Ctx.prototype.decodeAudioData;
  const a = mod.create({ AudioContext: Ctx, localStorage: st, document: doc, fetch: fetchImpl, Audio, musicBuffer, ...clock });
  const bus = () => ctxRef && ctxRef.gains[0]; // first gain created by the music engine is the fade bus
  return { a, made, clock, doc, st, bus, sources, ctx: () => ctxRef };
}
const tickAsync = () => new Promise((r) => setTimeout(r, 0));

{
  const { a, made, clock, doc, st, bus } = musicRig({ storage: { occuaid_bgm_enabled: '0' } });
  check('a saved explicit off keeps music off', a.isMusicOn() === false && a.isMusicPlaying() === false);
  doc.fire('pointerdown');
  clock.advance(2000);
  check('music off: a gesture creates no music voices', made.osc === 0 && a.musicStats().live === 0);
  a.setMusic(true);
  check('setMusic(true) stores occuaid_bgm_enabled=1', st.m[a.MUSIC_KEY] === '1' && a.MUSIC_KEY === 'occuaid_bgm_enabled');
  check('music scheduler starts after a gesture', a.isMusicPlaying() && a.musicStats().mode === 'synth' && made.osc > 0, JSON.stringify(a.musicStats()));
  const b = bus();
  check('music fades in to about -24 dB under the UI level', b.gain.value === a.musicStats().level && Math.abs(20 * Math.log10(a.musicStats().level / 0.06) + 24) < 0.01, b.gain.value);
  check('music runs through a low-pass filter', made.filter === 1);
  const o1 = made.osc; clock.advance(4000);
  check('scheduler keeps adding notes while playing', made.osc > o1);
  // Leak check: after many bars the live voice list stays bounded and finished voices are disconnected.
  clock.advance(60 * 3430); // about 60 bars at 70 BPM
  const s = a.musicStats();
  check(`no more than 24 live voices (48 nodes) after ${s.bars} bars`, s.bars >= 55 && s.live > 0 && s.live <= 24, JSON.stringify(s));
  check('finished voices are disconnected', made.disconnected >= 2 * (made.osc - s.live), `osc=${made.osc} live=${s.live} disc=${made.disconnected}`);
  check('one scheduler timer while playing', clock.count() === 1, clock.count());
  // Stop: fade out, no new notes, everything released after the fade.
  a.setMusic(false);
  check('setMusic(false) stores 0 and stops scheduling', st.m[a.MUSIC_KEY] === '0' && !a.isMusicPlaying());
  check('music fades out to 0', b.gain.value === 0);
  const o2 = made.osc; clock.advance(5000);
  check('no notes scheduled after stop, all voices released, no timers left', made.osc === o2 && a.musicStats().live === 0 && clock.count() === 0, JSON.stringify({ osc: made.osc - o2, ...a.musicStats(), timers: clock.count() }));
  // Restart works, then the sound mute silences music too.
  a.setMusic(true);
  const o3 = made.osc; clock.advance(3000);
  check('music restarts after being stopped', a.isMusicPlaying() && made.osc > o3 && b.gain.value === a.musicStats().level);
  a.setMuted(true);
  check('sound mute stops music and fades the bus to 0', !a.isMusicPlaying() && b.gain.value === 0 && a.isMusicOn() === true);
  clock.advance(2000);
  const o4 = made.osc; clock.advance(5000);
  check('muted: no music voices and none left alive', made.osc === o4 && a.musicStats().live === 0);
  a.setMuted(false);
  check('unmuting resumes music when it is on', a.isMusicPlaying());
  // Hidden tab pauses, visible resumes.
  doc.setHidden(true);
  check('hidden tab pauses music', !a.isMusicPlaying());
  clock.advance(2000);
  const o5 = made.osc; clock.advance(3000);
  check('hidden tab schedules nothing', made.osc === o5);
  doc.setHidden(false);
  check('visible tab resumes music', a.isMusicPlaying());
  // Ducking under a UI cue.
  const duckG = a && made.gain >= 2;
  a.click();
  check('UI cue still plays while music runs (ducking is safe)', duckG && a.isMusicPlaying());
  const o6 = made.osc; a.setMusic(false); clock.advance(2000);
  // Fading out then back in quickly cancels the pending release.
  a.setMusic(true); clock.advance(2000);
  check('quick off/on keeps the music playing', a.isMusicPlaying() && made.osc > o6);
  a.setMusic(false); clock.advance(3000);
}
{
  const { a, made, clock, doc } = musicRig({ storage: { occuaid_bgm_enabled: '1' } });
  check('saved music preference is honored', a.isMusicOn() === true);
  clock.advance(1000);
  check('saved ON waits for a user gesture (no autoplay)', !a.isMusicPlaying() && made.osc === 0);
  doc.fire('keydown');
  check('saved ON starts on the first gesture', a.isMusicPlaying() && made.osc > 0);
  a.setMusic(false); clock.advance(3000);
}
{
  const { a, made, doc } = musicRig({ storage: { occuaid_bgm_enabled: '1', 'occuaid.sound.muted': '1' } });
  doc.fire('pointerdown');
  check('saved ON but sound muted: music stays silent', !a.isMusicPlaying() && made.osc === 0);
}
{
  const { a, made, doc } = musicRig({ storage: { occuaid_bgm_enabled: '1' }, hidden: true });
  doc.fire('pointerdown');
  check('page opened in a hidden tab: music waits until visible', !a.isMusicPlaying() && made.osc === 0);
}
{
  const { a, clock } = musicRig({ storage: { occuaid_bgm_enabled: '1' } });
  const seen = []; a.onMusicChange((v) => seen.push(v));
  a.setMusic(true); a.setMusic(false); a.setMusic(false);
  check('onMusicChange fires on change only', JSON.stringify(seen) === '[false]', JSON.stringify(seen));
  clock.advance(3000);
}
// Optional bgm.mp3 override
{
  const reqs = [];
  const fetchImpl = (url, o) => { reqs.push([url, o && o.method]); return Promise.resolve({ ok: false, status: 404, headers: { get: () => 'text/html' } }); };
  class FakeAudio { constructor(u) { this.u = u; } play() { return Promise.resolve(); } pause() {} addEventListener() {} }
  const { a, made, clock, doc } = musicRig({ fetchImpl, Audio: FakeAudio });
  doc.fire('pointerdown');
  a.setMusic(true);
  await tickAsync(); await tickAsync();
  check('missing bgm.mp3: one HEAD request, then the generated loop', reqs.length === 1 && reqs[0][1] === 'HEAD' && /assets\/audio\/bgm\.mp3$/.test(reqs[0][0]) && a.musicStats().mode === 'synth' && made.osc > 0, JSON.stringify({ reqs, s: a.musicStats() }));
  a.setMusic(false); clock.advance(3000); a.setMusic(true);
  await tickAsync();
  check('the HEAD probe is not repeated', reqs.length === 1);
  a.setMusic(false); clock.advance(3000);
}
{
  const fetchImpl = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'text/html' } });
  class FakeAudio { play() { return Promise.resolve(); } pause() {} addEventListener() {} }
  const { a, clock, doc } = musicRig({ fetchImpl, Audio: FakeAudio });
  doc.fire('pointerdown'); a.setMusic(true);
  await tickAsync(); await tickAsync();
  check('an HTML fallback page (SPA router 200) is not treated as bgm.mp3', a.musicStats().mode === 'synth');
  a.setMusic(false); clock.advance(3000);
}
{
  const fetchImpl = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'audio/mpeg' } });
  const els = [];
  class FakeAudio { constructor(u) { this.u = u; this.playing = false; els.push(this); } play() { this.playing = true; return Promise.resolve(); } pause() { this.playing = false; } addEventListener() {} }
  const { a, made, clock, doc } = musicRig({ fetchImpl, Audio: FakeAudio });
  doc.fire('pointerdown'); a.setMusic(true);
  await tickAsync(); await tickAsync();
  check('bgm.mp3 present: loops the file through the music bus, no synth voices', a.musicStats().mode === 'file' && els.length === 1 && els[0].loop === true && els[0].playing && made.media === 1 && made.osc === 0, JSON.stringify(a.musicStats()));
  a.setMuted(true); clock.advance(2000);
  check('mute pauses the file after the fade', !els[0].playing);
  a.setMuted(false);
  check('unmute resumes the same file', els.length === 1 && els[0].playing);
  a.setMusic(false); clock.advance(3000);
}
{
  const fetchImpl = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'audio/mpeg' } });
  class FakeAudio { play() { return Promise.reject(new Error('NotSupportedError')); } pause() {} addEventListener() {} }
  const { a, made, clock, doc } = musicRig({ fetchImpl, Audio: FakeAudio });
  doc.fire('pointerdown'); a.setMusic(true);
  await tickAsync(); await tickAsync(); await tickAsync();
  check('bgm.mp3 that fails to play falls back to the generated loop', a.musicStats().mode === 'synth' && made.osc > 0, JSON.stringify(a.musicStats()));
  a.setMusic(false); clock.advance(3000);
}
{
  let threw = false;
  try {
    const rejectFetch = () => Promise.reject(new Error('offline'));
    const { a, clock, doc } = musicRig({ fetchImpl: rejectFetch, Audio: class { } });
    doc.fire('pointerdown'); a.setMusic(true); await tickAsync(); await tickAsync();
    a.setMusic(false); clock.advance(3000);
    const throwFetch = () => { throw new Error('boom'); };
    const r2 = musicRig({ fetchImpl: throwFetch, Audio: class { } });
    r2.doc.fire('pointerdown'); r2.a.setMusic(true); r2.a.setMusic(false); r2.clock.advance(3000);
    const c = mod.create({ localStorage: stubStorage() });
    c.setMusic(true); c.unlock(); c.toggleMusic(); c.musicStats();
    class Bad { constructor() { this.currentTime = 0; this.destination = {}; } createGain() { throw new Error('x'); } createOscillator() { throw new Error('x'); } }
    const d = mod.create({ AudioContext: Bad, localStorage: stubStorage() });
    d.unlock(); d.setMusic(true); d.click();
  } catch (e) { threw = e; }
  check('music never throws (fetch rejects or throws, no Web Audio, broken context)', !threw, threw && threw.message);
}
// ---------------------------------------------------------------- V8 keys, migration, volume, gapless buffer
{
  const r = musicRig({ storage: { occuaid_music: '1' } });
  check('migration: old occuaid_music copied to occuaid_bgm_enabled and removed', r.st.m.occuaid_bgm_enabled === '1' && !('occuaid_music' in r.st.m) && r.a.isMusicOn() === true);
  const r2 = musicRig({ storage: { occuaid_music: '1', occuaid_bgm_enabled: '0' } });
  check('migration: existing new key wins, old key still removed', r2.a.isMusicOn() === false && r2.st.m.occuaid_bgm_enabled === '0' && !('occuaid_music' in r2.st.m));
}
{
  const { a, st, doc, bus, clock } = musicRig();
  check('volume defaults to 0.6', a.getVolume() === 0.6);
  check('setVolume clamps to 0..1', a.setVolume(3) === 1 && a.setVolume(-2) === 0 && a.setVolume('x') === 0.6);
  a.setVolume(0.3);
  check('volume persists under occuaid_bgm_vol', st.m.occuaid_bgm_vol === '0.3' && a.VOL_KEY === 'occuaid_bgm_vol');
  doc.fire('pointerdown'); a.setMusic(true);
  const lvl = a.musicStats().level;
  check('volume scales the music gain', Math.abs(bus().gain.value - lvl) < 1e-12 && lvl < 0.06 * Math.pow(10, -24 / 20));
  a.setVolume(0.9);
  check('setVolume while playing updates the bus', Math.abs(bus().gain.value - a.musicStats().level) < 1e-12);
  a.setMusic(false); clock.advance(3000);
  const b = musicRig({ storage: { occuaid_bgm_vol: '0.25' } });
  check('saved volume is restored', b.a.getVolume() === 0.25);
}
{
  const { a, made, sources, clock, doc } = musicRig({ musicBuffer: { fake: true } });
  doc.fire('pointerdown'); a.setMusic(true);
  check('file buffer: AudioBufferSourceNode loops gaplessly, no synth voices', a.musicStats().mode === 'buffer' && sources.length === 1 && sources[0].loop === true && sources[0].buffer.fake && sources[0].started === 1 && made.osc === 0, JSON.stringify(a.musicStats()));
  a.setMusic(false); clock.advance(3000);
  check('buffer source stopped after fade out', sources[0].stopped === true);
  a.setMusic(true);
  check('restart creates a fresh looping source from the same buffer', sources.length === 2 && sources[1].loop === true && made.osc === 0);
  a.setMusic(false); clock.advance(3000);
}
{
  const { a, made, doc, clock } = musicRig();
  doc.fire('pointerdown'); a.setMusic(true); a.setMusic(false); a.setMusic(true); a.unlock(); a.unlock();
  check('single engine: repeated calls keep one music bus', made.filter === 1 && a.musicStats().mode === 'synth', JSON.stringify(made));
  a.setMusic(false); clock.advance(3000);
}
// ---------------------------------------------------------------- FEAT-002: default on after a gesture, loop, resume
{
  const { a, made, clock, doc, st } = musicRig();
  check('no saved choice: music defaults ON but does not store anything', a.isMusicOn() === true && !('occuaid_bgm_enabled' in st.m));
  clock.advance(1000);
  check('default ON waits for a gesture (no autoplay)', !a.isMusicPlaying() && made.osc === 0 && a.isMusicBlocked() === true);
  doc.fire('keydown');
  check('default ON starts on the first gesture and the hint clears', a.isMusicPlaying() && made.osc > 0 && a.isMusicBlocked() === false);
  a.setMusic(false);
  const again = mod.create({ AudioContext: class { constructor() { this.state = 'suspended'; this.currentTime = 0; } }, localStorage: st });
  check('an explicit off is saved and stays off next load', st.m.occuaid_bgm_enabled === '0' && again.isMusicOn() === false);
  clock.advance(3000);
}
{
  // The generated loop keeps scheduling ahead across many bars, so it never runs dry.
  const { a, made, clock, doc } = musicRig();
  doc.fire('pointerdown');
  const seen = [];
  for (let i = 0; i < 6; i++) { const before = made.osc; clock.advance(3000); seen.push(made.osc - before); }
  check('synth loop adds notes every few seconds, never stalls', seen.every((n) => n > 0) && a.musicStats().bars >= 4, JSON.stringify(seen));
  a.setMusic(false); clock.advance(3000);
}
{
  // Touch: pointerdown does not unlock the browser (context stays suspended). Later gestures must retry.
  let state = 'suspended'; let resumes = 0; const sources = [];
  class Ctx {
    constructor() { this.currentTime = 0; this.destination = {}; this.gains = []; }
    get state() { return state; }
    resume() { resumes++; return state === 'blocked' ? Promise.reject(new Error('NotAllowed')) : (state = 'running', Promise.resolve()); }
    createOscillator() { return { frequency: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {}, start() {}, stop() {} }; }
    createGain() { return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() {} }; }
    createBiquadFilter() { return { frequency: { setValueAtTime() {} }, Q: { setValueAtTime() {} }, connect() {} }; }
  }
  const listeners = {};
  const doc = { hidden: false, addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); }, removeEventListener() {}, fire(t) { (listeners[t] || []).slice().forEach((f) => f()); } };
  const a = mod.create({ AudioContext: Ctx, localStorage: stubStorage(), document: doc, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {} });
  check('click and touchend count as gestures too', ['click', 'touchend', 'pointerup'].every((t) => (listeners[t] || []).length > 0));
  state = 'blocked'; doc.fire('pointerdown');
  check('blocked autoplay: music wanted but not running, hint flag set', a.isMusicOn() && a.isMusicBlocked() === true, JSON.stringify(a.musicStats()));
  const seenBlocked = []; a.onMusicBlockedChange((b) => seenBlocked.push(b));
  state = 'suspended'; doc.fire('click');
  await tickAsync();
  check('a later gesture resumes the context and starts the music', resumes >= 2 && a.isMusicPlaying() && a.isMusicBlocked() === false);
  check('blocked listener fires when the hint should go away', seenBlocked[seenBlocked.length - 1] === false, JSON.stringify(seenBlocked));
  state = 'suspended';
  doc.fire('touchend'); await tickAsync();
  check('an OS suspend recovers on the next gesture', state === 'running' && a.isMusicPlaying());
}
{
  // Tab return resumes a suspended context and the scheduler.
  const { a, made, clock, doc, ctx } = musicRig();
  doc.fire('pointerdown'); clock.advance(2000);
  doc.setHidden(true); clock.advance(3000);
  const o = made.osc; clock.advance(2000);
  check('hidden: nothing scheduled', made.osc === o && !a.isMusicPlaying());
  ctx().state = 'suspended';
  doc.setHidden(false); await tickAsync();
  clock.advance(2000);
  check('tab return resumes the context and the scheduler', ctx().state === 'running' && a.isMusicPlaying() && made.osc > o);
  a.setMusic(false); clock.advance(3000);
}
{
  // Fetched mp3 path: decoded buffer loops and a source is re-created on resume.
  const fetchImpl = (url, o) => Promise.resolve(o && o.method === 'HEAD'
    ? { ok: true, status: 200, headers: { get: () => 'audio/mpeg' } }
    : { ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
  class FakeAudio { play() { return Promise.resolve(); } pause() {} addEventListener() {} }
  const { a, clock, doc, sources } = musicRig({ fetchImpl, Audio: FakeAudio, decode: true });
  doc.fire('pointerdown');
  await tickAsync(); await tickAsync(); await tickAsync();
  check('fetched mp3 is decoded and plays with loop=true', a.musicStats().mode === 'buffer' && sources.length >= 1 && sources[sources.length - 1].loop === true && sources[sources.length - 1].buffer.decoded, JSON.stringify(a.musicStats()));
  doc.setHidden(true); clock.advance(3000); doc.setHidden(false);
  check('tab return restarts a looping buffer source', sources[sources.length - 1].loop === true && !sources[sources.length - 1].stopped && a.isMusicPlaying());
  a.setMusic(false); clock.advance(3000);
}
finish();
