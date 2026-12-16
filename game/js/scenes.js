/* Divergence — procedural scene engine.
 *
 * Each world is a seeded scene graph: 80+ layered elements (sky, architecture,
 * signs, creatures, weather, reflections) painted onto canvas in a 640x480
 * logical space. An element knows its name, its hit radius and which typed
 * divergences it can undergo; the difference generator (differences.js)
 * clones the graph and mutates chosen elements to paint the Echo World.
 * Static layers are pre-rendered once to offscreen canvases, so gameplay
 * only redraws markers, particles and the lens at 60fps.
 */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});
  var W = 640, H = 480;

  /* ---------- drawing helpers (local coordinates, origin at element) ---------- */
  function rr(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function circ(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); }
  function ell(g, x, y, rx, ry, rot) { g.beginPath(); g.ellipse(x, y, rx, ry, rot || 0, 0, Math.PI * 2); }
  function poly(g, pts) {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
  }
  function gradV(g, y0, y1, stops) {
    var gr = g.createLinearGradient(0, y0, 0, y1);
    stops.forEach(function (s) { gr.addColorStop(s[0], s[1]); });
    return gr;
  }
  function gradR(g, x, y, r, stops) {
    var gr = g.createRadialGradient(x, y, 0, x, y, r);
    stops.forEach(function (s) { gr.addColorStop(s[0], s[1]); });
    return gr;
  }
  function star(g, x, y, r, points, inner) {
    g.beginPath();
    for (var i = 0; i < points * 2; i++) {
      var rad = i % 2 === 0 ? r : r * (inner || 0.45);
      var a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
      var px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
  }
  /* A simple expressive face: 0 calm, 1 delighted, 2 startled, 3 sleepy. */
  function face(g, kind, s, ink) {
    g.save();
    g.strokeStyle = ink; g.fillStyle = ink;
    g.lineWidth = Math.max(1.4, s * 0.09); g.lineCap = 'round';
    var ex = s * 0.34, ey = -s * 0.08;
    if (kind === 3) {
      [-ex, ex].forEach(function (x) {
        g.beginPath(); g.arc(x, ey, s * 0.16, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
      });
    } else if (kind === 1) {
      [-ex, ex].forEach(function (x) {
        g.beginPath(); g.arc(x, ey + s * 0.08, s * 0.17, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
      });
    } else {
      var er = kind === 2 ? s * 0.15 : s * 0.1;
      circ(g, -ex, ey, er); g.fill();
      circ(g, ex, ey, er); g.fill();
      if (kind === 2) {
        g.beginPath(); g.moveTo(-ex - s * 0.16, ey - s * 0.3); g.lineTo(-ex + s * 0.14, ey - s * 0.2); g.stroke();
        g.beginPath(); g.moveTo(ex + s * 0.16, ey - s * 0.3); g.lineTo(ex - s * 0.14, ey - s * 0.2); g.stroke();
      }
    }
    g.beginPath();
    if (kind === 1) g.arc(0, s * 0.16, s * 0.3, Math.PI * 0.12, Math.PI * 0.88);
    else if (kind === 2) { g.moveTo(0, s * 0.3); g.arc(0, s * 0.34, s * 0.14, 0, Math.PI * 2); }
    else if (kind === 3) { g.moveTo(-s * 0.14, s * 0.36); g.quadraticCurveTo(0, s * 0.28, s * 0.14, s * 0.36); }
    else g.arc(0, s * 0.1, s * 0.26, Math.PI * 0.2, Math.PI * 0.8);
    g.stroke();
    g.restore();
  }
  function glow(g, color, blur, fn) {
    g.save();
    g.shadowColor = color; g.shadowBlur = blur;
    fn();
    g.restore();
  }
  function text(g, str, x, y, size, color, align, weight, spacing) {
    g.save();
    g.font = (weight || 800) + ' ' + size + 'px "Avenir Next", "Segoe UI", system-ui, sans-serif';
    g.textAlign = align || 'center';
    g.textBaseline = 'middle';
    if (spacing && 'letterSpacing' in g) g.letterSpacing = spacing + 'px';
    g.fillStyle = color;
    g.fillText(str, x, y);
    g.restore();
  }

  /* ---------- scene graph ---------- */
  function el(name, x, y, r, layer, muts, p, draw) {
    return {
      name: name, x: x, y: y, r: r, layer: layer,
      muts: muts || [], p: p || {}, draw: draw,
      diffable: !!(muts && muts.length)
    };
  }
  function backdrop(stops) {
    return el('sky', 0, 0, 0, 0, [], {}, function (g) {
      g.fillStyle = gradV(g, 0, H, stops);
      g.fillRect(0, 0, W, H);
    });
  }
  function starfield(rng, count, maxY, color) {
    var stars = [];
    for (var i = 0; i < count; i++) stars.push([rng.range(0, W), rng.range(0, maxY), rng.range(0.6, 1.9), rng.range(0.25, 0.95)]);
    return el('stars', 0, 0, 0, 1, [], {}, function (g) {
      stars.forEach(function (s) {
        g.globalAlpha = s[3]; g.fillStyle = color || '#ffffff';
        circ(g, s[0], s[1], s[2]); g.fill();
      });
      g.globalAlpha = 1;
    });
  }

  function render(canvas, scene) {
    var scale = canvas.width / W;
    var g = canvas.getContext('2d');
    g.save();
    g.scale(scale, scale);
    var sorted = scene.elements.slice().sort(function (a, b) { return a.layer - b.layer; });
    sorted.forEach(function (e) {
      if (e.p.hidden) return;
      drawElement(g, e);
    });
    /* Vignette + deterministic film grain: the finish that makes flat
       vector shapes read as a painted plate. */
    g.fillStyle = gradR(g, W / 2, H / 2, W * 0.72, [[0.55, 'rgba(0,0,0,0)'], [1, 'rgba(4,4,18,0.42)']]);
    g.fillRect(0, 0, W, H);
    var rng = TW.rng.make(scene.seed + '::grain');
    g.fillStyle = '#ffffff';
    for (var i = 0; i < 650; i++) {
      g.globalAlpha = rng.range(0.015, 0.06);
      g.fillRect(rng.range(0, W), rng.range(0, H), 1.3, 1.3);
    }
    g.globalAlpha = 1;
    g.restore();
    return canvas;
  }

  function drawElement(g, e) {
    var p = e.p;
    if (p.shadow) {
      g.save();
      g.globalAlpha = p.shadowAlpha != null ? p.shadowAlpha : 0.35;
      g.fillStyle = '#05060f';
      ell(g, e.x + (p.shadowDx || 7), e.y + (p.shadowDy || e.r * 0.85), e.r * 0.95, e.r * 0.3);
      g.fill();
      g.restore();
    }
    g.save();
    g.translate(e.x, e.y);
    if (p.rot) g.rotate(p.rot);
    var s = p.s || 1;
    g.scale(s * (p.mirror ? -1 : 1), s);
    if (p.alpha != null) g.globalAlpha = p.alpha;
    e.draw(g, e);
    g.restore();
    if (p.reflect) {
      /* Reflection-only divergence: the object stands unchanged, only its
         mirror in the wet ground / water appears or vanishes. */
      g.save();
      g.globalAlpha = 0.34;
      g.translate(e.x, e.y + (p.reflectDy || e.r * 1.9));
      g.scale(s * (p.mirror ? -1 : 1), -s * 0.62);
      if (p.rot) g.rotate(-p.rot);
      e.draw(g, e);
      g.restore();
      g.save();
      g.globalAlpha = 0.16; g.fillStyle = '#bfe9ff';
      for (var i = 0; i < 4; i++) {
        g.fillRect(e.x - e.r * 0.8 + i * 7, e.y + (p.reflectDy || e.r * 1.9) - e.r * 0.4 + i * e.r * 0.34, e.r * 1.5, 1.6);
      }
      g.restore();
    }
  }

  TW.scenes = {
    W: W, H: H,
    render: render,
    _helpers: { rr: rr, circ: circ, ell: ell, poly: poly, gradV: gradV, gradR: gradR, star: star, face: face, glow: glow, text: text, el: el, backdrop: backdrop, starfield: starfield }
  };
})();

/* ================= World 1: Neon Alley, Tokyo ================= */
(function () {
  'use strict';
  var TW = window.TW, h = TW.scenes._helpers;
  var el = h.el, rr = h.rr, circ = h.circ, ell = h.ell, poly = h.poly, text = h.text, face = h.face, glow = h.glow;

  function windows(els, rng, x0, y0, cols, rows, dx, dy, litChance, palette) {
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
      (function (x, y) {
        var lit = rng.chance(litChance);
        var col = rng.pick(palette);
        els.push(el('window', x, y, 5, 4, [], {}, function (g) {
          g.fillStyle = lit ? col : 'rgba(140,150,220,0.16)';
          if (lit) { g.save(); g.shadowColor = col; g.shadowBlur = 7; }
          rr(g, -5, -7, 10, 14, 2); g.fill();
          if (lit) g.restore();
        }));
      })(x0 + c * dx, y0 + r * dy);
    }
  }

  function neonSign(name, x, y, w, hh, label, color, alt, vertical) {
    return el(name, x, y, Math.max(w, hh) * 0.52, 14, ['mirror', 'recolor', 'remove'],
      { c: color, alt: alt, text: label }, function (g, e) {
        glow(g, e.p.c, 17, function () {
          g.fillStyle = 'rgba(10,8,30,0.92)';
          rr(g, -w / 2, -hh / 2, w, hh, 9); g.fill();
          g.lineWidth = 2.6; g.strokeStyle = e.p.c;
          rr(g, -w / 2 + 3, -hh / 2 + 3, w - 6, hh - 6, 7); g.stroke();
        });
        glow(g, e.p.c, 11, function () {
          if (vertical) {
            var chars = e.p.text.split('');
            chars.forEach(function (ch, i) {
              text(g, ch, 0, -hh / 2 + (i + 0.5) * (hh / chars.length), Math.min(w * 0.62, 25), '#fff5fa');
            });
          } else {
            text(g, e.p.text, 0, 1, Math.min(21, w / (e.p.text.length * 0.72)), '#fff5fa');
          }
        });
      });
  }

  function build(seed) {
    var rng = TW.rng.make(seed + '::tokyo');
    var els = [];
    els.push(h.backdrop([[0, '#0d0b2e'], [0.45, '#2c1757'], [0.72, '#6d2768'], [1, '#191331']]));
    els.push(h.starfield(rng, 80, 190));

    /* Moon */
    els.push(el('the moon', 512, 70, 30, 2, ['resize', 'recolor', 'remove'],
      { c: '#ffedb8', alt: '#ff9ecf' }, function (g, e) {
        g.fillStyle = h.gradR(g, 0, 0, 58, [[0, 'rgba(255,240,200,0.5)'], [1, 'rgba(255,240,200,0)']]);
        circ(g, 0, 0, 58); g.fill();
        glow(g, e.p.c, 22, function () { g.fillStyle = e.p.c; circ(g, 0, 0, 27); g.fill(); });
        g.fillStyle = 'rgba(190,160,110,0.35)';
        circ(g, -9, -6, 6); g.fill(); circ(g, 10, 9, 4.4); g.fill(); circ(g, 13, -13, 3.4); g.fill();
      }));

    /* Distant towers with lit windows */
    [[238, 150, 54, 215], [300, 118, 62, 248], [368, 142, 50, 224], [420, 168, 42, 198]].forEach(function (t, ti) {
      els.push(el('tower', t[0], t[1] + t[3] / 2, 0, 3, [], {}, function (g) {
        g.fillStyle = ti % 2 ? '#221a4d' : '#1b1542';
        g.fillRect(-t[2] / 2, -t[3] / 2, t[2], t[3]);
        g.fillRect(-2, -t[3] / 2 - 17, 4, 17);
      }));
      windows(els, rng, t[0] - t[2] / 2 + 11, t[1] + 16, Math.floor(t[2] / 15), 9, 15, 22, 0.52,
        ['#ffd98a', '#9be8ff', '#ffb3d9']);
    });
    /* Antenna beacon — a light/shadow divergence */
    els.push(el('the tower beacon', 300, 94, 17, 5, ['shadow', 'recolor', 'remove'],
      { c: '#ff5470', alt: '#34d399', shadow: false, shadowAlpha: 0.5, shadowDy: 15 }, function (g, e) {
        g.fillStyle = h.gradR(g, 0, 0, 26, [[0, e.p.c], [1, 'rgba(255,84,112,0)']]);
        g.globalAlpha = 0.55; circ(g, 0, 0, 26); g.fill(); g.globalAlpha = 1;
        glow(g, e.p.c, 14, function () { g.fillStyle = '#fff'; circ(g, 0, 0, 4.6); g.fill(); });
      }));

    /* Flanking buildings */
    els.push(el('left buildings', 0, 0, 0, 6, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 40, 480, [[0, '#2a2260'], [1, '#171233']]);
      poly(g, [[0, 52], [196, 96], [196, 480], [0, 480]]); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.05)';
      poly(g, [[196, 96], [214, 108], [214, 480], [196, 480]]); g.fill();
    }));
    els.push(el('right buildings', 0, 0, 0, 6, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 30, 480, [[0, '#33235f'], [1, '#1a1338']]);
      poly(g, [[640, 38], [448, 92], [448, 480], [640, 480]]); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.22)';
      poly(g, [[448, 92], [430, 104], [430, 480], [448, 480]]); g.fill();
    }));
    windows(els, rng, 30, 96, 4, 5, 38, 46, 0.42, ['#ffd98a', '#9be8ff']);
    windows(els, rng, 492, 88, 4, 5, 38, 46, 0.46, ['#ffb3d9', '#ffd98a', '#9be8ff']);

    /* One window cluster whose lit count can change */
    els.push(el('the lit windows', 548, 300, 42, 7, ['count', 'recolor'],
      { count: 6, c: '#ffd98a', alt: '#7dd3fc' }, function (g, e) {
        for (var i = 0; i < 8; i++) {
          var x = -33 + (i % 4) * 22, y = -14 + Math.floor(i / 4) * 28;
          var lit = i < e.p.count;
          g.fillStyle = lit ? e.p.c : 'rgba(140,150,220,0.18)';
          if (lit) { g.save(); g.shadowColor = e.p.c; g.shadowBlur = 9; }
          rr(g, x - 7, y - 10, 14, 20, 2); g.fill();
          if (lit) g.restore();
          g.strokeStyle = 'rgba(10,8,30,0.7)'; g.lineWidth = 1.4;
          g.beginPath(); g.moveTo(x, y - 10); g.lineTo(x, y + 10); g.stroke();
        }
      }));

    /* Wet alley floor with neon reflections */
    els.push(el('alley floor', 0, 0, 0, 8, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 348, 480, [[0, '#2b2158'], [1, '#120e2c']]);
      poly(g, [[196, 356], [448, 356], [640, 480], [0, 480]]); g.fill();
      var streaks = [['#ff4d8d', 120], ['#22d3ee', 250], ['#ffb35c', 372], ['#c084fc', 486], ['#34d399', 560]];
      streaks.forEach(function (s) {
        g.fillStyle = s[0];
        for (var i = 0; i < 7; i++) {
          g.globalAlpha = 0.34 - i * 0.04;
          var wob = Math.sin(i * 2.3 + s[1]) * 9;
          rr(g, s[1] + wob - 26 + i * 2, 372 + i * 15, 52 - i * 4, 4.5, 2); g.fill();
        }
      });
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(190,200,255,0.14)'; g.lineWidth = 2;
      for (var i = 0; i < 5; i++) {
        g.beginPath(); g.moveTo(196 - i * 46, 356 + i * 30); g.lineTo(448 + i * 46, 356 + i * 30); g.stroke();
      }
    }));

    /* Neon signage */
    els.push(neonSign('the ramen sign', 128, 196, 52, 168, 'ラーメン', '#ff4d8d', '#22d3ee', true));
    els.push(neonSign('the karaoke sign', 522, 188, 52, 152, 'カラオケ', '#22d3ee', '#ffb35c', true));
    els.push(neonSign('the bar sign', 96, 318, 118, 40, 'BAR 酒', '#ffb35c', '#34d399', false));
    els.push(neonSign('the hotel sign', 566, 318, 104, 38, 'HOTEL', '#c084fc', '#ff4d8d', false));
    els.push(neonSign('the pharmacy sign', 322, 252, 44, 44, '薬', '#34d399', '#ff5470', false));

    /* Lantern string — count / recolour divergence */
    els.push(el('the paper lanterns', 320, 108, 76, 15, ['count', 'recolor'],
      { count: 7, c: '#ff7847', alt: '#22d3ee' }, function (g, e) {
        g.strokeStyle = 'rgba(8,6,24,0.9)'; g.lineWidth = 2.4;
        g.beginPath(); g.moveTo(-196, -34); g.quadraticCurveTo(0, 26, 196, -34); g.stroke();
        var n = e.p.count;
        for (var i = 0; i < n; i++) {
          var t = n === 1 ? 0.5 : i / (n - 1);
          var x = -176 + t * 352;
          var y = -30 + Math.sin(t * Math.PI) * 34;
          var col = i % 2 ? e.p.alt : e.p.c;
          g.strokeStyle = 'rgba(8,6,24,0.9)'; g.lineWidth = 1.6;
          g.beginPath(); g.moveTo(x, y - 13); g.lineTo(x, y - 5); g.stroke();
          glow(g, col, 15, function () {
            g.fillStyle = col; ell(g, x, y + 7, 11, 13); g.fill();
          });
          g.strokeStyle = 'rgba(90,20,10,0.45)'; g.lineWidth = 1;
          [-6, 0, 6].forEach(function (dx) {
            g.beginPath(); g.ellipse(x, y + 7, Math.abs(dx) + 2.5, 13, 0, 0, Math.PI * 2); g.stroke();
          });
          g.fillStyle = '#3a2410'; g.fillRect(x - 4, y - 7, 8, 3.4); g.fillRect(x - 4, y + 18.6, 8, 3.4);
        }
      }));

    /* Wires + a crow */
    els.push(el('wires', 0, 0, 0, 13, [], {}, function (g) {
      g.strokeStyle = 'rgba(6,5,20,0.85)'; g.lineWidth = 2.2;
      [[0, 66, 640, 40], [0, 92, 640, 118], [60, 0, 430, 150]].forEach(function (w) {
        g.beginPath(); g.moveTo(w[0], w[1]);
        g.quadraticCurveTo((w[0] + w[2]) / 2, Math.max(w[1], w[3]) + 34, w[2], w[3]); g.stroke();
      });
    }));
    els.push(el('the crow', 238, 84, 21, 16, ['remove', 'expression', 'resize'],
      { face: 0 }, function (g, e) {
        g.fillStyle = '#141126';
        ell(g, 0, 0, 17, 11, -0.25); g.fill();
        circ(g, 13, -9, 8.4); g.fill();
        poly(g, [[20, -10], [31, -6], [20, -3]]); g.fillStyle = '#2c2750'; g.fill();
        poly(g, [[-14, 2], [-30, 12], [-13, 12]]); g.fillStyle = '#141126'; g.fill();
        g.strokeStyle = '#141126'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(-2, 10); g.lineTo(-2, 17); g.moveTo(6, 10); g.lineTo(6, 17); g.stroke();
        face(g, e.p.face, 6.4, '#cdd6ff');
        g.save(); g.translate(13, -9); face(g, e.p.face, 6.4, '#e8ecff'); g.restore();
      }));

    /* Vending machine — pattern / recolour */
    els.push(el('the vending machine', 74, 408, 44, 17, ['pattern', 'recolor'],
      { pattern: 0, c: '#e63b5f', alt: '#0ea5b7' }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.4)'; ell(g, 4, 62, 40, 8); g.fill();
        glow(g, e.p.c, 13, function () {
          g.fillStyle = h.gradV(g, -62, 62, [[0, e.p.c], [1, '#7c1d38']]);
          rr(g, -34, -62, 68, 124, 8); g.fill();
        });
        g.fillStyle = 'rgba(220,245,255,0.92)';
        rr(g, -27, -54, 40, 76, 5); g.fill();
        var cols = ['#ff5470', '#ffb35c', '#34d399', '#22d3ee', '#c084fc', '#ffd166'];
        for (var r = 0; r < 4; r++) for (var c = 0; c < 3; c++) {
          var idx = e.p.pattern === 0 ? (r * 3 + c) % 6 : (r + c * 2) % 6;
          g.fillStyle = cols[idx];
          rr(g, -23 + c * 13, -49 + r * 19, 9, 14, 2.6); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.65)'; g.fillRect(-21 + c * 13, -47 + r * 19, 3, 10);
        }
        g.fillStyle = '#1b1838'; rr(g, 17, -50, 12, 30, 3); g.fill();
        g.fillStyle = '#ffd166'; circ(g, 23, -42, 3.4); g.fill();
        g.fillStyle = 'rgba(10,8,26,0.85)'; rr(g, -27, 30, 54, 22, 4); g.fill();
        glow(g, '#bfe9ff', 7, function () { text(g, 'つめた〜い', 0, 41, 12.5, '#dff6ff'); });
      }));

    /* Noren curtain + poster */
    els.push(el('the noren curtain', 168, 330, 40, 16, ['pattern', 'recolor', 'remove'],
      { pattern: 0, c: '#274690', alt: '#8c2f56' }, function (g, e) {
        g.fillStyle = '#241a12'; g.fillRect(-46, -34, 92, 6);
        for (var i = 0; i < 3; i++) {
          var x = -30 + i * 30;
          g.fillStyle = e.p.c;
          poly(g, [[x - 13, -28], [x + 13, -28], [x + 11, 30], [x - 11, 30]]); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.9)';
          if (e.p.pattern === 0) { circ(g, x, 0, 7.5); g.fill(); }
          else { h.star(g, x, 0, 9, 5); g.fill(); }
        }
      }));
    els.push(el('the poster', 588, 412, 34, 16, ['pattern', 'rotate'],
      { pattern: 0, c: '#ffd166', alt: '#22d3ee' }, function (g, e) {
        g.fillStyle = '#f4ecd8'; rr(g, -24, -34, 48, 68, 3); g.fill();
        g.fillStyle = e.p.pattern === 0 ? '#e63b5f' : '#274690';
        g.fillRect(-24, -34, 48, 17);
        text(g, 'LIVE', 0, -25, 12, '#fff');
        if (e.p.pattern === 0) { h.star(g, 0, 4, 16, 5); g.fillStyle = e.p.c; g.fill(); }
        else {
          g.strokeStyle = e.p.alt; g.lineWidth = 4;
          for (var i = 0; i < 3; i++) {
            g.beginPath();
            for (var x = -18; x <= 18; x += 3) {
              var y = -4 + i * 11 + Math.sin(x / 5.5) * 3.4;
              if (x === -18) g.moveTo(x, y); else g.lineTo(x, y);
            }
            g.stroke();
          }
        }
        g.fillStyle = 'rgba(30,26,60,0.75)';
        g.fillRect(-16, 24, 32, 3); g.fillRect(-11, 29.5, 22, 3);
      }));

    /* Mini shrine gate in the distance */
    els.push(el('the shrine gate', 322, 322, 36, 11, ['recolor', 'resize'],
      { c: '#e64545', alt: '#2dd4bf' }, function (g, e) {
        glow(g, e.p.c, 10, function () {
          g.fillStyle = e.p.c;
          g.fillRect(-34, -30, 68, 7);
          g.fillRect(-26, -17, 52, 5.4);
          g.fillRect(-24, -30, 6.4, 58);
          g.fillRect(17.6, -30, 6.4, 58);
          g.fillRect(-3, -23, 6, 17);
        });
        g.fillStyle = 'rgba(255,220,160,0.9)';
        circ(g, 0, 8, 5); g.fill();
      }));

    /* Umbrella figure */
    els.push(el('the umbrella figure', 392, 398, 40, 18, ['recolor', 'expression', 'remove'],
      { c: '#ffd166', alt: '#ff4d8d', face: 0 }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.42)'; ell(g, 3, 56, 30, 7); g.fill();
        g.fillStyle = '#232048';
        poly(g, [[-13, 54], [-8, 4], [9, 4], [15, 54]]); g.fill();
        g.fillStyle = '#f2c9a4'; circ(g, 1, -6, 11); g.fill();
        g.save(); g.translate(1, -6); face(g, e.p.face, 8.6, '#4a2c1a'); g.restore();
        g.strokeStyle = '#3a3358'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(0, -16); g.lineTo(0, -40); g.stroke();
        glow(g, e.p.c, 9, function () {
          g.fillStyle = e.p.c;
          g.beginPath(); g.arc(0, -14, 46, Math.PI, 0); g.closePath(); g.fill();
        });
        g.fillStyle = 'rgba(255,255,255,0.35)';
        for (var i = -3; i <= 3; i++) {
          g.beginPath(); g.arc(i * 13, -14, 6.6, Math.PI, 0); g.fill();
        }
        g.strokeStyle = 'rgba(90,50,0,0.35)'; g.lineWidth = 1.6;
        for (var j = -3; j <= 3; j++) {
          g.beginPath(); g.moveTo(0, -58); g.quadraticCurveTo(j * 9, -34, j * 13.4, -15); g.stroke();
        }
      }));

    /* Cat on crates */
    els.push(el('the alley cat', 492, 414, 36, 19, ['expression', 'recolor', 'remove'],
      { c: '#2b2752', alt: '#e8e3ff', face: 0 }, function (g, e) {
        g.fillStyle = '#5b4128'; rr(g, -40, 22, 80, 34, 4); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2.4;
        g.beginPath(); g.moveTo(-40, 39); g.lineTo(40, 39); g.moveTo(-13, 22); g.lineTo(-13, 56); g.moveTo(14, 22); g.lineTo(14, 56); g.stroke();
        g.fillStyle = e.p.c;
        ell(g, -2, 6, 25, 19); g.fill();
        circ(g, 16, -12, 15); g.fill();
        poly(g, [[5, -22], [8, -36], [16, -25]]); g.fill();
        poly(g, [[19, -25], [27, -36], [29, -21]]); g.fill();
        g.strokeStyle = e.p.c; g.lineWidth = 7; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-24, 12); g.quadraticCurveTo(-42, 2, -36, -20); g.stroke();
        g.save(); g.translate(16, -12);
        face(g, e.p.face, 10.5, e.p.c === '#2b2752' ? '#ffd98a' : '#3a3358');
        g.restore();
        g.strokeStyle = e.p.c === '#2b2752' ? 'rgba(255,217,138,0.8)' : 'rgba(58,51,88,0.8)';
        g.lineWidth = 1.3;
        [-1, 1].forEach(function (sd) {
          g.beginPath(); g.moveTo(16 + sd * 8, -8); g.lineTo(16 + sd * 21, -10); g.stroke();
          g.beginPath(); g.moveTo(16 + sd * 8, -5); g.lineTo(16 + sd * 20, -3); g.stroke();
        });
      }));

    /* Scooter, crates and barrel (swap pair) */
    els.push(el('the scooter', 196, 428, 42, 18, ['recolor', 'resize', 'remove'],
      { c: '#22b8cf', alt: '#ff7847' }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.42)'; ell(g, 0, 30, 46, 7); g.fill();
        g.fillStyle = '#141126';
        circ(g, -30, 20, 13); g.fill(); circ(g, 32, 20, 13); g.fill();
        g.fillStyle = '#cfd6ff'; circ(g, -30, 20, 5.4); g.fill(); circ(g, 32, 20, 5.4); g.fill();
        glow(g, e.p.c, 8, function () {
          g.fillStyle = e.p.c;
          g.beginPath();
          g.moveTo(-36, 18); g.quadraticCurveTo(-40, -6, -16, -10);
          g.lineTo(8, -8); g.quadraticCurveTo(30, -20, 36, 4);
          g.quadraticCurveTo(38, 16, 28, 18); g.lineTo(-24, 18);
          g.closePath(); g.fill();
        });
        g.fillStyle = '#232048'; rr(g, -26, -19, 34, 10, 5); g.fill();
        g.strokeStyle = '#cfd6ff'; g.lineWidth = 3.4; g.lineCap = 'round';
        g.beginPath(); g.moveTo(30, -6); g.lineTo(38, -26); g.lineTo(28, -30); g.stroke();
        g.fillStyle = '#fff3c4'; circ(g, 39, -20, 5); g.fill();
      }));
    els.push(el('the wooden crates', 286, 440, 34, 17, ['swap', 'count', 'recolor'],
      { count: 3, c: '#7a5a34', alt: '#3f7d6b' }, function (g, e) {
        var spots = [[-20, 8], [16, 8], [-2, -20], [24, -18]];
        for (var i = 0; i < Math.min(e.p.count, 4); i++) {
          g.fillStyle = i % 2 ? e.p.alt : e.p.c;
          rr(g, spots[i][0] - 17, spots[i][1] - 15, 34, 30, 3); g.fill();
          g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 2;
          rr(g, spots[i][0] - 17, spots[i][1] - 15, 34, 30, 3); g.stroke();
          g.beginPath();
          g.moveTo(spots[i][0] - 17, spots[i][1] - 15); g.lineTo(spots[i][0] + 17, spots[i][1] + 15);
          g.moveTo(spots[i][0] + 17, spots[i][1] - 15); g.lineTo(spots[i][0] - 17, spots[i][1] + 15);
          g.stroke();
        }
      }));
    els.push(el('the barrel', 356, 442, 27, 17, ['swap', 'recolor'],
      { c: '#3f6fb5', alt: '#c94f6d' }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.4)'; ell(g, 2, 30, 24, 6); g.fill();
        g.fillStyle = h.gradV(g, -30, 30, [[0, e.p.c], [1, '#1d2b4d']]);
        rr(g, -19, -30, 38, 60, 7); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.22)';
        g.fillRect(-19, -14, 38, 5); g.fillRect(-19, 12, 38, 5);
        g.fillStyle = 'rgba(255,255,255,0.75)';
        text(g, '油', 0, 0, 17, 'rgba(255,255,255,0.85)');
      }));

    /* Reflection-only puddle sign + steam vent + cone */
    els.push(el('the puddle reflection', 128, 452, 38, 12, ['reflection', 'recolor'],
      { c: '#ff4d8d', alt: '#22d3ee', reflect: true, reflectDy: 6 }, function (g, e) {
        g.fillStyle = 'rgba(140,200,255,0.13)';
        ell(g, 0, 8, 52, 13); g.fill();
        glow(g, e.p.c, 12, function () {
          text(g, '夢', 0, -4, 26, e.p.c);
        });
      }));
    els.push(el('the steam vent', 452, 458, 30, 17, ['count', 'shadow'],
      { count: 3, shadow: false, shadowAlpha: 0.45, shadowDy: 12 }, function (g, e) {
        g.fillStyle = '#232048'; ell(g, 0, 14, 30, 9); g.fill();
        g.strokeStyle = 'rgba(200,215,255,0.5)'; g.lineWidth = 2;
        for (var i = -2; i <= 2; i++) {
          g.beginPath(); g.moveTo(i * 11, 8); g.lineTo(i * 11, 20); g.stroke();
        }
        for (var p = 0; p < e.p.count; p++) {
          g.fillStyle = 'rgba(226,238,255,' + (0.34 - p * 0.07) + ')';
          circ(g, -12 + p * 12, -8 - p * 13, 12 + p * 5); g.fill();
          circ(g, 2 + p * 9, -16 - p * 13, 9 + p * 4); g.fill();
        }
      }));
    els.push(el('the traffic cone', 556, 452, 24, 18, ['added', 'recolor', 'rotate'],
      { c: '#ff7847', alt: '#ffd166' }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.4)'; ell(g, 2, 22, 22, 5); g.fill();
        g.fillStyle = e.p.c;
        poly(g, [[-6, -26], [6, -26], [17, 18], [-17, 18]]); g.fill();
        g.fillStyle = '#fff';
        poly(g, [[-10.4, -2], [10.4, -2], [13, 8], [-13, 8]]); g.fill();
        g.fillStyle = e.p.c; rr(g, -22, 16, 44, 7, 2); g.fill();
      }));

    /* AC unit fan */
    els.push(el('the air conditioner', 596, 240, 30, 15, ['count', 'rotate'],
      { count: 4 }, function (g, e) {
        g.fillStyle = '#3a3f66'; rr(g, -30, -26, 60, 52, 6); g.fill();
        g.fillStyle = '#23264a'; circ(g, 0, 0, 20); g.fill();
        g.fillStyle = '#9fb4e8';
        for (var i = 0; i < e.p.count; i++) {
          g.save(); g.rotate((i / e.p.count) * Math.PI * 2);
          ell(g, 0, -10, 5.4, 11); g.fill(); g.restore();
        }
        g.fillStyle = '#cfd6ff'; circ(g, 0, 0, 4.6); g.fill();
        g.strokeStyle = 'rgba(200,215,255,0.35)'; g.lineWidth = 1.4;
        circ(g, 0, 0, 20); g.stroke(); circ(g, 0, 0, 13); g.stroke();
      }));

    /* Rain */
    var drops = [];
    for (var d = 0; d < 110; d++) drops.push([rng.range(-40, 640), rng.range(0, 480), rng.range(9, 20)]);
    els.push(el('rain', 0, 0, 0, 24, [], {}, function (g) {
      g.strokeStyle = 'rgba(190,220,255,0.34)'; g.lineWidth = 1.3; g.lineCap = 'round';
      drops.forEach(function (dr) {
        g.beginPath(); g.moveTo(dr[0], dr[1]); g.lineTo(dr[0] - dr[2] * 0.32, dr[1] + dr[2]); g.stroke();
      });
    }));

    return {
      id: 'tokyo', name: 'Neon Alley', sub: 'Tokyo, after midnight', seed: seed,
      accent: '#ff4d8d', accent2: '#22d3ee', pad: 110, elements: els
    };
  }

  (TW.scenes.themes = TW.scenes.themes || []).push({
    id: 'tokyo', name: 'Neon Alley', sub: 'Tokyo', accent: '#ff4d8d', accent2: '#22d3ee', build: build
  });
})();

/* ================= World 2: Coral Cathedral, deep-sea reef ================= */
(function () {
  'use strict';
  var TW = window.TW, h = TW.scenes._helpers;
  var el = h.el, rr = h.rr, circ = h.circ, ell = h.ell, poly = h.poly, face = h.face, glow = h.glow, text = h.text;

  function fish(name, x, y, s, c, alt, flip, muts, faceKind) {
    return el(name, x, y, 26 * s, 16, muts || [], { c: c, alt: alt, face: faceKind || 0, flip: flip || 1 },
      function (g, e) {
        g.scale(e.p.flip, 1);
        g.fillStyle = 'rgba(0,20,40,0.25)';
        ell(g, 2, 30 * s, 26 * s, 5 * s); g.fill();
        var grad = h.gradV(g, -16 * s, 16 * s, [[0, e.p.c], [1, shade(e.p.c)]]);
        g.fillStyle = grad;
        ell(g, 0, 0, 27 * s, 15 * s); g.fill();
        poly(g, [[-24 * s, 0], [-42 * s, -15 * s], [-40 * s, 0], [-42 * s, 15 * s]]); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.75)';
        ell(g, 4 * s, 0, 6 * s, 14 * s); g.fill();
        ell(g, -12 * s, 0, 4.4 * s, 12 * s); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.4)';
        ell(g, -2 * s, -14 * s, 12 * s, 6 * s, -0.4); g.fill();
        g.save(); g.translate(15 * s, -2 * s); face(g, e.p.face, 8.4 * s, '#0b2a3d'); g.restore();
      });
  }
  function shade(hex) {
    var n = parseInt(hex.slice(1), 16);
    var r = Math.max(0, (n >> 16) - 52), g = Math.max(0, ((n >> 8) & 255) - 52), b = Math.max(0, (n & 255) - 40);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function coralBranch(g, x, y, len, angle, depth, color) {
    if (depth === 0 || len < 5) {
      g.fillStyle = color; circ(g, x, y, 3.4); g.fill();
      return;
    }
    var x2 = x + Math.cos(angle) * len, y2 = y + Math.sin(angle) * len;
    g.strokeStyle = color; g.lineWidth = depth * 2.1; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    coralBranch(g, x2, y2, len * 0.76, angle - 0.42, depth - 1, color);
    coralBranch(g, x2, y2, len * 0.72, angle + 0.38, depth - 1, color);
  }

  function build(seed) {
    var rng = TW.rng.make(seed + '::reef');
    var els = [];
    els.push(h.backdrop([[0, '#7fd8e8'], [0.32, '#2a9db8'], [0.68, '#14607e'], [1, '#08344e']]));

    /* God rays */
    els.push(el('light rays', 0, 0, 0, 2, [], {}, function (g) {
      for (var i = 0; i < 6; i++) {
        var x = 40 + i * 108;
        var gr = h.gradV(g, 0, 400, [[0, 'rgba(255,255,230,0.30)'], [1, 'rgba(255,255,230,0)']]);
        g.fillStyle = gr;
        poly(g, [[x, 0], [x + 34, 0], [x + 96, 400], [x + 30, 400]]); g.fill();
      }
      g.fillStyle = 'rgba(255,255,255,0.5)';
      for (var j = 0; j < 26; j++) {
        g.globalAlpha = 0.25 + (j % 5) * 0.1;
        ell(g, (j * 53) % 640, 6 + (j % 3) * 7, 22, 3.4); g.fill();
      }
      g.globalAlpha = 1;
    }));

    /* Distant rock silhouettes + plankton */
    els.push(el('far rocks', 0, 0, 0, 3, [], {}, function (g) {
      g.fillStyle = 'rgba(10,70,96,0.55)';
      poly(g, [[0, 480], [0, 300], [90, 240], [180, 316], [260, 262], [360, 330], [470, 250], [560, 322], [640, 278], [640, 480]]);
      g.fill();
    }));
    for (var p = 0; p < 42; p++) {
      (function (x, y, r) {
        els.push(el('plankton', x, y, 0, 4, [], {}, function (g) {
          g.globalAlpha = 0.5; g.fillStyle = '#e8fbff'; circ(g, 0, 0, r); g.fill(); g.globalAlpha = 1;
        }));
      })(rng.range(0, 640), rng.range(10, 420), rng.range(0.8, 2.2));
    }

    /* Sandy floor with ripples and caustics */
    els.push(el('sand', 0, 0, 0, 6, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 396, 480, [[0, '#e8d9a8'], [1, '#b89a62']]);
      poly(g, [[0, 420], [140, 398], [330, 414], [500, 396], [640, 416], [640, 480], [0, 480]]); g.fill();
      g.strokeStyle = 'rgba(255,255,240,0.5)'; g.lineWidth = 2.4;
      for (var i = 0; i < 7; i++) {
        g.beginPath();
        for (var x = 0; x <= 640; x += 16) {
          var y = 424 + i * 9 + Math.sin(x / 46 + i * 1.7) * 3.4;
          if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
    }));

    /* Reef architecture: staghorn corals, fan, brain coral, sponges */
    els.push(el('the staghorn coral', 96, 392, 52, 10, ['recolor', 'resize'],
      { c: '#ff8a5c', alt: '#c084fc' }, function (g, e) {
        glow(g, e.p.c, 7, function () {
          coralBranch(g, 0, 34, 34, -Math.PI / 2, 5, e.p.c);
          coralBranch(g, -26, 36, 24, -Math.PI / 2 - 0.35, 4, e.p.c);
          coralBranch(g, 27, 36, 26, -Math.PI / 2 + 0.3, 4, e.p.c);
        });
      }));
    els.push(el('the sea fan', 540, 384, 50, 10, ['pattern', 'recolor'],
      { pattern: 0, c: '#e75480', alt: '#2dd4bf' }, function (g, e) {
        g.save();
        g.beginPath(); g.moveTo(0, 46);
        g.quadraticCurveTo(-56, 6, -44, -44);
        g.quadraticCurveTo(0, -66, 44, -44);
        g.quadraticCurveTo(56, 6, 0, 46);
        g.closePath();
        g.fillStyle = e.p.c; g.globalAlpha = 0.32; g.fill(); g.globalAlpha = 1;
        g.clip();
        g.strokeStyle = e.p.c; g.lineWidth = 1.7;
        var step = e.p.pattern === 0 ? 9 : 16;
        for (var x = -56; x <= 56; x += step) {
          g.beginPath(); g.moveTo(x, -60); g.quadraticCurveTo(x * 0.5, 0, 0, 46); g.stroke();
        }
        for (var y = -52; y <= 40; y += step) {
          g.beginPath(); g.moveTo(-58, y); g.quadraticCurveTo(0, y + 14, 58, y); g.stroke();
        }
        g.restore();
        g.fillStyle = '#7c3f21'; rr(g, -4, 40, 8, 18, 3); g.fill();
      }));
    els.push(el('the brain coral', 232, 430, 42, 11, ['pattern', 'recolor'],
      { pattern: 0, c: '#d9a441', alt: '#5ec8a8' }, function (g, e) {
        g.fillStyle = 'rgba(0,30,50,0.3)'; ell(g, 3, 30, 46, 8); g.fill();
        var grad = h.gradR(g, -12, -16, 62, [[0, '#f2cf8a'], [1, e.p.c]]);
        g.fillStyle = grad;
        g.beginPath(); g.arc(0, 26, 44, Math.PI, 0); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(110,70,20,0.55)'; g.lineWidth = 2.6;
        var rings = e.p.pattern === 0 ? 5 : 3;
        for (var i = 1; i <= rings; i++) {
          g.beginPath();
          g.ellipse(0, 26, i * (40 / rings), i * (40 / rings) * 0.92, 0, Math.PI, 0);
          g.stroke();
        }
        for (var j = 0; j < 9; j++) {
          var a = Math.PI + (j / 8) * Math.PI;
          g.beginPath();
          g.moveTo(Math.cos(a) * 12, 26 + Math.sin(a) * 11);
          g.quadraticCurveTo(Math.cos(a + 0.3) * 30, 26 + Math.sin(a + 0.3) * 27, Math.cos(a) * 43, 26 + Math.sin(a) * 40);
          g.stroke();
        }
      }));
    [[168, 420, '#ffd166'], [196, 434, '#c084fc'], [452, 428, '#ffd166']].forEach(function (s, i) {
      els.push(el('tube sponge', s[0], s[1], 24, 11, i === 0 ? ['count', 'recolor'] : [],
        { count: 3, c: s[2], alt: '#ff7847' }, function (g, e) {
          for (var t = 0; t < e.p.count; t++) {
            var x = -16 + t * 16, hh = 34 + (t % 2) * 14;
            g.fillStyle = h.gradV(g, -hh, 22, [[0, e.p.c], [1, shade(e.p.c)]]);
            poly(g, [[x - 8, 22], [x - 6, -hh], [x + 6, -hh], [x + 8, 22]]); g.fill();
            g.fillStyle = 'rgba(60,30,10,0.8)';
            ell(g, x, -hh, 6, 2.8); g.fill();
          }
        }));
    });

    /* Anemone with clownfish */
    els.push(el('the anemone', 356, 424, 44, 12, ['count', 'recolor'],
      { count: 15, c: '#ff6b9d', alt: '#38bdf8' }, function (g, e) {
        g.strokeStyle = e.p.c; g.lineCap = 'round';
        for (var i = 0; i < e.p.count; i++) {
          var t = e.p.count === 1 ? 0.5 : i / (e.p.count - 1);
          var x = -38 + t * 76;
          var sway = Math.sin(i * 1.9) * 9;
          g.lineWidth = 5.4;
          g.beginPath(); g.moveTo(x, 26);
          g.quadraticCurveTo(x + sway, -6, x + sway * 1.5, -26 - Math.sin(t * Math.PI) * 13);
          g.stroke();
          g.fillStyle = '#ffe3ef';
          circ(g, x + sway * 1.5, -26 - Math.sin(t * Math.PI) * 13, 3.6); g.fill();
        }
        g.fillStyle = shade(e.p.c);
        ell(g, 0, 30, 42, 13); g.fill();
      }));
    els.push(fish('the clownfish', 356, 386, 0.72, '#ff8a3c', '#38bdf8', 1, ['expression', 'recolor', 'remove'], 1));

    /* Seaweed forest — count divergence */
    els.push(el('the seaweed', 46, 430, 40, 9, ['count', 'recolor'],
      { count: 6, c: '#1f9d6b', alt: '#7c5cd6' }, function (g, e) {
        for (var i = 0; i < e.p.count; i++) {
          var x = -34 + i * 14;
          var hh = 74 + Math.sin(i * 2.1) * 22;
          g.fillStyle = i % 2 ? shade(e.p.c) : e.p.c;
          g.beginPath();
          g.moveTo(x - 5, 34);
          g.quadraticCurveTo(x + 13, 34 - hh * 0.5, x + 4, 34 - hh);
          g.quadraticCurveTo(x - 9, 34 - hh * 0.55, x + 5, 34);
          g.closePath(); g.fill();
        }
      }));

    /* Turtle — the reef's elder */
    els.push(el('the sea turtle', 452, 196, 58, 17, ['expression', 'resize', 'remove'],
      { face: 3 }, function (g, e) {
        g.fillStyle = 'rgba(0,30,50,0.28)'; ell(g, 4, 62, 56, 9); g.fill();
        g.fillStyle = '#7fae7a';
        ell(g, -38, 22, 22, 10, 0.7); g.fill();
        ell(g, 34, 26, 24, 10, -0.55); g.fill();
        ell(g, -34, -24, 20, 9, -0.6); g.fill();
        var shell = h.gradR(g, -14, -18, 78, [[0, '#5e9e62'], [1, '#2f6b46']]);
        g.fillStyle = shell; ell(g, 0, 0, 56, 40); g.fill();
        g.strokeStyle = 'rgba(20,60,35,0.55)'; g.lineWidth = 2.6;
        ell(g, 0, 0, 42, 29); g.stroke();
        ell(g, 0, 0, 24, 16); g.stroke();
        for (var i = 0; i < 8; i++) {
          var a = (i / 8) * Math.PI * 2;
          g.beginPath();
          g.moveTo(Math.cos(a) * 24, Math.sin(a) * 16);
          g.lineTo(Math.cos(a) * 54, Math.sin(a) * 38);
          g.stroke();
        }
        g.fillStyle = '#8fc48a'; circ(g, 62, -8, 17); g.fill();
        g.save(); g.translate(62, -8); face(g, e.p.face, 12, '#1d4028'); g.restore();
      }));

    /* Jellyfish — glow / shadow-light divergence */
    els.push(el('the jellyfish', 140, 150, 42, 15, ['shadow', 'recolor', 'count'],
      { c: '#f0a6ff', alt: '#7dd3fc', count: 6, shadow: true, shadowAlpha: 0.4, shadowDy: 58 }, function (g, e) {
        glow(g, e.p.c, 18, function () {
          g.fillStyle = e.p.c; g.globalAlpha = 0.72;
          g.beginPath(); g.arc(0, 4, 34, Math.PI, 0);
          g.quadraticCurveTo(22, 16, 10, 10);
          g.quadraticCurveTo(0, 18, -10, 10);
          g.quadraticCurveTo(-22, 16, -34, 4);
          g.closePath(); g.fill();
          g.globalAlpha = 1;
        });
        g.fillStyle = 'rgba(255,255,255,0.75)';
        ell(g, -12, -14, 11, 6, -0.5); g.fill();
        g.strokeStyle = e.p.c; g.lineWidth = 3; g.globalAlpha = 0.8; g.lineCap = 'round';
        for (var i = 0; i < e.p.count; i++) {
          var x = -26 + i * (52 / Math.max(1, e.p.count - 1));
          g.beginPath(); g.moveTo(x, 12);
          g.bezierCurveTo(x + 9, 30, x - 9, 44, x + 4, 66);
          g.stroke();
        }
        g.globalAlpha = 1;
        g.save(); g.translate(0, -8); face(g, 3, 10, 'rgba(90,30,110,0.85)'); g.restore();
      }));

    /* Octopus in a jar-like rock hollow */
    els.push(el('the octopus', 586, 330, 40, 14, ['expression', 'recolor'],
      { c: '#e0607e', alt: '#38b8a8', face: 0 }, function (g, e) {
        g.fillStyle = '#4a6b7a';
        poly(g, [[-48, 52], [-42, 4], [-16, -16], [24, -14], [46, 10], [48, 52]]); g.fill();
        g.fillStyle = '#223d4a'; ell(g, 0, 20, 34, 30); g.fill();
        g.fillStyle = e.p.c;
        g.beginPath(); g.arc(0, 8, 27, Math.PI, 0); g.lineTo(27, 22); g.lineTo(-27, 22); g.closePath(); g.fill();
        for (var i = 0; i < 5; i++) {
          var x = -22 + i * 11;
          g.strokeStyle = e.p.c; g.lineWidth = 7; g.lineCap = 'round';
          g.beginPath(); g.moveTo(x, 20);
          g.quadraticCurveTo(x + Math.sin(i * 2.4) * 10, 38, x + (i - 2) * 7, 48);
          g.stroke();
        }
        g.fillStyle = 'rgba(255,255,255,0.5)';
        circ(g, -13, -12, 4.4); g.fill(); circ(g, 8, -17, 3.4); g.fill();
        g.save(); g.translate(0, 2); face(g, e.p.face, 13, '#571c2e'); g.restore();
      }));

    /* Seahorse, starfish, shell, anchor, chest, clam pearl */
    els.push(el('the seahorse', 262, 300, 30, 16, ['recolor', 'rotate', 'remove'],
      { c: '#ffb35c', alt: '#c084fc' }, function (g, e) {
        g.strokeStyle = e.p.c; g.lineCap = 'round';
        g.lineWidth = 13;
        g.beginPath(); g.moveTo(2, -26);
        g.bezierCurveTo(20, -8, -8, 8, 4, 24);
        g.bezierCurveTo(14, 36, -6, 42, -8, 32);
        g.stroke();
        g.lineWidth = 9;
        g.beginPath(); g.moveTo(2, -26); g.lineTo(20, -20); g.stroke();
        g.fillStyle = e.p.c;
        poly(g, [[-4, -38], [2, -48], [8, -37]]); g.fill();
        ell(g, -8, -4, 13, 7, -0.8); g.fill();
        circ(g, 4, -30, 4.6); g.fillStyle = '#3d2408'; g.fill();
        g.fillStyle = 'rgba(255,255,255,0.55)';
        for (var i = 0; i < 4; i++) { circ(g, 6 - i * 3, -14 + i * 11, 2.6); g.fill(); }
      }));
    els.push(el('the starfish', 120, 452, 27, 13, ['rotate', 'recolor', 'added'],
      { c: '#ff7847', alt: '#38bdf8' }, function (g, e) {
        g.fillStyle = 'rgba(0,30,50,0.28)'; ell(g, 3, 18, 26, 6); g.fill();
        glow(g, e.p.c, 6, function () {
          h.star(g, 0, 0, 26, 5, 0.52); g.fillStyle = e.p.c; g.fill();
        });
        g.fillStyle = 'rgba(255,255,255,0.8)';
        circ(g, 0, 0, 3.6); g.fill();
        for (var i = 0; i < 5; i++) {
          var a = (i / 5) * Math.PI * 2 - Math.PI / 2;
          circ(g, Math.cos(a) * 13, Math.sin(a) * 13, 2.4); g.fill();
          circ(g, Math.cos(a) * 20, Math.sin(a) * 20, 1.8); g.fill();
        }
      }));
    els.push(el('the spiral shell', 486, 452, 25, 13, ['pattern', 'swap'],
      { pattern: 0, c: '#f6c9d4', alt: '#a8e6e0' }, function (g, e) {
        g.fillStyle = 'rgba(0,30,50,0.28)'; ell(g, 3, 18, 26, 6); g.fill();
        for (var i = 5; i >= 1; i--) {
          g.fillStyle = i % 2 ? e.p.c : e.p.alt;
          circ(g, -14 + i * 4.6, 8 - i * 3.4, i * 5.2); g.fill();
        }
        g.strokeStyle = 'rgba(120,60,80,0.5)'; g.lineWidth = 2;
        if (e.p.pattern === 0) {
          for (var j = 1; j <= 4; j++) { circ(g, 9, -9, j * 4.6); g.stroke(); }
        } else {
          for (var k = 0; k < 5; k++) {
            g.beginPath(); g.moveTo(-20 + k * 9, 16); g.lineTo(-6 + k * 9, -18); g.stroke();
          }
        }
      }));
    els.push(el('the sunken anchor', 318, 440, 34, 12, ['rotate', 'swap', 'shadow'],
      { shadow: true, shadowAlpha: 0.4, shadowDy: 30 }, function (g) {
        g.strokeStyle = '#39505e'; g.lineWidth = 8; g.lineCap = 'round';
        g.beginPath(); g.moveTo(0, -30); g.lineTo(0, 26); g.stroke();
        g.beginPath(); g.moveTo(-20, -16); g.lineTo(20, -16); g.stroke();
        g.beginPath(); g.arc(0, 4, 27, Math.PI * 0.12, Math.PI * 0.88); g.stroke();
        g.fillStyle = '#39505e';
        poly(g, [[-30, 8], [-16, 22], [-32, 26]]); g.fill();
        poly(g, [[30, 8], [16, 22], [32, 26]]); g.fill();
        circ(g, 0, -36, 8); g.strokeStyle = '#39505e'; g.lineWidth = 5; g.stroke();
        g.strokeStyle = 'rgba(160,220,200,0.6)'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(-4, -24); g.quadraticCurveTo(-16, -8, -10, 8); g.stroke();
      }));
    els.push(el('the treasure chest', 70, 300, 42, 12, ['pattern', 'shadow'],
      { pattern: 0, shadow: true, shadowAlpha: 0.42, shadowDy: 38 }, function (g, e) {
        g.fillStyle = '#6b4423'; rr(g, -38, -8, 76, 44, 5); g.fill();
        g.fillStyle = '#7d5229';
        g.beginPath(); g.arc(0, -8, 38, Math.PI, 0); g.lineTo(38, -8); g.closePath(); g.fill();
        g.fillStyle = '#3d2812';
        g.fillRect(-38, -11, 76, 6);
        [-26, 0, 26].forEach(function (x) { g.fillRect(x - 4, -34, 8, 70); });
        if (e.p.pattern === 0) {
          g.fillStyle = '#ffd166';
          circ(g, -18, -22, 6); g.fill(); circ(g, 4, -28, 7); g.fill(); circ(g, 22, -20, 5.4); g.fill();
          text(g, '✦', 4, -28, 11, '#a8741a');
        } else {
          g.fillStyle = '#7dd3fc';
          poly(g, [[-20, -16], [-12, -30], [-4, -16], [-12, -8]]); g.fill();
          poly(g, [[8, -14], [17, -30], [26, -14], [17, -6]]); g.fill();
        }
        g.fillStyle = '#ffd166'; rr(g, -8, -14, 16, 19, 3); g.fill();
        g.fillStyle = '#7a5410'; circ(g, 0, -6, 3.6); g.fill(); g.fillRect(-1.6, -6, 3.2, 7);
      }));
    els.push(el('the clam and pearl', 596, 446, 32, 13, ['reflection', 'resize'],
      { reflect: true, reflectDy: 4 }, function (g) {
        g.fillStyle = 'rgba(0,30,50,0.3)'; ell(g, 2, 22, 34, 7); g.fill();
        g.fillStyle = '#8a6bb8';
        g.beginPath(); g.arc(0, 16, 32, Math.PI, 0); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(50,30,90,0.5)'; g.lineWidth = 2.4;
        for (var i = 0; i < 7; i++) {
          var a = Math.PI + (i / 6) * Math.PI;
          g.beginPath(); g.moveTo(0, 16); g.lineTo(Math.cos(a) * 32, 16 + Math.sin(a) * 32); g.stroke();
        }
        g.save(); g.translate(0, -16); g.rotate(-0.5);
        g.fillStyle = '#a586cc';
        g.beginPath(); g.arc(0, 16, 32, Math.PI, 0); g.closePath(); g.fill();
        g.restore();
        glow(g, '#ffffff', 16, function () {
          g.fillStyle = h.gradR(g, -4, -4, 15, [[0, '#ffffff'], [1, '#f3c6dd']]);
          circ(g, 0, 2, 11); g.fill();
        });
      }));

    /* Bubble column — count divergence */
    els.push(el('the bubble column', 404, 300, 34, 18, ['count'],
      { count: 7 }, function (g, e) {
        for (var i = 0; i < e.p.count; i++) {
          var y = 66 - i * 21;
          var x = Math.sin(i * 1.7) * 15;
          var r = 4.6 + (i % 3) * 2.2;
          g.strokeStyle = 'rgba(230,250,255,0.9)'; g.lineWidth = 1.7;
          circ(g, x, y, r); g.stroke();
          g.fillStyle = 'rgba(255,255,255,0.85)';
          circ(g, x - r * 0.34, y - r * 0.34, r * 0.26); g.fill();
        }
      }));

    /* Fish: two heroes + a shimmering school */
    els.push(fish('the blue tang', 238, 158, 1.05, '#2f7fe0', '#ffd166', 1, ['recolor', 'expression', 'resize'], 1));
    els.push(fish('the angelfish', 548, 118, 0.95, '#f6c945', '#e75480', -1, ['recolor', 'remove', 'expression'], 0));
    var schoolCols = ['#7dd3fc', '#a5f3fc', '#fda4af', '#fde68a'];
    for (var f = 0; f < 16; f++) {
      var sx = 60 + (f % 8) * 34 + rng.range(-7, 7);
      var sy = 66 + Math.floor(f / 8) * 34 + Math.sin(f * 1.3) * 9;
      els.push(fish('school fish', sx, sy, 0.34, schoolCols[f % 4], '#ffffff', 1, []));
    }
    els.push(fish('the pufferfish', 330, 238, 0.8, '#a8d95e', '#ff8a5c', 1, ['expression', 'resize'], 2));

    return {
      id: 'reef', name: 'Coral Cathedral', sub: 'The deep-sea reef', seed: seed,
      accent: '#22d3ee', accent2: '#ff8a5c', pad: 98, elements: els
    };
  }

  (TW.scenes.themes = TW.scenes.themes || []).push({
    id: 'reef', name: 'Coral Cathedral', sub: 'Deep-sea reef', accent: '#22d3ee', accent2: '#ff8a5c', build: build
  });
})();

/* ================= World 3: Charbagh, a Mughal miniature garden ================= */
(function () {
  'use strict';
  var TW = window.TW, h = TW.scenes._helpers;
  var el = h.el, rr = h.rr, circ = h.circ, ell = h.ell, poly = h.poly, face = h.face, glow = h.glow, text = h.text;

  function scallopArch(g, x, y, w, hh, fill) {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(x - w / 2, y + hh);
    g.lineTo(x - w / 2, y + hh * 0.34);
    g.quadraticCurveTo(x - w / 2, y + hh * 0.06, x - w * 0.2, y + hh * 0.16);
    g.quadraticCurveTo(x, y - hh * 0.14, x + w * 0.2, y + hh * 0.16);
    g.quadraticCurveTo(x + w / 2, y + hh * 0.06, x + w / 2, y + hh * 0.34);
    g.lineTo(x + w / 2, y + hh);
    g.closePath(); g.fill();
  }
  function cypress(name, x, y, s, muts) {
    return el(name, x, y, 30 * s, 12, muts || [], { c: '#1e6b4a', alt: '#b5541e' }, function (g, e) {
      g.fillStyle = '#6b4423'; g.fillRect(-3.4 * s, 26 * s, 6.8 * s, 22 * s);
      g.fillStyle = e.p.c;
      g.beginPath();
      g.moveTo(0, -64 * s);
      g.bezierCurveTo(17 * s, -34 * s, 15 * s, 6 * s, 8 * s, 30 * s);
      g.lineTo(-8 * s, 30 * s);
      g.bezierCurveTo(-15 * s, 6 * s, -17 * s, -34 * s, 0, -64 * s);
      g.fill();
      g.strokeStyle = 'rgba(255,240,190,0.4)'; g.lineWidth = 1.8;
      for (var i = 0; i < 4; i++) {
        g.beginPath();
        g.moveTo(-7 * s, (18 - i * 18) * s);
        g.quadraticCurveTo(0, (8 - i * 18) * s, 7 * s, (18 - i * 18) * s);
        g.stroke();
      }
    });
  }
  function shrub(name, x, y, s, muts) {
    return el(name, x, y, 34 * s, 13, muts || [], { count: 9, c: '#e75480', alt: '#f6c945' }, function (g, e) {
      g.fillStyle = '#2c7a4b';
      circ(g, -20 * s, 6 * s, 19 * s); g.fill();
      circ(g, 20 * s, 6 * s, 19 * s); g.fill();
      circ(g, 0, -8 * s, 23 * s); g.fill();
      g.fillStyle = '#35945c';
      circ(g, -9 * s, -13 * s, 12 * s); g.fill();
      var spots = [[-24, 2], [-10, -16], [6, -22], [20, -8], [26, 8], [-2, -4], [12, 6], [-16, 12], [2, 14], [-28, -8], [30, -16], [16, -20]];
      for (var i = 0; i < Math.min(e.p.count, spots.length); i++) {
        var fx = spots[i][0] * s, fy = spots[i][1] * s;
        g.fillStyle = i % 2 ? e.p.alt : e.p.c;
        for (var pt = 0; pt < 5; pt++) {
          var a = (pt / 5) * Math.PI * 2;
          circ(g, fx + Math.cos(a) * 4.4 * s, fy + Math.sin(a) * 4.4 * s, 3.8 * s); g.fill();
        }
        g.fillStyle = '#fff3c4'; circ(g, fx, fy, 2.6 * s); g.fill();
      }
    });
  }

  function build(seed) {
    var rng = TW.rng.make(seed + '::mughal');
    var els = [];
    els.push(h.backdrop([[0, '#f7e3b8'], [0.5, '#f3cf9a'], [1, '#e8b478']]));

    /* Sun with a face — miniature paintings give the sun a soul */
    els.push(el('the sun', 92, 82, 42, 2, ['expression', 'recolor', 'resize'],
      { c: '#f6a83c', alt: '#e75480', face: 1 }, function (g, e) {
        g.strokeStyle = e.p.c; g.lineWidth = 4; g.lineCap = 'round';
        for (var i = 0; i < 12; i++) {
          var a = (i / 12) * Math.PI * 2;
          var r1 = 40, r2 = i % 2 ? 52 : 60;
          g.beginPath();
          g.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
          g.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
          g.stroke();
        }
        glow(g, e.p.c, 16, function () {
          g.fillStyle = h.gradR(g, -8, -8, 44, [[0, '#ffd98a'], [1, e.p.c]]);
          circ(g, 0, 0, 37); g.fill();
        });
        g.strokeStyle = 'rgba(150,80,10,0.6)'; g.lineWidth = 2.4;
        circ(g, 0, 0, 37); g.stroke();
        face(g, e.p.face, 21, '#8a4d0d');
      }));

    /* Distant hills + birds */
    els.push(el('hills', 0, 0, 0, 3, [], {}, function (g) {
      g.fillStyle = '#c98d5a';
      poly(g, [[0, 210], [110, 138], [230, 196], [360, 128], [480, 192], [640, 146], [640, 240], [0, 240]]);
      g.fill();
      g.fillStyle = 'rgba(255,240,200,0.35)';
      poly(g, [[110, 138], [150, 162], [96, 168]]); g.fill();
      poly(g, [[360, 128], [402, 154], [344, 158]]); g.fill();
    }));
    els.push(el('the flock of birds', 470, 84, 52, 4, ['count', 'remove'],
      { count: 6 }, function (g, e) {
        g.strokeStyle = '#5a3a20'; g.lineWidth = 2.6; g.lineCap = 'round';
        var spots = [[-52, 6], [-26, -12], [0, 2], [28, -16], [54, 0], [14, 18], [-40, 24], [42, 20]];
        for (var i = 0; i < Math.min(e.p.count, spots.length); i++) {
          var x = spots[i][0], y = spots[i][1];
          g.beginPath();
          g.moveTo(x - 11, y); g.quadraticCurveTo(x - 4, y - 7, x, y);
          g.quadraticCurveTo(x + 4, y - 7, x + 11, y);
          g.stroke();
        }
      }));

    /* Garden ground: charbagh quarters with patterned paths */
    els.push(el('garden ground', 0, 0, 0, 5, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 228, 480, [[0, '#7fb069'], [1, '#4c7a45']]);
      g.fillRect(0, 228, 640, 252);
      g.fillStyle = '#e8d9ae';
      poly(g, [[286, 252], [354, 252], [420, 480], [220, 480]]); g.fill();
      g.fillRect(0, 338, 640, 26);
      g.strokeStyle = 'rgba(150,110,60,0.55)'; g.lineWidth = 2;
      for (var i = 0; i < 6; i++) {
        g.beginPath(); g.moveTo(292 - i * 13, 268 + i * 36); g.lineTo(348 + i * 13, 268 + i * 36); g.stroke();
      }
      for (var x = 16; x < 640; x += 42) {
        g.beginPath(); g.moveTo(x, 338); g.lineTo(x, 364); g.stroke();
      }
      /* Flowerbed edging dots */
      for (var d = 0; d < 44; d++) {
        g.fillStyle = d % 3 === 0 ? '#e75480' : (d % 3 === 1 ? '#f6c945' : '#fff3f6');
        var bx = 18 + (d % 22) * 29, by = d < 22 ? 330 : 372;
        circ(g, bx, by, 3.4); g.fill();
      }
    }));

    /* The pavilion: domed, arched, patterned */
    els.push(el('the pavilion dome', 320, 196, 62, 9, ['pattern', 'recolor'],
      { pattern: 0, c: '#2a9d8f', alt: '#b5541e' }, function (g, e) {
        g.fillStyle = '#f3e5c3';
        g.fillRect(-92, 6, 184, 64);
        g.fillStyle = '#e3cfa0'; g.fillRect(-92, 6, 184, 10);
        [-62, 0, 62].forEach(function (x) { scallopArch(g, x, 22, 44, 48, '#7a4a2b'); });
        [-62, 0, 62].forEach(function (x) { scallopArch(g, x, 26, 34, 44, '#f7ecd2'); });
        g.fillStyle = '#c9a86a'; g.fillRect(-100, -2, 200, 10);
        /* Dome */
        var grad = h.gradV(g, -86, 0, [[0, e.p.c], [1, '#175e54']]);
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(-58, 0);
        g.bezierCurveTo(-58, -46, -26, -58, 0, -86);
        g.bezierCurveTo(26, -58, 58, -46, 58, 0);
        g.closePath(); g.fill();
        g.strokeStyle = 'rgba(255,240,190,0.65)'; g.lineWidth = 2.2;
        if (e.p.pattern === 0) {
          for (var i = -3; i <= 3; i++) {
            g.beginPath();
            g.moveTo(i * 15, 0);
            g.quadraticCurveTo(i * 11, -44, 0, -84);
            g.stroke();
          }
        } else {
          for (var r = 1; r <= 4; r++) {
            g.beginPath();
            g.ellipse(0, 2, r * 14.5, r * 19, 0, Math.PI, 0);
            g.stroke();
          }
        }
        g.fillStyle = '#f6c945';
        circ(g, 0, -92, 6); g.fill();
        g.fillRect(-1.8, -112, 3.6, 16);
        h.star(g, 0, -118, 7, 5); g.fill();
        /* Corner chhatris */
        [-84, 84].forEach(function (x) {
          g.fillStyle = '#f3e5c3'; g.fillRect(x - 13, -26, 26, 28);
          g.fillStyle = e.p.c;
          g.beginPath(); g.moveTo(x - 17, -26);
          g.quadraticCurveTo(x, -52, x + 17, -26); g.closePath(); g.fill();
          g.fillStyle = '#f6c945'; circ(g, x, -54, 3.6); g.fill();
        });
      }));

    /* Minarets */
    [[150, 208], [490, 208]].forEach(function (m, i) {
      els.push(el(i === 0 ? 'the west minaret' : 'the east minaret', m[0], m[1], 34, 8,
        i === 1 ? ['resize', 'recolor'] : [], { c: '#f3e5c3', alt: '#e8b4b8' }, function (g, e) {
          g.fillStyle = e.p.c;
          poly(g, [[-15, 58], [-10, -52], [10, -52], [15, 58]]); g.fill();
          g.fillStyle = '#c9a86a';
          g.fillRect(-17, -14, 34, 7); g.fillRect(-16, 24, 32, 7);
          scallopArch(g, 0, -44, 15, 24, '#7a4a2b');
          g.fillStyle = '#2a9d8f';
          g.beginPath(); g.moveTo(-16, -52);
          g.quadraticCurveTo(0, -92, 16, -52); g.closePath(); g.fill();
          g.fillStyle = '#f6c945'; circ(g, 0, -90, 4.4); g.fill();
          g.fillRect(-1.4, -104, 2.8, 12);
        }));
    });

    /* Cypress avenues + shrubs */
    els.push(cypress('the tall cypress', 66, 300, 1.06, ['recolor', 'resize']));
    els.push(cypress('cypress', 574, 300, 1.06, []));
    els.push(cypress('cypress', 196, 282, 0.8, []));
    els.push(cypress('cypress', 444, 282, 0.8, []));
    els.push(shrub('the rose shrub', 116, 398, 1.05, ['count', 'recolor']));
    els.push(shrub('the marigold shrub', 524, 398, 1.05, ['count', 'recolor']));
    els.push(shrub('shrub', 232, 316, 0.72, []));
    els.push(shrub('shrub', 408, 316, 0.72, []));

    /* Mango tree with countable fruit + parrot */
    els.push(el('the mango tree', 556, 238, 52, 11, ['count'],
      { count: 8 }, function (g, e) {
        g.strokeStyle = '#6b4423'; g.lineWidth = 11; g.lineCap = 'round';
        g.beginPath(); g.moveTo(0, 62); g.quadraticCurveTo(-4, 22, -18, -6); g.stroke();
        g.lineWidth = 7;
        g.beginPath(); g.moveTo(-6, 26); g.quadraticCurveTo(16, 8, 30, -12); g.stroke();
        g.fillStyle = '#2c7a4b';
        circ(g, -28, -26, 34); g.fill(); circ(g, 22, -34, 38); g.fill(); circ(g, 0, -58, 36); g.fill();
        g.fillStyle = '#35945c';
        circ(g, -14, -48, 24); g.fill(); circ(g, 26, -52, 20); g.fill();
        var spots = [[-34, -18], [-8, -34], [18, -22], [34, -44], [-24, -56], [4, -66], [28, -64], [-42, -40], [12, -44], [-16, -12]];
        for (var i = 0; i < Math.min(e.p.count, spots.length); i++) {
          g.fillStyle = '#f6a83c';
          ell(g, spots[i][0], spots[i][1], 6.4, 8); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.55)';
          ell(g, spots[i][0] - 2, spots[i][1] - 3, 2.2, 3); g.fill();
        }
      }));
    els.push(el('the parrot', 84, 238, 30, 14, ['recolor', 'expression', 'rotate'],
      { c: '#2fbf71', alt: '#e75480', face: 1 }, function (g, e) {
        g.strokeStyle = '#6b4423'; g.lineWidth = 5; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-34, 30); g.quadraticCurveTo(0, 22, 36, 30); g.stroke();
        g.fillStyle = e.p.c;
        ell(g, 0, 2, 16, 23, 0.24); g.fill();
        circ(g, 11, -20, 12.4); g.fill();
        poly(g, [[21, -24], [33, -17], [21, -12]]); g.fillStyle = '#e64545'; g.fill();
        g.fillStyle = 'rgba(255,255,255,0.4)';
        ell(g, -3, 0, 9, 17, 0.3); g.fill();
        g.strokeStyle = e.p.c; g.lineWidth = 8;
        g.beginPath(); g.moveTo(-10, 20); g.quadraticCurveTo(-22, 40, -18, 56); g.stroke();
        g.save(); g.translate(11, -20); face(g, e.p.face, 8.6, '#123d24'); g.restore();
      }));

    /* Central fountain + reflecting pool */
    els.push(el('the fountain', 320, 404, 54, 14, ['count', 'reflection', 'shadow'],
      { count: 5, reflect: true, reflectDy: 30, shadow: false, shadowAlpha: 0.35, shadowDy: 44 }, function (g, e) {
        g.fillStyle = '#bfe3ea';
        ell(g, 0, 34, 96, 21); g.fill();
        g.strokeStyle = '#8fb8c4'; g.lineWidth = 3;
        ell(g, 0, 34, 96, 21); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 2.2;
        for (var r = 0; r < 3; r++) { ell(g, 0, 34, 30 + r * 24, 7 + r * 5); g.stroke(); }
        g.fillStyle = '#e8d9ae';
        poly(g, [[-13, 34], [-8, -6], [8, -6], [13, 34]]); g.fill();
        ell(g, 0, -8, 34, 10); g.fill();
        g.fillRect(-4, -34, 8, 26);
        ell(g, 0, -36, 17, 6); g.fill();
        g.strokeStyle = 'rgba(160,220,245,0.95)'; g.lineWidth = 3; g.lineCap = 'round';
        var jets = e.p.count;
        for (var i = 0; i < jets; i++) {
          var t = jets === 1 ? 0 : (i / (jets - 1)) * 2 - 1;
          g.beginPath(); g.moveTo(0, -42);
          g.quadraticCurveTo(t * 40, -72, t * 66, -8);
          g.stroke();
          g.fillStyle = 'rgba(200,240,255,0.95)';
          circ(g, t * 66, -6, 3); g.fill();
        }
        g.fillStyle = '#f6c945'; circ(g, 0, -46, 5); g.fill();
      }));

    /* Peacocks — pattern and expression */
    function peacock(name, x, y, flip, muts) {
      return el(name, x, y, 44, 15, muts, { pattern: 0, face: 0, flip: flip }, function (g, e) {
        g.scale(e.p.flip, 1);
        g.fillStyle = 'rgba(40,60,20,0.3)'; ell(g, 2, 40, 38, 7); g.fill();
        /* Tail fan */
        for (var i = 0; i < 9; i++) {
          var a = -Math.PI / 2 + (i - 4) * 0.27;
          var tx = Math.cos(a) * 52 - 12, ty = Math.sin(a) * 52 + 16;
          g.strokeStyle = '#1e7a5a'; g.lineWidth = 3;
          g.beginPath(); g.moveTo(-8, 24); g.quadraticCurveTo(tx * 0.6, ty * 0.7, tx, ty); g.stroke();
          g.fillStyle = e.p.pattern === 0 ? '#1e9d8f' : '#b5548f';
          ell(g, tx, ty, 8.6, 11, a + Math.PI / 2); g.fill();
          g.fillStyle = '#f6c945'; ell(g, tx, ty, 5, 6.8, a + Math.PI / 2); g.fill();
          g.fillStyle = '#274690'; ell(g, tx, ty, 2.8, 4, a + Math.PI / 2); g.fill();
        }
        g.fillStyle = '#1e5fa8';
        ell(g, 6, 22, 24, 15, -0.18); g.fill();
        g.strokeStyle = '#1e5fa8'; g.lineWidth = 10; g.lineCap = 'round';
        g.beginPath(); g.moveTo(22, 16); g.quadraticCurveTo(32, -2, 30, -18); g.stroke();
        circ(g, 30, -22, 10); g.fillStyle = '#2470c4'; g.fill();
        g.strokeStyle = '#2470c4'; g.lineWidth = 2.2;
        [-7, 0, 7].forEach(function (dx) {
          g.beginPath(); g.moveTo(30, -30); g.lineTo(30 + dx, -42); g.stroke();
          g.fillStyle = '#f6c945'; circ(g, 30 + dx, -44, 3.2); g.fill();
        });
        poly(g, [[39, -24], [50, -19], [39, -15]]); g.fillStyle = '#3a3a3a'; g.fill();
        g.save(); g.translate(30, -22); face(g, e.p.face, 7.4, '#eaf6ff'); g.restore();
        g.strokeStyle = '#8a6a3a'; g.lineWidth = 2.6;
        g.beginPath(); g.moveTo(0, 35); g.lineTo(0, 44); g.moveTo(14, 34); g.lineTo(14, 44); g.stroke();
      });
    }
    els.push(peacock('the peacock', 168, 420, 1, ['pattern', 'expression']));
    els.push(peacock('the peahen', 472, 420, -1, ['pattern', 'remove']));

    /* Deer, calligraphy banner, carpet, lotus */
    els.push(el('the deer', 250, 448, 34, 15, ['expression', 'swap', 'recolor'],
      { c: '#c98d5a', alt: '#f3e5c3', face: 0 }, function (g, e) {
        g.fillStyle = 'rgba(40,60,20,0.3)'; ell(g, 2, 30, 34, 6); g.fill();
        g.fillStyle = e.p.c;
        ell(g, 0, 2, 30, 16); g.fill();
        g.strokeStyle = e.p.c; g.lineWidth = 9; g.lineCap = 'round';
        g.beginPath(); g.moveTo(24, -4); g.quadraticCurveTo(34, -18, 36, -28); g.stroke();
        circ(g, 38, -30, 10.4); g.fillStyle = e.p.c; g.fill();
        poly(g, [[30, -38], [26, -50], [36, -40]]); g.fill();
        poly(g, [[42, -39], [46, -51], [48, -38]]); g.fill();
        g.strokeStyle = '#7a4a2b'; g.lineWidth = 2.6;
        g.beginPath(); g.moveTo(34, -38); g.quadraticCurveTo(28, -54, 20, -58); g.stroke();
        g.beginPath(); g.moveTo(42, -38); g.quadraticCurveTo(48, -54, 56, -56); g.stroke();
        g.fillStyle = 'rgba(255,250,235,0.9)';
        [[-16, -4], [-2, 4], [12, -6], [-22, 6], [6, 10]].forEach(function (s) { circ(g, s[0], s[1], 3.4); g.fill(); });
        g.strokeStyle = e.p.c; g.lineWidth = 5.4;
        [[-20, 14], [-12, 15], [16, 14], [24, 13]].forEach(function (l) {
          g.beginPath(); g.moveTo(l[0], l[1]); g.lineTo(l[0] - 2, 31); g.stroke();
        });
        g.save(); g.translate(38, -30); face(g, e.p.face, 7.6, '#4a2c14'); g.restore();
      }));
    els.push(el('the calligraphy banner', 320, 292, 44, 13, ['mirror', 'recolor'],
      { c: '#8c2f39', alt: '#274690' }, function (g, e) {
        g.fillStyle = '#6b4423'; g.fillRect(-62, -24, 124, 5);
        g.fillStyle = e.p.c;
        poly(g, [[-56, -19], [56, -19], [48, 22], [0, 13], [-48, 22]]); g.fill();
        g.strokeStyle = '#f6c945'; g.lineWidth = 2.4;
        poly(g, [[-50, -13], [50, -13], [43, 16], [0, 8], [-43, 16]]); g.stroke();
        glow(g, '#ffd98a', 5, function () { text(g, 'باغ', 0, 0, 27, '#ffe9b8'); });
      }));
    els.push(el('the patterned carpet', 320, 464, 52, 12, ['pattern', 'swap'],
      { pattern: 0 }, function (g, e) {
        g.fillStyle = '#8c2f39';
        poly(g, [[-86, 14], [-58, -14], [58, -14], [86, 14]]); g.fill();
        g.strokeStyle = '#f6c945'; g.lineWidth = 2.6;
        poly(g, [[-74, 10], [-52, -9], [52, -9], [74, 10]]); g.stroke();
        if (e.p.pattern === 0) {
          for (var i = -2; i <= 2; i++) {
            g.save(); g.translate(i * 30, 0); g.rotate(Math.PI / 4);
            g.fillStyle = i % 2 ? '#2a9d8f' : '#f6c945';
            g.fillRect(-7, -7, 14, 14); g.restore();
          }
        } else {
          for (var j = -3; j <= 3; j++) {
            g.fillStyle = j % 2 ? '#f6c945' : '#2a9d8f';
            circ(g, j * 21, 0, 6.4); g.fill();
            g.fillStyle = '#8c2f39'; circ(g, j * 21, 0, 2.8); g.fill();
          }
        }
      }));
    [[196, 448], [444, 448]].forEach(function (l, i) {
      els.push(el(i === 0 ? 'the lotus' : 'lotus', l[0], l[1], 26, 13,
        i === 0 ? ['recolor', 'added', 'resize'] : [], { c: '#f2a7c3', alt: '#ffffff' }, function (g, e) {
          g.fillStyle = '#2c7a4b';
          ell(g, -16, 10, 20, 7, -0.24); g.fill();
          ell(g, 18, 12, 17, 6, 0.2); g.fill();
          for (var p = -2; p <= 2; p++) {
            g.fillStyle = p === 0 ? e.p.c : shadePink(e.p.c);
            g.save(); g.translate(p * 10, 2); g.rotate(p * 0.42);
            ell(g, 0, -10, 7.4, 14); g.fill(); g.restore();
          }
          g.fillStyle = '#f6c945'; circ(g, 0, -4, 5); g.fill();
        }));
    });
    function shadePink(hex) { return hex === '#ffffff' ? '#e8e0d0' : '#e07ba4'; }

    /* Miniature border frame: floral dots all around */
    els.push(el('border', 0, 0, 0, 26, [], {}, function (g) {
      g.strokeStyle = '#8c5a2b'; g.lineWidth = 5;
      g.strokeRect(7, 7, 626, 466);
      g.strokeStyle = '#f6c945'; g.lineWidth = 1.8;
      g.strokeRect(14, 14, 612, 452);
      for (var x = 30; x < 630; x += 34) {
        g.fillStyle = (x / 34) % 2 ? '#e75480' : '#2a9d8f';
        circ(g, x, 10.5, 3.6); g.fill();
        circ(g, x, 469.5, 3.6); g.fill();
      }
      for (var y = 30; y < 470; y += 34) {
        g.fillStyle = (y / 34) % 2 ? '#2a9d8f' : '#e75480';
        circ(g, 10.5, y, 3.6); g.fill();
        circ(g, 629.5, y, 3.6); g.fill();
      }
      [[10, 10], [630, 10], [10, 470], [630, 470]].forEach(function (c) {
        g.fillStyle = '#8c2f39'; circ(g, c[0], c[1], 9); g.fill();
        g.fillStyle = '#f6c945'; circ(g, c[0], c[1], 4); g.fill();
      });
    }));

    /* Scattered garden flowers for density */
    for (var f = 0; f < 34; f++) {
      (function (x, y, col) {
        els.push(el('flower', x, y, 0, 7, [], {}, function (g) {
          g.fillStyle = col;
          for (var pt = 0; pt < 5; pt++) {
            var a = (pt / 5) * Math.PI * 2;
            circ(g, Math.cos(a) * 3.6, Math.sin(a) * 3.6, 3); g.fill();
          }
          g.fillStyle = '#fff3c4'; circ(g, 0, 0, 2.2); g.fill();
        }));
      })(rng.range(24, 616), rng.range(382, 466), rng.pick(['#e75480', '#f6c945', '#ffffff', '#c084fc']));
    }

    /* Grass tufts and fallen petals across the lawns */
    for (var gt = 0; gt < 30; gt++) {
      (function (x, y) {
        els.push(el('grass tuft', x, y, 0, 7, [], {}, function (g) {
          g.strokeStyle = '#3d7a3a'; g.lineWidth = 2.2; g.lineCap = 'round';
          [-6, 0, 6].forEach(function (dx) {
            g.beginPath(); g.moveTo(0, 0);
            g.quadraticCurveTo(dx * 0.5, -8, dx, -13); g.stroke();
          });
        }));
      })(rng.range(20, 620), rng.range(386, 468));
    }

    return {
      id: 'mughal', name: 'Charbagh', sub: 'A Mughal miniature garden', seed: seed,
      accent: '#f6a83c', accent2: '#2a9d8f', pad: 130.81, elements: els
    };
  }

  (TW.scenes.themes = TW.scenes.themes || []).push({
    id: 'mughal', name: 'Charbagh', sub: 'Mughal garden', accent: '#f6a83c', accent2: '#2a9d8f', build: build
  });
})();

/* ================= World 4: Insert Coin, a retro arcade ================= */
(function () {
  'use strict';
  var TW = window.TW, h = TW.scenes._helpers;
  var el = h.el, rr = h.rr, circ = h.circ, ell = h.ell, poly = h.poly, face = h.face, glow = h.glow, text = h.text;

  function cabinet(name, x, y, s, c, alt, screenKind, muts) {
    return el(name, x, y, 52 * s, 13, muts || [], { c: c, alt: alt, pattern: screenKind }, function (g, e) {
      g.fillStyle = 'rgba(0,0,0,0.5)'; ell(g, 3 * s, 96 * s, 46 * s, 9 * s); g.fill();
      /* Body with side art */
      g.fillStyle = h.gradV(g, -96 * s, 96 * s, [[0, e.p.c], [1, '#141126']]);
      poly(g, [[-42 * s, 96 * s], [-42 * s, -70 * s], [-30 * s, -96 * s], [34 * s, -96 * s], [44 * s, -64 * s], [44 * s, 96 * s]]);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.16)';
      poly(g, [[-42 * s, 96 * s], [-42 * s, -70 * s], [-30 * s, -96 * s], [-22 * s, -96 * s], [-30 * s, 96 * s]]);
      g.fill();
      /* Marquee */
      glow(g, '#ffffff', 9 * s, function () {
        g.fillStyle = '#fff7e0';
        rr(g, -34 * s, -94 * s, 70 * s, 21 * s, 5 * s); g.fill();
      });
      text(g, e.p.pattern === 0 ? 'GALAXY' : e.p.pattern === 1 ? 'TURBO' : 'MAZE', 1 * s, -83 * s, 14.5 * s, '#241a4d');
      /* Screen */
      g.fillStyle = '#0a0f2e';
      rr(g, -33 * s, -66 * s, 68 * s, 62 * s, 9 * s); g.fill();
      g.save();
      rr(g, -29 * s, -62 * s, 60 * s, 54 * s, 7 * s); g.clip();
      if (e.p.pattern === 0) {
        g.fillStyle = '#101b4d'; g.fillRect(-29 * s, -62 * s, 60 * s, 54 * s);
        for (var i = 0; i < 22; i++) {
          g.fillStyle = i % 3 ? '#cdd6ff' : '#ffd166';
          g.fillRect((-26 + (i * 37) % 54) * s, (-58 + (i * 23) % 44) * s, 2.4 * s, 2.4 * s);
        }
        g.fillStyle = '#34d399';
        poly(g, [[0, -34 * s], [11 * s, -14 * s], [4 * s, -19 * s], [-4 * s, -19 * s], [-11 * s, -14 * s]]);
        g.fill();
        g.fillStyle = '#ff5470';
        [[-18, -52], [0, -56], [18, -52]].forEach(function (a) {
          rr(g, (a[0] - 6) * s, a[1] * s, 12 * s, 9 * s, 2 * s); g.fill();
          g.fillStyle = '#fff'; circ(g, (a[0] - 2.6) * s, (a[1] + 4) * s, 1.7 * s); g.fill();
          circ(g, (a[0] + 2.6) * s, (a[1] + 4) * s, 1.7 * s); g.fill();
          g.fillStyle = '#ff5470';
        });
      } else if (e.p.pattern === 1) {
        g.fillStyle = '#2b1055'; g.fillRect(-29 * s, -62 * s, 60 * s, 54 * s);
        g.fillStyle = '#ff9f43'; circ(g, 12 * s, -46 * s, 11 * s); g.fill();
        g.fillStyle = '#2b1055';
        for (var b = 0; b < 4; b++) g.fillRect(0, (-50 + b * 5) * s, 26 * s, 2 * s);
        g.fillStyle = '#191233';
        poly(g, [[-7 * s, -8 * s], [7 * s, -8 * s], [26 * s, -34 * s], [-26 * s, -34 * s]]); g.fill();
        g.fillStyle = '#22d3ee';
        poly(g, [[-1.6 * s, -8 * s], [1.6 * s, -8 * s], [3 * s, -32 * s], [-3 * s, -32 * s]]); g.fill();
      } else {
        g.fillStyle = '#06122e'; g.fillRect(-29 * s, -62 * s, 60 * s, 54 * s);
        g.strokeStyle = '#2f6fe0'; g.lineWidth = 3 * s;
        rr(g, -24 * s, -57 * s, 48 * s, 44 * s, 4 * s); g.stroke();
        rr(g, -13 * s, -47 * s, 26 * s, 24 * s, 3 * s); g.stroke();
        g.fillStyle = '#ffe9a8';
        for (var d = 0; d < 8; d++) { circ(g, (-19 + d * 5.4) * s, -18 * s, 1.9 * s); g.fill(); }
        g.fillStyle = '#ffd21f';
        g.beginPath();
        g.moveTo(14 * s, -36 * s);
        g.arc(14 * s, -36 * s, 8 * s, Math.PI * 0.22, Math.PI * 1.78);
        g.closePath(); g.fill();
        g.fillStyle = '#ff8ab5';
        circ(g, -17 * s, -36 * s, 6.4 * s); g.fill();
        g.fillRect(-23.4 * s, -36 * s, 12.8 * s, 7 * s);
        g.fillStyle = '#fff'; circ(g, -19 * s, -38 * s, 2 * s); g.fill(); circ(g, -14.6 * s, -38 * s, 2 * s); g.fill();
      }
      /* Scanlines + glass shine */
      g.fillStyle = 'rgba(0,0,0,0.16)';
      for (var y = -62; y < -8; y += 4) g.fillRect(-29 * s, y * s, 60 * s, 1.4 * s);
      g.fillStyle = 'rgba(255,255,255,0.13)';
      poly(g, [[-29 * s, -62 * s], [-6 * s, -62 * s], [-22 * s, -8 * s], [-29 * s, -8 * s]]); g.fill();
      g.restore();
      /* Control deck: joystick + buttons */
      g.fillStyle = '#1d183f';
      poly(g, [[-38 * s, 8 * s], [40 * s, 8 * s], [44 * s, 30 * s], [-42 * s, 30 * s]]); g.fill();
      g.strokeStyle = '#cfd6ff'; g.lineWidth = 3.4 * s; g.lineCap = 'round';
      g.beginPath(); g.moveTo(-18 * s, 22 * s); g.lineTo(-22 * s, 6 * s); g.stroke();
      glow(g, '#ff5470', 8 * s, function () {
        g.fillStyle = '#ff5470'; circ(g, -22.6 * s, 3 * s, 6.4 * s); g.fill();
      });
      ['#ffd21f', '#34d399', '#22d3ee'].forEach(function (bc, i) {
        g.fillStyle = bc; circ(g, (2 + i * 14) * s, 17 * s, 5.4 * s); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.55)'; circ(g, (0.4 + i * 14) * s, 15.2 * s, 1.9 * s); g.fill();
      });
      /* Coin door */
      g.fillStyle = '#100d2b'; rr(g, -20 * s, 44 * s, 40 * s, 42 * s, 4 * s); g.fill();
      g.strokeStyle = 'rgba(200,210,255,0.35)'; g.lineWidth = 1.6 * s;
      rr(g, -20 * s, 44 * s, 40 * s, 42 * s, 4 * s); g.stroke();
      g.fillStyle = '#ffd166';
      g.fillRect(-11 * s, 54 * s, 3 * s, 11 * s); g.fillRect(8 * s, 54 * s, 3 * s, 11 * s);
    });
  }

  function build(seed) {
    var rng = TW.rng.make(seed + '::arcade');
    var els = [];
    els.push(h.backdrop([[0, '#191233'], [0.55, '#241547'], [1, '#120d2b']]));

    /* Back wall: brick hints + neon grid horizon */
    els.push(el('back wall', 0, 0, 0, 2, [], {}, function (g) {
      g.strokeStyle = 'rgba(140,120,255,0.13)'; g.lineWidth = 2;
      for (var y = 26; y < 330; y += 30) { g.beginPath(); g.moveTo(0, y); g.lineTo(640, y); g.stroke(); }
      for (var r = 0; r < 11; r++) {
        for (var x = (r % 2) * 34; x < 640; x += 68) {
          g.beginPath(); g.moveTo(x, 26 + r * 30); g.lineTo(x, 56 + r * 30); g.stroke();
        }
      }
      var sun = h.gradV(g, 96, 262, [[0, '#ffd166'], [0.6, '#ff7847'], [1, '#ff4d8d']]);
      g.save();
      g.beginPath(); g.arc(320, 196, 86, 0, Math.PI * 2); g.clip();
      g.fillStyle = sun; g.fillRect(234, 110, 172, 172);
      g.fillStyle = '#1e1440';
      for (var i = 0; i < 5; i++) g.fillRect(234, 206 + i * 13, 172, 3 + i * 1.6);
      g.restore();
    }));

    /* Carpet: the famous confetti pattern */
    els.push(el('carpet', 0, 0, 0, 5, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 352, 480, [[0, '#221457'], [1, '#150d38']]);
      g.fillRect(0, 352, 640, 128);
      g.strokeStyle = 'rgba(34,211,238,0.4)'; g.lineWidth = 2;
      for (var i = -6; i <= 6; i++) {
        g.beginPath(); g.moveTo(320 + i * 34, 352); g.lineTo(320 + i * 96, 480); g.stroke();
      }
      for (var j = 0; j < 5; j++) {
        g.beginPath(); g.moveTo(0, 362 + j * j * 6 + j * 8); g.lineTo(640, 362 + j * j * 6 + j * 8); g.stroke();
      }
    }));
    var confettiCols = ['#ff4d8d', '#22d3ee', '#ffd21f', '#34d399', '#c084fc'];
    for (var cf = 0; cf < 46; cf++) {
      (function (x, y, col, kind, rot) {
        els.push(el('carpet confetti', x, y, 0, 6, [], { rot: rot }, function (g) {
          g.fillStyle = col; g.strokeStyle = col;
          if (kind === 0) { circ(g, 0, 0, 3.6); g.fill(); }
          else if (kind === 1) { poly(g, [[0, -6], [6, 5], [-6, 5]]); g.fill(); }
          else if (kind === 2) { g.lineWidth = 2.6; g.beginPath(); g.moveTo(-7, 3); g.quadraticCurveTo(0, -6, 7, 3); g.stroke(); }
          else { h.star(g, 0, 0, 6, 4, 0.4); g.fill(); }
        }));
      })(rng.range(14, 626), rng.range(362, 470), confettiCols[cf % 5], cf % 4, rng.range(0, 3));
    }

    /* INSERT COIN neon — mirror / recolour */
    els.push(el('the insert coin sign', 320, 58, 92, 14, ['mirror', 'recolor'],
      { c: '#ff4d8d', alt: '#22d3ee' }, function (g, e) {
        glow(g, e.p.c, 20, function () {
          g.strokeStyle = e.p.c; g.lineWidth = 3.4;
          rr(g, -128, -30, 256, 60, 16); g.stroke();
          text(g, 'INSERT COIN', 0, -8, 29, '#fff5fa');
        });
        glow(g, '#ffd166', 12, function () {
          text(g, '· 1 CREDIT ·', 0, 17, 13, '#ffe9b8');
        });
        g.fillStyle = '#ffd166'; circ(g, -104, 16, 6); g.fill(); circ(g, 104, 16, 6); g.fill();
        text(g, '¢', -104, 16.5, 10, '#8a5a10'); text(g, '¢', 104, 16.5, 10, '#8a5a10');
      }));

    /* High-score board — count of entries */
    els.push(el('the high score board', 96, 128, 56, 12, ['count', 'recolor'],
      { count: 5, c: '#ffd166', alt: '#34d399' }, function (g, e) {
        g.fillStyle = 'rgba(8,8,28,0.92)'; rr(g, -62, -66, 124, 132, 10); g.fill();
        g.strokeStyle = e.p.c; g.lineWidth = 2.6; rr(g, -62, -66, 124, 132, 10); g.stroke();
        glow(g, e.p.c, 9, function () { text(g, 'HI-SCORES', 0, -48, 16, e.p.c); });
        var names = ['ACE', 'PIX', 'NEO', 'JOY', 'MAX', 'REX', 'SKY'];
        var scores = ['99900', '87450', '76200', '61800', '54050', '41900', '32750'];
        for (var i = 0; i < Math.min(e.p.count, 7); i++) {
          var y = -24 + i * 19;
          text(g, (i + 1) + ' ' + names[i], -34, y, 13.5, i === 0 ? '#ffd166' : '#cdd6ff', 'left');
          text(g, scores[i], 52, y, 13.5, '#fff', 'right');
        }
        h.star(g, -48, -48, 7, 5); g.fillStyle = '#ffd166'; g.fill();
        h.star(g, 48, -48, 7, 5); g.fill();
      }));

    /* Posters */
    els.push(el('the rocket poster', 548, 122, 46, 12, ['pattern', 'rotate'],
      { pattern: 0 }, function (g, e) {
        g.fillStyle = '#f4ecd8'; rr(g, -40, -54, 80, 108, 4); g.fill();
        g.fillStyle = '#101b4d'; rr(g, -34, -48, 68, 76, 3); g.fill();
        if (e.p.pattern === 0) {
          g.fillStyle = '#e8ecff';
          ell(g, 0, -14, 13, 26); g.fill();
          poly(g, [[-12, 2], [-24, 20], [-8, 14]]); g.fillStyle = '#ff5470'; g.fill();
          poly(g, [[12, 2], [24, 20], [8, 14]]); g.fill();
          circ(g, 0, -24, 6.4); g.fillStyle = '#22d3ee'; g.fill();
          g.fillStyle = '#ffb35c';
          poly(g, [[-7, 14], [7, 14], [0, 32]]); g.fill();
          g.fillStyle = '#fff';
          [[-24, -38], [22, -30], [-18, -6], [26, 8]].forEach(function (s) { h.star(g, s[0], s[1], 4.4, 4, 0.4); g.fill(); });
        } else {
          g.fillStyle = '#ffd21f';
          g.beginPath(); g.moveTo(6, -12);
          g.arc(6, -12, 24, Math.PI * 0.22, Math.PI * 1.78); g.closePath(); g.fill();
          g.fillStyle = '#ffe9a8';
          for (var i = 0; i < 4; i++) { circ(g, -26 + i * 11, -12, 3.2); g.fill(); }
          g.fillStyle = '#ff8ab5';
          circ(g, -18, 16, 11); g.fill(); g.fillRect(-29, 16, 22, 12);
        }
        text(g, e.p.pattern === 0 ? 'STAR RUNNER' : 'MAZE MUNCH', 0, 42, 12.5, '#241a4d');
      }));

    /* String lights — count */
    els.push(el('the string lights', 320, 118, 150, 15, ['count'],
      { count: 11 }, function (g, e) {
        g.strokeStyle = 'rgba(10,8,30,0.9)'; g.lineWidth = 2.2;
        g.beginPath(); g.moveTo(-300, -26); g.quadraticCurveTo(0, 34, 300, -26); g.stroke();
        var cols = ['#ff4d8d', '#ffd21f', '#22d3ee', '#34d399', '#c084fc'];
        for (var i = 0; i < e.p.count; i++) {
          var t = e.p.count === 1 ? 0.5 : i / (e.p.count - 1);
          var x = -282 + t * 564;
          var y = -22 + Math.sin(t * Math.PI) * 30;
          var col = cols[i % cols.length];
          glow(g, col, 12, function () { g.fillStyle = col; circ(g, x, y + 9, 5.6); g.fill(); });
          g.fillStyle = '#2a2450'; g.fillRect(x - 2.4, y - 1, 4.8, 6);
        }
      }));

    /* Disco ball — shadow/light */
    els.push(el('the disco ball', 452, 176, 36, 16, ['shadow', 'resize'],
      { shadow: true, shadowAlpha: 0.45, shadowDy: 118 }, function (g) {
        g.strokeStyle = 'rgba(200,210,255,0.6)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, -86); g.lineTo(0, -32); g.stroke();
        var grad = h.gradR(g, -11, -12, 44, [[0, '#ffffff'], [0.5, '#b9c6f2'], [1, '#5a6bb0']]);
        g.fillStyle = grad; circ(g, 0, 0, 32); g.fill();
        g.save(); circ(g, 0, 0, 32); g.clip();
        g.strokeStyle = 'rgba(40,50,110,0.55)'; g.lineWidth = 1.6;
        for (var i = -3; i <= 3; i++) {
          g.beginPath(); g.ellipse(0, 0, Math.abs(i) * 10 + 4, 32, 0, 0, Math.PI * 2); g.stroke();
          g.beginPath(); g.ellipse(0, i * 10, 32, 7, 0, 0, Math.PI * 2); g.stroke();
        }
        g.fillStyle = 'rgba(255,255,255,0.85)';
        [[-16, -14], [10, -20], [18, 8], [-6, 16], [-22, 6]].forEach(function (s) {
          h.star(g, s[0], s[1], 5, 4, 0.35); g.fill();
        });
        g.restore();
      }));

    /* Cabinets row */
    els.push(cabinet('the galaxy cabinet', 108, 330, 1.0, '#7c3aed', '#0ea5b7', 0, ['pattern', 'recolor']));
    els.push(cabinet('the turbo cabinet', 320, 322, 1.12, '#e63b5f', '#2fbf71', 1, ['pattern', 'recolor']));
    els.push(cabinet('the maze cabinet', 532, 330, 1.0, '#2563eb', '#f59e0b', 2, ['pattern', 'remove']));

    /* Mascot: a pixel robot with expressions */
    els.push(el('the robot mascot', 212, 428, 38, 18, ['expression', 'recolor', 'added'],
      { c: '#22d3ee', alt: '#ff9f43', face: 1 }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.5)'; ell(g, 2, 46, 34, 7); g.fill();
        g.strokeStyle = e.p.c; g.lineWidth = 6; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-24, -2); g.quadraticCurveTo(-40, 10, -36, 26); g.stroke();
        g.beginPath(); g.moveTo(24, -2); g.quadraticCurveTo(42, -14, 40, -30); g.stroke();
        g.fillStyle = h.gradV(g, -26, 34, [[0, e.p.c], [1, '#155e75']]);
        rr(g, -25, -24, 50, 58, 12); g.fill();
        g.fillStyle = '#0a0f2e'; rr(g, -19, -18, 38, 30, 8); g.fill();
        g.save(); g.translate(0, -3); face(g, e.p.face, 12, '#7df9ff'); g.restore();
        g.strokeStyle = e.p.c; g.lineWidth = 3.4;
        g.beginPath(); g.moveTo(0, -24); g.lineTo(0, -38); g.stroke();
        glow(g, '#ffd21f', 10, function () { g.fillStyle = '#ffd21f'; circ(g, 0, -43, 6); g.fill(); });
        g.fillStyle = '#ff5470'; circ(g, -10, 22, 4.6); g.fill();
        g.fillStyle = '#34d399'; circ(g, 4, 22, 4.6); g.fill();
        g.fillStyle = '#ffd21f'; circ(g, 17, 22, 4.6); g.fill();
        g.fillStyle = '#1d183f';
        rr(g, -20, 34, 15, 10, 3); g.fill(); rr(g, 6, 34, 15, 10, 3); g.fill();
      }));

    /* Stools (swap pair), token bucket, prize plush */
    function stool(name, x, y, c, muts) {
      return el(name, x, y, 30, 17, muts, { c: c, alt: '#34d399' }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.5)'; ell(g, 2, 34, 30, 6); g.fill();
        g.strokeStyle = '#9fb4e8'; g.lineWidth = 5; g.lineCap = 'round';
        g.beginPath(); g.moveTo(0, 4); g.lineTo(0, 30); g.stroke();
        g.beginPath(); g.moveTo(-18, 32); g.lineTo(18, 32); g.stroke();
        glow(g, e.p.c, 8, function () {
          g.fillStyle = h.gradV(g, -14, 8, [[0, e.p.c], [1, '#5e1740']]);
          ell(g, 0, -4, 31, 13); g.fill();
        });
        g.fillStyle = 'rgba(255,255,255,0.4)'; ell(g, -9, -10, 13, 4.6, -0.24); g.fill();
      });
    }
    els.push(stool('the pink stool', 108, 442, '#ff4d8d', ['swap', 'recolor']));
    els.push(stool('the blue stool', 532, 442, '#22a8ee', ['swap', 'recolor']));
    els.push(el('the token bucket', 420, 448, 30, 18, ['count', 'remove'],
      { count: 6 }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.5)'; ell(g, 2, 28, 30, 6); g.fill();
        g.fillStyle = h.gradV(g, -16, 28, [[0, '#e63b5f'], [1, '#7c1d38']]);
        poly(g, [[-27, -14], [27, -14], [21, 28], [-21, 28]]); g.fill();
        g.fillStyle = '#ffd166'; ell(g, 0, -14, 27, 7); g.fill();
        for (var i = 0; i < e.p.count; i++) {
          var x = -18 + (i % 4) * 12, y = -18 - Math.floor(i / 4) * 7;
          g.fillStyle = '#ffd21f'; circ(g, x, y, 6.4); g.fill();
          g.strokeStyle = '#b8860b'; g.lineWidth = 1.6; circ(g, x, y, 6.4); g.stroke();
          text(g, '¢', x, y + 0.5, 8.4, '#8a5a10');
        }
        text(g, 'TOKENS', 0, 9, 11.5, '#fff');
      }));
    els.push(el('the prize plush', 592, 428, 34, 18, ['expression', 'rotate'],
      { face: 3 }, function (g, e) {
        g.fillStyle = 'rgba(0,0,0,0.5)'; ell(g, 2, 40, 32, 6); g.fill();
        g.fillStyle = '#c084fc';
        circ(g, -20, -30, 13); g.fill(); circ(g, 20, -30, 13); g.fill();
        g.fillStyle = '#e9d5ff';
        circ(g, -20, -30, 6.6); g.fill(); circ(g, 20, -30, 6.6); g.fill();
        g.fillStyle = '#c084fc';
        ell(g, 0, 16, 27, 25); g.fill();
        circ(g, 0, -16, 24); g.fill();
        g.fillStyle = '#e9d5ff'; ell(g, 0, 20, 16, 17); g.fill();
        ell(g, 0, -7, 11, 8); g.fill();
        g.fillStyle = '#7c3aed'; ell(g, 0, -11, 4.6, 3.4); g.fill();
        g.save(); g.translate(0, -19); face(g, e.p.face, 13, '#3b1470'); g.restore();
        g.fillStyle = '#ff8ab5';
        circ(g, -15, -10, 4.6); g.fill(); circ(g, 15, -10, 4.6); g.fill();
      }));

    /* Wall clock — rotated hands via element rotation */
    els.push(el('the wall clock', 196, 110, 30, 12, ['rotate', 'remove'],
      {}, function (g) {
        glow(g, '#22d3ee', 10, function () {
          g.fillStyle = '#f4f6ff'; circ(g, 0, 0, 27); g.fill();
        });
        g.strokeStyle = '#241a4d'; g.lineWidth = 3.4; circ(g, 0, 0, 27); g.stroke();
        for (var i = 0; i < 12; i++) {
          var a = (i / 12) * Math.PI * 2;
          g.fillStyle = '#241a4d';
          circ(g, Math.cos(a) * 21, Math.sin(a) * 21, i % 3 === 0 ? 2.6 : 1.5); g.fill();
        }
        g.strokeStyle = '#241a4d'; g.lineCap = 'round';
        g.lineWidth = 4.4;
        g.beginPath(); g.moveTo(0, 0); g.lineTo(9, -11); g.stroke();
        g.lineWidth = 3.2;
        g.beginPath(); g.moveTo(0, 0); g.lineTo(-4, -18); g.stroke();
        g.strokeStyle = '#ff5470'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, 4); g.lineTo(13, 9); g.stroke();
        g.fillStyle = '#ff5470'; circ(g, 0, 0, 3.4); g.fill();
      }));

    /* Pixel stars and hearts stencilled on the back wall */
    for (var px = 0; px < 26; px++) {
      (function (x, y, col) {
        els.push(el('wall pixel', x, y, 0, 3, [], {}, function (g) {
          g.fillStyle = col; g.globalAlpha = 0.75;
          h.star(g, 0, 0, 6.4, 4, 0.38); g.fill();
          g.globalAlpha = 1;
        }));
      })(rng.range(18, 622), rng.range(96, 330), confettiCols[px % 5]);
    }

    return {
      id: 'arcade', name: 'Insert Coin', sub: 'A retro arcade, 1986', seed: seed,
      accent: '#c084fc', accent2: '#ffd21f', pad: 146.83, elements: els
    };
  }

  (TW.scenes.themes = TW.scenes.themes || []).push({
    id: 'arcade', name: 'Insert Coin', sub: 'Retro arcade', accent: '#c084fc', accent2: '#ffd21f', build: build
  });
})();

/* ================= World 5: Monsoon Street, Mumbai ================= */
(function () {
  'use strict';
  var TW = window.TW, h = TW.scenes._helpers;
  var el = h.el, rr = h.rr, circ = h.circ, ell = h.ell, poly = h.poly, face = h.face, glow = h.glow, text = h.text;

  function umbrellaPerson(name, x, y, s, c, alt, muts, faceKind) {
    return el(name, x, y, 44 * s, 18, muts || [], { c: c, alt: alt, face: faceKind || 0 }, function (g, e) {
      g.fillStyle = 'rgba(20,40,50,0.4)'; ell(g, 3 * s, 58 * s, 32 * s, 7 * s); g.fill();
      g.fillStyle = '#2b3a4a';
      poly(g, [[-12 * s, 56 * s], [-8 * s, 6 * s], [9 * s, 6 * s], [14 * s, 56 * s]]); g.fill();
      g.fillStyle = '#e8b08a'; circ(g, 1 * s, -4 * s, 11 * s); g.fill();
      g.save(); g.translate(1 * s, -4 * s); face(g, e.p.face, 8.6 * s, '#4a2c1a'); g.restore();
      g.strokeStyle = '#24303c'; g.lineWidth = 3.2 * s;
      g.beginPath(); g.moveTo(0, -14 * s); g.lineTo(0, -42 * s); g.stroke();
      g.fillStyle = e.p.c;
      g.beginPath(); g.arc(0, -12 * s, 48 * s, Math.PI, 0); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.4)';
      for (var i = -3; i <= 3; i++) {
        g.beginPath(); g.arc(i * 13.4 * s, -12 * s, 6.8 * s, Math.PI, 0); g.fill();
      }
      g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 1.7 * s;
      for (var j = -3; j <= 3; j++) {
        g.beginPath(); g.moveTo(0, -58 * s);
        g.quadraticCurveTo(j * 9 * s, -34 * s, j * 13.8 * s, -13 * s); g.stroke();
      }
      /* Rain dripping off the rim */
      g.strokeStyle = 'rgba(210,235,250,0.85)'; g.lineWidth = 1.8 * s; g.lineCap = 'round';
      [-44, -20, 22, 44].forEach(function (dx) {
        g.beginPath(); g.moveTo(dx * s, -11 * s); g.lineTo(dx * s, -2 * s); g.stroke();
      });
    });
  }

  function build(seed) {
    var rng = TW.rng.make(seed + '::mumbai');
    var els = [];
    els.push(h.backdrop([[0, '#5d7d8c'], [0.45, '#7fa0ab'], [0.75, '#a8bfae'], [1, '#3d5a5e']]));

    /* Monsoon clouds */
    var clouds = [];
    for (var c = 0; c < 9; c++) clouds.push([rng.range(0, 640), rng.range(8, 92), rng.range(46, 96)]);
    els.push(el('clouds', 0, 0, 0, 2, [], {}, function (g) {
      clouds.forEach(function (cl, i) {
        g.fillStyle = i % 2 ? 'rgba(70,95,110,0.85)' : 'rgba(95,120,135,0.9)';
        ell(g, cl[0], cl[1], cl[2], cl[2] * 0.34); g.fill();
        ell(g, cl[0] - cl[2] * 0.4, cl[1] + 8, cl[2] * 0.6, cl[2] * 0.28); g.fill();
        ell(g, cl[0] + cl[2] * 0.42, cl[1] + 7, cl[2] * 0.62, cl[2] * 0.3); g.fill();
      });
    }));

    /* Skyline + Bandra-Worli style sea link silhouette */
    els.push(el('skyline', 0, 0, 0, 3, [], {}, function (g) {
      g.fillStyle = 'rgba(70,100,115,0.65)';
      var towers = [[8, 150, 44], [58, 108, 36], [100, 168, 50], [452, 128, 42], [500, 92, 34], [540, 156, 48], [594, 118, 40]];
      towers.forEach(function (t) { g.fillRect(t[0], 268 - t[1], t[2], t[1]); });
      g.strokeStyle = 'rgba(70,100,115,0.8)'; g.lineWidth = 5;
      g.beginPath(); g.moveTo(150, 268); g.lineTo(452, 268); g.stroke();
      g.lineWidth = 3.4;
      [238, 368].forEach(function (x) {
        g.beginPath(); g.moveTo(x, 268); g.lineTo(x, 168); g.stroke();
        for (var i = 0; i < 5; i++) {
          g.lineWidth = 1.6;
          g.beginPath(); g.moveTo(x, 176 + i * 18); g.lineTo(x - 56 + i * 8, 268); g.stroke();
          g.beginPath(); g.moveTo(x, 176 + i * 18); g.lineTo(x + 56 - i * 8, 268); g.stroke();
        }
      });
    }));
    /* Windows in skyline, individually placed */
    for (var w = 0; w < 40; w++) {
      (function (x, y, lit) {
        els.push(el('skyline window', x, y, 0, 4, [], {}, function (g) {
          g.fillStyle = lit ? 'rgba(255,220,150,0.9)' : 'rgba(220,240,245,0.35)';
          g.fillRect(-3, -4.4, 6, 8.8);
        }));
      })(rng.range(14, 626), rng.range(120, 256), rng.chance(0.45));
    }

    /* Mid buildings with balconies and laundry */
    els.push(el('buildings', 0, 0, 0, 6, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 150, 400, [[0, '#8a7a68'], [1, '#5e5142']]);
      g.fillRect(0, 168, 168, 232);
      g.fillStyle = h.gradV(g, 140, 400, [[0, '#7d8a8f'], [1, '#4e5e63']]);
      g.fillRect(478, 152, 162, 248);
      g.fillStyle = 'rgba(255,255,255,0.1)';
      g.fillRect(0, 168, 168, 9); g.fillRect(478, 152, 162, 9);
      /* Balcony rails */
      g.strokeStyle = 'rgba(30,40,45,0.6)'; g.lineWidth = 2;
      for (var r = 0; r < 3; r++) {
        g.strokeRect(14, 196 + r * 62, 140, 34);
        g.strokeRect(492, 182 + r * 62, 134, 34);
      }
    }));
    /* Laundry lines — count / recolour */
    els.push(el('the laundry line', 84, 214, 62, 9, ['count', 'recolor'],
      { count: 5, c: '#e75480', alt: '#2a9d8f' }, function (g, e) {
        g.strokeStyle = 'rgba(30,40,45,0.8)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(-70, -12); g.quadraticCurveTo(0, 4, 70, -12); g.stroke();
        var cols = [e.p.c, '#f6c945', '#f4f6ff', e.p.alt, '#ff8a5c', '#7dd3fc', '#c084fc'];
        for (var i = 0; i < Math.min(e.p.count, 7); i++) {
          var x = -56 + i * 19;
          var y = -8 + Math.sin((i / 6) * Math.PI) * 7;
          g.fillStyle = cols[i % cols.length];
          poly(g, [[x - 8, y], [x + 8, y], [x + 6.4, y + 26], [x - 6.4, y + 26]]); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.35)';
          g.fillRect(x - 8, y + 5, 16, 3.4);
        }
      }));
    els.push(el('the window garden', 558, 252, 48, 9, ['count'],
      { count: 4 }, function (g, e) {
        g.fillStyle = '#3d2c1e'; rr(g, -52, 14, 104, 15, 3); g.fill();
        for (var i = 0; i < Math.min(e.p.count, 6); i++) {
          var x = -40 + i * 17;
          g.fillStyle = '#b5541e';
          poly(g, [[x - 7, 14], [x + 7, 14], [x + 5, -2], [x - 5, -2]]); g.fill();
          g.fillStyle = '#2c7a4b';
          circ(g, x, -12, 10); g.fill();
          circ(g, x - 7, -6, 7); g.fill(); circ(g, x + 7, -6, 7); g.fill();
          g.fillStyle = i % 2 ? '#f6c945' : '#e75480';
          circ(g, x - 3, -14, 3); g.fill(); circ(g, x + 4, -9, 2.6); g.fill();
        }
      }));

    /* Local train crossing the middle distance */
    els.push(el('the local train', 320, 306, 150, 10, ['count', 'recolor'],
      { count: 4, c: '#c94f4f', alt: '#2a6fb5' }, function (g, e) {
        g.fillStyle = 'rgba(20,40,50,0.35)'; ell(g, 0, 46, 218, 10); g.fill();
        for (var car = 0; car < Math.min(e.p.count, 5); car++) {
          var x = -196 + car * 102;
          g.fillStyle = h.gradV(g, -40, 42, [[0, '#d8dee2'], [1, '#8fa0a8']]);
          rr(g, x, -40, 96, 80, 9); g.fill();
          g.fillStyle = e.p.c;
          g.fillRect(x, -14, 96, 17);
          g.fillStyle = '#f6c945'; g.fillRect(x, 3, 96, 4.4);
          g.fillStyle = '#24303c';
          for (var win = 0; win < 4; win++) {
            rr(g, x + 8 + win * 23, -33, 17, 15, 3); g.fill();
          }
          g.fillStyle = 'rgba(180,225,245,0.75)';
          for (var w2 = 0; w2 < 4; w2++) g.fillRect(x + 10 + w2 * 23, -31, 6, 11);
          g.fillStyle = '#24303c';
          rr(g, x + 38, -8, 21, 46, 3); g.fill();
          g.fillStyle = '#e8b08a'; circ(g, x + 45, 4, 5.4); g.fill(); circ(g, x + 54, 8, 5); g.fill();
          g.fillStyle = '#1c262e';
          circ(g, x + 20, 44, 9); g.fill(); circ(g, x + 76, 44, 9); g.fill();
        }
        g.strokeStyle = 'rgba(30,40,45,0.7)'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(-240, 54); g.lineTo(240, 54); g.stroke();
        g.lineWidth = 2;
        for (var t = -230; t <= 230; t += 23) {
          g.beginPath(); g.moveTo(t, 50); g.lineTo(t, 58); g.stroke();
        }
      }));

    /* Wet street */
    els.push(el('street', 0, 0, 0, 11, [], {}, function (g) {
      g.fillStyle = h.gradV(g, 372, 480, [[0, '#4e6a72'], [1, '#2c454e']]);
      g.fillRect(0, 372, 640, 108);
      g.fillStyle = 'rgba(255,255,255,0.16)';
      for (var i = 0; i < 8; i++) g.fillRect(24 + i * 80, 430, 44, 5);
      var refl = [['#f6c945', 110], ['#ff7847', 268], ['#7dd3fc', 420], ['#e75480', 548]];
      refl.forEach(function (r) {
        g.fillStyle = r[0];
        for (var j = 0; j < 6; j++) {
          g.globalAlpha = 0.3 - j * 0.042;
          rr(g, r[1] + Math.sin(j * 2.1 + r[1]) * 8 - 24, 384 + j * 14, 48 - j * 3, 4, 2); g.fill();
        }
      });
      g.globalAlpha = 1;
    }));

    /* Chai stall with sign — mirror text */
    els.push(el('the chai stall', 104, 398, 62, 16, ['mirror', 'pattern'],
      { pattern: 0 }, function (g, e) {
        g.fillStyle = 'rgba(20,40,50,0.42)'; ell(g, 2, 66, 66, 9); g.fill();
        g.fillStyle = '#5e4630'; rr(g, -58, 6, 116, 58, 5); g.fill();
        g.fillStyle = '#7a5a3a'; rr(g, -64, -4, 128, 14, 4); g.fill();
        /* Striped awning */
        for (var i = 0; i < 7; i++) {
          g.fillStyle = i % 2 ? '#f4ecd8' : '#c94f4f';
          poly(g, [[-66 + i * 19, -4], [-47 + i * 19, -4], [-42 + i * 19, -34], [-60 + i * 19, -34]]); g.fill();
        }
        glow(g, '#ffd166', 10, function () {
          g.fillStyle = '#2c1e10'; rr(g, -52, -66, 104, 30, 6); g.fill();
          g.strokeStyle = '#ffd166'; g.lineWidth = 2.2; rr(g, -52, -66, 104, 30, 6); g.stroke();
          text(g, 'CHAI ☕', 0, -50, 19, '#ffe9b8');
        });
        /* Kettle, glasses, steam */
        g.fillStyle = '#cfd8dc';
        ell(g, -30, -14, 15, 12); g.fill();
        poly(g, [[-44, -18], [-56, -26], [-42, -8]]); g.fill();
        g.strokeStyle = '#8fa0a8'; g.lineWidth = 3;
        g.beginPath(); g.arc(-30, -24, 9, Math.PI, 0); g.stroke();
        for (var gl = 0; gl < 4; gl++) {
          g.fillStyle = 'rgba(220,245,255,0.85)';
          poly(g, [[2 + gl * 14, -16], [12 + gl * 14, -16], [10 + gl * 14, -4], [4 + gl * 14, -4]]); g.fill();
          g.fillStyle = '#b5541e';
          poly(g, [[3.4 + gl * 14, -12], [10.6 + gl * 14, -12], [10 + gl * 14, -4], [4 + gl * 14, -4]]); g.fill();
        }
        g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 2.6; g.lineCap = 'round';
        var puffs = e.p.pattern === 0 ? 3 : 1;
        for (var p = 0; p < puffs; p++) {
          g.beginPath();
          g.moveTo(-36 + p * 9, -30);
          g.bezierCurveTo(-42 + p * 9, -42, -28 + p * 9, -48, -34 + p * 9, -60);
          g.stroke();
        }
        g.fillStyle = '#f6c945';
        circ(g, 44, 26, 9); g.fill(); circ(g, 28, 34, 8); g.fill();
        text(g, '₹10', 0, 34, 15, '#ffe9b8');
      }));

    /* Auto rickshaw */
    els.push(el('the auto rickshaw', 452, 416, 58, 17, ['recolor', 'expression', 'remove'],
      { c: '#f6c945', alt: '#2fbf71', face: 1 }, function (g, e) {
        g.fillStyle = 'rgba(20,40,50,0.45)'; ell(g, 2, 48, 62, 9); g.fill();
        g.fillStyle = '#1c262e';
        circ(g, -38, 36, 15); g.fill(); circ(g, 42, 36, 15); g.fill();
        g.fillStyle = '#cfd8dc'; circ(g, -38, 36, 6); g.fill(); circ(g, 42, 36, 6); g.fill();
        /* Body: black with the famous coloured band */
        g.fillStyle = '#22282e';
        g.beginPath();
        g.moveTo(-56, 34); g.lineTo(-52, -18);
        g.quadraticCurveTo(-50, -44, -18, -48);
        g.lineTo(30, -48);
        g.quadraticCurveTo(58, -44, 58, -10);
        g.lineTo(56, 34); g.closePath(); g.fill();
        g.fillStyle = e.p.c;
        g.beginPath();
        g.moveTo(-54, 2); g.lineTo(58, 2); g.lineTo(56, 34); g.lineTo(-56, 34);
        g.closePath(); g.fill();
        /* Windscreen + driver */
        g.fillStyle = 'rgba(190,230,245,0.9)';
        poly(g, [[16, -44], [44, -42], [48, -8], [18, -8]]); g.fill();
        g.fillStyle = '#e8b08a'; circ(g, 30, -24, 10.4); g.fill();
        g.save(); g.translate(30, -24); face(g, e.p.face, 8, '#4a2c1a'); g.restore();
        g.fillStyle = '#3a3a3a';
        g.beginPath(); g.arc(30, -28, 10.4, Math.PI, 0); g.fill();
        /* Passenger bench + meter */
        g.fillStyle = '#5e4630'; rr(g, -48, -16, 44, 22, 4); g.fill();
        g.fillStyle = '#8a6a4a'; rr(g, -48, -30, 12, 26, 4); g.fill();
        g.fillStyle = '#f4f6ff'; rr(g, 2, -34, 15, 19, 3); g.fill();
        text(g, '₹', 9.5, -24, 12, '#c94f4f');
        glow(g, '#fff3c4', 12, function () {
          g.fillStyle = '#fff3c4'; circ(g, 57, 12, 7); g.fill();
        });
        g.fillStyle = '#1c262e'; rr(g, -58, 22, 10, 12, 2); g.fill();
        text(g, 'MH 01', -2, 20, 12.5, '#1c262e');
      }));

    /* People with umbrellas */
    els.push(umbrellaPerson('the red umbrella', 268, 416, 1.0, '#e64545', '#2a9d8f', ['recolor', 'expression'], 0));
    els.push(umbrellaPerson('the yellow umbrella', 586, 402, 0.86, '#f6c945', '#7c3aed', ['recolor', 'remove'], 1));
    els.push(umbrellaPerson('umbrella figure', 196, 388, 0.72, '#2a6fb5', '#e75480', [], 3));

    /* Traffic light — light/shadow change */
    els.push(el('the traffic light', 352, 392, 34, 16, ['shadow', 'recolor'],
      { c: '#34d399', alt: '#ff5470', shadow: false, shadowAlpha: 0.45, shadowDy: 62 }, function (g, e) {
        g.fillStyle = '#24303c'; g.fillRect(-3.4, -6, 6.8, 74);
        g.fillStyle = '#1c262e'; rr(g, -17, -66, 34, 62, 8); g.fill();
        var lights = ['#ff5470', '#ffd21f', e.p.c];
        lights.forEach(function (lc, i) {
          var lit = (e.p.c === '#34d399' && i === 2) || (e.p.c !== '#34d399' && i === 0);
          if (lit) glow(g, lc, 15, function () { g.fillStyle = lc; circ(g, 0, -50 + i * 20, 8); g.fill(); });
          else { g.globalAlpha = 0.32; g.fillStyle = lc; circ(g, 0, -50 + i * 20, 8); g.fill(); g.globalAlpha = 1; }
        });
      }));

    /* Billboard — mirrored text / pattern */
    els.push(el('the film billboard', 556, 108, 62, 9, ['mirror', 'pattern'],
      { pattern: 0 }, function (g, e) {
        g.fillStyle = '#3d4a52';
        g.fillRect(-6, 34, 12, 44);
        g.fillStyle = h.gradV(g, -44, 38, [[0, '#ff8a5c'], [1, '#c94f6d']]);
        rr(g, -76, -44, 152, 82, 7); g.fill();
        g.strokeStyle = '#f4ecd8'; g.lineWidth = 3; rr(g, -76, -44, 152, 82, 7); g.stroke();
        if (e.p.pattern === 0) {
          g.fillStyle = '#ffe9b8'; circ(g, 42, -16, 19); g.fill();
          g.fillStyle = '#5e2a3a';
          poly(g, [[-76, 38], [-30, -2], [8, 38]]); g.fill();
          poly(g, [[-16, 38], [30, 6], [76, 38]]); g.fill();
        } else {
          g.fillStyle = '#ffe9b8';
          h.star(g, 40, -14, 21, 5); g.fill();
          g.fillStyle = '#5e2a3a';
          ell(g, -34, 18, 40, 17); g.fill();
        }
        glow(g, '#ffffff', 7, function () {
          text(g, 'MONSOON', -22, -22, 21, '#ffffff');
          text(g, 'MELODIES', -22, 2, 15, '#ffe9b8');
        });
      }));

    /* Palm tree, crows, puddle, dog, bicycle */
    els.push(el('the palm tree', 36, 330, 52, 12, ['rotate', 'count'],
      { count: 7 }, function (g, e) {
        g.strokeStyle = '#6b5a44'; g.lineWidth = 10; g.lineCap = 'round';
        g.beginPath(); g.moveTo(0, 78); g.quadraticCurveTo(8, 10, 26, -52); g.stroke();
        g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 2.4;
        for (var i = 0; i < 6; i++) {
          g.beginPath(); g.moveTo(-4 + i * 3.4, 62 - i * 19); g.lineTo(6 + i * 3.4, 58 - i * 19); g.stroke();
        }
        for (var f = 0; f < e.p.count; f++) {
          var a = -Math.PI * 0.92 + (f / Math.max(1, e.p.count - 1)) * Math.PI * 0.95;
          var ex = 26 + Math.cos(a) * 62, ey = -52 + Math.sin(a) * 40 + 22;
          g.strokeStyle = '#2c7a4b'; g.lineWidth = 5;
          g.beginPath(); g.moveTo(26, -52);
          g.quadraticCurveTo(26 + Math.cos(a) * 38, -52 + Math.sin(a) * 34 - 16, ex, ey);
          g.stroke();
        }
        g.fillStyle = '#7a5a34';
        circ(g, 20, -44, 6.4); g.fill(); circ(g, 32, -42, 6); g.fill();
      }));
    els.push(el('the crows', 238, 128, 44, 8, ['count', 'expression'],
      { count: 3, face: 0 }, function (g, e) {
        g.strokeStyle = 'rgba(30,40,45,0.85)'; g.lineWidth = 2.6;
        g.beginPath(); g.moveTo(-86, 16); g.quadraticCurveTo(0, 34, 86, 12); g.stroke();
        var spots = [[-48, 12], [0, 20], [48, 12], [-22, 18], [26, 17]];
        for (var i = 0; i < Math.min(e.p.count, spots.length); i++) {
          var x = spots[i][0], y = spots[i][1];
          g.fillStyle = '#1e2a32';
          ell(g, x, y - 8, 14, 9, -0.2); g.fill();
          circ(g, x + 11, y - 15, 7); g.fill();
          poly(g, [[x + 17, y - 16], [x + 26, y - 12], [x + 17, y - 10]]); g.fill();
          poly(g, [[x - 12, y - 4], [x - 26, y + 4], [x - 11, y + 4]]); g.fill();
          g.save(); g.translate(x + 11, y - 15); face(g, e.p.face, 5.4, '#cfe8f2'); g.restore();
        }
      }));
    els.push(el('the big puddle', 330, 458, 52, 12, ['reflection', 'resize'],
      { reflect: true, reflectDy: 2 }, function (g) {
        g.fillStyle = 'rgba(190,225,240,0.4)';
        ell(g, 0, 6, 74, 15); g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.65)'; g.lineWidth = 2;
        ell(g, -22, 6, 16, 4.4); g.stroke();
        ell(g, 26, 9, 11, 3.4); g.stroke();
        ell(g, 2, 2, 7, 2.4); g.stroke();
        glow(g, '#ffd166', 8, function () { text(g, '☂', 0, -2, 24, 'rgba(255,230,170,0.9)'); });
      }));
    els.push(el('the street dog', 140, 458, 32, 18, ['expression', 'swap', 'recolor'],
      { c: '#c98d5a', alt: '#f0e6da', face: 1 }, function (g, e) {
        g.fillStyle = 'rgba(20,40,50,0.4)'; ell(g, 2, 24, 34, 6); g.fill();
        g.fillStyle = e.p.c;
        ell(g, 0, 2, 27, 14); g.fill();
        circ(g, 27, -9, 12); g.fill();
        ell(g, 36, -4, 9, 6.4); g.fill();
        poly(g, [[19, -18], [24, -30], [29, -17]]); g.fill();
        g.strokeStyle = e.p.c; g.lineWidth = 6; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-25, -2); g.quadraticCurveTo(-40, -14, -34, -26); g.stroke();
        g.lineWidth = 5.4;
        [[-17, 12], [-8, 13], [14, 12], [22, 11]].forEach(function (l) {
          g.beginPath(); g.moveTo(l[0], l[1]); g.lineTo(l[0], 25); g.stroke();
        });
        g.fillStyle = '#c94f4f'; rr(g, 16, -13, 13, 6, 3); g.fill();
        g.save(); g.translate(27, -9); face(g, e.p.face, 8.6, '#3a2410'); g.restore();
      }));
    els.push(el('the bicycle', 540, 452, 40, 17, ['swap', 'rotate', 'added'],
      {}, function (g) {
        g.strokeStyle = '#24303c'; g.lineWidth = 4;
        circ(g, -30, 12, 17); g.stroke();
        circ(g, 32, 12, 17); g.stroke();
        g.strokeStyle = 'rgba(120,150,165,0.8)'; g.lineWidth = 1.6;
        [-30, 32].forEach(function (cx) {
          for (var i = 0; i < 6; i++) {
            var a = (i / 6) * Math.PI * 2;
            g.beginPath(); g.moveTo(cx, 12); g.lineTo(cx + Math.cos(a) * 16, 12 + Math.sin(a) * 16); g.stroke();
          }
        });
        g.strokeStyle = '#c94f4f'; g.lineWidth = 4.6; g.lineCap = 'round';
        g.beginPath();
        g.moveTo(-30, 12); g.lineTo(-8, -14); g.lineTo(24, -12); g.lineTo(32, 12);
        g.moveTo(-8, -14); g.lineTo(2, 12); g.lineTo(32, 12);
        g.moveTo(2, 12); g.lineTo(-30, 12);
        g.stroke();
        g.strokeStyle = '#24303c'; g.lineWidth = 4;
        g.beginPath(); g.moveTo(-14, -20); g.lineTo(-2, -20); g.stroke();
        g.beginPath(); g.moveTo(24, -12); g.lineTo(28, -24); g.quadraticCurveTo(36, -28, 38, -21); g.stroke();
        g.fillStyle = '#f6c945'; circ(g, 2, 12, 5); g.fill();
      }));

    /* Rain + splashes */
    var drops = [];
    for (var d = 0; d < 130; d++) drops.push([rng.range(-30, 640), rng.range(0, 480), rng.range(11, 24)]);
    els.push(el('rain', 0, 0, 0, 24, [], {}, function (g) {
      g.strokeStyle = 'rgba(220,240,250,0.42)'; g.lineWidth = 1.4; g.lineCap = 'round';
      drops.forEach(function (dr) {
        g.beginPath(); g.moveTo(dr[0], dr[1]); g.lineTo(dr[0] - dr[2] * 0.3, dr[1] + dr[2]); g.stroke();
      });
      g.strokeStyle = 'rgba(230,248,255,0.7)'; g.lineWidth = 1.8;
      for (var i = 0; i < 22; i++) {
        var x = (i * 97) % 630 + 6, y = 392 + (i * 53) % 78;
        ell(g, x, y, 6.4, 2); g.stroke();
        g.beginPath(); g.moveTo(x, y - 2); g.lineTo(x - 2.4, y - 8); g.stroke();
        g.beginPath(); g.moveTo(x + 2, y - 2); g.lineTo(x + 4.4, y - 7); g.stroke();
      }
    }));

    /* Pigeons sheltering on ledges and wires */
    for (var pg = 0; pg < 14; pg++) {
      (function (x, y) {
        els.push(el('pigeon', x, y, 0, 9, [], {}, function (g) {
          g.fillStyle = '#5d6d7a';
          ell(g, 0, 0, 10, 7, -0.2); g.fill();
          circ(g, 8, -6, 4.8); g.fill();
          poly(g, [[12, -7], [18, -4.6], [12, -3]]); g.fill();
          poly(g, [[-9, 1], [-18, 6], [-8, 6]]); g.fill();
          g.fillStyle = '#2c7a6b'; ell(g, 5, -3, 4.4, 3.4, -0.4); g.fill();
        }));
      })(rng.range(20, 620), rng.pick([rng.range(150, 176), rng.range(238, 262), rng.range(96, 128)]));
    }
    /* Extra splash rings on the wet street */
    for (var sp = 0; sp < 16; sp++) {
      (function (x, y) {
        els.push(el('splash', x, y, 0, 12, [], {}, function (g) {
          g.strokeStyle = 'rgba(230,248,255,0.55)'; g.lineWidth = 1.7;
          ell(g, 0, 0, 8.4, 2.6); g.stroke();
          ell(g, 0, 0, 4.2, 1.4); g.stroke();
        }));
      })(rng.range(16, 624), rng.range(384, 470));
    }

    return {
      id: 'mumbai', name: 'Monsoon Street', sub: 'Mumbai in the rains', seed: seed,
      accent: '#f6c945', accent2: '#2a9d8f', pad: 87.31, elements: els
    };
  }

  (TW.scenes.themes = TW.scenes.themes || []).push({
    id: 'mumbai', name: 'Monsoon Street', sub: 'Mumbai', accent: '#f6c945', accent2: '#2a9d8f', build: build
  });
})();

/* ================= World 6: Orbital Garden, a space station ================= */
(function () {
  'use strict';
  var TW = window.TW, h = TW.scenes._helpers;
  var el = h.el, rr = h.rr, circ = h.circ, ell = h.ell, poly = h.poly, face = h.face, glow = h.glow, text = h.text;

  function build(seed) {
    var rng = TW.rng.make(seed + '::station');
    var els = [];
    els.push(h.backdrop([[0, '#2a3350'], [0.6, '#1d2742'], [1, '#141b30']]));

    /* Wall panels with rivets */
    els.push(el('wall panels', 0, 0, 0, 2, [], {}, function (g) {
      g.strokeStyle = 'rgba(160,180,230,0.16)'; g.lineWidth = 2;
      for (var x = 80; x < 640; x += 80) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 480); g.stroke(); }
      for (var y = 80; y < 480; y += 80) { g.beginPath(); g.moveTo(0, y); g.lineTo(640, y); g.stroke(); }
      g.fillStyle = 'rgba(200,215,255,0.4)';
      for (var rx = 12; rx < 640; rx += 80) for (var ry = 12; ry < 480; ry += 80) {
        circ(g, rx, ry, 2.4); g.fill();
      }
      /* Floor deck */
      g.fillStyle = h.gradV(g, 404, 480, [[0, '#232e4e'], [1, '#141b30']]);
      g.fillRect(0, 404, 640, 76);
      g.strokeStyle = 'rgba(125,211,252,0.35)'; g.lineWidth = 2.4;
      g.beginPath(); g.moveTo(0, 404); g.lineTo(640, 404); g.stroke();
      g.fillStyle = 'rgba(255,209,102,0.75)';
      for (var s = 0; s < 12; s++) {
        g.save(); g.translate(26 + s * 54, 448); g.rotate(-0.5);
        g.fillRect(-13, -3.4, 26, 6.8); g.restore();
      }
    }));

    /* The great viewport: Earth, stars, a satellite */
    els.push(el('the viewport', 320, 168, 150, 6, [], {}, function (g) {
      g.fillStyle = '#0b1026';
      circ(g, 0, 0, 138); g.fill();
      g.save(); circ(g, 0, 0, 132); g.clip();
      var space = h.gradV(g, -132, 132, [[0, '#05081c'], [1, '#101c44']]);
      g.fillStyle = space; g.fillRect(-132, -132, 264, 264);
      g.restore();
      g.strokeStyle = '#8fa3cc'; g.lineWidth = 13;
      circ(g, 0, 0, 138); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2.4;
      circ(g, 0, 0, 131); g.stroke();
      g.fillStyle = '#cdd9f5';
      for (var i = 0; i < 16; i++) {
        var a = (i / 16) * Math.PI * 2;
        circ(g, Math.cos(a) * 138, Math.sin(a) * 138, 3.6); g.fill();
      }
    }));
    var vpStars = [];
    for (var vs = 0; vs < 70; vs++) {
      var ang = rng.range(0, Math.PI * 2), rad = Math.sqrt(rng.next()) * 124;
      vpStars.push([320 + Math.cos(ang) * rad, 168 + Math.sin(ang) * rad, rng.range(0.7, 2.1)]);
    }
    els.push(el('viewport stars', 0, 0, 0, 7, [], {}, function (g) {
      vpStars.forEach(function (s) {
        g.globalAlpha = 0.55 + (s[2] / 4);
        g.fillStyle = '#ffffff'; circ(g, s[0], s[1], s[2]); g.fill();
      });
      g.globalAlpha = 1;
    }));
    els.push(el('the Earth', 268, 224, 84, 8, ['pattern', 'resize'],
      { pattern: 0 }, function (g, e) {
        g.save(); circ(g, 0, 0, 80); g.clip();
        var ocean = h.gradR(g, -26, -30, 118, [[0, '#6fd3f2'], [0.55, '#2a7fd4'], [1, '#144a8a']]);
        g.fillStyle = ocean; g.fillRect(-80, -80, 160, 160);
        g.fillStyle = '#3fae6a';
        if (e.p.pattern === 0) {
          ell(g, -30, -28, 36, 24, -0.4); g.fill();
          ell(g, 26, 6, 30, 38, 0.5); g.fill();
          ell(g, -8, 44, 26, 16, 0.2); g.fill();
          ell(g, 48, -42, 20, 13, -0.3); g.fill();
        } else {
          ell(g, 18, -34, 38, 22, 0.3); g.fill();
          ell(g, -38, 14, 28, 34, -0.5); g.fill();
          ell(g, 30, 48, 24, 15, -0.2); g.fill();
          ell(g, -52, -44, 18, 12, 0.4); g.fill();
        }
        g.fillStyle = 'rgba(255,255,255,0.82)';
        ell(g, -18, -44, 34, 10, -0.24); g.fill();
        ell(g, 30, 26, 38, 11, 0.3); g.fill();
        ell(g, -40, 30, 26, 8, 0.1); g.fill();
        ell(g, 6, -6, 22, 7, -0.5); g.fill();
        var shadeGrad = h.gradR(g, -30, -34, 150, [[0.55, 'rgba(0,0,30,0)'], [1, 'rgba(0,0,34,0.55)']]);
        g.fillStyle = shadeGrad; g.fillRect(-80, -80, 160, 160);
        g.restore();
        glow(g, '#6fd3f2', 22, function () {
          g.strokeStyle = 'rgba(140,220,255,0.75)'; g.lineWidth = 3;
          circ(g, 0, 0, 80); g.stroke();
        });
      }));
    els.push(el('the satellite', 408, 92, 34, 9, ['rotate', 'remove', 'shadow'],
      { shadow: false, shadowAlpha: 0.5, shadowDy: 40 }, function (g) {
        g.fillStyle = '#2a4d8f';
        rr(g, -56, -13, 40, 26, 3); g.fill();
        rr(g, 16, -13, 40, 26, 3); g.fill();
        g.strokeStyle = 'rgba(160,200,255,0.7)'; g.lineWidth = 1.6;
        for (var i = 0; i < 4; i++) {
          g.beginPath(); g.moveTo(-56 + i * 10, -13); g.lineTo(-56 + i * 10, 13); g.stroke();
          g.beginPath(); g.moveTo(16 + i * 10, -13); g.lineTo(16 + i * 10, 13); g.stroke();
        }
        g.fillStyle = '#d8e2f5'; rr(g, -14, -17, 28, 34, 5); g.fill();
        g.fillStyle = '#f6c945'; rr(g, -14, -4, 28, 8, 2); g.fill();
        g.strokeStyle = '#d8e2f5'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(0, 17); g.lineTo(0, 30); g.stroke();
        g.fillStyle = '#d8e2f5';
        g.beginPath(); g.arc(0, 38, 11, Math.PI * 1.08, Math.PI * 1.92); g.closePath(); g.fill();
        glow(g, '#ff5470', 10, function () { g.fillStyle = '#ff5470'; circ(g, 0, -21, 3.8); g.fill(); });
      }));
    els.push(el('the moonlet', 452, 214, 26, 8, ['resize', 'recolor'],
      { c: '#d8dce8', alt: '#f2c6dd' }, function (g, e) {
        glow(g, e.p.c, 14, function () {
          g.fillStyle = h.gradR(g, -8, -8, 30, [[0, '#ffffff'], [1, e.p.c]]);
          circ(g, 0, 0, 21); g.fill();
        });
        g.fillStyle = 'rgba(120,130,160,0.45)';
        circ(g, -6, -4, 5); g.fill(); circ(g, 8, 7, 3.8); g.fill(); circ(g, 11, -9, 2.8); g.fill();
      }));

    /* Hydroponics bay — count of sprouts */
    els.push(el('the hydroponics bay', 96, 300, 66, 12, ['count', 'recolor'],
      { count: 6, c: '#34d399', alt: '#ff8ab5' }, function (g, e) {
        g.fillStyle = '#1d2742'; rr(g, -66, -78, 132, 168, 12); g.fill();
        g.strokeStyle = 'rgba(160,180,230,0.4)'; g.lineWidth = 2.4;
        rr(g, -66, -78, 132, 168, 12); g.stroke();
        glow(g, e.p.c, 12, function () {
          g.fillStyle = e.p.c; rr(g, -56, -70, 112, 7, 3.4); g.fill();
        });
        for (var row = 0; row < 3; row++) {
          var y = -34 + row * 48;
          g.fillStyle = '#2a3350'; rr(g, -56, y + 16, 112, 13, 4); g.fill();
          g.fillStyle = 'rgba(125,211,252,0.5)'; rr(g, -56, y + 16, 112, 4.4, 2); g.fill();
          var perRow = Math.ceil(e.p.count / 3);
          for (var i = 0; i < perRow; i++) {
            var x = -40 + i * (80 / Math.max(1, perRow - 1 || 1));
            if (perRow === 1) x = 0;
            g.strokeStyle = '#2c7a4b'; g.lineWidth = 3.4; g.lineCap = 'round';
            g.beginPath(); g.moveTo(x, y + 17); g.quadraticCurveTo(x + 3, y + 2, x, y - 10); g.stroke();
            g.fillStyle = e.p.c;
            ell(g, x - 8, y - 8, 9.4, 5.4, -0.6); g.fill();
            ell(g, x + 8, y - 12, 9.4, 5.4, 0.6); g.fill();
            circ(g, x, y - 17, 5.4); g.fill();
          }
        }
        text(g, 'HYDROPONICS', 0, 80, 11, '#9fb4e8');
      }));

    /* Console screens with live graphs — pattern */
    els.push(el('the console screens', 548, 292, 70, 12, ['pattern', 'count'],
      { pattern: 0, count: 3 }, function (g, e) {
        g.fillStyle = '#1d2742'; rr(g, -74, -92, 148, 196, 12); g.fill();
        g.strokeStyle = 'rgba(160,180,230,0.4)'; g.lineWidth = 2.4;
        rr(g, -74, -92, 148, 196, 12); g.stroke();
        for (var s = 0; s < Math.min(e.p.count, 3); s++) {
          var y = -76 + s * 58;
          g.fillStyle = '#0a1430'; rr(g, -62, y, 124, 48, 6); g.fill();
          g.strokeStyle = 'rgba(125,211,252,0.25)'; g.lineWidth = 1.4;
          for (var gl = 1; gl < 4; gl++) {
            g.beginPath(); g.moveTo(-62, y + gl * 12); g.lineTo(62, y + gl * 12); g.stroke();
          }
          var cols = ['#34d399', '#ffd166', '#ff8ab5'];
          g.strokeStyle = cols[s]; g.lineWidth = 2.8; g.lineJoin = 'round';
          g.beginPath();
          for (var x = -56; x <= 56; x += 8) {
            var wave = e.p.pattern === 0
              ? Math.sin(x / 13 + s * 2) * 13
              : Math.sin(x / 7 + s) * 6 + ((x + 56) % 32 < 16 ? -9 : 9);
            var yy = y + 24 + wave;
            if (x === -56) g.moveTo(x, yy); else g.lineTo(x, yy);
          }
          g.stroke();
          g.fillStyle = cols[s]; circ(g, 56, y + 24 + (e.p.pattern === 0 ? Math.sin(56 / 13 + s * 2) * 13 : 3), 3.6); g.fill();
        }
        /* Buttons row */
        ['#ff5470', '#ffd21f', '#34d399', '#22d3ee', '#c084fc'].forEach(function (bc, i) {
          glow(g, bc, 7, function () { g.fillStyle = bc; circ(g, -44 + i * 22, 88, 6); g.fill(); });
        });
      }));

    /* Pipes overhead with valve wheels */
    els.push(el('the pipes', 0, 0, 0, 10, [], {}, function (g) {
      var pipeCols = ['#5a6b94', '#7183ad', '#4a5a80'];
      pipeCols.forEach(function (col, i) {
        var y = 22 + i * 17;
        g.fillStyle = col; g.fillRect(0, y, 640, 11);
        g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(0, y + 1.6, 640, 3);
        g.fillStyle = 'rgba(0,0,0,0.3)';
        for (var x = 60; x < 640; x += 120) g.fillRect(x, y - 2, 9, 15);
      });
    }));
    els.push(el('the valve wheel', 196, 66, 27, 14, ['rotate', 'recolor'],
      { c: '#e64545', alt: '#f6c945' }, function (g, e) {
        g.strokeStyle = e.p.c; g.lineWidth = 6;
        circ(g, 0, 0, 21); g.stroke();
        g.lineWidth = 4.6;
        for (var i = 0; i < 4; i++) {
          var a = (i / 4) * Math.PI * 2 + 0.4;
          g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * 21, Math.sin(a) * 21); g.stroke();
        }
        g.fillStyle = '#d8e2f5'; circ(g, 0, 0, 6); g.fill();
      }));
    els.push(el('the pressure gauge', 452, 66, 25, 14, ['rotate', 'remove'],
      {}, function (g) {
        glow(g, '#ffffff', 8, function () {
          g.fillStyle = '#f4f6ff'; circ(g, 0, 0, 22); g.fill();
        });
        g.strokeStyle = '#2a3350'; g.lineWidth = 3.4; circ(g, 0, 0, 22); g.stroke();
        for (var i = 0; i <= 6; i++) {
          var a = Math.PI * 0.75 + (i / 6) * Math.PI * 1.5;
          g.strokeStyle = i > 4 ? '#e64545' : '#2a3350'; g.lineWidth = 2.4;
          g.beginPath();
          g.moveTo(Math.cos(a) * 15, Math.sin(a) * 15);
          g.lineTo(Math.cos(a) * 19.4, Math.sin(a) * 19.4);
          g.stroke();
        }
        g.strokeStyle = '#e64545'; g.lineWidth = 3.2; g.lineCap = 'round';
        g.beginPath(); g.moveTo(0, 0); g.lineTo(11, -11); g.stroke();
        g.fillStyle = '#2a3350'; circ(g, 0, 0, 3.6); g.fill();
      }));

    /* Astronaut, floating, with expression */
    els.push(el('the astronaut', 212, 330, 52, 17, ['expression', 'rotate', 'remove'],
      { face: 1 }, function (g, e) {
        g.fillStyle = 'rgba(10,16,40,0.45)'; ell(g, 6, 74, 42, 8); g.fill();
        /* Legs + boots */
        g.strokeStyle = '#e8ecf7'; g.lineWidth = 17; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-11, 26); g.quadraticCurveTo(-20, 48, -14, 64); g.stroke();
        g.beginPath(); g.moveTo(13, 26); g.quadraticCurveTo(26, 44, 34, 54); g.stroke();
        g.fillStyle = '#ff7847';
        ell(g, -13, 68, 13, 7.4); g.fill();
        ell(g, 38, 57, 13, 7.4, 0.5); g.fill();
        /* Backpack + torso */
        g.fillStyle = '#b9c6e2'; rr(g, -38, -34, 22, 56, 8); g.fill();
        g.fillStyle = '#8fa3cc';
        circ(g, -27, -20, 5); g.fill(); circ(g, -27, -4, 5); g.fill();
        var suit = h.gradV(g, -38, 38, [[0, '#ffffff'], [1, '#c3cfe8']]);
        g.fillStyle = suit; rr(g, -26, -38, 54, 70, 17); g.fill();
        g.fillStyle = '#ff7847'; rr(g, -26, 16, 54, 9, 4); g.fill();
        /* Chest unit */
        g.fillStyle = '#2a3350'; rr(g, -13, -16, 30, 26, 5); g.fill();
        ['#ff5470', '#34d399', '#ffd21f'].forEach(function (bc, i) {
          g.fillStyle = bc; circ(g, -5 + i * 10, -7, 3.4); g.fill();
        });
        g.fillStyle = '#7dd3fc'; rr(g, -8, 1, 20, 6, 2); g.fill();
        /* Arms: one waving */
        g.strokeStyle = '#e8ecf7'; g.lineWidth = 15;
        g.beginPath(); g.moveTo(-24, -22); g.quadraticCurveTo(-46, -6, -44, 18); g.stroke();
        g.beginPath(); g.moveTo(26, -24); g.quadraticCurveTo(50, -40, 52, -62); g.stroke();
        g.fillStyle = '#ff7847';
        circ(g, -44, 22, 9.4); g.fill(); circ(g, 53, -66, 9.4); g.fill();
        /* Helmet */
        glow(g, '#bfe9ff', 13, function () {
          g.fillStyle = 'rgba(190,230,255,0.28)';
          circ(g, 2, -58, 27); g.fill();
        });
        g.fillStyle = '#f2c9a4'; circ(g, 2, -56, 17); g.fill();
        g.fillStyle = '#4a2c1a';
        g.beginPath(); g.arc(2, -62, 17, Math.PI * 1.02, Math.PI * 1.98); g.fill();
        g.save(); g.translate(2, -54); face(g, e.p.face, 12.4, '#4a2c1a'); g.restore();
        g.strokeStyle = '#e8ecf7'; g.lineWidth = 5;
        circ(g, 2, -58, 27); g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.75)';
        ell(g, -11, -72, 9, 4.6, -0.6); g.fill();
      }));

    /* Robot assistant */
    els.push(el('the robot assistant', 430, 400, 42, 18, ['expression', 'recolor', 'added'],
      { c: '#7dd3fc', alt: '#ffb35c', face: 0 }, function (g, e) {
        g.fillStyle = 'rgba(10,16,40,0.5)'; ell(g, 2, 52, 36, 7); g.fill();
        g.fillStyle = '#2a3350';
        ell(g, 0, 40, 26, 12); g.fill();
        g.fillStyle = '#8fa3cc';
        circ(g, -16, 44, 7); g.fill(); circ(g, 16, 44, 7); g.fill();
        var body = h.gradV(g, -6, 38, [[0, '#e8ecf7'], [1, '#a9badd']]);
        g.fillStyle = body; rr(g, -25, -8, 50, 48, 14); g.fill();
        g.fillStyle = e.p.c; rr(g, -25, 24, 50, 9, 4); g.fill();
        g.fillStyle = '#ff5470'; circ(g, 0, 12, 6); g.fill();
        g.strokeStyle = '#c3cfe8'; g.lineWidth = 10; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-25, 4); g.quadraticCurveTo(-42, 14, -40, 30); g.stroke();
        g.beginPath(); g.moveTo(25, 4); g.quadraticCurveTo(44, -4, 46, -20); g.stroke();
        g.fillStyle = '#e8ecf7';
        circ(g, -40, 33, 7.4); g.fill(); circ(g, 46, -24, 7.4); g.fill();
        /* Head */
        g.fillStyle = body; rr(g, -27, -52, 54, 44, 15); g.fill();
        g.fillStyle = '#0a1430'; rr(g, -21, -46, 42, 32, 10); g.fill();
        g.save(); g.translate(0, -30); face(g, e.p.face, 13, e.p.c); g.restore();
        g.strokeStyle = '#c3cfe8'; g.lineWidth = 3.4;
        g.beginPath(); g.moveTo(0, -52); g.lineTo(0, -66); g.stroke();
        glow(g, e.p.c, 10, function () { g.fillStyle = e.p.c; circ(g, 0, -70, 5.6); g.fill(); });
        g.fillStyle = e.p.c;
        rr(g, -33, -38, 7, 18, 3.4); g.fill();
        rr(g, 26, -38, 7, 18, 3.4); g.fill();
      }));

    /* Hologram planet, crates, flag, warning sign, floating tools */
    els.push(el('the hologram', 320, 396, 44, 16, ['pattern', 'reflection', 'shadow'],
      { pattern: 0, reflect: false, reflectDy: 52, shadow: true, shadowAlpha: 0.4, shadowDy: 52 }, function (g, e) {
        g.fillStyle = '#2a3350';
        poly(g, [[-34, 48], [-24, 30], [24, 30], [34, 48]]); g.fill();
        glow(g, '#22d3ee', 14, function () {
          g.fillStyle = '#22d3ee'; ell(g, 0, 30, 25, 6.4); g.fill();
        });
        g.fillStyle = 'rgba(34,211,238,0.16)';
        poly(g, [[-24, 30], [24, 30], [13, -26], [-13, -26]]); g.fill();
        glow(g, '#22d3ee', 16, function () {
          g.strokeStyle = 'rgba(125,240,255,0.95)'; g.lineWidth = 2.4;
          circ(g, 0, -26, 27); g.stroke();
          for (var i = -2; i <= 2; i++) {
            g.beginPath(); g.ellipse(0, -26, Math.abs(i) * 11 + 4, 27, 0, 0, Math.PI * 2); g.stroke();
            g.beginPath(); g.ellipse(0, -26 + i * 11, 27, 6.4, 0, 0, Math.PI * 2); g.stroke();
          }
          g.beginPath(); g.ellipse(0, -20, 44, 11, -0.32, 0, Math.PI * 2); g.stroke();
        });
        if (e.p.pattern === 1) {
          g.fillStyle = '#ffd166';
          h.star(g, 30, -52, 8, 5); g.fill();
          h.star(g, -34, -40, 6, 5); g.fill();
        }
      }));
    els.push(el('the supply crates', 96, 438, 40, 15, ['swap', 'count'],
      { count: 3 }, function (g, e) {
        var spots = [[-26, 12], [22, 12], [-2, -22], [34, -18]];
        var cols = ['#5a6b94', '#7183ad', '#4a7a6b', '#8a6b4a'];
        for (var i = 0; i < Math.min(e.p.count, 4); i++) {
          g.fillStyle = cols[i];
          rr(g, spots[i][0] - 23, spots[i][1] - 19, 46, 38, 5); g.fill();
          g.strokeStyle = 'rgba(10,16,40,0.55)'; g.lineWidth = 2.6;
          rr(g, spots[i][0] - 23, spots[i][1] - 19, 46, 38, 5); g.stroke();
          g.beginPath();
          g.moveTo(spots[i][0] - 23, spots[i][1]); g.lineTo(spots[i][0] + 23, spots[i][1]);
          g.stroke();
          g.fillStyle = '#ffd166';
          g.fillRect(spots[i][0] - 5, spots[i][1] - 5, 10, 10);
        }
      }));
    els.push(el('the mission flag', 548, 424, 36, 15, ['swap', 'pattern', 'mirror'],
      { pattern: 0 }, function (g, e) {
        g.fillStyle = 'rgba(10,16,40,0.5)'; ell(g, 2, 44, 30, 6); g.fill();
        g.strokeStyle = '#c3cfe8'; g.lineWidth = 4.6; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-22, 44); g.lineTo(-22, -46); g.stroke();
        g.fillStyle = '#2a4d8f';
        g.beginPath();
        g.moveTo(-22, -46);
        g.quadraticCurveTo(8, -54, 38, -42);
        g.quadraticCurveTo(8, -32, -22, -22);
        g.closePath(); g.fill();
        if (e.p.pattern === 0) {
          g.fillStyle = '#ffd166'; h.star(g, 2, -37, 9.4, 5); g.fill();
        } else {
          g.fillStyle = '#ffffff'; circ(g, 2, -37, 8.4); g.fill();
          g.strokeStyle = '#ffd166'; g.lineWidth = 2.6;
          g.beginPath(); g.ellipse(2, -37, 15, 4.6, -0.3, 0, Math.PI * 2); g.stroke();
        }
        g.fillStyle = '#ffd166'; circ(g, -22, -49, 4.6); g.fill();
        g.fillStyle = '#2a3350'; ell(g, -22, 44, 17, 6); g.fill();
      }));
    els.push(el('the warning sign', 140, 128, 32, 13, ['mirror', 'recolor'],
      { c: '#ffd21f', alt: '#ff7847' }, function (g, e) {
        glow(g, e.p.c, 9, function () {
          g.fillStyle = e.p.c;
          poly(g, [[0, -30], [30, 22], [-30, 22]]); g.fill();
        });
        g.strokeStyle = '#2a2110'; g.lineWidth = 3.4; g.lineJoin = 'round';
        poly(g, [[0, -30], [30, 22], [-30, 22]]); g.stroke();
        text(g, '!', 0, 4, 34, '#2a2110');
        g.fillStyle = '#2a3350'; rr(g, -30, 27, 60, 17, 4); g.fill();
        text(g, 'AIRLOCK', 0, 35.5, 11, '#ffd166');
      }));
    els.push(el('the floating wrench', 492, 168, 26, 16, ['rotate', 'added', 'remove'],
      {}, function (g) {
        g.strokeStyle = '#c3cfe8'; g.lineWidth = 9; g.lineCap = 'round';
        g.beginPath(); g.moveTo(-16, 18); g.lineTo(10, -8); g.stroke();
        g.strokeStyle = '#e8ecf7'; g.lineWidth = 8;
        g.beginPath(); g.arc(17, -15, 11, Math.PI * 0.7, Math.PI * 2.15); g.stroke();
        g.fillStyle = '#8fa3cc'; circ(g, -18, 20, 6.4); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.8)';
        h.star(g, -26, -14, 5, 4, 0.35); g.fill();
        h.star(g, 24, 14, 4, 4, 0.35); g.fill();
      }));
    els.push(el('the potted sprout', 596, 362, 28, 15, ['resize', 'expression'],
      { face: 1 }, function (g, e) {
        g.fillStyle = '#b5541e';
        poly(g, [[-17, 6], [17, 6], [12, 34], [-12, 34]]); g.fill();
        g.fillStyle = '#8a3f14'; rr(g, -19, -2, 38, 10, 3); g.fill();
        g.strokeStyle = '#2c7a4b'; g.lineWidth = 4.4; g.lineCap = 'round';
        g.beginPath(); g.moveTo(0, -2); g.quadraticCurveTo(2, -18, 0, -28); g.stroke();
        g.fillStyle = '#34d399';
        ell(g, -13, -24, 13, 7, -0.6); g.fill();
        ell(g, 13, -30, 13, 7, 0.6); g.fill();
        g.save(); g.translate(0, -14); face(g, e.p.face, 8, '#14532d'); g.restore();
      }));

    /* Ceiling light strips — shadow/light */
    els.push(el('the ceiling lights', 320, 96, 120, 11, ['shadow', 'count'],
      { count: 3, shadow: true, shadowAlpha: 0.3, shadowDy: 130 }, function (g, e) {
        for (var i = 0; i < Math.min(e.p.count, 4); i++) {
          var x = -120 + i * 80;
          if (e.p.count === 3) x = -110 + i * 110;
          glow(g, '#bfe9ff', 16, function () {
            g.fillStyle = '#eaf7ff'; rr(g, x - 34, -5, 68, 10, 5); g.fill();
          });
          g.fillStyle = 'rgba(190,230,255,0.13)';
          poly(g, [[x - 34, 5], [x + 34, 5], [x + 58, 74], [x - 58, 74]]); g.fill();
        }
      }));

    /* Indicator lights blinking across the wall panels */
    var lightCols = ['#34d399', '#ffd166', '#ff8ab5', '#7dd3fc'];
    for (var li = 0; li < 40; li++) {
      (function (x, y, col) {
        els.push(el('indicator light', x, y, 0, 4, [], {}, function (g) {
          glow(g, col, 6, function () { g.fillStyle = col; circ(g, 0, 0, 2.7); g.fill(); });
        }));
      })(rng.range(16, 624), rng.range(84, 396), lightCols[li % 4]);
    }
    /* Dust motes drifting in the cabin light */
    for (var dm = 0; dm < 26; dm++) {
      (function (x, y, r) {
        els.push(el('dust mote', x, y, 0, 20, [], {}, function (g) {
          g.globalAlpha = 0.4; g.fillStyle = '#eaf7ff';
          circ(g, 0, 0, r); g.fill(); g.globalAlpha = 1;
        }));
      })(rng.range(10, 630), rng.range(70, 430), rng.range(0.8, 1.9));
    }

    return {
      id: 'station', name: 'Orbital Garden', sub: 'A space station, in bloom', seed: seed,
      accent: '#7dd3fc', accent2: '#ff7847', pad: 164.81, elements: els
    };
  }

  (TW.scenes.themes = TW.scenes.themes || []).push({
    id: 'station', name: 'Orbital Garden', sub: 'Space station', accent: '#7dd3fc', accent2: '#ff7847', build: build
  });

  /* ---------- registry ---------- */
  TW.scenes.themeById = function (id) {
    var list = TW.scenes.themes || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0];
  };
  TW.scenes.build = function (themeId, seed) {
    return TW.scenes.themeById(themeId).build(seed);
  };
})();
