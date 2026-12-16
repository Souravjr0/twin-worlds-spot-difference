/* Divergence — UI: menu construction (with live-painted scene thumbnails),
   HUD, case-file chips, toasts and the level-complete ceremony card. */
(function () {
  'use strict';
  var TW = (window.TW = window.TW || {});

  var LEVELS = [
    { theme: 'tokyo',   title: 'First Divergence',   diffs: 5,  time: 150 },
    { theme: 'reef',    title: 'Beneath the Surface', diffs: 5,  time: 150 },
    { theme: 'mughal',  title: 'The Painted Garden', diffs: 6,  time: 145 },
    { theme: 'arcade',  title: 'One More Credit',    diffs: 6,  time: 140 },
    { theme: 'mumbai',  title: 'Monsoon Arithmetic', diffs: 7,  time: 140 },
    { theme: 'station', title: 'Orbital Bloom',      diffs: 7,  time: 135 },
    { theme: 'tokyo',   title: 'Neon, Revisited',    diffs: 8,  time: 130 },
    { theme: 'reef',    title: 'The Cathedral Deepens', diffs: 8, time: 125 },
    { theme: 'mughal',  title: 'Miniature, Magnified', diffs: 9, time: 120 },
    { theme: 'arcade',  title: 'High Score Fever',   diffs: 9,  time: 115 },
    { theme: 'mumbai',  title: 'The City Shifts',    diffs: 10, time: 110 },
    { theme: 'station', title: 'Final Reconciliation', diffs: 10, time: 105 }
  ];

  var MODES = [
    { id: 'campaign', icon: '♜', name: 'Campaign', accent: '#ff4d8d',
      desc: 'Twelve hand-tuned divergences across six worlds, rising in difficulty.', meta: '12 levels · stars' },
    { id: 'blitz', icon: '⚡', name: 'Blitz', accent: '#ffd21f',
      desc: 'Sixty seconds, world after world. Every find buys time; every miss burns it.', meta: '60s chain' },
    { id: 'zen', icon: '☯', name: 'Zen', accent: '#34d399',
      desc: 'No timer, no penalties. Just you, two worlds, and the quiet between them.', meta: 'Untimed' },
    { id: 'daily', icon: '☀', name: 'Daily Seed', accent: '#f6a83c',
      desc: 'One deterministic puzzle per day — the same two worlds for every player.', meta: 'New at midnight' },
    { id: 'duel', icon: '⚔', name: 'Duel', accent: '#22d3ee',
      desc: 'Two players, one screen. Race to claim divergences for your side.', meta: '2P hot-seat' }
  ];

  function $(id) { return document.getElementById(id); }
  function fmtTime(sec) {
    sec = Math.max(0, Math.ceil(sec));
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }
  function fmtScore(n) { return Math.round(n).toLocaleString('en-GB'); }

  var callbacks = {};
  var thumbsRendered = false;

  function drawRings(canvas, diffs, color) {
    var g = canvas.getContext('2d');
    var scale = canvas.width / TW.scenes.W;
    diffs.forEach(function (d) {
      d.centers.forEach(function (c) {
        g.save();
        g.translate(c.x * scale, c.y * scale);
        g.strokeStyle = color; g.lineWidth = 3.4;
        g.shadowColor = color; g.shadowBlur = 10;
        g.beginPath(); g.arc(0, 0, Math.max(17, c.r * scale + 6), 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 1.6;
        g.beginPath(); g.arc(0, 0, Math.max(17, c.r * scale + 6) + 4.4, 0, Math.PI * 2); g.stroke();
        g.restore();
      });
    });
  }

  function renderHero(seed) {
    var scene = TW.scenes.build('tokyo', seed);
    var gen = TW.diffs.generate(scene, seed, 7);
    var left = $('heroLeft'), right = $('heroRight');
    TW.scenes.render(left, scene);
    TW.scenes.render(right, gen.alteredScene);
    var shown = gen.diffs.slice(0, 3);
    drawRings(left, shown, '#ff4d8d');
    drawRings(right, shown, '#22d3ee');
    $('heroCaption').textContent = 'Neon Alley, Tokyo — 3 of 7 divergences ringed. Four still hide.';
  }

  function renderMenu() {
    var data = TW.storage.data;
    $('profilePill').textContent = '★ ' + TW.storage.totalStars() + ' · Level ' + Math.min(12, data.unlocked);
    var cleared = Object.keys(data.stars).filter(function (k) { return data.stars[k] > 0; }).length;
    $('heroStats').innerHTML =
      '<li><strong>6</strong>painted worlds</li>' +
      '<li><strong>12</strong>divergence types</li>' +
      '<li><strong>' + cleared + '/12</strong>levels reconciled</li>' +
      '<li><strong>' + fmtScore(data.stats.finds) + '</strong>finds, all time</li>';
    $('continueBtn').innerHTML = cleared >= 12
      ? '↺&nbsp; Replay the campaign'
      : '▶&nbsp; Continue — Level ' + Math.min(12, data.unlocked);

    var modeRow = $('modeRow');
    modeRow.innerHTML = '';
    MODES.forEach(function (mode, i) {
      var btn = document.createElement('button');
      btn.className = 'mode-card';
      btn.style.setProperty('--mode-accent', mode.accent);
      btn.style.animationDelay = (i * 70) + 'ms';
      btn.setAttribute('aria-label', 'Play ' + mode.name + ': ' + mode.desc);
      btn.innerHTML =
        '<span class="mode-icon" aria-hidden="true">' + mode.icon + '</span>' +
        '<h3>' + mode.name + '</h3><p>' + mode.desc + '</p>' +
        '<span class="mode-meta">' + mode.meta + '</span>';
      btn.addEventListener('click', function () { callbacks.onMode(mode.id); });
      modeRow.appendChild(btn);
    });

    var grid = $('levelGrid');
    grid.innerHTML = '';
    LEVELS.forEach(function (level, i) {
      var theme = TW.scenes.themeById(level.theme);
      var locked = i + 1 > data.unlocked;
      var stars = data.stars[i] || 0;
      var card = document.createElement('button');
      card.className = 'level-card' + (locked ? ' locked' : '');
      card.style.animationDelay = (i * 45) + 'ms';
      card.disabled = locked;
      card.setAttribute('role', 'listitem');
      card.setAttribute('aria-label',
        'Level ' + (i + 1) + ': ' + level.title + ', ' + theme.name + ', ' + level.diffs +
        ' divergences' + (locked ? ', locked' : ', ' + stars + ' of 3 stars'));
      var starHtml = '';
      for (var s = 0; s < 3; s++) starHtml += '<span class="' + (s < stars ? '' : 'off') + '">★</span>';
      card.innerHTML =
        '<canvas width="320" height="240" aria-hidden="true"></canvas>' +
        (locked ? '<span class="lock" aria-hidden="true">🔒</span>' : '') +
        '<span class="level-stars" aria-hidden="true">' + starHtml + '</span>' +
        '<span class="level-meta">' +
          '<span class="level-num">Level ' + (i + 1) + ' · ' + theme.name + '</span>' +
          '<span class="level-name" style="display:block">' + level.title + '</span>' +
          '<span class="level-sub">' + level.diffs + ' divergences · ' + fmtTime(level.time) + '</span>' +
        '</span>';
      card.addEventListener('click', function () { callbacks.onLevel(i); });
      grid.appendChild(card);
      var canvas = card.querySelector('canvas');
      var scene = TW.scenes.build(level.theme, 'campaign-' + (i + 1));
      TW.scenes.render(canvas, scene);
    });
    thumbsRendered = true;

    var achList = $('achList');
    achList.innerHTML = '';
    TW.storage.achievements.forEach(function (ach) {
      var unlocked = !!data.achievements[ach.id];
      var div = document.createElement('div');
      div.className = 'ach' + (unlocked ? ' unlocked' : '');
      div.innerHTML = '<span class="ach-icon" aria-hidden="true">' + ach.icon + '</span>' +
        '<span><strong>' + ach.name + '</strong><small>' + ach.desc + '</small></span>';
      achList.appendChild(div);
    });
  }

  function toast(title, body) {
    var stack = $('toastStack');
    var div = document.createElement('div');
    div.className = 'toast';
    div.innerHTML = '<strong>' + title + '</strong>' + body;
    stack.appendChild(div);
    setTimeout(function () {
      div.style.transition = 'opacity .4s, transform .4s';
      div.style.opacity = '0';
      div.style.transform = 'translateX(40px)';
      setTimeout(function () { div.remove(); }, 420);
    }, 4200);
  }

  function announce(msg) { $('liveRegion').textContent = msg; }

  function renderCaseFile(diffs) {
    var ul = $('caseChips');
    ul.innerHTML = '';
    diffs.forEach(function (d) {
      var li = document.createElement('li');
      li.className = 'chip' + (d.found ? ' found' : '');
      li.id = 'chip-' + d.id;
      li.innerHTML = '<span class="chip-icon" aria-hidden="true">' + (d.found ? '✓' : d.icon) + '</span>' +
        (d.found ? d.phrase : d.label);
      li.title = d.found ? d.phrase : 'A ' + d.label.toLowerCase() + ' divergence hides somewhere';
      ul.appendChild(li);
    });
  }

  function updateHud(state) {
    var found = state.diffs.filter(function (d) { return d.found; }).length;
    var total = state.diffs.length;
    $('hudFound').textContent = found + ' of ' + total + ' found';
    $('hudRemain').textContent = (total - found) + ' remain';
    $('hudProgress').style.width = (total ? (found / total) * 100 : 0) + '%';
    $('hudTime').textContent = state.mode === 'zen' ? '∞' : fmtTime(state.timeLeft);
    $('hudTime').parentElement.classList.toggle('danger', state.mode !== 'zen' && state.timeLeft <= 15 && state.playing);
    $('hudScore').textContent = fmtScore(state.score);
    var flames = '';
    for (var i = 0; i < 5; i++) flames += '<span class="' + (i < Math.min(5, state.combo) ? '' : 'off') + '">♨</span>';
    $('comboFlames').innerHTML = flames;
    $('comboMult').textContent = '×' + state.multiplier.toFixed(1);
    var hintCost = state.hintCosts[Math.min(state.hintsUsed, state.hintCosts.length - 1)];
    $('hintCost').textContent = state.mode === 'zen' ? 'free' : '−' + hintCost;
    $('hintBtn').childNodes[0].textContent =
      '◎ Hint (' + (state.hintsLeft === Infinity ? '∞' : state.hintsLeft) + ' left) ';
    $('hintBtn').disabled = state.hintsLeft <= 0 || !state.playing;
    if (state.mode === 'duel') {
      $('duelP1Score').textContent = state.duel.p1;
      $('duelP2Score').textContent = state.duel.p2;
      var totalClaims = state.duel.p1 + state.duel.p2;
      var pct = totalClaims === 0 ? 50 : (state.duel.p1 / totalClaims) * 100;
      $('duelRaceFill').style.width = pct + '%';
      $('duelRaceLabel').textContent = totalClaims === 0
        ? 'First to claim the most divergences wins'
        : 'Player 1 ' + state.duel.p1 + ' — ' + state.duel.p2 + ' Player 2';
    }
  }

  function showComplete(result) {
    $('completeEyebrow').textContent = result.eyebrow;
    $('completeTitle').textContent = result.title;
    var starsEl = $('completeStars');
    starsEl.setAttribute('aria-label', result.stars + ' of 3 stars');
    Array.prototype.forEach.call(starsEl.children, function (span, i) {
      span.className = i < result.stars ? 'lit' : '';
    });
    $('completeGrid').innerHTML = result.stats.map(function (s) {
      return '<div><label>' + s[0] + '</label><strong>' + s[1] + '</strong></div>';
    }).join('');
    $('completeVerdict').textContent = result.verdict;
    $('completeNextBtn').textContent = result.nextLabel;
    $('completeNextBtn').style.display = result.nextLabel ? '' : 'none';
    $('overlayComplete').classList.remove('hidden');
    $('completeNextBtn').focus();
  }

  TW.ui = {
    LEVELS: LEVELS,
    MODES: MODES,
    $: $,
    fmtTime: fmtTime,
    fmtScore: fmtScore,
    init: function (cb) { callbacks = cb; },
    renderHero: renderHero,
    renderMenu: renderMenu,
    renderCaseFile: renderCaseFile,
    updateHud: updateHud,
    showComplete: showComplete,
    toast: toast,
    announce: announce,
    thumbsRendered: function () { return thumbsRendered; }
  };
})();
