/* Divergence — Twin Worlds: game controller.
 * State machine for menu / play / pause / ceremony, the render loop
 * (pre-rendered scene plates + animated overlays), input (mouse, touch,
 * keyboard crosshairs, magnifier lens), scoring, combos, hints, modes
 * (campaign, blitz, zen, daily seed, two-player duel), achievements and
 * deterministic screenshot states via ?shot=menu|play|duel|complete.
 */
(function () {
  'use strict';
  var TW = window.TW;
  var $ = TW.ui.$;
  var ease = TW.easing.ease;

  var params = new URLSearchParams(window.location.search);
  var shot = params.get('shot');
  var shotSeed = params.get('seed') || '7';
  if (shot) document.body.classList.add('shot');

  var reducedMotion = function () { return TW.storage.data.settings.reducedMotion; };
  var particles = TW.particles.makeSystem(reducedMotion);

  var state = {
    screen: 'menu',
    mode: 'campaign',
    levelIndex: 0,
    themeId: 'tokyo',
    seed: 'campaign-1',
    scene: null,
    alteredScene: null,
    diffs: [],
    score: 0,
    combo: 0,
    bestCombo: 0,
    multiplier: 1,
    timeLeft: 0,
    timeTotal: 0,
    elapsed: 0,
    playing: false,
    paused: false,
    finished: false,
    hintsUsed: 0,
    hintsLeft: 3,
    hintCosts: [50, 100, 200, 350],
    misclicks: 0,
    clicks: 0,
    blitzChain: 0,
    duel: { p1: 0, p2: 0 },
    duelLock: { p1: 0, p2: 0 },
    lensOn: false,
    lensPos: { x: 470, y: 330 },
    crosshair: { x: 320, y: 240, visible: false },
    crossP1: { x: 220, y: 240, visible: false },
    crossP2: { x: 420, y: 240, visible: false },
    hintPulse: null,
    misclickMarks: [],
    lastTickSecond: -1,
    confetti: null
  };

  var offLeft = document.createElement('canvas');
  var offRight = document.createElement('canvas');
  offLeft.width = offRight.width = 960;
  offLeft.height = offRight.height = 720;

  /* ---------------- screen management ---------------- */
  function showScreen(name) {
    state.screen = name;
    $('screen-menu').classList.toggle('hidden', name !== 'menu');
    $('screen-play').classList.toggle('hidden', name !== 'play');
    window.scrollTo(0, 0);
  }
  function setAccent(accent, accent2) {
    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--accent-2', accent2);
  }
  function goMenu() {
    state.playing = false;
    state.paused = false;
    TW.audio.stopPad();
    $('overlayComplete').classList.add('hidden');
    $('overlayPause').classList.add('hidden');
    if (state.confetti) { state.confetti.stop(); state.confetti = null; }
    setAccent('#ff4d8d', '#22d3ee');
    TW.ui.renderMenu();
    showScreen('menu');
  }

  /* ---------------- starting a round ---------------- */
  function startRound(config) {
    state.mode = config.mode;
    state.levelIndex = config.levelIndex || 0;
    state.themeId = config.themeId;
    state.seed = config.seed;
    if (!config.keepScore) state.score = 0;
    if (!config.keepChain) state.blitzChain = 0;
    state.combo = 0;
    state.bestCombo = 0;
    state.multiplier = 1;
    state.misclicks = 0;
    state.clicks = 0;
    state.hintsUsed = 0;
    state.hintsLeft = config.mode === 'zen' ? Infinity : config.mode === 'duel' ? 0 : config.mode === 'blitz' ? 2 : 3;
    state.timeTotal = config.time;
    state.timeLeft = config.time;
    state.elapsed = 0;
    state.duel = { p1: 0, p2: 0 };
    state.duelLock = { p1: 0, p2: 0 };
    state.hintPulse = null;
    state.misclickMarks = [];
    state.finished = false;
    state.paused = false;
    state.lastTickSecond = -1;
    particles.clear();
    TW.easing.clear();

    state.scene = TW.scenes.build(config.themeId, config.seed);
    var gen = TW.diffs.generate(state.scene, config.seed, config.diffs);
    state.alteredScene = gen.alteredScene;
    state.diffs = gen.diffs;

    TW.scenes.render(offLeft, state.scene);
    TW.scenes.render(offRight, state.alteredScene);
    setAccent(state.scene.accent, state.scene.accent2);

    $('hudLevel').textContent = config.title;
    $('hudScene').textContent = state.scene.name + ' · ' + state.scene.sub;
    $('duelBar').classList.toggle('hidden', config.mode !== 'duel');
    $('caseTip').textContent = config.mode === 'duel'
      ? 'Player 1 claims on the Prime World, Player 2 on the Echo. Wrong claims lock you out briefly.'
      : 'Click either world to mark a divergence. Wrong guesses break your combo.';
    TW.ui.renderCaseFile(state.diffs);
    state.playing = true;
    TW.ui.updateHud(state);
    showScreen('play');
    $('overlayComplete').classList.add('hidden');
    if (!shot) {
      TW.audio.unlock();
      TW.audio.startPad(state.scene.pad);
    }
    TW.ui.announce(config.title + '. ' + state.diffs.length + ' divergences to find in ' + state.scene.name + '.');
  }

  function startCampaign(levelIndex) {
    var level = TW.ui.LEVELS[levelIndex];
    startRound({
      mode: 'campaign', levelIndex: levelIndex, themeId: level.theme,
      seed: 'campaign-' + (levelIndex + 1), diffs: level.diffs, time: level.time,
      title: 'Level ' + (levelIndex + 1) + ' — ' + level.title
    });
  }
  function randomTheme() {
    return TW.scenes.themes[Math.floor(Math.random() * TW.scenes.themes.length)].id;
  }
  function startBlitz() {
    startRound({
      mode: 'blitz', themeId: randomTheme(), seed: 'blitz-' + Date.now(),
      diffs: 5, time: 60, title: 'Blitz — chain the worlds'
    });
  }
  function startZen() {
    startRound({
      mode: 'zen', themeId: randomTheme(), seed: 'zen-' + Date.now(),
      diffs: 8, time: 0, title: 'Zen — no clock, no judgement'
    });
  }
  function dailyConfig() {
    var now = new Date();
    var key = now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2) + '-' + ('0' + now.getDate()).slice(-2);
    var dayNum = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
    return {
      mode: 'daily', themeId: TW.scenes.themes[dayNum % TW.scenes.themes.length].id,
      seed: 'daily-' + key, diffs: 8, time: 180,
      title: 'Daily Seed — ' + key
    };
  }
  function startDuel(seed) {
    startRound({
      mode: 'duel', themeId: seed ? 'mumbai' : randomTheme(),
      seed: seed || ('duel-' + Date.now()), diffs: 9, time: 90,
      title: 'Duel — claim the divergences'
    });
  }

  /* ---------------- rendering ---------------- */
  function drawPanel(canvas, offscreen) {
    var g = canvas.getContext('2d');
    var scale = canvas.width / TW.scenes.W;
    g.save();
    g.scale(scale, scale);
    g.drawImage(offscreen, 0, 0, TW.scenes.W, TW.scenes.H);

    var now = performance.now();
    /* Found markers ring both worlds. */
    state.diffs.forEach(function (d) {
      if (!d.found) return;
      var age = Math.min(1, (now - d.foundAt) / 480);
      var pop = shot ? 1 : ease.outBack(age);
      var color = d.foundBy === 1 ? '#22d3ee' : d.foundBy === 2 ? '#ff4d8d' : '#ffd166';
      d.centers.forEach(function (c) {
        var r = (Math.max(24, c.r + 9)) * pop;
        g.save();
        g.translate(c.x, c.y);
        g.strokeStyle = color; g.lineWidth = 3.6;
        g.shadowColor = color; g.shadowBlur = 13;
        g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
        g.shadowBlur = 0;
        g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = 1.7;
        g.beginPath(); g.arc(0, 0, r + 4.6, 0, Math.PI * 2); g.stroke();
        /* Check badge */
        g.fillStyle = color;
        g.beginPath(); g.arc(r * 0.72, -r * 0.72, 10.5, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#10142b'; g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round';
        g.beginPath();
        g.moveTo(r * 0.72 - 4.6, -r * 0.72);
        g.lineTo(r * 0.72 - 1.2, -r * 0.72 + 3.8);
        g.lineTo(r * 0.72 + 5, -r * 0.72 - 3.8);
        g.stroke();
        g.restore();
      });
    });

    /* Hint pulse: a region, never the exact spot. */
    if (state.hintPulse) {
      var hp = state.hintPulse;
      var t = ((now - hp.t0) / 1500) % 1;
      g.save();
      g.strokeStyle = 'rgba(255,209,102,' + (0.85 * (1 - t)) + ')';
      g.lineWidth = 3;
      g.setLineDash([9, 7]);
      g.beginPath(); g.arc(hp.x, hp.y, 34 + t * 62, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
      g.strokeStyle = 'rgba(255,209,102,0.5)';
      g.beginPath(); g.arc(hp.x, hp.y, 92, 0, Math.PI * 2); g.stroke();
      g.restore();
      if (now - hp.t0 > 6000) state.hintPulse = null;
    }

    /* Misclick X marks. */
    state.misclickMarks = state.misclickMarks.filter(function (m) { return now - m.t0 < 650; });
    state.misclickMarks.forEach(function (m) {
      var a = 1 - (now - m.t0) / 650;
      g.save();
      g.translate(m.x, m.y);
      g.strokeStyle = 'rgba(251,113,133,' + a + ')';
      g.lineWidth = 4.4; g.lineCap = 'round';
      g.shadowColor = '#fb7185'; g.shadowBlur = 9;
      g.beginPath();
      g.moveTo(-11, -11); g.lineTo(11, 11);
      g.moveTo(11, -11); g.lineTo(-11, 11);
      g.stroke();
      g.restore();
    });

    /* Keyboard crosshairs. */
    function crosshair(ch, color) {
      if (!ch.visible) return;
      g.save();
      g.translate(ch.x, ch.y);
      g.strokeStyle = color; g.lineWidth = 2.6;
      g.shadowColor = color; g.shadowBlur = 8;
      g.beginPath(); g.arc(0, 0, 17, 0, Math.PI * 2); g.stroke();
      g.beginPath();
      g.moveTo(-26, 0); g.lineTo(-9, 0); g.moveTo(9, 0); g.lineTo(26, 0);
      g.moveTo(0, -26); g.lineTo(0, -9); g.moveTo(0, 9); g.lineTo(0, 26);
      g.stroke();
      g.fillStyle = color;
      g.beginPath(); g.arc(0, 0, 2.6, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    if (state.mode === 'duel') {
      crosshair(state.crossP1, '#22d3ee');
      crosshair(state.crossP2, '#ff4d8d');
    } else {
      crosshair(state.crosshair, '#ffd166');
    }

    particles.draw(g);
    g.restore();
  }

  function drawLens() {
    var show = state.lensOn && state.screen === 'play';
    [['lensLeft', offLeft], ['lensRight', offRight]].forEach(function (pair) {
      var lens = $(pair[0]);
      lens.classList.toggle('hidden', !show);
      if (!show) return;
      lens.style.left = (state.lensPos.x / TW.scenes.W * 100) + '%';
      lens.style.top = (state.lensPos.y / TW.scenes.H * 100) + '%';
      var g = lens.getContext('2d');
      var srcScale = pair[1].width / TW.scenes.W;
      var radius = 56; /* logical units shown in the lens */
      g.clearRect(0, 0, lens.width, lens.height);
      g.save();
      g.beginPath(); g.arc(110, 110, 108, 0, Math.PI * 2); g.clip();
      g.drawImage(pair[1],
        (state.lensPos.x - radius) * srcScale, (state.lensPos.y - radius) * srcScale,
        radius * 2 * srcScale, radius * 2 * srcScale,
        0, 0, lens.width, lens.height);
      /* Ring found markers inside the lens too. */
      var k = lens.width / (radius * 2);
      state.diffs.forEach(function (d) {
        if (!d.found) return;
        d.centers.forEach(function (c) {
          var lx = (c.x - (state.lensPos.x - radius)) * k;
          var ly = (c.y - (state.lensPos.y - radius)) * k;
          if (lx < -60 || lx > 280 || ly < -60 || ly > 280) return;
          g.strokeStyle = '#ffd166'; g.lineWidth = 3.4;
          g.beginPath(); g.arc(lx, ly, Math.max(20, c.r * k), 0, Math.PI * 2); g.stroke();
        });
      });
      g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2;
      g.beginPath();
      g.moveTo(110 - 15, 110); g.lineTo(110 + 15, 110);
      g.moveTo(110, 110 - 15); g.lineTo(110, 110 + 15);
      g.stroke();
      g.restore();
    });
  }

  var lastFrame = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    TW.easing.tick(now);
    if (state.screen !== 'play') return;
    if (state.playing && !state.paused && !shot) {
      state.elapsed += dt;
      if (state.mode !== 'zen') {
        state.timeLeft -= dt;
        var sec = Math.ceil(state.timeLeft);
        if (sec <= 5 && sec > 0 && sec !== state.lastTickSecond) {
          state.lastTickSecond = sec;
          TW.audio.tick();
        }
        if (state.timeLeft <= 0) {
          state.timeLeft = 0;
          onTimeOut();
        }
      }
      TW.ui.updateHud(state);
    }
    particles.update(dt);
    drawPanel($('canvasLeft'), offLeft);
    drawPanel($('canvasRight'), offRight);
    drawLens();
  }

  /* ---------------- gameplay actions ---------------- */
  function unlockAchievement(id) {
    if (TW.storage.unlock(id)) {
      var ach = TW.storage.achievementById(id);
      if (ach) TW.ui.toast('🏆 Achievement — ' + ach.name, ach.desc);
    }
  }

  function attempt(x, y, panel) {
    if (!state.playing || state.paused || state.finished) return;
    var now = performance.now();
    var player = state.mode === 'duel' ? panel : 0;
    if (state.mode === 'duel') {
      var lockUntil = player === 1 ? state.duelLock.p1 : state.duelLock.p2;
      if (now < lockUntil) {
        TW.ui.announce('Player ' + player + ' is locked out for a moment.');
        return;
      }
    }
    state.clicks++;
    var diff = TW.diffs.hitTest(state.diffs, x, y);
    if (diff) {
      diff.found = true;
      diff.foundBy = player;
      diff.foundAt = now;
      state.combo++;
      state.bestCombo = Math.max(state.bestCombo, state.combo);
      state.multiplier = Math.min(5, 1 + (state.combo - 1) * 0.5);
      var gained = Math.round(100 * state.multiplier);
      state.score += gained;
      if (state.mode === 'duel') {
        if (player === 1) state.duel.p1++; else state.duel.p2++;
      }
      if (state.mode === 'blitz') state.timeLeft = Math.min(75, state.timeLeft + 2);
      var c = diff.centers[0];
      var burstColors = player === 1 ? ['#22d3ee', '#ffffff', '#ffd166']
        : player === 2 ? ['#ff4d8d', '#ffffff', '#ffd166']
        : [state.scene.accent, state.scene.accent2, '#ffd166', '#ffffff'];
      particles.burst(c.x, c.y, burstColors, 34);
      particles.floater(c.x, c.y - 34, '+' + gained, '#ffd166');
      if (state.combo >= 3) {
        particles.floater(c.x, c.y - 60, 'COMBO ×' + state.multiplier.toFixed(1), state.scene.accent2);
      }
      TW.audio.find(state.combo - 1);
      TW.storage.data.stats.finds++;
      TW.storage.data.stats.bestCombo = Math.max(TW.storage.data.stats.bestCombo, state.bestCombo);
      TW.storage.save();
      unlockAchievement('first-find');
      if (state.combo >= 5) unlockAchievement('combo-5');
      TW.ui.renderCaseFile(state.diffs);
      var remaining = state.diffs.filter(function (d) { return !d.found; }).length;
      TW.ui.announce(diff.phrase + '. ' + remaining + ' remain.');
      $('caseTip').textContent = '✓ ' + diff.phrase + (remaining ? ' — ' + remaining + ' to go.' : '');
      TW.ui.updateHud(state);
      if (remaining === 0) onAllFound();
    } else {
      state.misclicks++;
      TW.storage.data.stats.misclicks++;
      TW.storage.save();
      state.combo = 0;
      state.multiplier = 1;
      if (state.mode !== 'zen') state.score = Math.max(0, state.score - 25);
      if (state.mode === 'blitz') state.timeLeft = Math.max(0, state.timeLeft - 4);
      if (state.mode === 'duel') {
        if (player === 1) state.duelLock.p1 = now + 1300;
        else state.duelLock.p2 = now + 1300;
      }
      state.misclickMarks.push({ x: x, y: y, t0: now });
      particles.floater(x, y - 26, state.mode === 'zen' ? 'not there' : '−25', '#fb7185');
      TW.audio.misclick();
      if (!reducedMotion()) {
        var panels = $('panels');
        panels.classList.remove('shake');
        void panels.offsetWidth;
        panels.classList.add('shake');
        var stage = (panel === 2 ? $('panelRight') : $('panelLeft')).querySelector('.panel-stage');
        stage.classList.remove('flash-bad');
        void stage.offsetWidth;
        stage.classList.add('flash-bad');
      }
      TW.ui.announce('No divergence there. Combo broken.');
      TW.ui.updateHud(state);
    }
  }

  function useHint() {
    if (!state.playing || state.paused || state.finished) return;
    if (state.hintsLeft <= 0) return;
    var unfound = state.diffs.filter(function (d) { return !d.found; });
    if (!unfound.length) return;
    var diff = unfound[Math.floor(Math.random() * unfound.length)];
    var c = diff.centers[0];
    var angle = Math.random() * Math.PI * 2;
    var dist = 26 + Math.random() * 40;
    state.hintPulse = {
      x: Math.max(70, Math.min(570, c.x + Math.cos(angle) * dist)),
      y: Math.max(70, Math.min(410, c.y + Math.sin(angle) * dist)),
      t0: performance.now()
    };
    if (state.mode !== 'zen') {
      var cost = state.hintCosts[Math.min(state.hintsUsed, state.hintCosts.length - 1)];
      state.score = Math.max(0, state.score - cost);
      particles.floater(state.hintPulse.x, state.hintPulse.y - 70, 'HINT −' + cost, '#ffd166');
    }
    state.hintsUsed++;
    if (state.hintsLeft !== Infinity) state.hintsLeft--;
    TW.audio.hint();
    $('caseTip').textContent = '◎ A ' + diff.label.toLowerCase() + ' divergence hides inside the pulsing region…';
    TW.ui.announce('Hint: a ' + diff.label.toLowerCase() + ' divergence is inside the pulsing region.');
    TW.ui.updateHud(state);
  }

  function accuracy() {
    return state.clicks === 0 ? 1 : state.diffs.filter(function (d) { return d.found; }).length / state.clicks;
  }
  function starRating() {
    var stars = 1;
    if (accuracy() >= 0.78) stars++;
    if (state.hintsUsed === 0 && state.misclicks <= 2) stars++;
    return stars;
  }
  var VERDICTS = [
    'The two worlds agree again — for now.',
    'Sharp eyes. The Echo never stood a chance.',
    'Every quiet change, caught and ringed.',
    'A reconciler of worlds. The painters applaud.',
    'Nothing slipped past you. Almost suspicious.'
  ];

  function celebrate(stars) {
    TW.audio.win();
    for (var i = 0; i < stars; i++) {
      (function (idx) {
        setTimeout(function () { TW.audio.star(idx); }, 260 + idx * 210);
      })(i);
    }
    if (!reducedMotion() && !shot) {
      state.confetti = TW.particles.confetti($('confettiCanvas'),
        [state.scene.accent, state.scene.accent2, '#ffd166', '#ffffff', '#c084fc'],
        state.seed + '-confetti');
    }
  }

  function onAllFound() {
    if (state.mode === 'blitz') {
      state.blitzChain++;
      state.score += 250;
      state.timeLeft = Math.min(75, state.timeLeft + 10);
      if (state.blitzChain >= 3) unlockAchievement('blitz-3');
      TW.ui.toast('⚡ World ' + state.blitzChain + ' cleared', '+250 bonus · +10 seconds · next world incoming');
      TW.audio.win();
      var keepScore = state.score, keepTime = state.timeLeft, chain = state.blitzChain;
      setTimeout(function () {
        if (state.mode !== 'blitz' || !state.playing) return;
        startRound({
          mode: 'blitz', themeId: randomTheme(), seed: 'blitz-' + Date.now(),
          diffs: 5, time: keepTime, title: 'Blitz — world ' + (chain + 1),
          keepScore: true, keepChain: true
        });
        state.score = keepScore;
        state.blitzChain = chain;
        TW.ui.updateHud(state);
      }, 650);
      return;
    }
    finishRound(true);
  }

  function onTimeOut() {
    if (state.finished) return;
    if (state.mode === 'blitz') { finishRound(false); return; }
    finishRound(false);
  }

  function finishRound(won) {
    state.finished = true;
    state.playing = false;
    TW.audio.stopPad();
    var data = TW.storage.data;
    var found = state.diffs.filter(function (d) { return d.found; }).length;
    var stars = won ? starRating() : 0;
    var result;

    if (state.mode === 'campaign') {
      if (won) {
        var prev = data.stars[state.levelIndex] || 0;
        data.stars[state.levelIndex] = Math.max(prev, stars);
        data.unlocked = Math.max(data.unlocked, Math.min(12, state.levelIndex + 2));
        data.stats.levelsCleared++;
        if (state.misclicks === 0) unlockAchievement('perfect');
        if (state.hintsUsed === 0) unlockAchievement('no-hints');
        if (state.timeLeft >= state.timeTotal / 2) unlockAchievement('speedster');
        var cleared = Object.keys(data.stars).filter(function (k) { return data.stars[k] > 0; }).length;
        if (cleared >= 6) unlockAchievement('campaign-6');
        if (cleared >= 12) unlockAchievement('campaign-12');
      }
      result = {
        eyebrow: won ? 'World reconciled' : 'Time ran out',
        title: won ? state.scene.name + ' restored' : state.scene.name + ' still diverges',
        stars: stars,
        stats: [
          ['Score', TW.ui.fmtScore(state.score)],
          ['Found', found + ' / ' + state.diffs.length],
          ['Accuracy', Math.round(accuracy() * 100) + '%'],
          ['Best combo', '×' + Math.min(5, 1 + Math.max(0, state.bestCombo - 1) * 0.5).toFixed(1)]
        ],
        verdict: won ? VERDICTS[Math.floor(Math.random() * VERDICTS.length)]
          : 'The Echo keeps ' + (state.diffs.length - found) + ' secrets. Study the case file and try again.',
        nextLabel: won
          ? (state.levelIndex < 11 ? 'Next world →' : 'Back to menu')
          : 'Try again ↺'
      };
    } else if (state.mode === 'duel') {
      data.stats.duelsPlayed++;
      var winner = state.duel.p1 === state.duel.p2 ? 0 : state.duel.p1 > state.duel.p2 ? 1 : 2;
      if (winner !== 0) unlockAchievement('duel-win');
      result = {
        eyebrow: 'Duel decided',
        title: winner === 0 ? 'A perfect draw' : 'Player ' + winner + ' wins the duel',
        stars: winner === 0 ? 2 : 3,
        stats: [
          ['Player 1', state.duel.p1 + ' claims'],
          ['Player 2', state.duel.p2 + ' claims'],
          ['Found', found + ' / ' + state.diffs.length],
          ['Score', TW.ui.fmtScore(state.score)]
        ],
        verdict: winner === 0
          ? 'Two pairs of eyes, perfectly matched. Rematch?'
          : 'Player ' + winner + ' read the Echo like a book.',
        nextLabel: 'Rematch ⚔'
      };
      stars = result.stars;
      won = true;
    } else if (state.mode === 'blitz') {
      var bestBlitz = data.bestScores.blitz || 0;
      data.bestScores.blitz = Math.max(bestBlitz, state.score);
      result = {
        eyebrow: 'Blitz over',
        title: state.blitzChain + (state.blitzChain === 1 ? ' world' : ' worlds') + ' chained',
        stars: state.blitzChain >= 3 ? 3 : state.blitzChain >= 1 ? 2 : 1,
        stats: [
          ['Score', TW.ui.fmtScore(state.score)],
          ['Best', TW.ui.fmtScore(data.bestScores.blitz)],
          ['Worlds', String(state.blitzChain)],
          ['Accuracy', Math.round(accuracy() * 100) + '%']
        ],
        verdict: state.blitzChain >= 3 ? 'Blitz runner indeed.' : 'The clock is merciless. Chain faster.',
        nextLabel: 'Blitz again ⚡'
      };
      stars = result.stars;
      won = state.blitzChain > 0;
    } else if (state.mode === 'daily') {
      if (won) unlockAchievement('daily');
      result = {
        eyebrow: won ? 'Daily seed reconciled' : 'Daily seed undefeated',
        title: state.scene.name + (won ? ', solved' : ' keeps its secrets'),
        stars: stars,
        stats: [
          ['Score', TW.ui.fmtScore(state.score)],
          ['Found', found + ' / ' + state.diffs.length],
          ['Accuracy', Math.round(accuracy() * 100) + '%'],
          ['Time left', TW.ui.fmtTime(state.timeLeft)]
        ],
        verdict: won ? 'Same worlds for everyone today — and you read them best.'
          : 'Come back tomorrow; a fresh seed awaits.',
        nextLabel: 'Back to menu'
      };
    } else { /* zen */
      result = {
        eyebrow: 'Zen complete',
        title: state.scene.name + ', at peace',
        stars: Math.max(2, stars),
        stats: [
          ['Score', TW.ui.fmtScore(state.score)],
          ['Found', found + ' / ' + state.diffs.length],
          ['Accuracy', Math.round(accuracy() * 100) + '%'],
          ['Time taken', TW.ui.fmtTime(state.elapsed)]
        ],
        verdict: 'No clock, no judgement. Just two worlds, reconciled.',
        nextLabel: 'Another world ☯'
      };
      stars = result.stars;
      won = true;
    }

    TW.storage.save();
    if (won) celebrate(stars); else TW.audio.lose();
    setTimeout(function () { TW.ui.showComplete(result); }, shot ? 0 : 620);
  }

  function nextAction() {
    $('overlayComplete').classList.add('hidden');
    if (state.confetti) { state.confetti.stop(); state.confetti = null; }
    if (state.mode === 'campaign') {
      var won = state.diffs.every(function (d) { return d.found; });
      if (won && state.levelIndex < 11) startCampaign(state.levelIndex + 1);
      else if (won) goMenu();
      else startCampaign(state.levelIndex);
    } else if (state.mode === 'blitz') startBlitz();
    else if (state.mode === 'zen') startZen();
    else if (state.mode === 'duel') startDuel();
    else goMenu();
  }
  function replayAction() {
    $('overlayComplete').classList.add('hidden');
    if (state.confetti) { state.confetti.stop(); state.confetti = null; }
    if (state.mode === 'campaign') startCampaign(state.levelIndex);
    else if (state.mode === 'blitz') startBlitz();
    else if (state.mode === 'zen') startZen();
    else if (state.mode === 'duel') startDuel();
    else startRound(dailyConfig());
  }

  /* ---------------- input ---------------- */
  function canvasPos(canvas, event) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width * TW.scenes.W,
      y: (event.clientY - rect.top) / rect.height * TW.scenes.H
    };
  }
  function bindPanel(canvas, panel) {
    canvas.addEventListener('pointermove', function (event) {
      var pos = canvasPos(canvas, event);
      state.lensPos = pos;
      if (state.mode === 'duel') {
        if (panel === 1) { state.crossP1.x = pos.x; state.crossP1.y = pos.y; }
        else { state.crossP2.x = pos.x; state.crossP2.y = pos.y; }
      } else {
        state.crosshair.x = pos.x; state.crosshair.y = pos.y;
      }
    });
    canvas.addEventListener('click', function (event) {
      TW.audio.unlock();
      var pos = canvasPos(canvas, event);
      state.lensPos = pos;
      attempt(pos.x, pos.y, panel);
    });
    canvas.addEventListener('touchstart', function () { TW.audio.unlock(); }, { passive: true });
  }

  function moveCrosshair(ch, dx, dy) {
    ch.visible = true;
    ch.x = Math.max(14, Math.min(TW.scenes.W - 14, ch.x + dx));
    ch.y = Math.max(14, Math.min(TW.scenes.H - 14, ch.y + dy));
    state.lensPos = { x: ch.x, y: ch.y };
  }

  function bindKeys() {
    document.addEventListener('keydown', function (event) {
      if (state.screen !== 'play') return;
      var key = event.key;
      var step = event.shiftKey ? 26 : 11;
      if (key === 'Escape' || key.toLowerCase() === 'p') {
        togglePause();
        return;
      }
      if (!state.playing || state.paused) return;
      if (key.toLowerCase() === 'h') { useHint(); return; }
      if (key.toLowerCase() === 'l') { setLens(true); return; }
      if (key.toLowerCase() === 'm') { toggleSound(); return; }
      if (state.mode === 'duel') {
        var k = key.toLowerCase();
        if (k === 'w') moveCrosshair(state.crossP1, 0, -step);
        else if (k === 's') moveCrosshair(state.crossP1, 0, step);
        else if (k === 'a') moveCrosshair(state.crossP1, -step, 0);
        else if (k === 'd') moveCrosshair(state.crossP1, step, 0);
        else if (k === 'f') { state.crossP1.visible = true; attempt(state.crossP1.x, state.crossP1.y, 1); }
        else if (key === 'ArrowUp') { moveCrosshair(state.crossP2, 0, -step); event.preventDefault(); }
        else if (key === 'ArrowDown') { moveCrosshair(state.crossP2, 0, step); event.preventDefault(); }
        else if (key === 'ArrowLeft') { moveCrosshair(state.crossP2, -step, 0); event.preventDefault(); }
        else if (key === 'ArrowRight') { moveCrosshair(state.crossP2, step, 0); event.preventDefault(); }
        else if (key === 'Enter') { state.crossP2.visible = true; attempt(state.crossP2.x, state.crossP2.y, 2); }
      } else {
        if (key === 'ArrowUp') { moveCrosshair(state.crosshair, 0, -step); event.preventDefault(); }
        else if (key === 'ArrowDown') { moveCrosshair(state.crosshair, 0, step); event.preventDefault(); }
        else if (key === 'ArrowLeft') { moveCrosshair(state.crosshair, -step, 0); event.preventDefault(); }
        else if (key === 'ArrowRight') { moveCrosshair(state.crosshair, step, 0); event.preventDefault(); }
        else if (key === 'Enter' || key === ' ') {
          if (state.crosshair.visible) {
            attempt(state.crosshair.x, state.crosshair.y, 1);
            event.preventDefault();
          }
        }
      }
    });
    document.addEventListener('keyup', function (event) {
      if (event.key.toLowerCase() === 'l' && !TW.storage.data.settings.lens) setLens(false);
    });
  }

  function setLens(on) {
    state.lensOn = on;
    $('lensBtn').setAttribute('aria-pressed', String(on));
  }
  function togglePause() {
    if (state.screen !== 'play' || state.finished) return;
    state.paused = !state.paused;
    $('overlayPause').classList.toggle('hidden', !state.paused);
    if (state.paused) $('pauseResumeBtn').focus();
    TW.audio.click();
  }
  function toggleSound() {
    var settings = TW.storage.data.settings;
    settings.sound = !settings.sound;
    TW.audio.setEnabled(settings.sound);
    $('soundBtn').setAttribute('aria-pressed', String(settings.sound));
    $('soundBtn').textContent = settings.sound ? '♪' : '∅';
    TW.storage.save();
    if (settings.sound && state.playing) TW.audio.startPad(state.scene.pad);
  }
  function toggleMotion() {
    var settings = TW.storage.data.settings;
    settings.reducedMotion = !settings.reducedMotion;
    applyMotionSetting();
    TW.storage.save();
  }
  function applyMotionSetting() {
    var on = reducedMotion();
    document.body.classList.toggle('reduced-motion', on);
    TW.easing.setReducedMotion(on);
    $('motionBtn').setAttribute('aria-pressed', String(on));
  }

  function bindUi() {
    TW.ui.init({
      onMode: function (mode) {
        TW.audio.unlock(); TW.audio.click();
        if (mode === 'campaign') continueCampaign();
        else if (mode === 'blitz') startBlitz();
        else if (mode === 'zen') startZen();
        else if (mode === 'daily') startRound(dailyConfig());
        else if (mode === 'duel') startDuel();
      },
      onLevel: function (i) { TW.audio.unlock(); TW.audio.click(); startCampaign(i); }
    });
    $('brandBtn').addEventListener('click', function () { TW.audio.click(); goMenu(); });
    $('continueBtn').addEventListener('click', function () { TW.audio.unlock(); continueCampaign(); });
    $('dailyBtn').addEventListener('click', function () { TW.audio.unlock(); startRound(dailyConfig()); });
    $('soundBtn').addEventListener('click', toggleSound);
    $('motionBtn').addEventListener('click', toggleMotion);
    $('helpBtn').addEventListener('click', function () {
      $('overlayHelp').classList.remove('hidden');
      $('helpCloseBtn').focus();
    });
    $('helpCloseBtn').addEventListener('click', function () { $('overlayHelp').classList.add('hidden'); });
    $('hintBtn').addEventListener('click', useHint);
    $('lensBtn').addEventListener('click', function () {
      setLens(!state.lensOn);
      TW.storage.data.settings.lens = state.lensOn;
      TW.storage.save();
      TW.audio.click();
    });
    $('pauseBtn').addEventListener('click', togglePause);
    $('quitBtn').addEventListener('click', goMenu);
    $('pauseResumeBtn').addEventListener('click', togglePause);
    $('pauseQuitBtn').addEventListener('click', goMenu);
    $('completeNextBtn').addEventListener('click', nextAction);
    $('completeReplayBtn').addEventListener('click', replayAction);
    $('completeMenuBtn').addEventListener('click', goMenu);
    document.addEventListener('pointerdown', function () { TW.audio.unlock(); }, { once: true });
  }
  function continueCampaign() {
    var data = TW.storage.data;
    var cleared = Object.keys(data.stars).filter(function (k) { return data.stars[k] > 0; }).length;
    startCampaign(cleared >= 12 ? 0 : Math.min(11, data.unlocked - 1));
  }

  /* ---------------- deterministic screenshot states ---------------- */
  function preFind(count, byPlayers) {
    var now = performance.now() - 2000;
    for (var i = 0; i < count && i < state.diffs.length; i++) {
      state.diffs[i].found = true;
      state.diffs[i].foundAt = now;
      state.diffs[i].foundBy = byPlayers ? (i % 2) + 1 : 0;
    }
    TW.ui.renderCaseFile(state.diffs);
  }
  function staticConfetti() {
    var canvas = $('confettiCanvas');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    var g = canvas.getContext('2d');
    var rng = TW.rng.make('shot-confetti-' + shotSeed);
    var colors = [state.scene.accent, state.scene.accent2, '#ffd166', '#ffffff', '#c084fc'];
    for (var i = 0; i < 190; i++) {
      g.save();
      g.translate(rng.range(0, canvas.width), rng.range(0, canvas.height));
      g.rotate(rng.range(0, Math.PI * 2));
      g.fillStyle = colors[i % colors.length];
      g.globalAlpha = rng.range(0.55, 0.95);
      g.fillRect(-5, -8, rng.range(5, 10), rng.range(8, 15));
      g.restore();
    }
  }
  function setupShot() {
    if (shot === 'menu') {
      TW.ui.renderHero('shot-hero-' + shotSeed);
      TW.ui.renderMenu();
      showScreen('menu');
    } else if (shot === 'play') {
      startRound({
        mode: 'campaign', levelIndex: 0, themeId: 'tokyo',
        seed: 'shot-play-' + shotSeed, diffs: 7, time: 150,
        title: 'Level 1 — First Divergence'
      });
      preFind(3, false);
      state.score = 450;
      state.combo = 3;
      state.bestCombo = 3;
      state.multiplier = 2.0;
      state.timeLeft = 94;
      state.clicks = 4;
      setLens(true);
      /* Lens over the karaoke sign, lit windows and HOTEL sign — bright,
         detail-rich signage so the magnification reads in the screenshot. */
      state.lensPos = { x: 538, y: 288 };
      $('caseTip').textContent = '✓ ' + state.diffs[2].phrase + ' — 4 to go.';
      TW.ui.updateHud(state);
    } else if (shot === 'duel') {
      startDuel('shot-duel-' + shotSeed);
      preFind(4, true);
      state.duel = { p1: 2, p2: 2 };
      state.score = 520;
      state.combo = 2;
      state.multiplier = 1.5;
      state.timeLeft = 47;
      state.crossP1 = { x: 238, y: 300, visible: true };
      state.crossP2 = { x: 428, y: 196, visible: true };
      TW.ui.updateHud(state);
    } else if (shot === 'complete') {
      startRound({
        mode: 'campaign', levelIndex: 0, themeId: 'tokyo',
        seed: 'shot-play-' + shotSeed, diffs: 7, time: 150,
        title: 'Level 1 — First Divergence'
      });
      preFind(7, false);
      state.score = 1480;
      state.combo = 7;
      state.bestCombo = 7;
      state.multiplier = 4.0;
      state.timeLeft = 68;
      state.clicks = 8;
      state.finished = true;
      state.playing = false;
      TW.ui.updateHud(state);
      TW.ui.showComplete({
        eyebrow: 'World reconciled',
        title: 'Neon Alley restored',
        stars: 3,
        stats: [
          ['Score', '1,480'],
          ['Found', '7 / 7'],
          ['Accuracy', '88%'],
          ['Best combo', '×4.0']
        ],
        verdict: 'Every quiet change, caught and ringed.',
        nextLabel: 'Next world →'
      });
      staticConfetti();
    }
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { window.__shotReady = true; });
    });
  }

  /* ---------------- init ---------------- */
  function init() {
    var settings = TW.storage.data.settings;
    TW.audio.setEnabled(settings.sound);
    $('soundBtn').setAttribute('aria-pressed', String(settings.sound));
    $('soundBtn').textContent = settings.sound ? '♪' : '∅';
    applyMotionSetting();
    setLens(!!settings.lens);
    $('footSeed').textContent = 'Seeded worlds · works fully offline';
    bindUi();
    bindPanel($('canvasLeft'), 1);
    bindPanel($('canvasRight'), 2);
    bindKeys();
    if (shot) {
      setupShot();
    } else {
      TW.ui.renderHero('hero-7');
      TW.ui.renderMenu();
      showScreen('menu');
    }
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* Exposed for local verification harnesses. */
  TW.game = { state: state, startCampaign: startCampaign, attempt: attempt };
})();
