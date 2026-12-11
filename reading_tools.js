/* ============================================================================
   ग्रंथालय (Granthalay) — Pro Reading Tools, Analytics & MD3 Themes (reading_tools.js v2.0)
   - Automatic Scrolling (adjustable speed 1..10, play/pause, auto chapter advance)
   - Reading Focus Mode (soft dimming mask spotlighting current reading band)
   - Draggable Reading Ruler (guide bar with finger-drag handle & adjustable height)
   - Custom Font Importer (.ttf/.otf/.woff2 stored in IndexedDB & loaded via FontFace)
   - Daily Reading Goal, Streak Tracker & Material Design 3 Analytics Dashboard + CSV
   - Landscape / Portrait Orientation & Immersive Fullscreen Controller
   - Material Design 3 Accent Theme Engine (5 curated palettes)
   ============================================================================ */
(function () {
  const esc = (s) => window.BookParser ? window.BookParser.escHtml(s) : String(s || '');
  function $(id) { return document.getElementById(id); }

  const ACCENT_PALETTES = {
    indigo:  { name: 'रॉयल निळा',   accent: '#6c9eff', solid: '#2b67f6', soft: 'rgba(108, 158, 255, 0.16)', gold: '#f5c563' },
    gold:    { name: 'सुवर्ण अंबर', accent: '#f5c563', solid: '#c98a1c', soft: 'rgba(245, 197, 99, 0.18)',  gold: '#ffd97d' },
    emerald: { name: 'पाचू हिरवा',  accent: '#6ee7b7', solid: '#15803d', soft: 'rgba(110, 231, 183, 0.16)', gold: '#a7f3d0' },
    rose:    { name: 'गुलाबी रूबी', accent: '#fda4af', solid: '#be123c', soft: 'rgba(253, 164, 175, 0.16)', gold: '#fecdd3' },
    teal:    { name: 'सागर निळा',   accent: '#5eead4', solid: '#0f766e', soft: 'rgba(94, 234, 212, 0.16)',  gold: '#99f6e4' }
  };

  // --- Auto-Scroll State ---
  let _asActive = false;
  let _asPaused = false;
  let _asRaf = null;
  let _asLastTs = 0;
  let _asCarry = 0;

  // --- Reading Session Timer State ---
  let _activeBookId = null;
  let _sessionTimerId = null;
  let _pendingSeconds = 0;
  let _pendingPages = 0;
  let _lastActivityTs = Date.now();
  let _goalCelebratedDate = '';

  // --- Loaded Custom Fonts Cache ---
  let _customFonts = [];

  // --- Ruler Drag State ---
  let _rulerDragging = false;
  let _rulerDragBound = false;

  function applyAccentTheme(themeKey) {
    const pal = ACCENT_PALETTES[themeKey] || ACCENT_PALETTES.indigo;
    const root = document.documentElement;
    root.style.setProperty('--accent', pal.accent);
    root.style.setProperty('--accent-solid', pal.solid);
    root.style.setProperty('--accent-soft', pal.soft);
    root.style.setProperty('--gold', pal.gold);
  }

  // ===== 1. CUSTOM FONTS (.ttf / .otf / .woff2) =====
  async function loadAllCustomFonts() {
    if (!window.GranthalayDB || !window.GranthalayDB.getCustomFonts) return [];
    _customFonts = await window.GranthalayDB.getCustomFonts();
    if (typeof FontFace === 'undefined') return _customFonts;

    for (const f of _customFonts) {
      try {
        const already = Array.from(document.fonts).some((df) => df.family === f.cssFamily);
        if (!already && f.dataUrl) {
          const ff = new FontFace(f.cssFamily, `url("${f.dataUrl}")`);
          await ff.load();
          document.fonts.add(ff);
        }
      } catch (_) {}
    }
    return _customFonts;
  }

  async function importFontFile(file) {
    if (!file) return null;
    if (file.size > 6 * 1024 * 1024) {
      window.GranthalayApp.toast('फॉन्ट फाईल 6 MB पेक्षा लहान असावी.');
      return null;
    }
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const dataUrl = reader.result;
          const rec = await window.GranthalayDB.saveCustomFont(file.name, dataUrl);
          if (typeof FontFace !== 'undefined') {
            const ff = new FontFace(rec.cssFamily, `url("${dataUrl}")`);
            await ff.load();
            document.fonts.add(ff);
          }
          _customFonts = await window.GranthalayDB.getCustomFonts();
          await window.GranthalayDB.savePrefs({ fontFamily: 'custom:' + rec.id });
          if (window.GranthalayReader && window.GranthalayReader.refreshAppearance) {
            window.GranthalayReader.refreshAppearance();
          }
          window.GranthalayApp.toast(`✓ "${rec.name}" फॉन्ट जोडला व लागू केला!`);
          resolve(rec);
        } catch (err) {
          window.GranthalayApp.toast('फॉन्ट लोड करताना त्रुटी: अवैध फॉन्ट फाईल.');
          resolve(null);
        }
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  function resolveCustomFontCss(fontKey) {
    if (!fontKey || !fontKey.startsWith('custom:')) return null;
    const id = fontKey.slice(7);
    const f = _customFonts.find((x) => x.id === id);
    return f ? `"${f.cssFamily}", "Noto Sans Devanagari", sans-serif` : null;
  }

  // ===== 2. AUTOMATIC SCROLLING =====
  function renderAutoScrollBar() {
    const bar = $('reader-autoscroll-bar');
    if (!bar) return;
    if (!_asActive) {
      bar.classList.add('hidden');
      return;
    }
    const p = window.GranthalayDB.getPrefsSync();
    const spd = Math.max(1, Math.min(10, Number(p.autoScrollSpeed) || 3));
    bar.classList.remove('hidden');
    bar.innerHTML = `
      <div class="as-bar-inner">
        <button type="button" class="tts-play-btn" title="सुरू/थांबवा" onclick="ReadingTools.toggleAutoScrollPause()">${_asPaused ? '▶' : '⏸'}</button>
        <div class="as-speed-wrap">
          <span class="as-lbl">ऑटो-स्क्रोल वेग: <strong>${spd}</strong></span>
          <input type="range" min="1" max="10" step="1" value="${spd}" class="as-slider" oninput="ReadingTools.setAutoScrollSpeed(this.value)" />
        </div>
        <button type="button" class="icon-btn sm" title="ऑटो-स्क्रोल बंद" onclick="ReadingTools.stopAutoScroll()">✕</button>
      </div>
    `;
  }

  function autoScrollTick(ts) {
    if (!_asActive || _asPaused) {
      _asRaf = null;
      return;
    }
    if (!_asLastTs) _asLastTs = ts;
    const dt = Math.min(0.1, (ts - _asLastTs) / 1000);
    _asLastTs = ts;

    const p = window.GranthalayDB.getPrefsSync();
    const spd = Math.max(1, Math.min(10, Number(p.autoScrollSpeed) || 3));
    // Speed curve: 14 px/sec (level 1) up to 160 px/sec (level 10)
    const pxPerSec = 10 + Math.pow(spd, 1.55) * 4.2;
    _asCarry += pxPerSec * dt;

    const scrollEl = $('reader-scroll-body');
    if (scrollEl && !scrollEl.classList.contains('hidden')) {
      const move = Math.floor(_asCarry);
      if (move >= 1) {
        _asCarry -= move;
        const maxTop = scrollEl.scrollHeight - scrollEl.clientHeight;
        if (scrollEl.scrollTop >= maxTop - 2) {
          // Reached chapter bottom -> advance cleanly to next chapter!
          _asPaused = true;
          renderAutoScrollBar();
          if (window.GranthalayReader && window.GranthalayReader.nextPage) {
            window.GranthalayReader.nextPage();
            setTimeout(() => {
              if (_asActive) {
                _asPaused = false;
                _asLastTs = 0;
                renderAutoScrollBar();
                _asRaf = requestAnimationFrame(autoScrollTick);
              }
            }, 650);
          }
          return;
        }
        scrollEl.scrollTop += move;
      }
    }
    _asRaf = requestAnimationFrame(autoScrollTick);
  }

  async function startAutoScroll() {
    const p = window.GranthalayDB.getPrefsSync();
    // Auto-scroll requires vertical scroll body; switch cleanly if needed
    if (p.pageMode !== 'scroll') {
      await window.GranthalayDB.savePrefs({ pageMode: 'scroll' });
      if (window.GranthalayReader && window.GranthalayReader.refreshLayoutForMode) {
        await window.GranthalayReader.refreshLayoutForMode();
      }
      window.GranthalayApp.toast('ऑटो-स्क्रोलसाठी स्क्रोल मोड सुरू केला आहे.', 2000);
    }
    _asActive = true;
    _asPaused = false;
    _asLastTs = 0;
    _asCarry = 0;
    renderAutoScrollBar();
    if (_asRaf) cancelAnimationFrame(_asRaf);
    _asRaf = requestAnimationFrame(autoScrollTick);
  }

  function stopAutoScroll() {
    _asActive = false;
    _asPaused = false;
    if (_asRaf) { cancelAnimationFrame(_asRaf); _asRaf = null; }
    renderAutoScrollBar();
  }

  function toggleAutoScrollPause() {
    if (!_asActive) { startAutoScroll(); return; }
    _asPaused = !_asPaused;
    _asLastTs = 0;
    renderAutoScrollBar();
    if (!_asPaused) {
      if (_asRaf) cancelAnimationFrame(_asRaf);
      _asRaf = requestAnimationFrame(autoScrollTick);
    }
  }

  // ===== 3. READING RULER & FOCUS MODE OVERLAY =====
  function syncRulerAndFocusDom() {
    const p = window.GranthalayDB.getPrefsSync();
    const ruler = $('reader-ruler-guide');
    const focusTop = $('reader-focus-top');
    const focusBot = $('reader-focus-bottom');
    const viewReader = $('view-reader');

    const yPct = Math.max(12, Math.min(82, Number(p.rulerY) || 42));
    const hPx = Math.max(36, Math.min(110, Number(p.rulerHeight) || 54));

    if (ruler) {
      ruler.classList.toggle('hidden', !p.rulerMode);
      ruler.style.top = yPct + '%';
      ruler.style.height = hPx + 'px';
    }

    if (focusTop && focusBot) {
      const showFocus = Boolean(p.focusMode);
      focusTop.classList.toggle('hidden', !showFocus);
      focusBot.classList.toggle('hidden', !showFocus);
      if (showFocus) {
        const bandHalfPct = p.rulerMode ? Math.max(6, (hPx / Math.max(400, window.innerHeight)) * 56) : 13;
        const topH = Math.max(0, yPct - bandHalfPct);
        const botTop = Math.min(100, yPct + bandHalfPct);
        focusTop.style.height = topH + '%';
        focusBot.style.top = botTop + '%';
      }
    }

    if (viewReader) {
      viewReader.classList.toggle('is-dyslexia', Boolean(p.dyslexiaMode));
      viewReader.setAttribute('data-paper-texture', p.paperTexture || 'none');
    }

    bindRulerDragOnce();
  }

  function bindRulerDragOnce() {
    if (_rulerDragBound) return;
    const handle = $('reader-ruler-handle');
    if (!handle) return;
    _rulerDragBound = true;

    const onMove = (clientY) => {
      if (!_rulerDragging) return;
      const pct = Math.max(12, Math.min(82, Math.round((clientY / Math.max(300, window.innerHeight)) * 100)));
      const p = window.GranthalayDB.getPrefsSync();
      p.rulerY = pct;
      syncRulerAndFocusDom();
    };

    handle.addEventListener('touchstart', (e) => {
      e.stopPropagation();
      _rulerDragging = true;
    }, { passive: true });

    handle.addEventListener('touchmove', (e) => {
      if (!_rulerDragging || !e.touches.length) return;
      e.stopPropagation();
      onMove(e.touches[0].clientY);
    }, { passive: true });

    handle.addEventListener('touchend', (e) => {
      if (!_rulerDragging) return;
      e.stopPropagation();
      _rulerDragging = false;
      const pct = window.GranthalayDB.getPrefsSync().rulerY;
      window.GranthalayDB.savePrefs({ rulerY: pct });
    }, { passive: true });

    handle.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      _rulerDragging = true;
    });
    window.addEventListener('mousemove', (e) => { if (_rulerDragging) onMove(e.clientY); });
    window.addEventListener('mouseup', () => {
      if (!_rulerDragging) return;
      _rulerDragging = false;
      window.GranthalayDB.savePrefs({ rulerY: window.GranthalayDB.getPrefsSync().rulerY });
    });
  }

  // ===== 4. ORIENTATION & IMMERSIVE FULLSCREEN =====
  function applyOrientation(mode) {
    const m = mode || 'auto';
    try {
      if (window.AndroidNative && typeof window.AndroidNative.setOrientation === 'function') {
        window.AndroidNative.setOrientation(m);
        return;
      }
    } catch (_) {}
    try {
      if (screen.orientation && screen.orientation.lock) {
        if (m === 'landscape') screen.orientation.lock('landscape').catch(() => {});
        else if (m === 'portrait') screen.orientation.lock('portrait').catch(() => {});
        else if (screen.orientation.unlock) screen.orientation.unlock();
      }
    } catch (_) {}
  }

  function applyFullscreen(enabled) {
    try {
      if (window.AndroidNative && typeof window.AndroidNative.setFullscreen === 'function') {
        window.AndroidNative.setFullscreen(Boolean(enabled));
        return;
      }
    } catch (_) {}
    try {
      if (enabled && document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else if (!enabled && document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch (_) {}
  }

  // ===== 5. READING SESSION TRACKER & DAILY STREAK =====
  function markUserActive() {
    _lastActivityTs = Date.now();
  }

  async function flushReadingSession() {
    if (!_activeBookId || (_pendingSeconds === 0 && _pendingPages === 0)) return;
    const sec = _pendingSeconds;
    const pgs = _pendingPages;
    _pendingSeconds = 0;
    _pendingPages = 0;

    const rec = await window.GranthalayDB.recordReadingActivity(_activeBookId, sec, pgs);
    if (rec) {
      const prefs = window.GranthalayDB.getPrefsSync();
      const goalSec = Math.max(5, Number(prefs.dailyGoalMins) || 20) * 60;
      const tk = window.GranthalayDB.todayKey();
      if (rec.seconds >= goalSec && (rec.seconds - sec) < goalSec && _goalCelebratedDate !== tk) {
        _goalCelebratedDate = tk;
        window.GranthalayApp.toast(`🎉 आजचे ${prefs.dailyGoalMins} मिनिटांचे वाचन ध्येय पूर्ण झाले!`, 3600);
      }
    }
  }

  function startSession(bookId) {
    stopSession();
    _activeBookId = bookId;
    _lastActivityTs = Date.now();
    _pendingSeconds = 0;
    _pendingPages = 0;

    _sessionTimerId = setInterval(() => {
      if (document.hidden) return;
      // Count active reading only if user interacted or auto-scroll/TTS is running
      const idleMs = Date.now() - _lastActivityTs;
      const ttsActive = window.TTS && window.TTS.getState().isPlaying && !window.TTS.getState().isPaused;
      if (idleMs < 90000 || _asActive || ttsActive) {
        _pendingSeconds += 5;
        if (_pendingSeconds >= 15) flushReadingSession();
      }
    }, 5000);
  }

  function recordPageTurn() {
    markUserActive();
    _pendingPages += 1;
  }

  function stopSession() {
    if (_sessionTimerId) { clearInterval(_sessionTimerId); _sessionTimerId = null; }
    flushReadingSession();
    _activeBookId = null;
  }

  // ===== 6. READING STATISTICS DASHBOARD & CSV EXPORT =====
  function formatHoursMins(totalSec) {
    const mins = Math.floor((totalSec || 0) / 60);
    if (mins < 60) return `${mins} मि.`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h} ता. ${m} मि.` : `${h} तास`;
  }

  async function renderLibraryGoalWidget() {
    const box = $('daily-goal-box');
    if (!box) return;
    const st = await window.GranthalayDB.getStatsSummary();
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="goal-card" onclick="ReadingTools.openAnalyticsDashboard()">
        <div class="goal-ring" style="--pct:${st.goalPct}">
          <span>${st.goalPct}%</span>
        </div>
        <div class="goal-meta">
          <div class="goal-top-row">
            <span class="goal-title">आजचे वाचन: ${st.todayMins} / ${st.goalMins} मि.</span>
            <span class="streak-pill ${st.currentStreak > 0 ? 'lit' : ''}">🔥 ${st.currentStreak} दिवस</span>
          </div>
          <div class="goal-sub">${st.goalMet ? 'आजचे ध्येय पूर्ण झाले! 🎉' : `ध्येयासाठी आणखी ${Math.max(1, st.goalMins - st.todayMins)} मिनिटे वाचा`} • आकडेवारी पहा →</div>
        </div>
      </div>
    `;
  }

  async function openAnalyticsDashboard() {
    const [st, books] = await Promise.all([
      window.GranthalayDB.getStatsSummary(),
      window.GranthalayDB.getAllBooksMeta()
    ]);
    const completedBooks = books.filter((b) => (b.progress?.percent || 0) >= 100).length;
    const maxMin = Math.max(st.goalMins, ...st.last7.map((d) => d.minutes), 10);

    const barsHtml = st.last7.map((d) => {
      const hPct = Math.max(6, Math.round((d.minutes / maxMin) * 100));
      return `
        <div class="stat-bar-col ${d.isToday ? 'today' : ''}">
          <div class="stat-bar-val">${d.minutes >= 1 ? Math.round(d.minutes) : ''}</div>
          <div class="stat-bar-track"><div class="stat-bar-fill" style="height:${hPct}%"></div></div>
          <div class="stat-bar-lbl">${d.label}</div>
        </div>
      `;
    }).join('');

    window.GranthalayApp.openSheet('वाचन आकडेवारी डॅशबोर्ड (Analytics)', `
      <div class="stat-kpi-grid">
        <div class="stat-kpi-card">
          <div class="kpi-val">🔥 ${st.currentStreak}</div>
          <div class="kpi-lbl">सध्याची स्ट्रीक (दिवस)</div>
        </div>
        <div class="stat-kpi-card">
          <div class="kpi-val">🏆 ${st.bestStreak}</div>
          <div class="kpi-lbl">सर्वोत्तम स्ट्रीक</div>
        </div>
        <div class="stat-kpi-card">
          <div class="kpi-val">⏱ ${formatHoursMins(st.totalSeconds)}</div>
          <div class="kpi-lbl">एकूण वाचन वेळ</div>
        </div>
        <div class="stat-kpi-card">
          <div class="kpi-val">📄 ${st.totalPages}</div>
          <div class="kpi-lbl">एकूण वाचलेली पाने</div>
        </div>
      </div>

      <div class="stat-section-box">
        <div class="stat-sec-head">
          <span>गेले ७ दिवस (मिनिटे)</span>
          <span>पूर्ण पुस्तके: ${completedBooks}/${books.length}</span>
        </div>
        <div class="stat-chart">${barsHtml}</div>
      </div>

      <div class="sheet-sec-lbl">दैनिक वाचन ध्येय (Daily Goal)</div>
      <div class="chip-grid">
        ${[10, 15, 20, 30, 45, 60].map((m) => `
          <button type="button" class="pill-opt ${st.goalMins === m ? 'active' : ''}" onclick="ReadingTools.setDailyGoal(${m})">${m} मिनिटे</button>
        `).join('')}
      </div>

      <div style="display:flex;gap:8px;margin-top:16px">
        <button type="button" class="btn btn-primary" style="flex:1" onclick="ReadingTools.exportStatsCsv()">⬇ आकडेवारी CSV एक्सपोर्ट</button>
      </div>
    `);
  }

  async function setDailyGoal(mins) {
    await window.GranthalayDB.savePrefs({ dailyGoalMins: mins });
    window.GranthalayApp.toast(`दैनिक ध्येय ${mins} मिनिटे सेट केले!`);
    await renderLibraryGoalWidget();
    await openAnalyticsDashboard();
  }

  async function exportStatsCsv() {
    const all = await window.GranthalayDB.getAllReadingStats();
    if (!all.length) {
      window.GranthalayApp.toast('अजून वाचन आकडेवारी नोंदवलेली नाही.');
      return;
    }
    const rows = ['Date,ReadingMinutes,PagesTurned,BooksCount'];
    for (const r of all) {
      const mins = ((r.seconds || 0) / 60).toFixed(1);
      rows.push(`${r.date},${mins},${r.pages || 0},${(r.books || []).length}`);
    }
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Granthalay_Reading_Stats_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    window.GranthalayApp.toast('वाचन आकडेवारी CSV डाऊनलोड झाली!');
  }

  // ===== PUBLIC API =====
  const Tools = {
    ACCENT_PALETTES,
    applyAccentTheme,
    loadAllCustomFonts,
    importFontFile,
    getCustomFonts: () => _customFonts,
    resolveCustomFontCss,

    startAutoScroll,
    stopAutoScroll,
    toggleAutoScrollPause,
    isAutoScrollActive: () => _asActive,
    async setAutoScrollSpeed(val) {
      const spd = Math.max(1, Math.min(10, Math.round(Number(val) || 3)));
      await window.GranthalayDB.savePrefs({ autoScrollSpeed: spd });
      const lbl = document.querySelector('.as-lbl strong');
      if (lbl) lbl.textContent = String(spd);
    },

    syncRulerAndFocusDom,
    applyOrientation,
    applyFullscreen,

    startSession,
    stopSession,
    recordPageTurn,
    markUserActive,
    renderLibraryGoalWidget,
    openAnalyticsDashboard,
    setDailyGoal,
    exportStatsCsv
  };

  window.ReadingTools = Tools;
})();
