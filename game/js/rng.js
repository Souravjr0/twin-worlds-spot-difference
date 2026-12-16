/* Divergence — deterministic seeded RNG (mulberry32 + string seed hashing).
   Every scene, difference set and particle burst derives from a seed, so a
   level, a daily puzzle or a screenshot state replays identically anywhere. */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});

  function hashSeed(value) {
    var s = String(value);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    // Avalanche so nearby seeds (level 1, level 2) paint unrelated worlds.
    h ^= h >>> 15; h = Math.imul(h, 2246822519);
    h ^= h >>> 13; h = Math.imul(h, 3266489917);
    h ^= h >>> 16;
    return h >>> 0;
  }

  function makeRng(seed) {
    var state = hashSeed(seed) || 0x9e3779b9;
    function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return {
      next: next,
      range: function (min, max) { return min + next() * (max - min); },
      int: function (min, max) { return min + Math.floor(next() * (max - min + 1)); },
      pick: function (arr) { return arr[Math.floor(next() * arr.length)]; },
      chance: function (p) { return next() < p; },
      sign: function () { return next() < 0.5 ? -1 : 1; },
      shuffle: function (arr) {
        var a = arr.slice();
        for (var i = a.length - 1; i > 0; i--) {
          var j = Math.floor(next() * (i + 1));
          var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
        }
        return a;
      },
      fork: function (label) { return makeRng(String(seed) + '::' + label); }
    };
  }

  TW.rng = { make: makeRng, hash: hashSeed };
})();
