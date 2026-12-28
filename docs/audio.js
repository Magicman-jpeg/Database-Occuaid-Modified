/* OccuAudio: tiny zero-dependency Web Audio feedback synth, plus an optional ambient music loop.
 * Plain script: window.OccuAudio. Node/CommonJS: module.exports = OccuAudio,
 * with OccuAudio.create(env) for tests. Never throws; silent when unsupported.
 * Music: on by default but only starts at the first user gesture (browsers block audio before that). A saved
 * explicit choice always wins: localStorage occuaid_bgm_enabled = '0' stays off, '1' on; occuaid_bgm_vol 0..1 sets
 * the level; the old occuaid_music key is migrated once. Gestures keep retrying the resume until the context runs
 * (touch pointerdown does not count as activation in Chrome or Safari), the tab returning to visible resumes it,
 * and isMusicBlocked() tells the UI to show a "tap anywhere" hint. Follows the sound mute, pauses while hidden. If assets/audio/bgm.mp3 exists it is decoded to an
 * AudioBuffer and looped gaplessly (AudioBufferSourceNode.loop), else played through an <audio> element, else the
 * generated loop plays. The engine is a singleton, so route changes never restart it. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.OccuAudio = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';
  var KEY = 'occuaid.sound.muted';
  var MASTER = 0.06; // low volume
  var MUSIC_KEY = 'occuaid_bgm_enabled';
  var LEGACY_MUSIC_KEY = 'occuaid_music'; // pre-V8 key, migrated once
  var VOL_KEY = 'occuaid_bgm_vol';
  var DEFAULT_VOL = 0.6;
  var MUSIC_LEVEL = MASTER * Math.pow(10, -24 / 20); // music bus: about -24 dB under the UI sounds
  var MUSIC_URL = 'assets/audio/bgm.mp3';
  var FADE = 1.5; // seconds, music fade in and out
  var BPM = 70;
  var STEP = 60 / BPM / 2; // eighth notes
  var STEPS_PER_BAR = 8;
  var BAR = STEP * STEPS_PER_BAR;
  var LOOKAHEAD = 0.6; // seconds of notes scheduled ahead of currentTime
  var TICK_MS = 100;
  // Imaj7 - vi7 - IVmaj7 - V in C, one chord per bar. MIDI note numbers.
  var PROG = [
    { pad: [60, 64, 67, 71], bass: 48 }, // Cmaj7
    { pad: [57, 60, 64, 67], bass: 45 }, // Am7
    { pad: [53, 57, 60, 64], bass: 41 }, // Fmaj7
    { pad: [55, 59, 62, 67], bass: 43 }  // G
  ];
  var ARP = { 0: 0, 2: 1, 3: 2, 5: 3, 6: 1 }; // eighth-note step -> chord tone, played an octave up
  function midiHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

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
        if (ctx.state !== 'running' && ctx.resume) {
          var p = ctx.resume();
          if (p && p.then) p.then(function () { try { syncMusic(); notifyBlocked(); } catch (e) { /* ignore */ } }, function () { /* still blocked */ });
        }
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
        duck();
        return true;
      } catch (err) { return false; }
    }

    // ---------------------------------------------------------------- ambient music
    var musicOn = false, musicListeners = [], hidden = false, playing = false, mode = null;
    var timer = null, killTimer = null, bus = null, duckGain = null, lowpass = null;
    var live = [], nextTime = 0, step = 0, bar = 0, probe = null, probing = null, fileEl = null;
    var volume = DEFAULT_VOL, srcNode = null, audioBuf = env.musicBuffer || null, bufLoading = false;
    try {
      if (store) {
        var legacy = store.getItem(LEGACY_MUSIC_KEY);
        if (legacy !== null && legacy !== undefined) {
          if (store.getItem(MUSIC_KEY) === null || store.getItem(MUSIC_KEY) === undefined) store.setItem(MUSIC_KEY, legacy === '1' ? '1' : '0');
          if (store.removeItem) store.removeItem(LEGACY_MUSIC_KEY);
        }
      }
    } catch (e) { /* ignore */ }
    // No saved choice means default ON (it still waits for a gesture). A saved '0' is an explicit opt-out and stays off.
    try { musicOn = !store || store.getItem(MUSIC_KEY) !== '0'; } catch (e) { musicOn = true; }
    try {
      var sv = store ? store.getItem(VOL_KEY) : null;
      if (sv !== null && sv !== undefined && sv !== '' && isFinite(Number(sv))) volume = Math.min(1, Math.max(0, Number(sv)));
    } catch (e) { volume = DEFAULT_VOL; }
    function level() { return MUSIC_LEVEL * (volume / DEFAULT_VOL); }
    var setI = env.setInterval || null, clearI = env.clearInterval || null;
    var setT = env.setTimeout || null, clearT = env.clearTimeout || null;
    var doc = env.document || null;
    try { hidden = !!doc && (doc.hidden === true || doc.visibilityState === 'hidden'); } catch (e) { hidden = false; }

    var blockedListeners = [], lastBlocked = null;
    function isBlocked() {
      return !!(Ctor && musicOn && !muted && !hidden && (!unlocked || !ctx || ctx.state !== 'running'));
    }
    function notifyBlocked() {
      var b = isBlocked();
      if (b === lastBlocked) return;
      lastBlocked = b;
      for (var i = 0; i < blockedListeners.length; i++) { try { blockedListeners[i](b); } catch (e) { /* ignore */ } }
    }
    function emitMusic() {
      for (var i = 0; i < musicListeners.length; i++) { try { musicListeners[i](musicOn); } catch (e) { /* ignore */ } }
    }
    function ramp(param, to, secs) {
      if (!param || !ctx) return;
      var now = ctx.currentTime || 0;
      if (param.cancelScheduledValues) param.cancelScheduledValues(now);
      param.setValueAtTime(typeof param.value === 'number' ? param.value : 0, now);
      param.linearRampToValueAtTime(to, now + secs);
    }
    // Brief dip in the music under a UI cue. Cheap: one gain node, two ramps.
    function duck() {
      if (!playing || !duckGain || !ctx) return;
      try {
        var g = duckGain.gain, now = ctx.currentTime || 0;
        if (g.cancelScheduledValues) g.cancelScheduledValues(now);
        g.setValueAtTime(typeof g.value === 'number' ? g.value : 1, now);
        g.linearRampToValueAtTime(0.55, now + 0.03);
        g.linearRampToValueAtTime(1, now + 0.6);
      } catch (e) { /* ignore */ }
    }
    function ensureBus(c) {
      if (bus) return;
      // voices -> lowpass -> bus (fade) -> duck -> speakers
      bus = c.createGain();
      bus.gain.setValueAtTime(0, c.currentTime || 0);
      duckGain = c.createGain();
      duckGain.gain.setValueAtTime(1, c.currentTime || 0);
      bus.connect(duckGain);
      duckGain.connect(c.destination);
      if (c.createBiquadFilter) {
        lowpass = c.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.setValueAtTime(1500, c.currentTime || 0);
        if (lowpass.Q) lowpass.Q.setValueAtTime(0.4, c.currentTime || 0);
        lowpass.connect(bus);
      }
    }
    function release(v) {
      var i = live.indexOf(v);
      if (i < 0) return;
      live.splice(i, 1);
      try { v.o.onended = null; v.o.disconnect && v.o.disconnect(); } catch (e) { /* ignore */ }
      try { v.g.disconnect && v.g.disconnect(); } catch (e) { /* ignore */ }
    }
    function prune(now) {
      for (var i = live.length - 1; i >= 0; i--) if (live[i].end <= now) release(live[i]);
    }
    // One soft voice: slow attack, exponential tail, so nothing clicks.
    function voice(c, midi, t, dur, type, peak, attack) {
      var o = c.createOscillator(), g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(midiHz(midi), t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(lowpass || bus);
      var v = { o: o, g: g, end: t + dur + 0.05 };
      o.onended = function () { release(v); };
      o.start(t);
      o.stop(v.end);
      live.push(v);
    }
    function scheduleStep(c, t) {
      var ch = PROG[bar % PROG.length];
      if (step === 0) {
        for (var i = 0; i < ch.pad.length; i++) voice(c, ch.pad[i], t, BAR + 1.2, i % 2 ? 'sine' : 'triangle', 0.14, 1.2);
        voice(c, ch.bass, t, BAR, 'sine', 0.22, 0.4);
      }
      if (Object.prototype.hasOwnProperty.call(ARP, step)) voice(c, ch.pad[ARP[step]] + 12, t, 1.4, 'triangle', 0.09, 0.03);
    }
    function tick() {
      try {
        if (!playing || mode !== 'synth' || !ctx) return;
        var now = ctx.currentTime || 0;
        prune(now);
        if (nextTime < now) nextTime = now + 0.05; // timers were throttled: skip ahead instead of bursting
        while (nextTime < now + LOOKAHEAD) {
          scheduleStep(ctx, nextTime);
          nextTime += STEP;
          step = (step + 1) % STEPS_PER_BAR;
          if (step === 0) bar++;
        }
      } catch (e) { hardStop(); }
    }
    function startSynth() {
      mode = 'synth';
      nextTime = (ctx.currentTime || 0) + 0.1;
      step = 0;
      if (timer === null && setI) timer = setI(tick, TICK_MS);
      tick();
    }
    function fileFailed() {
      probe = false;
      if (fileEl) { try { fileEl.pause(); } catch (e) { /* ignore */ } }
      if (playing && mode === 'file') startSynth();
    }
    function startFile() {
      mode = 'file';
      try {
        if (!fileEl) {
          fileEl = new env.Audio(env.musicUrl || MUSIC_URL);
          fileEl.loop = true;
          fileEl.preload = 'auto';
          if (fileEl.addEventListener) fileEl.addEventListener('error', fileFailed);
          ctx.createMediaElementSource(fileEl).connect(bus);
        }
        var p = fileEl.play();
        if (p && p.catch) p.catch(fileFailed);
      } catch (e) { fileFailed(); }
    }
    function dropSource() {
      if (!srcNode) return;
      try { srcNode.onended = null; srcNode.stop(); } catch (e) { /* already stopped */ }
      try { srcNode.disconnect && srcNode.disconnect(); } catch (e) { /* ignore */ }
      srcNode = null;
    }
    function playBuffer() {
      if (!playing || !audioBuf || !ctx) return;
      dropSource();
      var s = ctx.createBufferSource();
      s.buffer = audioBuf;
      s.loop = true; // gapless: the engine loops the decoded samples, no <audio> restart gap
      s.connect(bus);
      s.start(0);
      srcNode = s;
    }
    function bufferFailed() {
      audioBuf = null; bufLoading = false;
      if (mode !== 'buffer') return;
      mode = null;
      if (!playing) return;
      if (env.Audio && ctx && ctx.createMediaElementSource) startFile(); else startSynth();
    }
    function startBuffer() {
      mode = 'buffer';
      if (audioBuf) { playBuffer(); return; }
      if (bufLoading) return;
      bufLoading = true;
      try {
        Promise.resolve(env.fetch(env.musicUrl || MUSIC_URL))
          .then(function (r) { if (!r || !r.ok) throw new Error('bgm fetch'); return r.arrayBuffer(); })
          .then(function (ab) {
            return new Promise(function (res, rej) {
              var p = ctx.decodeAudioData(ab, res, rej);
              if (p && p.then) p.then(res, rej);
            });
          })
          .then(function (buf) { audioBuf = buf; bufLoading = false; if (mode === 'buffer') playBuffer(); })
          .catch(function () { bufferFailed(); });
      } catch (e) { bufferFailed(); }
    }
    function beginSource() {
      if (!playing || mode) return;
      if (probe === true && (audioBuf || (env.fetch && ctx.decodeAudioData && ctx.createBufferSource))) startBuffer();
      else if (probe === true && env.Audio && ctx.createMediaElementSource) startFile();
      else startSynth();
    }
    // One HEAD request per page load, and only once music is wanted. A missing file is one 404, then the synth plays.
    function runProbe() {
      if (probing) return probing;
      if (audioBuf) { probe = true; return null; }
      if (!env.fetch || !env.Audio) { probe = false; return null; }
      try {
        probing = Promise.resolve(env.fetch(env.musicUrl || MUSIC_URL, { method: 'HEAD', cache: 'no-store' }))
          .then(function (r) {
            var type = '';
            try { type = (r.headers && r.headers.get && r.headers.get('content-type')) || ''; } catch (e) { type = ''; }
            probe = !!(r && r.ok) && !/text\/html/i.test(type);
          }, function () { probe = false; })
          .then(function () { try { beginSource(); } catch (e) { hardStop(); } });
      } catch (e) { probe = false; probing = null; }
      return probing;
    }
    function startMusic() {
      var c = getCtx();
      if (!c) return;
      try {
        ensureBus(c);
        if (killTimer !== null && clearT) { clearT(killTimer); killTimer = null; }
        playing = true;
        ramp(bus.gain, level(), FADE);
        if (mode === 'buffer') { if (!srcNode) startBuffer(); return; }
        if (mode === 'file' && fileEl) { var p = fileEl.play(); if (p && p.catch) p.catch(fileFailed); return; }
        if (mode === 'synth') { nextTime = (c.currentTime || 0) + 0.1; if (timer === null && setI) timer = setI(tick, TICK_MS); tick(); return; }
        if (probe === null) runProbe();
        if (probe !== null) beginSource();
      } catch (e) { hardStop(); }
    }
    function silenceAll() {
      while (live.length) {
        var v = live[0];
        try { v.o.stop(); } catch (e) { /* already stopped */ }
        release(v);
      }
      dropSource();
      if (fileEl) { try { fileEl.pause(); } catch (e) { /* ignore */ } }
    }
    function stopMusic() {
      playing = false;
      if (timer !== null && clearI) { clearI(timer); timer = null; }
      try { if (bus) ramp(bus.gain, 0, FADE); } catch (e) { /* ignore */ }
      if (killTimer !== null && clearT) clearT(killTimer);
      killTimer = setT ? setT(function () { killTimer = null; if (!playing) { silenceAll(); if (mode === 'synth') mode = null; } }, FADE * 1000 + 100) : null;
      if (!setT) silenceAll();
    }
    function hardStop() {
      playing = false;
      if (timer !== null && clearI) { try { clearI(timer); } catch (e) { /* ignore */ } timer = null; }
      try { silenceAll(); } catch (e) { /* ignore */ }
      mode = null; bufLoading = false;
    }
    function syncMusic() {
      try {
        var want = musicOn && !muted && !hidden && unlocked && !!Ctor;
        if (want && !playing) startMusic();
        else if (!want && playing) stopMusic();
        else if (want && playing && ctx && ctx.state !== 'running') getCtx(); // iOS 'interrupted' or a late resume
      } catch (e) { hardStop(); }
      notifyBlocked();
    }
    try {
      if (doc && doc.addEventListener) {
        doc.addEventListener('visibilitychange', function () {
          try { hidden = doc.hidden === true || doc.visibilityState === 'hidden'; } catch (e) { hidden = false; }
          syncMusic();
        });
      }
    } catch (e) { /* ignore */ }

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
        var ok = !!getCtx();
        syncMusic();
        return ok;
      },
      setMuted: function (v) {
        v = !!v;
        var changed = v !== muted;
        muted = v;
        try { if (store) store.setItem(KEY, v ? '1' : '0'); } catch (e) { /* ignore */ }
        if (changed) emit();
        syncMusic();
        return muted;
      },
      // Music preference. True means the user wants music; it still waits for a gesture, sound on and a visible tab.
      setMusic: function (v) {
        v = !!v;
        var changed = v !== musicOn;
        musicOn = v;
        try { if (store) store.setItem(MUSIC_KEY, v ? '1' : '0'); } catch (e) { /* ignore */ }
        syncMusic();
        if (changed) emitMusic();
        return musicOn;
      },
      isMusicOn: function () { return musicOn; },
      getVolume: function () { return volume; },
      setVolume: function (v) {
        v = Number(v);
        if (!isFinite(v)) v = DEFAULT_VOL;
        volume = Math.min(1, Math.max(0, v));
        try { if (store) store.setItem(VOL_KEY, String(volume)); } catch (e) { /* ignore */ }
        try { if (playing && bus) ramp(bus.gain, level(), 0.1); } catch (e) { /* ignore */ }
        return volume;
      },
      toggleMusic: function () { return api.setMusic(!musicOn); },
      isMusicPlaying: function () { return playing; },
      // True while music is wanted but the browser has not allowed audio yet: show a "tap anywhere" hint.
      isMusicBlocked: isBlocked,
      onMusicBlockedChange: function (fn) {
        if (typeof fn !== 'function') return function () {};
        blockedListeners.push(fn);
        return function () { var i = blockedListeners.indexOf(fn); if (i >= 0) blockedListeners.splice(i, 1); };
      },
      onMusicChange: function (fn) {
        if (typeof fn !== 'function') return function () {};
        musicListeners.push(fn);
        return function () { var i = musicListeners.indexOf(fn); if (i >= 0) musicListeners.splice(i, 1); };
      },
      // Diagnostics for tests: live = scheduled voices not yet released (each is one oscillator and one gain).
      musicStats: function () { return { playing: playing, mode: mode, live: live.length, bars: bar, level: level(), volume: volume, fileProbe: probe }; },
      MUSIC_KEY: MUSIC_KEY,
      VOL_KEY: VOL_KEY,
      LEGACY_MUSIC_KEY: LEGACY_MUSIC_KEY,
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
        // Chrome and Safari only count some events as activation (touchend, click, pointerup for touch, keydown), so
        // listen to all of them instead of giving up after the first pointerdown.
        var GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
        // The listeners stay for the page life so a later suspend (iOS call or lock) recovers on the next touch.
        var once = function () { api.unlock(); };
        GESTURES.forEach(function (t) { target.addEventListener(t, once, true); });
      }
    } catch (e) { /* ignore */ }

    return api;
  }

  var env = {};
  try { env.AudioContext = root && (root.AudioContext || root.webkitAudioContext); } catch (e) { /* ignore */ }
  try { env.localStorage = root && root.localStorage; } catch (e) { /* ignore */ }
  try { env.document = root && root.document; } catch (e) { /* ignore */ }
  try { env.navigator = root && root.navigator; } catch (e) { /* ignore */ }
  try {
    if (root && root.document) {
      // Browser only: timers, fetch and <audio> for the music loop. Node loads stay inert.
      env.setInterval = root.setInterval.bind(root); env.clearInterval = root.clearInterval.bind(root);
      env.setTimeout = root.setTimeout.bind(root); env.clearTimeout = root.clearTimeout.bind(root);
      env.fetch = root.fetch ? root.fetch.bind(root) : null;
      env.Audio = root.Audio || null;
    }
  } catch (e) { /* ignore */ }
  var inst = create(env);
  inst.create = create;
  return inst;
});
