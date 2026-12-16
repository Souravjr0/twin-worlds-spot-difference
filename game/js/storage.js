/* Divergence — persistent progress, settings and achievements (localStorage).
   Guarded everywhere: on file:// or in private mode storage may throw, and
   the game must simply play without memory rather than crash. */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});
  var KEY = 'divergence.twin-worlds.v1';

  var ACHIEVEMENTS = [
    { id: 'first-find', icon: '◎', name: 'First Divergence', desc: 'Ring your first changed spot' },
    { id: 'perfect', icon: '✦', name: 'Flawless Eye', desc: 'Clear a level with no wrong clicks' },
    { id: 'combo-5', icon: '♨', name: 'On Fire', desc: 'Reach a five-find combo streak' },
    { id: 'speedster', icon: '⚡', name: 'Blink', desc: 'Clear a level with half the time to spare' },
    { id: 'no-hints', icon: '◉', name: 'Unaided', desc: 'Clear a level without a hint' },
    { id: 'campaign-6', icon: '♛', name: 'Half the Worlds', desc: 'Clear six campaign levels' },
    { id: 'campaign-12', icon: '♜', name: 'Reconciler', desc: 'Clear all twelve campaign levels' },
    { id: 'duel-win', icon: '⚔', name: 'Duel Victor', desc: 'Win a two-player duel' },
    { id: 'daily', icon: '☀', name: 'Daily Devotee', desc: 'Clear the daily seed' },
    { id: 'blitz-3', icon: '➤', name: 'Blitz Runner', desc: 'Chain three worlds in one blitz' }
  ];

  function defaults() {
    return {
      stars: {},          // levelIndex -> 0..3
      bestScores: {},     // modeOrLevel -> score
      unlocked: 1,        // campaign levels unlocked
      achievements: {},
      settings: { sound: true, reducedMotion: false, lens: false },
      stats: { finds: 0, misclicks: 0, levelsCleared: 0, bestCombo: 0, duelsPlayed: 0 }
    };
  }

  var data = defaults();
  try {
    var raw = window.localStorage.getItem(KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      var base = defaults();
      for (var k in base) if (parsed[k] != null) data[k] = parsed[k];
      data.settings = Object.assign(base.settings, parsed.settings || {});
      data.stats = Object.assign(base.stats, parsed.stats || {});
    }
  } catch (e) { /* play without memory */ }

  var listeners = [];
  function save() {
    try { window.localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
    listeners.forEach(function (fn) { fn(data); });
  }

  TW.storage = {
    data: data,
    achievements: ACHIEVEMENTS,
    save: save,
    onChange: function (fn) { listeners.push(fn); },
    totalStars: function () {
      return Object.keys(data.stars).reduce(function (sum, k) { return sum + (data.stars[k] || 0); }, 0);
    },
    unlock: function (id) {
      if (data.achievements[id]) return false;
      data.achievements[id] = Date.now();
      save();
      return true;
    },
    achievementById: function (id) {
      for (var i = 0; i < ACHIEVEMENTS.length; i++) if (ACHIEVEMENTS[i].id === id) return ACHIEVEMENTS[i];
      return null;
    }
  };
})();
