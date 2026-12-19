/* ==========================================================================
   李尚禅 · 个人档案站 —— 交互
   1. 原件「上版」进场
   2. 滚动视差（图片在相框内以更慢速度上移）
   3. 背景音乐（四段随机播放，淡出淡入，右下角开关）
   4. 中英切换（中文在元素里，英文放在 data-en / data-en-alt / data-en-aria / data-en-placeholder 上）
   5. 原件查看器 + SHA-256 原件指纹校验（Web Crypto 重算原始字节）
   6. 深链 #exhibit-*
   7. 导航当前板块
   8. 档案检索（Ctrl/⌘ K 或 /）—— 索引从 DOM 现场生成，中英同时可搜
   没有依赖，没有构建。活字粒子引擎在 type-engine.js 里，通过 lsc:lang 事件跟随语言。
   ========================================================================== */
(function () {
  'use strict';

  var slice = Array.prototype.slice;
  var reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var langHooks = [];   // 语言切换后需要跟着刷新的地方，各模块自己注册

  /* ---------------- 1. 原件「上版」 ----------------
     不用 IntersectionObserver，也不用 requestAnimationFrame 节流：
     两者的回调都挂在渲染生命周期上，后台标签页/无头环境里会被无限推迟，
     一旦不触发，展品就停在裁切状态（等于空白）。改成同步矩形检查 +
     时间节流 + 兜底轮询，16 个元素，成本可以忽略。
     没有 JS 时 CSS 不施加初始状态，内容默认可见。 */
  var pending = slice.call(document.querySelectorAll('[data-reveal]'));
  var sweep = null;
  var lastCheck = 0;

  function revealNow(el) {
    if (!el.style.getPropertyValue('--d') && el.parentElement) {
      var group = el.parentElement.querySelectorAll('[data-reveal]');
      var i = Array.prototype.indexOf.call(group, el);
      if (i > 0) el.style.setProperty('--d', Math.min(i, 4) * 70 + 'ms');
    }
    el.classList.add('is-in');
  }

  function checkReveals() {
    var limit = window.innerHeight * 0.92;
    for (var i = 0; i < pending.length; i++) {
      var r = pending[i].getBoundingClientRect();
      if (r.top < limit && r.bottom > 0) {
        revealNow(pending[i]);
        pending.splice(i, 1);
        i--;
      }
    }
    if (!pending.length) {
      window.removeEventListener('scroll', onRevealScroll);
      window.removeEventListener('resize', onRevealScroll);
      if (sweep) { window.clearInterval(sweep); sweep = null; }
    }
  }

  function onRevealScroll() {
    var now = Date.now();
    if (now - lastCheck < 50) return;
    lastCheck = now;
    checkReveals();
  }

  if (pending.length) {
    window.addEventListener('scroll', onRevealScroll, { passive: true });
    window.addEventListener('resize', onRevealScroll);
    window.addEventListener('load', checkReveals);
    sweep = window.setInterval(checkReveals, 700);
    checkReveals();
  }

  /* ---------------- 2. 滚动视差 ----------------
     展品图片在相框里以更慢的速度上移：位移按元素高度取比例（2.8%，上限 20px），
     CSS 里图片纵向多留了 6.5% 余量，所以永远不露底、也完全不影响布局。
     只改 translate（不被过渡），进场用的是 scale，两件事互不干扰。
     这是纯视觉增强：即使 rAF 不触发也只是没有视差，不会坏掉。 */
  var pxTargets = slice.call(document.querySelectorAll('.media img'));
  var pxTicking = false;

  function updateParallax() {
    pxTicking = false;
    if (reduceMotion && reduceMotion.matches) return;
    var vh = window.innerHeight;
    var i, rects = [];
    for (i = 0; i < pxTargets.length; i++) {
      rects.push(pxTargets[i].parentNode.getBoundingClientRect());
    }
    for (i = 0; i < pxTargets.length; i++) {
      var r = rects[i];
      if (r.bottom < -160 || r.top > vh + 160) continue;
      var center = r.top + r.height / 2;
      var progress = (center - vh / 2) / ((vh + r.height) / 2);
      if (progress > 1) progress = 1;
      if (progress < -1) progress = -1;
      var max = Math.min(r.height * 0.028, 20);
      // 在下方时图片先上移，随页面上滑再回落 —— 于是它比相框走得慢
      pxTargets[i].style.setProperty('--py', (-progress * max).toFixed(2) + 'px');
    }
  }

  function onParallaxScroll() {
    if (pxTicking) return;
    pxTicking = true;
    if (window.requestAnimationFrame) window.requestAnimationFrame(updateParallax);
    else updateParallax();
  }

  if (pxTargets.length && !(reduceMotion && reduceMotion.matches)) {
    window.addEventListener('scroll', onParallaxScroll, { passive: true });
    window.addEventListener('resize', onParallaxScroll);
    updateParallax();
  }

  /* ---------------- 3. 背景音乐 ----------------
     四段音频随机播放，每首结束前淡出、下一首淡入（不重叠）。
     浏览器禁止自动出声，所以默认不播；右下角开关点一下才开始。
     audio 上写了 preload="none"：不点开关就一个字节都不下载。 */
  var TRACKS = [
    { src: 'assets/audio/daotangzhu.mp3', title: '捣唐猪（整完版）', titleEn: 'Daotangzhu (final cut)' },
    { src: 'assets/audio/tangtumengjin.mp3', title: '糖突猛进 · 路人乐队的组成方法', titleEn: 'Tang Tu Meng Jin · how a band of passers-by forms' },
    { src: 'assets/audio/haotang-xiongdi.mp3', title: '好唐，兄弟', titleEn: 'Nice one, bro' },
    { src: 'assets/audio/shuizhao.mp3', title: '听完能睡着的是神', titleEn: 'Sleep through this and you are a legend' }
  ];
  var musicAudio = document.getElementById('music-audio');
  var musicBtn = document.getElementById('music-toggle');
  var musicIcon = document.getElementById('music-icon-use');
  var musicNow = document.getElementById('music-now');

  if (musicAudio && musicBtn) {
    var MUSIC_VOLUME = 0.5;
    var FADE_STEP = 100;       // 每一步 100ms
    var FADE_OUT_AT = 1.8;     // 结束前 1.8 秒开始淡出
    var queue = [];
    var currentTrack = -1;
    var fadeTimer = null;
    var playing = false;
    var prefetch = null;       // 预取下一首，切歌不留空档

    function shuffleQueue() {
      var idx = TRACKS.map(function (t, i) { return i; });
      for (var i = idx.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp;
      }
      // 别让刚播完的那首紧接着又出现
      if (idx.length > 1 && idx[0] === currentTrack) idx.push(idx.shift());
      queue = idx;
    }

    function fadeTo(target, done) {
      if (fadeTimer) { window.clearInterval(fadeTimer); fadeTimer = null; }
      var from = musicAudio.volume;
      var steps = Math.max(1, Math.round(Math.abs(target - from) / (MUSIC_VOLUME / 12)));
      var n = 0;
      fadeTimer = window.setInterval(function () {
        n++;
        musicAudio.volume = Math.max(0, Math.min(1, from + (target - from) * (n / steps)));
        if (n >= steps) {
          window.clearInterval(fadeTimer);
          fadeTimer = null;
          if (done) done();
        }
      }, FADE_STEP);
    }

    function trackTitle(i) {
      var t = TRACKS[i];
      if (!t) return '';
      return (document.documentElement.getAttribute('lang') === 'en' && t.titleEn) ? t.titleEn : t.title;
    }

    function nextTrack() {
      if (!queue.length) shuffleQueue();
      var i = queue.shift();
      if (typeof i !== 'number' || !TRACKS[i]) { nextTrack(); return; }
      currentTrack = i;
      musicAudio.src = TRACKS[i].src;
      musicAudio.volume = 0;
      if (musicNow) { musicNow.textContent = trackTitle(i); musicNow.hidden = false; }
      var p = musicAudio.play();
      if (p && p.catch) p.catch(function () { stopMusic(); });
      fadeTo(MUSIC_VOLUME);
      if (queue.length) {
        prefetch = new Audio();
        prefetch.preload = 'auto';
        prefetch.src = TRACKS[queue[0]].src;
      }
    }

    function stopMusic() {
      playing = false;
      musicBtn.setAttribute('aria-pressed', 'false');
      if (musicIcon) musicIcon.setAttribute('href', '#i-mute');
      if (musicNow) musicNow.hidden = true;
      fadeTo(0, function () { musicAudio.pause(); });
    }

    function startMusic() {
      playing = true;
      musicBtn.setAttribute('aria-pressed', 'true');
      if (musicIcon) musicIcon.setAttribute('href', '#i-note');
      shuffleQueue();
      nextTrack();
    }

    musicBtn.addEventListener('click', function () {
      if (playing) stopMusic(); else startMusic();
    });

    // 结束前先淡出，ended 之后再淡入下一首
    musicAudio.addEventListener('timeupdate', function () {
      if (!playing) return;
      var d = musicAudio.duration;
      if (!d || !isFinite(d)) return;
      if (d - musicAudio.currentTime <= FADE_OUT_AT && musicAudio.volume > 0.001) fadeTo(0);
    });
    musicAudio.addEventListener('ended', function () { if (playing) nextTrack(); });
    // 某一段加载失败就跳过，别让播放列表卡死
    musicAudio.addEventListener('error', function () { if (playing) nextTrack(); });

    // 切语言时曲名跟着换
    langHooks.push(function () {
      if (musicNow && !musicNow.hidden && currentTrack > -1) musicNow.textContent = trackTitle(currentTrack);
    });
  }

  /* ---------------- 4. 中英切换 ----------------
     中文写在页面元素里（没有 JS 时的默认语言），英文放在 data-en / data-en-alt /
     data-en-aria / data-en-placeholder 上，两种语言挨着放，改的时候不用跳文件。
     切换只换文字、不动结构，所以查看器、进场动效、视差都不受影响。
     选择记在 localStorage，下次自动生效。 */
  var LANG_KEY = 'lsc-lang';
  var META_TEXT = {
    zh: {
      title: '李尚禅 · 记录与原件',
      desc: '李尚禅（Danny Li），16 岁，高二在读。上海观合医药分子诊断实习（PCR）；2026 年 MAA AMC 12 获 Third Place、前 10%，并晋级 2027 AIME；助残 AI 智能导盲眼镜、ASDAN 商赛三银一金、开源 DSH 插件与站内实时粒子引擎。每一条都能点开看到原件。',
      ogTitle: '李尚禅 · 记录与原件',
      ogDesc: '在中心实验室跑过 PCR，给视障者做了一副会说话的眼镜，2026 年 AMC 12 拿到 Third Place 并晋级 AIME，也在给 AI 写「少忘事」的插件。每一条都能点开看到原件。'
    },
    en: {
      title: 'Danny Li · Records & Originals',
      desc: 'Danny Li (Li Shangchan), 16, Grade 11. Molecular diagnostics internship at a Shanghai central laboratory (PCR); 2026 MAA AMC 12 Third Place and top 10%, qualifying for the 2027 AIME; an AI guide-glasses project for visually impaired people; ASDAN Business Simulation (three silvers, one gold); open-source DeepSeek Harness plugins; and a live particle engine built into this page. Every item opens to its original document.',
      ogTitle: 'Danny Li · Records & Originals',
      ogDesc: 'I have run PCR in a central laboratory, built a pair of talking glasses for visually impaired people, earned Third Place and an AIME qualification at AMC 12, and write plugins that help AI forget less. Every item opens to its original document.'
    }
  };
  var i18nText = slice.call(document.querySelectorAll('[data-en]'));
  var i18nAlt = slice.call(document.querySelectorAll('[data-en-alt]'));
  var i18nAria = slice.call(document.querySelectorAll('[data-en-aria]'));
  var i18nHolder = slice.call(document.querySelectorAll('[data-en-placeholder]'));
  var langBtns = slice.call(document.querySelectorAll('.lang-btn'));

  function langIs() { return document.documentElement.getAttribute('lang') === 'en' ? 'en' : 'zh'; }

  function setLang(lang, remember) {
    var en = lang === 'en';
    var i, el;
    for (i = 0; i < i18nText.length; i++) {
      el = i18nText[i];
      if (el.__zh === undefined) el.__zh = el.innerHTML;
      el.innerHTML = en ? el.getAttribute('data-en') : el.__zh;
    }
    for (i = 0; i < i18nAlt.length; i++) {
      el = i18nAlt[i];
      if (el.__zhAlt === undefined) el.__zhAlt = el.getAttribute('alt') || '';
      el.setAttribute('alt', en ? el.getAttribute('data-en-alt') : el.__zhAlt);
    }
    for (i = 0; i < i18nAria.length; i++) {
      el = i18nAria[i];
      if (el.__zhAria === undefined) el.__zhAria = el.getAttribute('aria-label') || '';
      el.setAttribute('aria-label', en ? el.getAttribute('data-en-aria') : el.__zhAria);
    }
    for (i = 0; i < i18nHolder.length; i++) {
      el = i18nHolder[i];
      if (el.__zhHolder === undefined) el.__zhHolder = el.getAttribute('placeholder') || '';
      el.setAttribute('placeholder', en ? el.getAttribute('data-en-placeholder') : el.__zhHolder);
    }
    document.documentElement.setAttribute('lang', en ? 'en' : 'zh-CN');
    var m = META_TEXT[en ? 'en' : 'zh'];
    document.title = m.title;
    var meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', m.desc);
    meta = document.querySelector('meta[property="og:title"]');
    if (meta) meta.setAttribute('content', m.ogTitle);
    meta = document.querySelector('meta[property="og:description"]');
    if (meta) meta.setAttribute('content', m.ogDesc);
    for (i = 0; i < langBtns.length; i++) {
      langBtns[i].setAttribute('aria-pressed', String(langBtns[i].getAttribute('data-lang') === (en ? 'en' : 'zh')));
    }
    for (i = 0; i < langHooks.length; i++) langHooks[i]();
    // 通知 type-engine.js 等独立模块
    try {
      document.dispatchEvent(new CustomEvent('lsc:lang', { detail: { lang: en ? 'en' : 'zh' } }));
    } catch (e) { /* 老浏览器没有 CustomEvent 构造器，忽略 */ }
    if (remember) { try { localStorage.setItem(LANG_KEY, en ? 'en' : 'zh'); } catch (e) {} }
  }

  for (var lb = 0; lb < langBtns.length; lb++) {
    langBtns[lb].addEventListener('click', function () { setLang(this.getAttribute('data-lang'), true); });
  }
  setLang(langIs(), false);

  /* ---------------- 5. 原件查看器 + SHA-256 原件指纹 ----------------
     每张原件的 SHA-256 写在 figure 的 data-sha256 上（对 assets/full/ 原始字节计算）。
     查看器里点「校验原件」：用 fetch 重新取字节，crypto.subtle.digest 重算，再逐字符比对。
     file:// 下浏览器不允许 fetch 本地字节，会提示「需在线校验」——这是协议限制，不是指纹问题。 */
  var exhibits = slice.call(document.querySelectorAll('.js-exhibit'));
  var viewer = document.getElementById('viewer');
  if (!viewer || !exhibits.length) return;

  var vImg = document.getElementById('viewer-img');
  var vCount = document.getElementById('viewer-count');
  var vSr = document.getElementById('viewer-sr');
  var vClose = document.getElementById('viewer-close');
  var vPrev = document.getElementById('viewer-prev');
  var vNext = document.getElementById('viewer-next');
  var vDigest = document.getElementById('viewer-digest');
  var vVerify = document.getElementById('viewer-verify');
  var vVerifyLabel = document.getElementById('viewer-verify-label');
  var vVerifyStatus = document.getElementById('viewer-verify-status');
  var current = 0;
  var lastFocus = null;
  var verifySeq = 0;

  var VERIFY_TEXT = {
    zh: {
      idle: '校验原件', working: '重算中…', ok: '字节一致', bad: '指纹不符', offline: '需在线校验',
      srWorking: '正在重新计算 SHA-256…',
      srOk: '校验通过：重新计算的 SHA-256 与页面记录的指纹一致。',
      srBad: '校验失败：原始字节与记录的 SHA-256 不一致。',
      srOffline: '无法读取原始字节；请通过线上 HTTPS 地址重新校验。'
    },
    en: {
      idle: 'Verify original', working: 'Hashing…', ok: 'Bytes match', bad: 'Mismatch', offline: 'Needs HTTP(S)',
      srWorking: 'Recomputing SHA-256…',
      srOk: 'Verification passed: the recomputed SHA-256 matches the fingerprint recorded in this page.',
      srBad: 'Verification failed: the bytes do not match the recorded SHA-256.',
      srOffline: 'Could not read the raw bytes; retry over HTTPS.'
    }
  };

  function verifyText() { return VERIFY_TEXT[langIs() === 'en' ? 'en' : 'zh']; }

  function setVerify(state, label, sr) {
    if (!vVerify) return;
    vVerify.setAttribute('data-state', state);
    if (vVerifyLabel) vVerifyLabel.textContent = label;
    if (vVerifyStatus) vVerifyStatus.textContent = sr || '';
  }

  function resetVerify(d) {
    verifySeq++;
    if (vVerify) {
      vVerify.removeAttribute('disabled');
      vVerify.removeAttribute('title');
    }
    setVerify('idle', verifyText().idle, '');
    if (vDigest) {
      if (d && d.sha) {
        vDigest.textContent = 'SHA-256 ' + d.sha.slice(0, 12) + '…';
        vDigest.title = 'SHA-256 ' + d.sha;
      } else {
        vDigest.textContent = '';
        vDigest.removeAttribute('title');
      }
    }
  }

  function exhibitData(i) {
    var el = exhibits[i];
    var img = el.querySelector('img');
    var en = document.documentElement.getAttribute('lang') === 'en';
    return {
      src: el.getAttribute('data-full'),
      alt: img ? img.getAttribute('alt') : '',
      caption: (en && el.getAttribute('data-en-caption')) || el.getAttribute('data-caption') || '',
      meta: (en && el.getAttribute('data-en-meta')) || el.getAttribute('data-meta') || '',
      sha: (el.getAttribute('data-sha256') || '').toLowerCase()
    };
  }

  function show(i) {
    current = (i + exhibits.length) % exhibits.length;
    var d = exhibitData(current);
    vImg.setAttribute('src', d.src);
    vImg.setAttribute('alt', d.alt);
    vCount.textContent = (current + 1) + ' / ' + exhibits.length;
    // 画面里不显示配文，但读屏要能拿到：这条只在无障碍树里存在
    if (vSr) vSr.textContent = (current + 1) + ' / ' + exhibits.length + '。' + d.caption + ' ' + d.meta;
    resetVerify(d);
  }

  function isOpen() { return viewer.getAttribute('data-open') === 'true'; }

  // 查看器开着的时候切语言，读屏文案与校验按钮文案要跟着换（会重置校验状态）
  langHooks.push(function () { if (isOpen()) show(current); });

  function open(i) {
    lastFocus = document.activeElement;
    show(i);
    viewer.hidden = false;
    void viewer.offsetWidth;
    viewer.setAttribute('data-open', 'true');
    document.body.classList.add('is-locked');
    vClose.focus();
  }

  function close() {
    viewer.setAttribute('data-open', 'false');
    document.body.classList.remove('is-locked');
    verifySeq++;
    if (vVerify) vVerify.removeAttribute('disabled');
    window.setTimeout(function () {
      if (!isOpen()) { viewer.hidden = true; vImg.removeAttribute('src'); }
    }, 260);
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    // 查看器锁过 body 滚动，关闭后主动补一次状态，不依赖滚动事件是否还在
    checkReveals();
    updateParallax();
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || typeof t.closest !== 'function') return;

    var ref = t.closest('[data-exhibit-ref]');
    if (ref) {
      var id = ref.getAttribute('data-exhibit-ref');
      for (var i = 0; i < exhibits.length; i++) {
        if (exhibits[i].getAttribute('data-exhibit') === id) { open(i); return; }
      }
      return;
    }

    var btn = t.closest('.js-exhibit .plate-btn');
    if (btn) {
      var fig = btn.closest('.js-exhibit');
      var idx = exhibits.indexOf(fig);
      if (idx > -1) open(idx);
      return;
    }

    if (isOpen() && (t === viewer || (t.classList && t.classList.contains('viewer-stage')))) close();
  });

  vClose.addEventListener('click', close);
  vPrev.addEventListener('click', function () { show(current - 1); });
  vNext.addEventListener('click', function () { show(current + 1); });

  if (vVerify) {
    vVerify.addEventListener('click', function () {
      if (!isOpen()) return;
      var d = exhibitData(current);
      if (!d.sha) return;
      var s = verifyText();
      var token = ++verifySeq;
      var canCrypto = window.crypto && window.crypto.subtle && typeof window.fetch === 'function';
      if (!canCrypto || window.location.protocol === 'file:') {
        setVerify('offline', s.offline, s.srOffline);
        return;
      }
      setVerify('working', s.working, s.srWorking);
      vVerify.setAttribute('disabled', 'disabled');
      fetch(d.src, { cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      }).then(function (buf) {
        return window.crypto.subtle.digest('SHA-256', buf);
      }).then(function (digest) {
        if (token !== verifySeq) return;
        var hex = slice.call(new Uint8Array(digest)).map(function (b) {
          return ('0' + b.toString(16)).slice(-2);
        }).join('');
        var ok = hex === d.sha;
        vVerify.removeAttribute('disabled');
        setVerify(ok ? 'ok' : 'bad', s[ok ? 'ok' : 'bad'], s[ok ? 'srOk' : 'srBad']);
        if (vDigest) { vDigest.textContent = 'SHA-256 ' + hex.slice(0, 12) + '…'; vDigest.title = 'SHA-256 ' + hex; }
      }).catch(function () {
        if (token !== verifySeq) return;
        vVerify.removeAttribute('disabled');
        setVerify('offline', s.offline, s.srOffline);
      });
    });
  }

  document.addEventListener('keydown', function (e) {
    if (!isOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(current - 1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); show(current + 1); return; }
    if (e.key === 'Tab') {
      var ring = [vClose, vVerify, vPrev, vNext].filter(function (el) { return el && !el.disabled; });
      var at = ring.indexOf(document.activeElement);
      e.preventDefault();
      var next = e.shiftKey
        ? (at <= 0 ? ring.length - 1 : at - 1)
        : (at === -1 || at === ring.length - 1 ? 0 : at + 1);
      ring[next].focus();
    }
  });

  /* ---------------- 6. 深链：index.html#exhibit-letter 直接打开某张原件 ---------------- */
  function openFromHash() {
    var m = /^#exhibit-(.+)$/.exec(window.location.hash || '');
    if (!m) return;
    for (var i = 0; i < exhibits.length; i++) {
      if (exhibits[i].getAttribute('data-exhibit') === m[1]) { open(i); return; }
    }
  }
  window.addEventListener('hashchange', openFromHash);
  openFromHash();

  /* ---------------- 7. 导航当前板块 ---------------- */
  var navLinks = slice.call(document.querySelectorAll('.nav-links a'));
  var sections = navLinks.map(function (a) {
    var href = a.getAttribute('href') || '';
    return href.charAt(0) === '#' ? document.querySelector(href) : null;
  }).filter(Boolean);

  if ('IntersectionObserver' in window && sections.length) {
    var ratios = {};
    var nio = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        ratios[en.target.id] = en.isIntersecting ? Math.max(en.intersectionRatio, 0.01) : 0;
      });
      var best = '', bestRatio = 0;
      Object.keys(ratios).forEach(function (k) {
        if (ratios[k] > bestRatio) { bestRatio = ratios[k]; best = k; }
      });
      navLinks.forEach(function (a) {
        a.setAttribute('aria-current', best && a.getAttribute('href') === '#' + best ? 'true' : 'false');
      });
    }, { threshold: [0, 0.12, 0.3, 0.55, 0.8], rootMargin: '-76px 0px -45% 0px' });
    sections.forEach(function (s) { nio.observe(s); });
  }

  /* ---------------- 8. 档案检索（Ctrl/⌘ K） ----------------
     索引不在 HTML 里另存一份：打开时直接从导航、16 个 figure 的图注和操作项现场生成。
     中英文关键词同时进 haystack；结果按当前语言显示。列表用 aria-activedescendant 驱动。 */
  var palette = document.getElementById('palette');
  if (!palette) return;
  var palInput = document.getElementById('palette-input');
  var palList = document.getElementById('palette-list');
  var palStatus = document.getElementById('palette-status');
  var palCloseBtn = document.getElementById('palette-close');
  var palOpeners = slice.call(document.querySelectorAll('[data-palette-open]'));
  var palEntries = [];
  var palShown = [];
  var palActive = 0;
  var paletteOpen = false;
  var palLastFocus = null;
  var palHideTimer = 0;

  function palCopy() {
    if (langIs() === 'en') {
      return {
        kinds: { section: 'Section', exhibit: 'Exhibit', action: 'Action' },
        results: function (n) { return n + (n === 1 ? ' result' : ' results'); },
        none: 'No matches',
        empty: 'Nothing matches. Try AMC, PCR, certificate, glasses.'
      };
    }
    return {
      kinds: { section: '板块', exhibit: '原件', action: '操作' },
      results: function (n) { return n + ' 条结果'; },
      none: '没有匹配',
      empty: '没有匹配的档案。换个词试试：AMC、PCR、证书、导盲眼镜。'
    };
  }

  function stripMeta(root) {
    var metas = root.querySelectorAll('.cap-meta');
    for (var i = metas.length - 1; i >= 0; i--) metas[i].parentNode.removeChild(metas[i]);
    return (root.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function figTitles(fig) {
    var cap = fig.querySelector('figcaption');
    var noEl = cap ? cap.querySelector('.fig-no') : null;
    var main = cap && cap.children.length > 1 ? cap.children[1] : null;
    var noZh = noEl ? noEl.textContent.trim() : '';
    var noEn = (noEl && noEl.getAttribute('data-en')) || noZh;
    var tZh = main ? stripMeta(main.cloneNode(true)) : '';
    var tEn = tZh;
    var enHtml = main && main.getAttribute('data-en');
    if (enHtml) {
      var box = document.createElement('div');
      box.innerHTML = enHtml;
      tEn = stripMeta(box) || tZh;
    }
    return { noZh: noZh, noEn: noEn, zh: tZh, en: tEn };
  }

  function motionPrefersCalm() { return !!(reduceMotion && reduceMotion.matches); }

  function goToSection(id) {
    var el = document.getElementById(id);
    if (!el) return;
    var narrow = window.matchMedia && window.matchMedia('(max-width: 940px)').matches;
    var top = el.getBoundingClientRect().top + (window.pageYOffset || document.documentElement.scrollTop || 0) - (narrow ? 108 : 74);
    var smooth = !motionPrefersCalm() && ('scrollBehavior' in document.documentElement.style);
    window.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
    if (window.history && history.replaceState) history.replaceState(null, '', '#' + id);
    var h = el.querySelector('h2');
    if (h) {
      h.setAttribute('tabindex', '-1');
      try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); }
    }
  }

  function buildPaletteIndex() {
    palEntries = [];
    var order = 0;
    // 板块：名字来自导航链接本身（中英都在同一行里）
    navLinks.forEach(function (a) {
      var href = a.getAttribute('href') || '';
      if (href.charAt(0) !== '#' || href.length < 2) return;
      var id = href.slice(1);
      var sec = document.getElementById(id);
      if (!sec) return;
      var z = (a.textContent || '').trim();
      var e = a.getAttribute('data-en') || z;
      var h2 = sec.querySelector('h2');
      var hz = h2 ? h2.textContent.trim() : '';
      var he = h2 && h2.getAttribute('data-en') ? h2.getAttribute('data-en') : hz;
      palEntries.push({
        kind: 'section', label: { zh: z, en: e },
        hay: (z + ' ' + e + ' ' + hz + ' ' + he + ' ' + id).toLowerCase(),
        order: order++,
        run: (function (sid) { return function () { goToSection(sid); }; })(id)
      });
    });
    // 原件：标题从 figcaption 现场拆出来，图注 / 出处 / id 一起进搜索文本
    exhibits.forEach(function (fig, idx) {
      var t = figTitles(fig);
      var capZh = fig.getAttribute('data-caption') || '';
      var capEn = fig.getAttribute('data-en-caption') || capZh;
      var metaZh = fig.getAttribute('data-meta') || '';
      var metaEn = fig.getAttribute('data-en-meta') || metaZh;
      var labelZh = (t.noZh ? t.noZh + ' · ' : '') + t.zh;
      var labelEn = (t.noEn ? t.noEn + ' · ' : '') + t.en;
      palEntries.push({
        kind: 'exhibit', label: { zh: labelZh, en: labelEn },
        hay: [labelZh, labelEn, capZh, capEn, metaZh, metaEn, fig.getAttribute('data-exhibit') || ''].join(' ').toLowerCase(),
        order: order++,
        run: (function (i) { return function () { open(i); }; })(idx)
      });
    });
    // 操作
    palEntries.push({
      kind: 'action', label: { zh: '切换语言为 English', en: 'Switch language to 中文' },
      hay: '切换语言 英文 中文 english language switch 中英',
      order: order++,
      run: function () { setLang(langIs() === 'en' ? 'zh' : 'en', true); }
    });
    palEntries.push({
      kind: 'action', label: { zh: '播放 / 暂停背景音乐', en: 'Toggle background music' },
      hay: '背景音乐 音乐 播放 暂停 music background audio toggle',
      order: order++,
      run: function () {
        var b = document.getElementById('music-toggle');
        if (b) b.click();
      }
    });
    palEntries.push({
      kind: 'action', label: { zh: '回到顶部', en: 'Back to top' },
      hay: '顶部 回到顶部 top back scroll home',
      order: order++,
      run: function () {
        window.scrollTo({ top: 0, behavior: motionPrefersCalm() ? 'auto' : 'smooth' });
        if (window.history && history.replaceState) history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    });
  }

  function updatePalActive(scroll) {
    if (palActive < 0 || !palShown.length) {
      palInput.removeAttribute('aria-activedescendant');
      return;
    }
    var items = palList.children;
    for (var i = 0; i < items.length; i++) {
      var li = items[i];
      if (li.getAttribute('role') !== 'option') continue;
      var on = i === palActive;
      li.setAttribute('aria-selected', String(on));
      if (on) {
        palInput.setAttribute('aria-activedescendant', li.id);
        if (scroll) {
          var r = li.getBoundingClientRect();
          var lr = palList.getBoundingClientRect();
          if (r.bottom > lr.bottom) palList.scrollTop += r.bottom - lr.bottom + 4;
          else if (r.top < lr.top) palList.scrollTop -= lr.top - r.top + 4;
        }
      }
    }
  }

  function renderPalette() {
    var s = palCopy();
    var lang = langIs();
    var q = (palInput.value || '').trim().toLowerCase();
    var hits = [];
    for (var i = 0; i < palEntries.length; i++) {
      var en = palEntries[i];
      if (!q) { hits.push({ e: en, score: 0 }); continue; }
      var parts = q.split(/\s+/);
      var ok = true;
      for (var p = 0; p < parts.length; p++) {
        if (parts[p] && en.hay.indexOf(parts[p]) < 0) { ok = false; break; }
      }
      if (!ok) continue;
      var score = 0;
      var pos = en.hay.indexOf(q);
      if (pos > -1) score += 100 - Math.min(pos, 80);
      if (en.label.zh.toLowerCase().indexOf(q) === 0 || en.label.en.toLowerCase().indexOf(q) === 0) score += 40;
      hits.push({ e: en, score: score });
    }
    if (q) hits.sort(function (a, b) { return b.score - a.score || a.e.order - b.e.order; });
    palShown = hits.map(function (h) { return h.e; });
    if (!palShown.length) palActive = -1;
    else if (palActive < 0 || palActive >= palShown.length) palActive = 0;

    palList.innerHTML = '';
    if (!palShown.length) {
      var empty = document.createElement('li');
      empty.className = 'palette-empty';
      empty.setAttribute('role', 'presentation');
      empty.textContent = s.empty;
      palList.appendChild(empty);
      palStatus.textContent = s.none;
      palInput.removeAttribute('aria-activedescendant');
      return;
    }
    var frag = document.createDocumentFragment();
    for (var j = 0; j < palShown.length; j++) {
      var entry = palShown[j];
      var li = document.createElement('li');
      li.className = 'palette-item';
      li.id = 'pal-opt-' + j;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(j === palActive));
      li.setAttribute('data-index', String(j));
      var kind = document.createElement('span');
      kind.className = 'pal-kind';
      kind.textContent = s.kinds[entry.kind] || entry.kind;
      var label = document.createElement('span');
      label.className = 'pal-label';
      label.textContent = entry.label[lang] || entry.label.zh;
      var mark = document.createElement('span');
      mark.className = 'pal-go';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '→';
      li.appendChild(kind);
      li.appendChild(label);
      li.appendChild(mark);
      frag.appendChild(li);
    }
    palList.appendChild(frag);
    palStatus.textContent = s.results(palShown.length);
    updatePalActive(false);
  }

  function movePalette(delta) {
    if (!palShown.length) return;
    palActive = (palActive + delta + palShown.length) % palShown.length;
    updatePalActive(true);
  }

  function openPalette() {
    if (paletteOpen || isOpen()) return;
    palLastFocus = document.activeElement;
    palInput.value = '';
    palActive = 0;
    paletteOpen = true;
    if (palHideTimer) { window.clearTimeout(palHideTimer); palHideTimer = 0; }
    palette.hidden = false;
    void palette.offsetWidth;
    palette.setAttribute('data-open', 'true');
    document.body.classList.add('is-locked');
    renderPalette();
    palInput.focus();
  }

  function closePalette() {
    if (!paletteOpen) return;
    paletteOpen = false;
    palette.setAttribute('data-open', 'false');
    if (!isOpen()) document.body.classList.remove('is-locked');
    palHideTimer = window.setTimeout(function () {
      if (!paletteOpen) palette.hidden = true;
    }, 180);
    if (palLastFocus && typeof palLastFocus.focus === 'function') palLastFocus.focus();
  }

  function activatePalette(idx) {
    if (idx < 0 || idx >= palShown.length) return;
    var entry = palShown[idx];
    closePalette();
    entry.run();
  }

  palOpeners.forEach(function (btn) { btn.addEventListener('click', openPalette); });
  if (palCloseBtn) palCloseBtn.addEventListener('click', closePalette);
  palette.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('[data-palette-close]')) closePalette();
  });
  palInput.addEventListener('input', function () {
    palActive = 0;
    renderPalette();
  });
  palList.addEventListener('click', function (e) {
    var t = e.target;
    var li = t && t.closest ? t.closest('.palette-item') : null;
    if (!li) return;
    var idx = parseInt(li.getAttribute('data-index'), 10);
    if (!isNaN(idx)) activatePalette(idx);
  });
  palList.addEventListener('mouseover', function (e) {
    var t = e.target;
    var li = t && t.closest ? t.closest('.palette-item') : null;
    if (!li) return;
    var idx = parseInt(li.getAttribute('data-index'), 10);
    if (!isNaN(idx) && idx !== palActive) { palActive = idx; updatePalActive(false); }
  });

  function isTypingTarget(el) {
    if (!el) return false;
    var tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
  }

  document.addEventListener('keydown', function (e) {
    var k = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && k === 'k') {
      e.preventDefault();
      if (isOpen()) return;
      if (paletteOpen) closePalette(); else openPalette();
      return;
    }
    if (!paletteOpen) {
      if (e.key === '/' && !isOpen() && !isTypingTarget(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        openPalette();
      }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); closePalette(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); movePalette(1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); movePalette(-1); return; }
    if (e.key === 'Enter') { e.preventDefault(); activatePalette(palActive); return; }
    if (e.key === 'Tab') {
      var f = [palInput, palCloseBtn].filter(Boolean);
      var at = f.indexOf(document.activeElement);
      e.preventDefault();
      var nxt = e.shiftKey
        ? (at <= 0 ? f.length - 1 : at - 1)
        : (at === -1 || at === f.length - 1 ? 0 : at + 1);
      f[nxt].focus();
    }
  });

  langHooks.push(function () { if (paletteOpen) renderPalette(); });
  buildPaletteIndex();
})();
