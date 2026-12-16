/* Divergence — easing curves and a tiny tween engine.
   GSAP-quality motion without a library: a real cubic-bezier solver plus
   back / elastic / bounce curves, driving marker pops, hint pulses, score
   floaters and the level-complete ceremony. */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});

  function cubicBezier(x1, y1, x2, y2) {
    function sampleX(t) {
      var u = 1 - t;
      return 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t;
    }
    function sampleY(t) {
      var u = 1 - t;
      return 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t;
    }
    function sampleDX(t) {
      var u = 1 - t;
      return 3 * u * u * x1 + 6 * u * t * (x2 - x1) + 3 * t * t * (1 - x2);
    }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      var t = x;
      for (var i = 0; i < 6; i++) {
        var err = sampleX(t) - x;
        if (Math.abs(err) < 1e-5) break;
        var d = sampleDX(t);
        if (Math.abs(d) < 1e-6) break;
        t -= err / d;
      }
      return sampleY(Math.max(0, Math.min(1, t)));
    };
  }

  var ease = {
    linear: function (t) { return t; },
    outCubic: function (t) { return 1 - Math.pow(1 - t, 3); },
    inOutCubic: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    outBack: function (t) {
      var c = 1.70158, u = t - 1;
      return 1 + (c + 1) * u * u * u + c * u * u;
    },
    outElastic: function (t) {
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1;
    },
    outBounce: function (t) {
      var n = 7.5625, d = 2.75;
      if (t < 1 / d) return n * t * t;
      if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
      if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
      return n * (t -= 2.625 / d) * t + 0.984375;
    },
    snap: cubicBezier(0.22, 1.2, 0.36, 1),
    glide: cubicBezier(0.65, 0, 0.35, 1)
  };

  var tweens = [];
  var reduced = false;

  function tween(opts) {
    var tw = {
      from: opts.from != null ? opts.from : 0,
      to: opts.to != null ? opts.to : 1,
      duration: reduced ? 1 : (opts.duration || 500),
      delay: opts.delay || 0,
      ease: opts.ease || ease.outCubic,
      onUpdate: opts.onUpdate || function () {},
      onComplete: opts.onComplete || null,
      start: performance.now()
    };
    tweens.push(tw);
    return tw;
  }

  function tick(now) {
    for (var i = tweens.length - 1; i >= 0; i--) {
      var tw = tweens[i];
      var elapsed = now - tw.start - tw.delay;
      if (elapsed < 0) continue;
      var t = Math.min(1, elapsed / tw.duration);
      tw.onUpdate(tw.from + (tw.to - tw.from) * tw.ease(t), t);
      if (t >= 1) {
        tweens.splice(i, 1);
        if (tw.onComplete) tw.onComplete();
      }
    }
    return tweens.length > 0;
  }

  TW.easing = {
    ease: ease,
    tween: tween,
    tick: tick,
    setReducedMotion: function (v) { reduced = !!v; },
    clear: function () { tweens.length = 0; }
  };
})();
