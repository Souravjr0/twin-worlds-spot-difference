/* Divergence — particle bursts, score floaters and ceremony confetti.
   Particles live in panel-logical coordinates (640x480) so the same burst
   can be mirrored onto both worlds. */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});

  function makeSystem(reducedMotion) {
    var parts = [];
    var floaters = [];
    return {
      burst: function (x, y, colors, count, rng) {
        if (reducedMotion()) count = Math.min(count, 6);
        var rand = rng ? rng.next : Math.random;
        for (var i = 0; i < count; i++) {
          var angle = rand() * Math.PI * 2;
          var speed = 40 + rand() * 190;
          parts.push({
            x: x, y: y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 70,
            life: 0, maxLife: 0.55 + rand() * 0.65,
            size: 2 + rand() * 4.5,
            color: colors[Math.floor(rand() * colors.length)],
            shape: rand() < 0.3 ? 'ring' : (rand() < 0.5 ? 'spark' : 'dot'),
            rot: rand() * Math.PI
          });
        }
      },
      floater: function (x, y, text, color) {
        floaters.push({ x: x, y: y, text: text, color: color || '#ffd166', life: 0, maxLife: 1.15 });
      },
      update: function (dt) {
        var i;
        for (i = parts.length - 1; i >= 0; i--) {
          var p = parts[i];
          p.life += dt;
          if (p.life >= p.maxLife) { parts.splice(i, 1); continue; }
          p.vy += 330 * dt;
          p.vx *= (1 - 1.6 * dt);
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rot += dt * 6;
        }
        for (i = floaters.length - 1; i >= 0; i--) {
          floaters[i].life += dt;
          floaters[i].y -= 44 * dt;
          if (floaters[i].life >= floaters[i].maxLife) floaters.splice(i, 1);
        }
      },
      draw: function (g) {
        parts.forEach(function (p) {
          var t = 1 - p.life / p.maxLife;
          g.save();
          g.globalAlpha = Math.max(0, t);
          g.translate(p.x, p.y);
          g.rotate(p.rot);
          g.fillStyle = p.color;
          g.strokeStyle = p.color;
          if (p.shape === 'dot') {
            g.beginPath(); g.arc(0, 0, p.size * t + 0.6, 0, Math.PI * 2); g.fill();
          } else if (p.shape === 'ring') {
            g.lineWidth = 1.6;
            g.beginPath(); g.arc(0, 0, p.size * (1.6 - t), 0, Math.PI * 2); g.stroke();
          } else {
            g.fillRect(-p.size, -1.1, p.size * 2, 2.2);
          }
          g.restore();
        });
        floaters.forEach(function (f) {
          var t = 1 - f.life / f.maxLife;
          g.save();
          g.globalAlpha = Math.min(1, t * 1.6);
          g.font = '800 21px "Avenir Next", "Segoe UI", system-ui, sans-serif';
          g.textAlign = 'center';
          g.lineWidth = 4; g.strokeStyle = 'rgba(8,10,24,0.85)';
          g.strokeText(f.text, f.x, f.y);
          g.fillStyle = f.color;
          g.fillText(f.text, f.x, f.y);
          g.restore();
        });
      },
      active: function () { return parts.length > 0 || floaters.length > 0; },
      clear: function () { parts.length = 0; floaters.length = 0; }
    };
  }

  /* Full-screen confetti for the level-complete ceremony. */
  function confetti(canvas, colors, seed) {
    var g = canvas.getContext('2d');
    var rng = TW.rng.make(seed || 'confetti');
    var W = canvas.width = canvas.clientWidth || window.innerWidth;
    var H = canvas.height = canvas.clientHeight || window.innerHeight;
    var pieces = [];
    for (var i = 0; i < 170; i++) {
      pieces.push({
        x: rng.range(0, W), y: rng.range(-H * 0.55, -10),
        w: rng.range(5, 11), h: rng.range(8, 16),
        vy: rng.range(90, 230), vx: rng.range(-46, 46),
        rot: rng.range(0, Math.PI * 2), vr: rng.range(-4, 4),
        color: colors[i % colors.length], sway: rng.range(0, Math.PI * 2)
      });
    }
    var start = performance.now();
    var last = start;
    var stopped = false;
    function frame(now) {
      if (stopped) return;
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      g.clearRect(0, 0, W, H);
      var alive = false;
      pieces.forEach(function (p) {
        p.sway += dt * 3;
        p.x += (p.vx + Math.sin(p.sway) * 42) * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        if (p.y < H + 24) alive = true;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.rot);
        g.fillStyle = p.color;
        g.globalAlpha = 0.92;
        g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.sin(p.sway)) + 1.5);
        g.restore();
      });
      if (alive && now - start < 7000) requestAnimationFrame(frame);
      else g.clearRect(0, 0, W, H);
    }
    requestAnimationFrame(frame);
    return { stop: function () { stopped = true; g.clearRect(0, 0, W, H); } };
  }

  TW.particles = { makeSystem: makeSystem, confetti: confetti };
})();
