/* ==========================================================================
   李尚禅 · 活字粒子引擎（技术实例）
   --------------------------------------------------------------------------
   一段零依赖的 Canvas 2D 程序：
     1. 把输入的 1–8 个字符用宋体粗体画进离屏画布；
     2. 按 2px 网格读像素 alpha，得到目标点（桌面最多 4200、手机 2400）；
     3. 每个目标点变成一个方形墨粒，用弹簧 + 阻尼回到自己的笔画位置；
     4. 指针在画布上时叠加斥力 / 引力，湍流模式再叠加一层时变流场。
   设计约束：
     - 系统开启「减弱动态效果」时只画静态字形，相关按钮禁用；
     - 画布不在视口里时停掉 rAF，不空转；
     - 不依赖任何库、字体文件或网络请求。
   页面语言切换由 app.js 派发 document 上的 `lsc:lang` 事件通知这里。
   ========================================================================== */
(function () {
  'use strict';

  var bench = document.getElementById('typebench');
  if (!bench) return;
  var canvas = document.getElementById('type-canvas');
  var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  if (!canvas || !ctx) return;   // 浏览器不支持 canvas：留在 HTML 里的降级文字接管

  var stage = canvas.parentElement;
  var input = document.getElementById('type-input');
  var form = document.getElementById('type-form');
  var hintEl = document.getElementById('type-hint');
  var statusEl = document.getElementById('type-status');
  var countEl = document.getElementById('type-count');
  var fpsEl = document.getElementById('type-fps');
  var modeBtns = Array.prototype.slice.call(bench.querySelectorAll('.type-mode'));
  var burstBtn = document.getElementById('type-burst');
  var homeBtn = document.getElementById('type-home');
  var motionMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  var DEFAULTS = { zh: '李尚禅', en: 'Danny Li' };
  var COPY = {
    zh: {
      hint: {
        repel: '把指针移到字上——粒子会被推开。',
        attract: '把指针移到字上——粒子会被吸拢。',
        turbulence: '整幅字在时变流场里浮动；指针划过会再推开一层。',
        empty: '输入 1–8 个字符，回车重排。',
        calm: '已按系统「减弱动态效果」设置停用动画，只显示静态字形。'
      },
      aria: function (text, n, calm) {
        return '活字粒子引擎：' + (text ? '「' + text + '」' + n + ' 个粒子' : '画布为空') + (calm ? '，静态显示' : '') + '。';
      },
      empty: '请输入 1–8 个字符，例如你的名字。',
      retyped: function (text, n) { return '已重排「' + text + '」，' + n + ' 个粒子。'; },
      burst: '已爆破，粒子会靠弹簧自行归位。',
      home: '已归位，力场重置为斥力。',
      modeName: { repel: '斥力', attract: '引力', turbulence: '湍流' },
      modeAria: function (name) { return '力场切换为' + name + '。'; }
    },
    en: {
      hint: {
        repel: 'Move the pointer across the glyphs — the particles are pushed away.',
        attract: 'Move the pointer across the glyphs — the particles are drawn in.',
        turbulence: 'A time-varying flow keeps the glyphs moving; the pointer pushes through it.',
        empty: 'Type 1–8 characters and press Enter.',
        calm: 'Motion is off because your system asks for reduced motion. The glyph is drawn static.'
      },
      aria: function (text, n, calm) {
        return 'Live glyph particle engine: ' + (text ? '"' + text + '", ' + n + ' particles' : 'empty canvas') + (calm ? ', static' : '') + '.';
      },
      empty: 'Type 1–8 characters, for example your name.',
      retyped: function (text, n) { return 'Set "' + text + '" with ' + n + ' particles.'; },
      burst: 'Burst sent; the springs pull every particle home.',
      home: 'Home restored; the field is back to repel.',
      modeName: { repel: 'repel', attract: 'attract', turbulence: 'turbulence' },
      modeAria: function (name) { return 'Force field set to ' + name + '.'; }
    }
  };

  var palette = readPalette();
  function readPalette() {
    var cs = window.getComputedStyle(document.documentElement);
    return {
      ink: (cs.getPropertyValue('--ink') || '#171A1C').trim(),
      lab: (cs.getPropertyValue('--lab') || '#0F6B57').trim()
    };
  }
  function lang() { return document.documentElement.getAttribute('lang') === 'en' ? 'en' : 'zh'; }
  function copy() { return COPY[lang()]; }

  /* ---------- 状态 ---------- */
  var W = 0, H = 0, DPR = 1;
  var particles = [];
  var currentText = '';
  var mode = 'repel';
  var pointer = { active: false, x: 0, y: 0 };
  var running = false, rafId = 0, lastTs = 0, frames = 0, fpsLast = 0, simTime = 0;
  var visible = false, firstAssembled = false, lastVisCheck = 0;
  var pristine = true, composing = false, inputTimer = 0, statusTimer = 0;
  var SPRING = 0.042, DAMPING = 0.865, POINTER_R = 118;

  canvas.dataset.engine = 'canvas2d';
  canvas.dataset.mode = mode;

  /* ---------- 画布尺寸 ---------- */
  function measure() {
    var r = stage.getBoundingClientRect();
    var w = Math.max(200, Math.round(r.width));
    var h = Math.max(180, Math.round(r.height));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === W && h === H && dpr === DPR) return false;
    W = w; H = h; DPR = dpr;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    return true;
  }

  /* ---------- 字形采样 ----------
     在离屏画布上把文字画成实心墨形，再按 2px 网格读 alpha。
     候选点超过上限时等距抽稀（保留笔画覆盖），最后按实际包围盒居中。 */
  function sampleGlyph(text) {
    var off = document.createElement('canvas');
    off.width = W; off.height = H;
    var c = off.getContext('2d', { willReadFrequently: true });
    var family = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", "Source Han Serif", serif';
    c.font = '700 100px ' + family;
    var ref = c.measureText(text);
    var refW = Math.max(ref.width, 1);
    var fs = Math.min((W * 0.84) / refW * 100, H * 0.56);
    c.font = '700 ' + fs + 'px ' + family;
    var m = c.measureText(text);
    var asc = m.actualBoundingBoxAscent || fs * 0.8;
    var desc = m.actualBoundingBoxDescent || fs * 0.2;
    if (asc + desc > H * 0.66) {
      fs *= (H * 0.66) / (asc + desc);
      c.font = '700 ' + fs + 'px ' + family;
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#000';
    c.fillText(text, W / 2, H / 2);
    var data = c.getImageData(0, 0, W, H).data;

    var cand = [];
    for (var y = 1; y < H; y += 2) {
      for (var x = 1; x < W; x += 2) {
        if (data[(y * W + x) * 4 + 3] > 96) { cand.push(x, y); }
      }
    }
    var total = cand.length / 2;
    if (!total) return [];
    var maxP = W < 560 ? 2400 : 4200;
    var n = Math.min(total, maxP);
    var pts = new Array(n);
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (var i = 0; i < n; i++) {
      var k = n === total ? i : Math.floor((i + 0.5) * total / n);
      var px = cand[k * 2], py = cand[k * 2 + 1];
      pts[i] = { x: px + 0.5, y: py + 0.5 };
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
    }
    var dx = W / 2 - (minX + maxX) / 2;
    var dy = H / 2 - (minY + maxY) / 2;
    for (var j = 0; j < n; j++) { pts[j].x += dx; pts[j].y += dy; }
    return pts;
  }

  /* ---------- 粒子 ---------- */
  function buildParticles(text, instant) {
    var pts = text ? sampleGlyph(text) : [];
    var base = Math.max(1.25, Math.min(2.05, W / 470));
    var old = particles;
    var next = [];
    for (var i = 0; i < pts.length; i++) {
      var p = old[i];
      if (p) {
        p.hx = pts[i].x; p.hy = pts[i].y;
        p.size = base * (0.78 + Math.random() * 0.44);
        next.push(p);
      } else {
        var sx, sy;
        if (instant) { sx = pts[i].x; sy = pts[i].y; }
        else {
          var a = Math.random() * Math.PI * 2, r = Math.random() * 46;
          sx = W / 2 + Math.cos(a) * r; sy = H / 2 + Math.sin(a) * r;
        }
        next.push({
          x: sx, y: sy, vx: 0, vy: 0, hx: pts[i].x, hy: pts[i].y,
          size: base * (0.78 + Math.random() * 0.44), phase: Math.random() * 6.283
        });
      }
    }
    particles = next;
    if (instant) snap();
    countEl.textContent = String(pts.length);
    canvas.dataset.count = String(pts.length);
    canvas.dataset.text = text;
  }

  function snap() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      p.x = p.hx; p.y = p.hy; p.vx = 0; p.vy = 0;
    }
  }

  function scatter() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      p.x = Math.random() * W;
      p.y = Math.random() * H;
      p.vx = (Math.random() - 0.5) * 1.5;
      p.vy = (Math.random() - 0.5) * 1.5;
    }
  }

  /* ---------- 绘制 ---------- */
  function draw() {
    ctx.clearRect(0, 0, W, H);
    var n = particles.length;
    if (!n) return;
    var i, p;
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = palette.ink;
    for (i = 0; i < n; i++) {
      p = particles[i];
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    // 运动中的粒子叠印成实验绿：静止是墨，动起来才是做出来的东西
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.lab;
    for (i = 0; i < n; i++) {
      p = particles[i];
      if (p.vx * p.vx + p.vy * p.vy > 6.25) {
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
    }
  }

  /* ---------- 物理 ---------- */
  function step(dt) {
    var n = particles.length;
    var damp = Math.pow(DAMPING, dt);
    var t = simTime;
    for (var i = 0; i < n; i++) {
      var p = particles[i];
      p.vx += (p.hx - p.x) * SPRING * dt;
      p.vy += (p.hy - p.y) * SPRING * dt;

      if (pointer.active) {
        var dx = p.x - pointer.x, dy = p.y - pointer.y;
        var d2 = dx * dx + dy * dy;
        if (d2 < POINTER_R * POINTER_R && d2 > 0.01) {
          var d = Math.sqrt(d2);
          var f = (1 - d / POINTER_R) * dt;
          if (mode === 'attract') {
            p.vx += (-dx / d * 1.9 - dy / d * 0.55) * f;
            p.vy += (-dy / d * 1.9 + dx / d * 0.55) * f;
          } else {
            p.vx += (dx / d) * 3.0 * f;
            p.vy += (dy / d) * 3.0 * f;
          }
        }
      }

      if (mode === 'turbulence') {
        p.vx += (Math.sin(p.y * 0.024 + t * 1.9 + p.phase) + Math.cos(p.x * 0.018 - t * 1.2)) * 0.16 * dt;
        p.vy += (Math.cos(p.x * 0.021 + t * 1.5 + p.phase) - Math.sin(p.y * 0.023 - t * 1.1)) * 0.16 * dt;
      }

      p.vx *= damp;
      p.vy *= damp;
      if (p.vx > 28) p.vx = 28; else if (p.vx < -28) p.vx = -28;
      if (p.vy > 28) p.vy = 28; else if (p.vy < -28) p.vy = -28;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (!isFinite(p.x) || !isFinite(p.y)) { p.x = p.hx; p.y = p.hy; p.vx = 0; p.vy = 0; }
    }
  }

  function frame(ts) {
    rafId = 0;
    if (!running) return;
    if (!lastTs) { lastTs = ts; fpsLast = ts; frames = 0; }
    var elapsed = ts - lastTs;
    lastTs = ts;
    var dt = Math.max(0.4, Math.min(2.4, elapsed / 16.667));
    simTime += dt / 60;
    step(dt);
    draw();
    frames++;
    if (ts - fpsLast >= 500) {
      var fps = Math.round(frames * 1000 / (ts - fpsLast));
      frames = 0; fpsLast = ts;
      fpsEl.textContent = String(fps);
      canvas.dataset.fps = String(fps);
    }
    if (running) rafId = window.requestAnimationFrame(frame);
  }

  function motionAllowed() { return !(motionMQ && motionMQ.matches); }

  function startLoop() {
    if (running || !motionAllowed() || !visible) return;
    running = true;
    lastTs = 0;
    if (!firstAssembled) { firstAssembled = true; scatter(); }
    rafId = window.requestAnimationFrame(frame);
  }

  function stopLoop() {
    running = false;
    if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
    fpsEl.textContent = '--';
    canvas.dataset.fps = '';
  }

  /* ---------- 文案 / 无障碍 ---------- */
  function say(text) {
    if (!statusEl) return;
    if (statusTimer) window.clearTimeout(statusTimer);
    statusEl.textContent = '';
    statusTimer = window.setTimeout(function () { statusEl.textContent = text; }, 40);
  }

  function updateHint() {
    var c = copy();
    var key = !motionAllowed() ? 'calm' : (!currentText || !particles.length ? 'empty' : mode);
    if (hintEl) hintEl.textContent = c.hint[key];
    canvas.setAttribute('aria-label', c.aria(currentText, particles.length, !motionAllowed()));
  }

  /* ---------- 文本 ---------- */
  function normalize(raw) {
    var t = String(raw || '').replace(/\s+/g, ' ').trim();
    if (Array.from) return Array.from(t).slice(0, 8).join('');
    return t.slice(0, 8);
  }

  function applyText(raw, announce) {
    var text = normalize(raw);
    currentText = text;
    var instant = !motionAllowed() || !visible;
    buildParticles(text, instant);
    canvas.dataset.state = text ? (particles.length ? 'ready' : 'empty') : 'empty';
    if (!text || !particles.length) {
      draw();
      updateHint();
      if (announce) say(copy().empty);
      return;
    }
    if (instant) draw();
    if (motionAllowed() && visible) startLoop();
    updateHint();
    if (announce) say(copy().retyped(text, particles.length));
  }

  function scheduleInput() {
    if (inputTimer) window.clearTimeout(inputTimer);
    inputTimer = window.setTimeout(function () { applyText(input.value, false); }, 240);
  }

  input.addEventListener('compositionstart', function () { composing = true; });
  input.addEventListener('compositionend', function () { composing = false; pristine = false; scheduleInput(); });
  input.addEventListener('input', function () {
    pristine = false;
    if (composing) return;
    scheduleInput();
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && composing) e.preventDefault();
  });
  if (form) form.addEventListener('submit', function (e) {
    e.preventDefault();
    pristine = false;
    if (inputTimer) window.clearTimeout(inputTimer);
    var clean = normalize(input.value);
    if (clean !== input.value) input.value = clean;
    firstAssembled = true;
    applyText(clean, true);
  });

  /* ---------- 力场 / 动作 ---------- */
  function setMode(next, announce) {
    if (next !== 'repel' && next !== 'attract' && next !== 'turbulence') return;
    mode = next;
    canvas.dataset.mode = mode;
    for (var i = 0; i < modeBtns.length; i++) {
      modeBtns[i].setAttribute('aria-pressed', String(modeBtns[i].getAttribute('data-mode') === mode));
    }
    updateHint();
    if (announce) say(copy().modeAria(copy().modeName[mode]));
    if (motionAllowed() && visible) startLoop();
  }
  for (var mb = 0; mb < modeBtns.length; mb++) {
    modeBtns[mb].addEventListener('click', function () {
      if (!motionAllowed()) return;
      setMode(this.getAttribute('data-mode'), true);
    });
  }

  function doBurst() {
    if (!motionAllowed()) return;
    if (!particles.length) { say(copy().empty); return; }
    firstAssembled = true;
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      var dx = p.x - W / 2, dy = p.y - H / 2;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      var ang = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.05;
      var kick = 7 + Math.random() * 14;
      p.vx += Math.cos(ang) * kick;
      p.vy += Math.sin(ang) * kick - 1.4;
    }
    if (visible) startLoop();
    say(copy().burst);
  }

  function doHome() {
    if (!motionAllowed()) return;
    if (mode !== 'repel') setMode('repel', false);
    snap();
    draw();
    say(copy().home);
  }
  if (burstBtn) burstBtn.addEventListener('click', doBurst);
  if (homeBtn) homeBtn.addEventListener('click', doHome);

  /* ---------- 指针力场 ---------- */
  function track(e) {
    var r = canvas.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
    pointer.active = true;
    if (!running && motionAllowed() && visible) startLoop();
  }
  canvas.addEventListener('pointerenter', function (e) {
    if (e.pointerType === 'mouse' && motionAllowed()) track(e);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!motionAllowed()) return;
    if (e.pointerType === 'mouse' || e.buttons || e.pointerType === 'touch') track(e);
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (motionAllowed()) track(e);
  });
  function release(e) {
    if (!e || e.pointerType !== 'mouse') pointer.active = false;
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', function () { pointer.active = false; });
  canvas.addEventListener('pointerleave', function (e) {
    if (e.pointerType === 'mouse') pointer.active = false;
  });

  /* ---------- 可见性 / 尺寸 / 系统偏好 ---------- */
  function checkVisible(force) {
    var now = Date.now();
    if (!force && now - lastVisCheck < 100) return;
    lastVisCheck = now;
    var r = stage.getBoundingClientRect();
    var nowVisible = r.top < window.innerHeight * 0.92 && r.bottom > 24 && !document.hidden;
    if (nowVisible === visible && !force) return;
    visible = nowVisible;
    if (visible && motionAllowed()) startLoop();
    else if (!visible) { stopLoop(); if (visible === false) draw(); }
  }

  function resetControls() {
    var calm = !motionAllowed();
    var controls = modeBtns.concat([burstBtn, homeBtn]);
    for (var i = 0; i < controls.length; i++) {
      if (!controls[i]) continue;
      controls[i].disabled = calm;
    }
    bench.classList.toggle('is-calm', calm);
  }

  function syncMotion() {
    resetControls();
    if (!motionAllowed()) {
      stopLoop();
      firstAssembled = true;
      snap();
      draw();
      pointer.active = false;
    } else {
      firstAssembled = false;
      checkVisible(true);
    }
    updateHint();
  }
  if (motionMQ) {
    if (motionMQ.addEventListener) motionMQ.addEventListener('change', syncMotion);
    else if (motionMQ.addListener) motionMQ.addListener(syncMotion);
  }

  var resizeTimer = 0;
  function relayout() {
    if (!measure()) return;
    var instant = !motionAllowed() || !visible;
    buildParticles(currentText, instant);
    if (!instant) draw();
    updateHint();
    if (visible && motionAllowed()) startLoop();
  }
  window.addEventListener('resize', function () {
    if (resizeTimer) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(relayout, 160);
    checkVisible(false);
  });
  window.addEventListener('scroll', function () { checkVisible(false); }, { passive: true });
  document.addEventListener('visibilitychange', function () { checkVisible(true); });
  window.setInterval(function () { checkVisible(false); }, 700);

  /* ---------- 语言切换 ---------- */
  document.addEventListener('lsc:lang', function () {
    if (pristine && input) {
      var want = DEFAULTS[lang()];
      if (input.value !== want) {
        input.value = want;
        currentText = want;
        buildParticles(currentText, !motionAllowed() || !visible);
        if (!running) draw();
      }
    }
    updateHint();
  });

  /* ---------- 启动 ---------- */
  if (input) input.value = DEFAULTS[lang()];
  resetControls();
  measure();
  currentText = normalize(input.value);
  firstAssembled = !motionAllowed();
  buildParticles(currentText, true);
  draw();
  updateHint();
  canvas.dataset.count = String(particles.length);
  canvas.dataset.state = particles.length ? 'ready' : 'empty';
  checkVisible(true);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      // 自托管拉丁衬线加载完再按同尺寸重采一次，保证字形用了最终字体
      if (!W) return;
      buildParticles(currentText, !running);
      if (!running) draw();
    });
  }
})();
