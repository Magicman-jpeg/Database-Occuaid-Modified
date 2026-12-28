// Pure helper and stub-DOM tests for docs/fx.js. Run: node tests/fx.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fx = require('../docs/fx.js');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };

// particles
const seq = (() => { let i = 0; return () => ((i++ * 0.37) % 1); })();
eq(fx.makeParticles(100, seq, ['a', 'b']).length, 35, 'clamped to 35');
eq(fx.makeParticles(12, seq).length, 12);
eq(fx.makeParticles(-5, seq).length, 0);
eq(fx.makeParticles('x', seq).length, 0);
ok(fx.makeParticles(10, seq, ['#1', '#2']).every((p, i) => p.color === ['#1', '#2'][i % 2]), 'palette cycles');
const p0 = fx.makeParticles(1, () => 0.5)[0];
const a0 = fx.particleAt(p0, 100, 100, 0);
eq(a0.x, 100); eq(a0.y, 100); eq(a0.alpha, 1);
eq(fx.particleAt(p0, 0, 0, fx.BURST_MS).alpha, 0, 'fully faded at end');
ok(fx.particleAt(p0, 0, 0, 5000).alpha === 0, 'clamped after end');

// ticker
eq(fx.tickValue(2, 9, 0), 2);
eq(fx.tickValue(2, 9, fx.TICK_MS), 9);
eq(fx.tickValue(2, 9, fx.TICK_MS + 1000), 9);
ok(fx.tickValue(0, 100, 200) > 0 && fx.tickValue(0, 100, 200) < 100, 'mid value');
ok(fx.tickValue(0, 100, 100) <= fx.tickValue(0, 100, 300), 'monotonic up');
ok(fx.tickValue(9, 2, 100) <= 9 && fx.tickValue(9, 2, 100) >= 2, 'counts down');
eq(fx.tickValue(1, 'oops', 100), 'oops');

// stagger
const d = fx.staggerDelays(20);
eq(d.length, 20);
ok(Math.max(...d) <= fx.STAGGER_BUDGET_MS, 'budget');
eq(d[0], 0);
ok(d.every((v, i) => i === 0 || v >= d[i - 1]), 'non decreasing');
eq(fx.staggerDelays(0).length, 0);
eq(fx.staggerDelays(1)[0], 0);
eq(fx.MAX_STAGGER_ROWS, 12);

// copy
eq(fx.lineFor('admit'), 'Admitted');
eq(fx.lineFor('ready'), 'Room ready');
eq(fx.lineFor('nope'), null);
eq(fx.characterFor('admit', 'admitting_staff'), 'doe');
eq(fx.characterFor('placed', 'supervisor_nurse'), 'mii');
eq(fx.characterFor('ready', 'hospital_admin'), 'pip');
eq(fx.characterFor('ready', null), 'pip');
eq(fx.FAULT_LINE, "Something broke\u2014no worries, we're fixing it.");

// stub DOM
function rig({ reduced = false } = {}) {
  const added = [];
  let clock = 0;
  const rafs = [];
  const mkEl = (tag) => {
    const el = {
      tag, style: {}, attrs: {}, children: [], parentNode: null, classList: { add() {}, remove() {} },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
      appendChild(c) { c.parentNode = this; this.children.push(c); added.push(c); return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; added.splice(added.indexOf(c), 1); },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      querySelector() { return null; }, addEventListener() {},
      getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); },
    };
    return el;
  };
  const body = mkEl('body');
  const doc = { body, documentElement: mkEl('html'), createElement: mkEl, querySelector: () => null, addEventListener() {} };
  const win = {
    innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
    matchMedia: () => ({ matches: reduced }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  const inst = fx.create({ window: win, document: doc, raf: (f) => { rafs.push(f); return rafs.length; }, caf() {}, now: () => clock, noWire: true });
  return { inst, body, rafs, tick: (ms) => { clock = ms; const f = rafs.splice(0); f.forEach((x) => x()); }, added };
}

{
  const r = rig();
  const c = r.inst.burst(10, 10);
  ok(c && c.attrs['data-fx'] === 'burst', 'burst canvas has data-fx');
  eq(c.style.cssText.includes('pointer-events:none'), true);
  eq(c.__particles <= 35, true);
  const c2 = r.inst.burst(20, 20);
  eq(r.body.children.filter((x) => x.tag === 'canvas').length, 1, 'only one canvas');
  ok(c.parentNode === null && c2.parentNode === r.body, 'old canvas replaced');
  r.tick(1600);
  eq(r.body.children.filter((x) => x.tag === 'canvas').length, 0, 'canvas auto destroyed after ~1.5s');
}
{
  const r = rig({ reduced: true });
  eq(r.inst.burst(1, 1), null, 'no canvas under reduced motion');
  eq(r.body.children.length, 0);
  r.inst.complete('admit', { role: 'admitting_staff' });
  eq(r.body.children.filter((x) => x.tag === 'canvas').length, 0);
  ok(r.inst.shake({ classList: { add() {} } }) === false, 'no shake under reduced motion');
}
{
  // ticker updates only the numeric text node and ends on the exact value
  const r = rig();
  const node = { nodeType: 3, nodeValue: '3 ', nextSibling: null };
  const el = { firstChild: node };
  r.inst.ticker(el, 3, 8);
  eq(node.nodeValue, '3 ', 'starts at from');
  r.tick(200);
  const mid = parseInt(node.nodeValue, 10);
  ok(mid >= 3 && mid <= 8 && node.nodeValue.endsWith(' '), 'mid value keeps unit gap');
  r.tick(450);
  eq(node.nodeValue, '8 ', 'ends on exact value with trailing gap');
  const rr = rig({ reduced: true });
  const n2 = { nodeType: 3, nodeValue: '1', nextSibling: null };
  rr.inst.ticker({ firstChild: n2 }, 1, 42);
  eq(n2.nodeValue, '42', 'reduced motion sets instantly');
}

// +1 tick, saved line, css
eq(fx.plusLabel(1), '+1'); eq(fx.plusLabel(5), '+5'); eq(fx.plusLabel('x'), '+1'); eq(fx.plusLabel(-3), '+1'); eq(fx.plusLabel(5000), '+999');
eq(fx.lineFor('saved'), null);
eq(fx.lineFor('admit'), 'Admitted');
{
  const r = rig();
  const t = r.inst.plusOne({ getBoundingClientRect: () => ({ left: 10, top: 20, width: 20, height: 20 }) }, 1);
  ok(t && t.attrs['data-fx'] === 'plus' && t.textContent === '+1' && t.className === 'fx-plus', 'plus tick created');
  ok(t.style.cssText.includes('left:20px') && t.style.cssText.includes('top:30px'), 'plus tick positioned at the element centre');
  eq(t.attrs['aria-hidden'], 'true');
  const rr = rig({ reduced: true });
  eq(rr.inst.plusOne({}, 1), null, 'no tick under reduced motion');
  eq(rr.body.children.length, 0);
}
{
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../docs/fx.css', import.meta.url), 'utf8');
  ok(/\.button--primary:not\(:disabled\):active\s*\{[^}]*scale\(\.95\)/.test(css), 'springy press on primary buttons');
  ok(/cubic-bezier\(\.34,\s*1\.56/.test(css), 'overshoot easing on release');
  ok(/\.data-table \.button--primary[^{]*\{\s*transform:\s*none/.test(css), 'no press motion inside tables');
  ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.fx-plus\s*\{\s*display:\s*none/.test(css), 'plus tick off under reduced motion');
  ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.button--primary:not\(:disabled\)[^{]*\{[^}]*transform:\s*none/.test(css), 'press off under reduced motion');
  ok(/@keyframes fx-toast-in[\s\S]*scale\(1\.05\)/.test(css), 'playful toast overshoot');
  ok(!/backdrop-filter/.test(css), 'no glass in fx.css');
}

console.log(`fx.test.mjs: ${n} checks passed`);
