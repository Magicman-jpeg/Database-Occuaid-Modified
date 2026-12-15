/* OccuAudio: tiny zero-dependency Web Audio feedback synth.
 * Plain script: window.OccuAudio. Node/CommonJS: module.exports = OccuAudio,
 * with OccuAudio.create(env) for tests. Never throws; silent when unsupported. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.OccuAudio = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';
  var KEY = 'occuaid.sound.muted';
  var MASTER = 0.06; // low volume

  function create(env) {
    env = env || {};
    var Ctor = null, store = null, ctx = null, unlocked = false, muted = false, listeners = [];
    try { Ctor = env.AudioContext || env.webkitAudioContext || null; } catch (e) { Ctor = null; }
    try { store = env.localStorage || null; } catch (e) { store = null; }
    try { muted = !!store && store.getItem(KEY) === '1'; } catch (e) { muted = false; }

    function emit() {
      for (var i = 0; i < listeners.length; i++) { try { listeners[i](muted); } catch (e) { /* ignore */ } }
    }

    function getCtx() {
      if (!Ctor || !unlocked) return null;
      try {
        if (!ctx) ctx = new Ctor();
        if (ctx.state === 'suspended' && ctx.resume) { var p = ctx.resume(); if (p && p.catch) p.catch(function () {}); }
        return ctx;
      } catch (e) { return null; }
    }

    // notes: [{f: Hz, t: start offset s, d: duration s, type, g: relative gain}]
    function play(notes) {
      if (muted) return false;
      var c = getCtx();
      if (!c) return false;
      try {
        var now = c.currentTime || 0;
        for (var i = 0; i < notes.length; i++) {
          var n = notes[i], o = c.createOscillator(), g = c.createGain();
          var s = now + n.t, e = s + n.d, peak = MASTER * (n.g || 1);
          o.type = n.type || 'sine';
          o.frequency.setValueAtTime(n.f, s);
          if (n.to) o.frequency.linearRampToValueAtTime(n.to, e);
          g.gain.setValueAtTime(0.0001, s);
          g.gain.linearRampToValueAtTime(peak, s + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, e);
          o.connect(g); g.connect(c.destination);
          o.start(s); o.stop(e + 0.02);
        }
        return true;
      } catch (err) { return false; }
    }

    var api = {
      click: function () { return play([{ f: 620, to: 520, t: 0, d: 0.05, type: 'triangle', g: 0.8 }]); },
      pop: function () { return play([{ f: 380, to: 760, t: 0, d: 0.09, type: 'sine' }]); },
      toggle: function () { return play([{ f: 520, t: 0, d: 0.06 }, { f: 780, t: 0.06, d: 0.08 }]); },
      success: function () { return play([{ f: 523, t: 0, d: 0.1 }, { f: 659, t: 0.09, d: 0.1 }, { f: 784, t: 0.18, d: 0.16 }]); },
      warning: function () { return play([{ f: 440, t: 0, d: 0.12, type: 'triangle' }, { f: 440, t: 0.16, d: 0.12, type: 'triangle' }]); },
      // Quiet, dull tick for a press on a disabled control.
      denied: function () { return play([{ f: 170, to: 130, t: 0, d: 0.045, type: 'sine', g: 0.7 }]); },
      // Haptics share the mute switch. ms: a number or a vibrate pattern. False when muted or unsupported.
      haptic: function (ms) {
        if (muted) return false;
        try {
          var nav = env.navigator;
          if (!nav || typeof nav.vibrate !== 'function') return false;
          return nav.vibrate(ms) !== false;
        } catch (e) { return false; }
      },
      error: function () { return play([{ f: 300, to: 200, t: 0, d: 0.2, type: 'triangle', g: 1.2 }]); },
      unlock: function () {
        unlocked = true;
        return !!getCtx();
      },
      setMuted: function (v) {
        v = !!v;
        var changed = v !== muted;
        muted = v;
        try { if (store) store.setItem(KEY, v ? '1' : '0'); } catch (e) { /* ignore */ }
        if (changed) emit();
        return muted;
      },
      isMuted: function () { return muted; },
      toggleMuted: function () { return api.setMuted(!muted); },
      onChange: function (fn) {
        if (typeof fn !== 'function') return function () {};
        listeners.push(fn);
        return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
      },
      isSupported: function () { return !!Ctor; },
      MUTE_KEY: KEY
    };

    // Create/resume the AudioContext only after a real user gesture.
    try {
      var target = env.document || env.addEventListener ? (env.document || env) : null;
      if (target && target.addEventListener) {
        var once = function () {
          api.unlock();
          ['pointerdown', 'keydown'].forEach(function (t) { try { target.removeEventListener(t, once, true); } catch (e) { /* ignore */ } });
        };
        ['pointerdown', 'keydown'].forEach(function (t) { target.addEventListener(t, once, true); });
      }
    } catch (e) { /* ignore */ }

    return api;
  }

  var env = {};
  try { env.AudioContext = root && (root.AudioContext || root.webkitAudioContext); } catch (e) { /* ignore */ }
  try { env.localStorage = root && root.localStorage; } catch (e) { /* ignore */ }
  try { env.document = root && root.document; } catch (e) { /* ignore */ }
  try { env.navigator = root && root.navigator; } catch (e) { /* ignore */ }
  var inst = create(env);
  inst.create = create;
  return inst;
});
