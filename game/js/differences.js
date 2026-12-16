/* Divergence — the typed difference generator.
 *
 * Given a scene graph and a seed, clone the graph and apply N typed
 * mutations to well-spread diffable elements, producing the Echo World.
 * Types: removed, added, recoloured, resized, rotated, mirrored signage,
 * changed count, swapped positions, altered pattern, changed expression,
 * shadow/light shift, and reflection-only. The case file declares the
 * types in play; locations stay secret until found.
 */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});

  var TYPE_INFO = {
    remove:     { icon: '◌', label: 'Vanished',    phrase: function (n) { return cap(n) + ' vanished'; } },
    added:      { icon: '✚', label: 'Appeared',    phrase: function (n) { return cap(n) + ' appeared from nowhere'; } },
    recolor:    { icon: '◐', label: 'Recoloured',  phrase: function (n) { return cap(n) + ' changed colour'; } },
    resize:     { icon: '⤢', label: 'Resized',     phrase: function (n) { return cap(n) + ' changed size'; } },
    rotate:     { icon: '↻', label: 'Rotated',     phrase: function (n) { return cap(n) + ' turned'; } },
    mirror:     { icon: '⇋', label: 'Mirrored',    phrase: function (n) { return cap(n) + ' reads backwards'; } },
    count:      { icon: '№', label: 'Count changed', phrase: function (n) { return 'The count of ' + n.replace(/^the /, '') + ' changed'; } },
    swap:       { icon: '⇄', label: 'Swapped',     phrase: function (n, m) { return cap(n) + ' and ' + m + ' swapped places'; } },
    pattern:    { icon: '▦', label: 'Pattern altered', phrase: function (n) { return 'The pattern on ' + n + ' changed'; } },
    expression: { icon: '☺', label: 'Expression',  phrase: function (n) { return cap(n) + ' changed expression'; } },
    shadow:     { icon: '◑', label: 'Light & shadow', phrase: function (n) { return 'The light around ' + n + ' shifted'; } },
    reflection: { icon: '≈', label: 'Reflection only', phrase: function (n) { return 'Only the reflection of ' + n + ' changed'; } }
  };
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function cloneElements(elements) {
    return elements.map(function (e) {
      var copy = {};
      for (var k in e) copy[k] = e[k];
      copy.p = {};
      for (var p in e.p) copy.p[p] = e.p[p];
      return copy;
    });
  }

  function applyMutation(type, target, partner, rng, altered) {
    var p = target.p;
    switch (type) {
      case 'remove':
        p.hidden = true;
        return [{ x: target.x, y: target.y, r: target.r }];
      case 'added': {
        /* A second copy materialises nearby in the Echo only. The original
           element stays put, so the new arrival is the divergence. */
        var clone = {};
        for (var k in target) clone[k] = target[k];
        clone.p = {};
        for (var q in target.p) clone.p[q] = target.p[q];
        var placed = null;
        for (var attempt = 0; attempt < 24 && !placed; attempt++) {
          var angle = rng.range(0, Math.PI * 2);
          var dist = rng.range(105, 185);
          var nx = target.x + Math.cos(angle) * dist;
          var ny = target.y + Math.sin(angle) * dist * 0.72;
          if (nx > 52 && nx < 588 && ny > 58 && ny < 430) placed = { x: nx, y: ny };
        }
        if (!placed) placed = { x: 640 - target.x, y: Math.max(70, Math.min(420, target.y)) };
        clone.x = placed.x; clone.y = placed.y;
        clone.name = target.name + ' (echo)';
        altered.push(clone);
        return [{ x: placed.x, y: placed.y, r: target.r }];
      }
      case 'recolor': {
        var old = p.c;
        p.c = p.alt || '#ff4d8d';
        if (p.alt) p.alt = old;
        return [{ x: target.x, y: target.y, r: target.r }];
      }
      case 'resize':
        p.s = (p.s || 1) * (rng.chance(0.5) ? 1.48 : 0.62);
        return [{ x: target.x, y: target.y, r: target.r * Math.max(1, p.s) }];
      case 'rotate':
        p.rot = (p.rot || 0) + rng.sign() * rng.range(0.42, 0.78);
        return [{ x: target.x, y: target.y, r: target.r }];
      case 'mirror':
        p.mirror = !p.mirror;
        return [{ x: target.x, y: target.y, r: target.r }];
      case 'count': {
        var cur = p.count || 3;
        var delta = rng.pick([-3, -2, 2, 3]);
        if (cur + delta < 1) delta = Math.abs(delta);
        if (cur + delta > 14) delta = -Math.abs(delta);
        p.count = cur + delta;
        return [{ x: target.x, y: target.y, r: target.r }];
      }
      case 'swap': {
        var tx = target.x, ty = target.y;
        target.x = partner.x; target.y = partner.y;
        partner.x = tx; partner.y = ty;
        return [
          { x: target.x, y: target.y, r: target.r },
          { x: partner.x, y: partner.y, r: partner.r }
        ];
      }
      case 'pattern':
        p.pattern = p.pattern === 0 ? 1 : 0;
        if (p.c && p.alt && rng.chance(0.4)) { var t = p.c; p.c = p.alt; p.alt = t; }
        return [{ x: target.x, y: target.y, r: target.r }];
      case 'expression':
        p.face = ((p.face || 0) + rng.pick([1, 2])) % 4;
        return [{ x: target.x, y: target.y, r: target.r }];
      case 'shadow':
        p.shadow = !p.shadow;
        if (p.shadow && p.shadowAlpha == null) p.shadowAlpha = 0.45;
        return [{ x: target.x, y: target.y, r: target.r }];
      case 'reflection':
        p.reflect = !p.reflect;
        return [{ x: target.x, y: target.y + (p.reflectDy || 0) * 0.4, r: target.r }];
      default:
        return [{ x: target.x, y: target.y, r: target.r }];
    }
  }

  /* generate(scene, seed, count) -> { alteredScene, diffs }
     diffs: [{ id, type, label, phrase, centers:[{x,y,r}], found, foundBy }] */
  function generate(scene, seed, count) {
    var rng = TW.rng.make(seed + '::diffs');
    var altered = cloneElements(scene.elements);
    var byName = {};
    altered.forEach(function (e) { (byName[e.name] = byName[e.name] || []).push(e); });

    var candidates = altered.filter(function (e) { return e.diffable && e.r > 0; });
    candidates = rng.shuffle(candidates);

    var diffs = [];
    var used = {};
    var usedTypes = {};
    var centers = [];

    function farEnough(x, y, minDist) {
      return centers.every(function (c) {
        var dx = c.x - x, dy = c.y - y;
        return dx * dx + dy * dy >= minDist * minDist;
      });
    }

    /* Two passes: first insist on spatial spread and fresh types, then
       relax so a level always reaches its full divergence count. */
    for (var pass = 0; pass < 3 && diffs.length < count; pass++) {
      var minDist = pass === 0 ? 118 : pass === 1 ? 82 : 46;
      for (var i = 0; i < candidates.length && diffs.length < count; i++) {
        var target = candidates[i];
        if (used[target.name + '@' + target.x + ',' + target.y]) continue;
        if (!farEnough(target.x, target.y, minDist)) continue;

        var muts = rng.shuffle(target.muts.slice());
        /* Prefer a type not yet used this level: variety is the puzzle. */
        muts.sort(function (a, b) {
          return (usedTypes[a] || 0) - (usedTypes[b] || 0);
        });
        var type = null, partner = null;
        for (var m = 0; m < muts.length; m++) {
          if (pass === 0 && usedTypes[muts[m]]) continue;
          if (muts[m] === 'swap') {
            partner = null;
            for (var j = 0; j < candidates.length; j++) {
              var cand = candidates[j];
              if (cand === target) continue;
              if (used[cand.name + '@' + cand.x + ',' + cand.y]) continue;
              if (cand.muts.indexOf('swap') === -1) continue;
              var dx = cand.x - target.x, dy = cand.y - target.y;
              if (dx * dx + dy * dy < 90 * 90) continue;
              partner = cand;
              break;
            }
            if (!partner) continue;
          }
          type = muts[m];
          break;
        }
        if (!type) continue;

        var newCenters = applyMutation(type, target, partner, rng, altered);
        used[target.name + '@' + target.x + ',' + target.y] = true;
        if (partner) used[partner.name + '@' + partner.x + ',' + partner.y] = true;
        usedTypes[type] = (usedTypes[type] || 0) + 1;
        newCenters.forEach(function (c) { centers.push(c); });

        diffs.push({
          id: diffs.length,
          type: type,
          icon: TYPE_INFO[type].icon,
          label: TYPE_INFO[type].label,
          phrase: TYPE_INFO[type].phrase(target.name.replace(/ \(echo\)$/, ''), partner ? partner.name : null),
          centers: newCenters,
          found: false,
          foundBy: null,
          foundAt: 0
        });
      }
    }

    var alteredScene = {};
    for (var k in scene) alteredScene[k] = scene[k];
    alteredScene.elements = altered;
    alteredScene.seed = scene.seed + '::echo';
    return { alteredScene: alteredScene, diffs: diffs };
  }

  function hitTest(diffs, x, y) {
    var best = null, bestDist = Infinity;
    diffs.forEach(function (d) {
      if (d.found) return;
      d.centers.forEach(function (c) {
        var dx = c.x - x, dy = c.y - y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var radius = Math.max(27, c.r + 13);
        if (dist <= radius && dist < bestDist) { best = d; bestDist = dist; }
      });
    });
    return best;
  }

  TW.diffs = { generate: generate, hitTest: hitTest, TYPE_INFO: TYPE_INFO };
})();
