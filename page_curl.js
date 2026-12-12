/* ============================================================================
   ग्रंथालय (Granthalay) — Realistic 3D Corner Page Curl, Native Soft Sound & Haptic
   (page_curl.js — v1.2)
   - True geometric diagonal corner curl (Flipleaf / Apple Books style)
   - Native Android SoundPool silky paper rustle (zero WebView autoplay blocks!)
     + properly gain-calibrated Web Audio API fallback for browsers
   - Native Android gentle haptic vibration (16ms light tap) with ON/OFF toggle
   ============================================================================ */
(function () {
  // ===== 1. SOFT PAPER TURN SOUND (NATIVE ANDROID SOUNDPOOL + WEB AUDIO FALLBACK) =====
  let _audioCtx = null;
  let _noiseBuf = null;

  function ensureAudioCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!_audioCtx) _audioCtx = new AC();
    if (_audioCtx.state === 'suspended') {
      _audioCtx.resume().catch(() => {});
    }
    if (!_noiseBuf && _audioCtx) {
      const sr = _audioCtx.sampleRate;
      const len = Math.floor(sr * 0.32);
      const buf = _audioCtx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, peak = 0.001;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.96 * b0 + w * 0.08;
        b1 = 0.88 * b1 + w * 0.14;
        b2 = 0.70 * b2 + w * 0.22;
        const v = b0 + b1 + b2 + w * 0.18;
        data[i] = v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      // Normalize buffer cleanly to 0.92 peak so volume slider works accurately
      const norm = 0.92 / peak;
      for (let i = 0; i < len; i++) data[i] *= norm;
      _noiseBuf = buf;
    }
    return _audioCtx;
  }

  function playSoftPageSound(volumeScale) {
    try {
      const prefs = window.GranthalayDB ? window.GranthalayDB.getPrefsSync() : {};
      if (prefs.flipSound === false) return;
      const volPref = typeof prefs.flipSoundVol === 'number' ? prefs.flipSoundVol : 0.35;
      const vol = Math.max(0.05, Math.min(1.0, volPref * (volumeScale || 1)));

      // 1. Prefer Native Android SoundPool (100% reliable, instant, zero autoplay blocks!)
      if (window.AndroidNative && typeof window.AndroidNative.playPageSound === 'function') {
        try {
          window.AndroidNative.playPageSound(vol);
          return;
        } catch (_) {}
      }

      // 2. Web Audio API fallback (properly gain-calibrated for browser speakers)
      const ctx = ensureAudioCtx();
      if (!ctx || !_noiseBuf) return;
      const now = ctx.currentTime;

      const src = ctx.createBufferSource();
      src.buffer = _noiseBuf;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(620, now);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(0.85, now);
      bp.frequency.setValueAtTime(1250, now);
      bp.frequency.exponentialRampToValueAtTime(2400, now + 0.08);
      bp.frequency.exponentialRampToValueAtTime(920, now + 0.21);

      // Makeup gain (~2.2x) compensates for bandpass attenuation while staying silky & gentle
      const outVol = Math.min(0.95, vol * 1.15);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(outVol * 0.65, now + 0.03);
      gain.gain.linearRampToValueAtTime(outVol, now + 0.085);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.23);

      src.connect(hp);
      hp.connect(bp);
      bp.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.25);
    } catch (_) {}
  }

  function triggerHaptic(forceTest) {
    try {
      const prefs = window.GranthalayDB ? window.GranthalayDB.getPrefsSync() : {};
      if (!forceTest && prefs.flipVibrate === false) return;

      if (window.AndroidNative && typeof window.AndroidNative.vibrate === 'function') {
        window.AndroidNative.vibrate(16);
        return;
      }
      if (navigator.vibrate) {
        navigator.vibrate(14);
      }
    } catch (_) {}
  }

  function playFeedback(volumeScale) {
    playSoftPageSound(volumeScale);
    triggerHaptic(false);
  }

  document.addEventListener('touchstart', () => { try { ensureAudioCtx(); } catch (_) {} }, { once: true, passive: true });
  document.addEventListener('click', () => { try { ensureAudioCtx(); } catch (_) {} }, { once: true, passive: true });

  // ===== 2. 3D DIAGONAL PAPER CURL GEOMETRY =====
  function clipPolygonHalfplane(poly, mx, my, nx, ny, keepNegative) {
    const out = [];
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const rawA = (a[0] - mx) * nx + (a[1] - my) * ny;
      const rawB = (b[0] - mx) * nx + (b[1] - my) * ny;
      const da = keepNegative ? -rawA : rawA;
      const db = keepNegative ? -rawB : rawB;
      if (da >= -0.001) out.push(a);
      if ((da > 0.001 && db < -0.001) || (da < -0.001 && db > 0.001)) {
        const t = da / (da - db);
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
    return out;
  }

  function reflectPoint(p, mx, my, nx, ny) {
    const d = (p[0] - mx) * nx + (p[1] - my) * ny;
    return [p[0] - 2 * d * nx, p[1] - 2 * d * ny];
  }

  function polyToCss(poly) {
    if (!poly || poly.length < 3) return 'polygon(0 0, 0 0, 0 0)';
    return 'polygon(' + poly.map((pt) => `${pt[0].toFixed(1)}px ${pt[1].toFixed(1)}px`).join(', ') + ')';
  }

  function getThemePaperColors(theme) {
    if (theme === 'light') {
      return {
        pageBg: '#ffffff',
        backBg: '#efe9dd',
        textOpacity: 0.14,
        underShadow: 'rgba(0, 0, 0, 0.40)',
        flapShadow: 'rgba(0, 0, 0, 0.24)',
        creaseDark: 'rgba(0, 0, 0, 0.28)',
        specular: 'rgba(255, 255, 255, 0.74)',
        edgeStroke: 'rgba(0, 0, 0, 0.16)'
      };
    }
    if (theme === 'sepia') {
      return {
        pageBg: '#f4ecd8',
        backBg: '#e4d6b8',
        textOpacity: 0.15,
        underShadow: 'rgba(52, 34, 14, 0.44)',
        flapShadow: 'rgba(52, 34, 14, 0.28)',
        creaseDark: 'rgba(52, 34, 14, 0.30)',
        specular: 'rgba(255, 250, 236, 0.62)',
        edgeStroke: 'rgba(72, 48, 22, 0.22)'
      };
    }
    if (theme === 'warm') {
      return {
        pageBg: '#181410',
        backBg: '#2f271e',
        textOpacity: 0.16,
        underShadow: 'rgba(0, 0, 0, 0.72)',
        flapShadow: 'rgba(0, 0, 0, 0.46)',
        creaseDark: 'rgba(0, 0, 0, 0.48)',
        specular: 'rgba(255, 235, 200, 0.24)',
        edgeStroke: 'rgba(245, 215, 170, 0.26)'
      };
    }
    return {
      pageBg: '#000000',
      backBg: '#1d2230',
      textOpacity: 0.16,
      underShadow: 'rgba(0, 0, 0, 0.82)',
      flapShadow: 'rgba(0, 0, 0, 0.58)',
      creaseDark: 'rgba(0, 0, 0, 0.56)',
      specular: 'rgba(220, 234, 255, 0.24)',
      edgeStroke: 'rgba(180, 205, 255, 0.28)'
    };
  }

  // ===== 3. INTERACTIVE + ANIMATED 3D CURL ENGINE =====
  let _active = false;
  let _rafId = null;
  let _layer = null;
  let _underHold = null;
  let _frontClip = null;
  let _backClip = null;
  let _backInner = null;
  let _fxCanvas = null;
  let _fxCtx = null;
  let _W = 360;
  let _H = 720;
  let _dpr = 2;
  let _colors = getThemePaperColors('amoled');
  let _curP = [360, 720];

  function ensureOverlayDom() {
    const vp = document.getElementById('reader-viewport');
    if (!vp) return null;
    if (!_layer || !_layer.isConnected) {
      _layer = document.getElementById('curl-engine-layer');
      if (!_layer) {
        _layer = document.createElement('div');
        _layer.id = 'curl-engine-layer';
        _layer.className = 'curl-engine-layer hidden';
        _layer.innerHTML = `
          <div id="curl-under-hold" class="curl-under-hold hidden"></div>
          <div id="curl-front-clip" class="curl-front-clip"></div>
          <div id="curl-back-clip" class="curl-back-clip">
            <div id="curl-back-inner" class="curl-back-inner"></div>
          </div>
          <canvas id="curl-fx-canvas" class="curl-fx-canvas"></canvas>
        `;
        vp.appendChild(_layer);
      }
      _underHold = document.getElementById('curl-under-hold');
      _frontClip = document.getElementById('curl-front-clip');
      _backClip = document.getElementById('curl-back-clip');
      _backInner = document.getElementById('curl-back-inner');
      _fxCanvas = document.getElementById('curl-fx-canvas');
      _fxCtx = _fxCanvas ? _fxCanvas.getContext('2d') : null;
    }
    return _layer;
  }

  function cloneSnapshotNode(sourceEl, isPdfCanvas) {
    if (isPdfCanvas) {
      const cvs = document.getElementById('reader-pdf-canvas');
      if (!cvs) return document.createElement('div');
      const wrap = document.createElement('div');
      const cvsFilter = window.getComputedStyle ? window.getComputedStyle(cvs).filter : 'none';
      const pdfWrap = document.getElementById('reader-pdf-wrap');
      const padTop = pdfWrap ? Math.max(0, Math.round(cvs.getBoundingClientRect().top - pdfWrap.getBoundingClientRect().top)) : 16;
      wrap.style.cssText = `width:100%;height:100%;display:flex;align-items:flex-start;justify-content:center;padding-top:${padTop}px;background:${_colors.pageBg};overflow:hidden;`;
      const img = document.createElement('img');
      img.src = cvs.toDataURL('image/jpeg', 0.84);
      const dispW = cvs.style.width || (cvs.clientWidth + 'px');
      const dispH = cvs.style.height || (cvs.clientHeight + 'px');
      img.style.cssText = `width:${dispW};height:${dispH};max-width:100%;object-fit:contain;display:block;border-radius:6px;filter:${cvsFilter || 'none'};`;
      wrap.appendChild(img);
      return wrap;
    }
    const clone = sourceEl.cloneNode(true);
    clone.removeAttribute('id');
    clone.style.transition = 'none';
    return clone;
  }

  function setupDimensionsAndTheme() {
    const vp = document.getElementById('reader-viewport');
    const stage = document.getElementById('reader-stage');
    const refEl = (stage && !stage.classList.contains('hidden')) ? stage : vp;
    const rect = refEl.getBoundingClientRect();
    const vpRect = vp.getBoundingClientRect();

    _W = Math.max(200, rect.width);
    _H = Math.max(260, rect.height);
    _dpr = Math.min(2, window.devicePixelRatio || 1);

    const theme = (window.GranthalayDB && window.GranthalayDB.getPrefsSync().theme) || 'amoled';
    _colors = getThemePaperColors(theme);

    _layer.style.top = (rect.top - vpRect.top) + 'px';
    _layer.style.left = (rect.left - vpRect.left) + 'px';
    _layer.style.width = _W + 'px';
    _layer.style.height = _H + 'px';

    _fxCanvas.width = Math.round(_W * _dpr);
    _fxCanvas.height = Math.round(_H * _dpr);
    _fxCanvas.style.width = _W + 'px';
    _fxCanvas.style.height = _H + 'px';
  }

  function setCurlingPage(snapshotEl, isPdfCanvas) {
    _frontClip.style.background = _colors.pageBg;
    _frontClip.innerHTML = '';
    _frontClip.appendChild(cloneSnapshotNode(snapshotEl, isPdfCanvas));

    _backClip.style.background = _colors.backBg;
    _backInner.style.opacity = String(_colors.textOpacity);
    _backInner.innerHTML = '';
    _backInner.appendChild(cloneSnapshotNode(snapshotEl, isPdfCanvas));
  }

  function drawCurlFrame(px, py) {
    if (!_active || !_frontClip || !_backClip || !_fxCtx) return;

    const dx0 = px;
    const dy0 = py - _H;
    const r0 = Math.hypot(dx0, dy0);
    if (r0 > _W - 0.5) {
      const s = (_W - 0.5) / r0;
      px = dx0 * s;
      py = _H + dy0 * s;
    }
    const maxTop = Math.hypot(_W, _H) - 0.5;
    const rt = Math.hypot(px, py);
    if (rt > maxTop) {
      const s = maxTop / rt;
      px *= s;
      py *= s;
    }

    _curP = [px, py];

    const cx = _W;
    const cy = _H;
    const vx = cx - px;
    const vy = cy - py;
    const distCP = Math.hypot(vx, vy);

    const ctx = _fxCtx;
    ctx.setTransform(_dpr, 0, 0, _dpr, 0, 0);
    ctx.clearRect(0, 0, _W, _H);

    if (distCP < 2.5) {
      _frontClip.style.clipPath = 'none';
      _backClip.style.clipPath = 'polygon(0 0, 0 0, 0 0)';
      return;
    }

    const nx = vx / distCP;
    const ny = vy / distCP;
    const mx = (cx + px) * 0.5;
    const my = (cy + py) * 0.5;

    const rect = [[0, 0], [_W, 0], [_W, _H], [0, _H]];
    const frontPoly = clipPolygonHalfplane(rect, mx, my, nx, ny, true);
    const peeledPoly = clipPolygonHalfplane(rect, mx, my, nx, ny, false);
    const backPoly = peeledPoly.map((pt) => reflectPoint(pt, mx, my, nx, ny));

    _frontClip.style.clipPath = polyToCss(frontPoly);
    _backClip.style.clipPath = polyToCss(backPoly);

    const a = 1 - 2 * nx * nx;
    const b = -2 * nx * ny;
    const c = -2 * nx * ny;
    const d = 1 - 2 * ny * ny;
    const d0 = 2 * (mx * nx + my * ny);
    const tx = d0 * nx;
    const ty = d0 * ny;
    _backInner.style.transform = `matrix(${a.toFixed(5)}, ${b.toFixed(5)}, ${c.toFixed(5)}, ${d.toFixed(5)}, ${tx.toFixed(2)}, ${ty.toFixed(2)})`;

    const curlSpan = Math.max(24, distCP * 0.5);
    const progress = Math.min(1, distCP / (_W * 1.95));

    if (peeledPoly.length >= 3) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(peeledPoly[0][0], peeledPoly[0][1]);
      for (let i = 1; i < peeledPoly.length; i++) ctx.lineTo(peeledPoly[i][0], peeledPoly[i][1]);
      ctx.closePath();
      ctx.clip();

      const shadowW = Math.max(20, Math.min(72, curlSpan * 0.36)) * (1 - progress * 0.32);
      const gradUnder = ctx.createLinearGradient(mx, my, mx + nx * shadowW, my + ny * shadowW);
      gradUnder.addColorStop(0, _colors.underShadow);
      gradUnder.addColorStop(0.35, _colors.flapShadow);
      gradUnder.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradUnder;
      ctx.fillRect(0, 0, _W, _H);
      ctx.restore();
    }

    if (backPoly.length >= 3 && frontPoly.length >= 3) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(frontPoly[0][0], frontPoly[0][1]);
      for (let i = 1; i < frontPoly.length; i++) ctx.lineTo(frontPoly[i][0], frontPoly[i][1]);
      ctx.closePath();
      ctx.clip();

      ctx.save();
      ctx.shadowColor = _colors.flapShadow;
      ctx.shadowBlur = Math.min(28, 12 + curlSpan * 0.08);
      ctx.shadowOffsetX = -nx * 5;
      ctx.shadowOffsetY = -ny * 3;
      ctx.fillStyle = _colors.backBg;
      ctx.beginPath();
      ctx.moveTo(backPoly[0][0], backPoly[0][1]);
      for (let i = 1; i < backPoly.length; i++) ctx.lineTo(backPoly[i][0], backPoly[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.moveTo(backPoly[0][0], backPoly[0][1]);
      for (let i = 1; i < backPoly.length; i++) ctx.lineTo(backPoly[i][0], backPoly[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (backPoly.length >= 3) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(backPoly[0][0], backPoly[0][1]);
      for (let i = 1; i < backPoly.length; i++) ctx.lineTo(backPoly[i][0], backPoly[i][1]);
      ctx.closePath();
      ctx.clip();

      const gLen = Math.max(38, Math.min(curlSpan, _W * 0.84));
      const gradRoll = ctx.createLinearGradient(mx, my, mx - nx * gLen, my - ny * gLen);
      gradRoll.addColorStop(0.00, _colors.creaseDark);
      gradRoll.addColorStop(0.11, 'rgba(0,0,0,0.03)');
      gradRoll.addColorStop(0.24, _colors.specular);
      gradRoll.addColorStop(0.42, 'rgba(255,255,255,0.06)');
      gradRoll.addColorStop(0.84, 'rgba(0,0,0,0.02)');
      gradRoll.addColorStop(1.00, _colors.creaseDark);
      ctx.fillStyle = gradRoll;
      ctx.fillRect(0, 0, _W, _H);

      ctx.strokeStyle = _colors.edgeStroke;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(backPoly[0][0], backPoly[0][1]);
      for (let i = 1; i < backPoly.length; i++) ctx.lineTo(backPoly[i][0], backPoly[i][1]);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  function endSession() {
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
    _active = false;
    if (_layer) _layer.classList.add('hidden');
    if (_underHold) { _underHold.classList.add('hidden'); _underHold.innerHTML = ''; }
    if (_frontClip) { _frontClip.innerHTML = ''; _frontClip.style.clipPath = 'none'; }
    if (_backInner) { _backInner.innerHTML = ''; _backInner.style.transform = ''; }
    if (_fxCtx && _fxCanvas) _fxCtx.clearRect(0, 0, _fxCanvas.width, _fxCanvas.height);
  }

  function animateArc(tStart, tEnd, durationMs, onDone) {
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
    const startTs = performance.now();
    const dur = Math.max(160, durationMs || 440);

    function step(now) {
      if (!_active) return;
      const raw = Math.min(1, (now - startTs) / dur);
      const ease = 1 - Math.pow(1 - raw, 3);
      const t = tStart + (tEnd - tStart) * ease;

      const px = _W - t * (_W * 1.98);
      const py = _H - Math.sin(Math.min(1, Math.max(0, t)) * Math.PI) * (_H * 0.17);
      drawCurlFrame(px, py);

      if (raw < 1) {
        _rafId = requestAnimationFrame(step);
      } else {
        _rafId = null;
        endSession();
        if (typeof onDone === 'function') onDone();
      }
    }
    _rafId = requestAnimationFrame(step);
  }

  function animateFromCurrentPoint(completeTurn, durationMs, onDone) {
    if (!_active) { if (onDone) onDone(); return; }
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }

    const sx = _curP[0];
    const sy = _curP[1];
    const ex = completeTurn ? -_W * 0.99 : _W;
    const ey = _H;
    const startTs = performance.now();
    const dur = Math.max(160, durationMs || 300);

    function step(now) {
      if (!_active) return;
      const raw = Math.min(1, (now - startTs) / dur);
      const ease = 1 - Math.pow(1 - raw, 3);
      const px = sx + (ex - sx) * ease;
      const py = sy + (ey - sy) * ease - Math.sin(raw * Math.PI) * (completeTurn ? _H * 0.05 : 0);
      drawCurlFrame(px, py);

      if (raw < 1) {
        _rafId = requestAnimationFrame(step);
      } else {
        _rafId = null;
        endSession();
        if (typeof onDone === 'function') onDone();
      }
    }
    _rafId = requestAnimationFrame(step);
  }

  const PageCurl = {
    isActive: () => _active,
    playSoftPageSound,
    triggerHaptic,
    playFeedback,

    animateTurn(direction, snapshotEl, isPdfCanvas, onSwitchUnderneath, onComplete) {
      const layer = ensureOverlayDom();
      if (!layer || !snapshotEl) {
        if (onSwitchUnderneath) onSwitchUnderneath();
        if (onComplete) onComplete();
        return;
      }

      if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
      setupDimensionsAndTheme();
      layer.classList.remove('hidden');
      _active = true;

      playFeedback(1.0);

      if (direction === 'next') {
        _underHold.classList.add('hidden');
        _underHold.innerHTML = '';
        setCurlingPage(snapshotEl, isPdfCanvas);
        drawCurlFrame(_W - 4, _H - 2);
        const maybePromise = onSwitchUnderneath ? onSwitchUnderneath() : null;
        if (isPdfCanvas && maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(() => {
            if (_active) animateArc(0.02, 1.0, 420, onComplete);
          }).catch(() => {
            if (_active) animateArc(0.02, 1.0, 420, onComplete);
          });
        } else {
          animateArc(0.02, 1.0, 440, onComplete);
        }
      } else {
        _underHold.style.background = _colors.pageBg;
        _underHold.innerHTML = '';
        _underHold.appendChild(cloneSnapshotNode(snapshotEl, isPdfCanvas));
        _underHold.classList.remove('hidden');

        const maybePromise = onSwitchUnderneath ? onSwitchUnderneath() : null;
        const startUncurl = () => {
          const liveHost = isPdfCanvas ? document.getElementById('reader-pdf-canvas-box') : document.getElementById('reader-columns');
          if (liveHost) setCurlingPage(liveHost, isPdfCanvas);
          drawCurlFrame(-_W * 0.96, _H - 6);
          animateArc(0.98, 0.0, 430, onComplete);
        };
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(() => requestAnimationFrame(startUncurl));
        } else {
          requestAnimationFrame(startUncurl);
        }
      }
    },

    startInteractiveNext(snapshotEl, isPdfCanvas, onSwitchUnderneath) {
      const layer = ensureOverlayDom();
      if (!layer || !snapshotEl) return false;
      if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
      setupDimensionsAndTheme();
      _underHold.classList.add('hidden');
      _underHold.innerHTML = '';
      setCurlingPage(snapshotEl, isPdfCanvas);
      layer.classList.remove('hidden');
      _active = true;
      drawCurlFrame(_W - 4, _H - 2);
      if (onSwitchUnderneath) onSwitchUnderneath();
      return true;
    },

    updateInteractiveDrag(fingerX, fingerY) {
      if (!_active) return;
      const mappedX = Math.max(-_W * 0.98, Math.min(_W - 2, fingerX * 1.48 - _W * 0.48));
      const mappedY = Math.max(_H * 0.22, Math.min(_H, fingerY + (_H - fingerY) * 0.32));
      drawCurlFrame(mappedX, mappedY);
    },

    finishInteractiveDrag(commitTurn, onDone) {
      if (!_active) { if (onDone) onDone(); return; }
      if (commitTurn) playFeedback(0.95);
      animateFromCurrentPoint(commitTurn, commitTurn ? 290 : 210, onDone);
    },

    cancel: endSession
  };

  window.PageCurl = PageCurl;
})();
