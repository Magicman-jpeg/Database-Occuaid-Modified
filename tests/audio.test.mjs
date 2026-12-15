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
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, m };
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
finish();
