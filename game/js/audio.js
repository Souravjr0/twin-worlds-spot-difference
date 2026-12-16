/* Divergence — fully synthesized sound design (WebAudio, zero audio files).
   Find chimes climb a pentatonic ladder with your combo; misclicks thud;
   each world hums its own ambient pad chord. Created lazily on the first
   user gesture, as browsers require. */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});

  var ctx = null;
  var master = null;
  var padNodes = null;
  var enabled = true;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = enabled ? 0.55 : 0;
    var comp = ctx.createDynamicsCompressor();
    master.connect(comp);
    comp.connect(ctx.destination);
    return true;
  }

  function tone(freq, opts) {
    if (!enabled || !ensure()) return;
    opts = opts || {};
    var t0 = ctx.currentTime + (opts.delay || 0);
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (opts.glideTo) osc.frequency.exponentialRampToValueAtTime(opts.glideTo, t0 + (opts.duration || 0.3));
    var peak = opts.volume || 0.22;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + (opts.attack || 0.012));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + (opts.duration || 0.35));
    osc.connect(gain); gain.connect(master);
    osc.start(t0); osc.stop(t0 + (opts.duration || 0.35) + 0.05);
  }

  function noiseBurst(opts) {
    if (!enabled || !ensure()) return;
    opts = opts || {};
    var dur = opts.duration || 0.18;
    var buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
    var ch = buffer.getChannelData(0);
    for (var i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / ch.length);
    var src = ctx.createBufferSource(); src.buffer = buffer;
    var filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'lowpass';
    filter.frequency.value = opts.filterFreq || 420;
    var gain = ctx.createGain();
    gain.gain.value = opts.volume || 0.3;
    src.connect(filter); filter.connect(gain); gain.connect(master);
    src.start(ctx.currentTime + (opts.delay || 0));
  }

  var PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0];

  TW.audio = {
    setEnabled: function (v) {
      enabled = !!v;
      if (master) master.gain.value = enabled ? 0.55 : 0;
      if (!enabled) TW.audio.stopPad();
    },
    isEnabled: function () { return enabled; },
    unlock: function () { if (enabled) ensure(); },

    click: function () { tone(880, { type: 'triangle', duration: 0.07, volume: 0.08 }); },
    hover: function () { tone(1320, { type: 'sine', duration: 0.05, volume: 0.03 }); },

    find: function (combo) {
      var step = Math.min(combo || 0, PENTA.length - 3);
      tone(PENTA[step], { type: 'sine', duration: 0.42, volume: 0.24 });
      tone(PENTA[step + 2], { type: 'sine', duration: 0.5, volume: 0.18, delay: 0.07 });
      tone(PENTA[step] * 2, { type: 'triangle', duration: 0.3, volume: 0.07, delay: 0.02 });
      noiseBurst({ duration: 0.12, filterType: 'highpass', filterFreq: 5200, volume: 0.05 });
    },
    misclick: function () {
      tone(130, { type: 'sine', duration: 0.28, volume: 0.34, glideTo: 62 });
      noiseBurst({ duration: 0.16, filterFreq: 300, volume: 0.22 });
    },
    hint: function () {
      [1046.5, 1318.51, 1567.98].forEach(function (f, i) {
        tone(f, { type: 'sine', duration: 0.55, volume: 0.1, delay: i * 0.09 });
      });
    },
    tick: function () { tone(1567.98, { type: 'square', duration: 0.05, volume: 0.05 }); },
    win: function () {
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach(function (f, i) {
        tone(f, { type: 'triangle', duration: 0.85, volume: 0.2, delay: i * 0.11 });
        tone(f / 2, { type: 'sine', duration: 0.9, volume: 0.1, delay: i * 0.11 });
      });
      noiseBurst({ duration: 0.7, filterType: 'highpass', filterFreq: 7000, volume: 0.045, delay: 0.2 });
    },
    lose: function () {
      [392, 349.23, 311.13, 261.63].forEach(function (f, i) {
        tone(f, { type: 'triangle', duration: 0.6, volume: 0.16, delay: i * 0.16 });
      });
    },
    star: function (i) { tone(PENTA[5 + i], { type: 'sine', duration: 0.7, volume: 0.2 }); },

    /* Ambient pad: two detuned oscillators per chord tone through a slow
       breathing lowpass. Chord roots differ per world. */
    startPad: function (rootFreq) {
      if (!enabled || !ensure()) return;
      TW.audio.stopPad();
      var filter = ctx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 640; filter.Q.value = 0.6;
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.055, ctx.currentTime + 2.4);
      filter.connect(gain); gain.connect(master);
      var ratios = [1, 1.5, 2, 2.52];
      var oscs = ratios.map(function (r) {
        var o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = rootFreq * r;
        o.detune.value = (Math.random() - 0.5) * 9;
        o.connect(filter); o.start();
        return o;
      });
      var lfo = ctx.createOscillator();
      var lfoGain = ctx.createGain();
      lfo.frequency.value = 0.07; lfoGain.gain.value = 260;
      lfo.connect(lfoGain); lfoGain.connect(filter.frequency); lfo.start();
      padNodes = { oscs: oscs, lfo: lfo, gain: gain };
    },
    stopPad: function () {
      if (!padNodes || !ctx) return;
      var nodes = padNodes; padNodes = null;
      try {
        nodes.gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.7);
        setTimeout(function () {
          nodes.oscs.forEach(function (o) { try { o.stop(); } catch (e) {} });
          try { nodes.lfo.stop(); } catch (e) {}
        }, 800);
      } catch (e) { /* already gone */ }
    }
  };
})();
