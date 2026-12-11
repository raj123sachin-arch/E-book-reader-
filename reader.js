/* ============================================================================
   ग्रंथालय (Granthalay) — Core E-Book Reader Engine (reader.js — v1.2)
   - Zero-Clip Exact-Pixel Column Pagination + Auto-Hide Chrome on Page Flip
   - Whole-Book Global Page Slider (1..totalPages for PDF & EPUB — never resets!)
   - Strict Vertical-Only Left-Edge Brightness Gesture (with ON/OFF toggle)
   - Real 3D Diagonal Paper Curl + Native Soft Paper Sound + Gentle Haptic Toggle
   - PDF HiDPI Canvas Mode + Sharp Text Reflow Switch
   - Tap-to-Translate + One-Tap Word Mode + Dual-View Paragraph Translation
   - Highlights (4 colors) + Notes + Bookmarks + TOC + Full-Book Search + Export
   ============================================================================ */
(function () {
  const esc = (s) => window.BookParser ? window.BookParser.escHtml(s) : String(s || '');

  let _book = null;
  let _chapterIdx = 0;
  let _pageIdx = 0;
  let _totalPages = 1;
  let _colStride = 360;
  let _chromeVisible = true;
  let _pdfDoc = null;
  let _pdfPage = 1;
  let _pdfZoom = 1.0;
  let _bookmarks = [];
  let _highlights = [];
  let _dualRunId = 0;
  let _selText = '';
  let _selContext = '';
  let _isFlipping = false;
  let _saveTimer = null;
  let _sliderSeekTimer = null;
  let _ttsBarOpen = false;
  let _searchResults = [];

  // Whole-book global page map (so bottom slider spans the ENTIRE book smoothly)
  let _chapPageCounts = [];
  let _chapPageMeasured = [];
  let _globalTotalPages = 1;
  let _globalCurPage = 1;

  // Touch gesture & live 3D drag state
  let _tStartX = 0;
  let _tStartY = 0;
  let _tStartTime = 0;
  let _brightnessEdgeCandidate = false;
  let _brightnessGesture = false;
  let _brightnessStartVal = 100;
  let _brightnessStartY = 0;
  let _brightnessHudTimer = null;
  let _liveDragActive = false;
  let _liveDragOrigPage = 0;
  let _suppressNextClick = false;

  function $(id) { return document.getElementById(id); }

  function applyThemeAndTypography() {
    const p = window.GranthalayDB.getPrefsSync();
    const root = $('view-reader');
    if (!root) return;

    root.setAttribute('data-reader-theme', p.theme || 'amoled');
    const fontMap = {
      serif: '"Noto Serif", "Noto Serif Devanagari", Georgia, "Times New Roman", serif',
      marathi: '"Noto Sans Devanagari", "Plus Jakarta Sans", -apple-system, sans-serif',
      sans: '"Plus Jakarta Sans", "Noto Sans Devanagari", -apple-system, Roboto, sans-serif',
      mono: '"Google Sans Code", ui-monospace, Menlo, Consolas, monospace'
    };
    const fs = Number(p.fontSize || 20);
    const lh = Number(p.lineHeight || 1.72);
    const linePx = Math.round(fs * lh);

    root.style.setProperty('--r-font-size', fs + 'px');
    root.style.setProperty('--r-line-height', linePx + 'px');
    root.style.setProperty('--r-margin-x', (p.marginX || 20) + 'px');
    root.style.setProperty('--r-font-family', fontMap[p.fontFamily] || fontMap.serif);
    root.style.setProperty('--r-font-weight', p.fontBold ? '600' : '400');
    root.style.setProperty('--r-text-align', p.textAlign || 'left');

    applyBrightness(p.brightness ?? 100, false);
  }

  function applyBrightness(val, showHud) {
    const b = Math.max(25, Math.min(100, Math.round(Number(val) || 100)));
    const overlay = $('brightness-overlay');
    if (overlay) {
      const dimAlpha = ((100 - b) / 100) * 0.78;
      overlay.style.opacity = dimAlpha.toFixed(3);
    }
    try {
      if (window.AndroidNative && typeof window.AndroidNative.setBrightness === 'function') {
        window.AndroidNative.setBrightness(b / 100);
      }
    } catch (_) {}

    if (showHud) {
      const hud = $('brightness-hud');
      if (hud) {
        hud.textContent = `☀️ उजेड ${b}%`;
        hud.classList.remove('hidden');
        clearTimeout(_brightnessHudTimer);
        _brightnessHudTimer = setTimeout(() => hud.classList.add('hidden'), 900);
      }
    }
  }

  function isPdfCanvasActive() {
    const p = window.GranthalayDB.getPrefsSync();
    return Boolean(_book && _book.format === 'pdf' && _book.pdfData && (p.pdfViewMode === 'canvas' || (_book.isScannedPdf && p.pdfViewMode !== 'reflow')));
  }

  function setChromeVisible(show) {
    _chromeVisible = Boolean(show);
    const view = $('view-reader');
    if (!view) return;
    view.classList.toggle('chrome-hidden', !_chromeVisible);
    const floatPill = $('reader-floating-pill');
    const miniPage = $('reader-mini-page');
    if (floatPill) floatPill.classList.toggle('hidden', _chromeVisible);
    if (miniPage) miniPage.classList.toggle('hidden', _chromeVisible);
  }

  // ===== WHOLE-BOOK GLOBAL PAGE MAP (PDF + EPUB + TXT) =====
  function initBookPageMap() {
    if (!_book || !Array.isArray(_book.chapters)) {
      _chapPageCounts = [1];
      _chapPageMeasured = [false];
      _globalTotalPages = 1;
      _globalCurPage = 1;
      return;
    }
    const p = window.GranthalayDB.getPrefsSync();
    const fs = Number(p.fontSize || 20);
    // Rough initial chars per phone screen (auto-calibrated once current chapter renders!)
    const estCharsPerScreen = Math.max(320, Math.round(1150 * Math.pow(18 / fs, 1.75)));
    _chapPageCounts = _book.chapters.map((ch) => {
      const len = (ch && ch.text ? ch.text.length : 0);
      return Math.max(1, Math.round(len / estCharsPerScreen));
    });
    _chapPageMeasured = _book.chapters.map(() => false);
    recomputeGlobalPageStats();
  }

  function getPdfChapterRange(chapIdx) {
    if (!_book || _book.format !== 'pdf') return { start: chapIdx + 1, end: chapIdx + 1, span: 1 };
    const ch = _book.chapters[chapIdx];
    const nextCh = _book.chapters[chapIdx + 1];
    const start = (ch && typeof ch.startPage === 'number') ? ch.startPage : (chapIdx + 1);
    const totalPdf = Math.max(_book.chapters.length, _book.totalPages || _book.chapters.length);
    const end = (nextCh && typeof nextCh.startPage === 'number')
      ? Math.max(start, nextCh.startPage - 1)
      : (chapIdx === _book.chapters.length - 1 ? totalPdf : start);
    return { start, end, span: Math.max(1, end - start + 1) };
  }

  function recomputeGlobalPageStats() {
    if (!_book) return;

    // For PDF books (both Canvas and Reflow, old 5-page chunks or new 1-page chapters):
    // Always show exact REAL PDF page count (1 .. book.totalPages)!
    if (_book.format === 'pdf' && (_book.totalPages || 0) > 0) {
      const totalPdf = Math.max(1, _book.totalPages);
      _globalTotalPages = totalPdf;
      if (isPdfCanvasActive()) {
        _globalCurPage = Math.max(1, Math.min(totalPdf, _pdfPage || 1));
      } else {
        const rng = getPdfChapterRange(_chapterIdx);
        const subOffset = Math.floor((_pageIdx / Math.max(1, _totalPages)) * rng.span);
        _globalCurPage = Math.max(1, Math.min(totalPdf, rng.start + subOffset));
      }
      return;
    }

    // For EPUB & TXT books: calibrate unmeasured chapters from current chapter's exact density
    if (_chapPageCounts.length !== _book.chapters.length) {
      initBookPageMap();
      return;
    }
    _chapPageCounts[_chapterIdx] = Math.max(1, _totalPages);
    _chapPageMeasured[_chapterIdx] = true;

    const curLen = (_book.chapters[_chapterIdx]?.text || '').length;
    if (curLen >= 350 && _totalPages >= 1) {
      const realCharsPerPage = Math.max(240, Math.min(2800, curLen / _totalPages));
      for (let i = 0; i < _book.chapters.length; i++) {
        if (!_chapPageMeasured[i]) {
          const l = (_book.chapters[i]?.text || '').length;
          _chapPageCounts[i] = Math.max(1, Math.round(l / realCharsPerPage));
        }
      }
    }

    let total = 0;
    let beforeCur = 0;
    for (let i = 0; i < _chapPageCounts.length; i++) {
      if (i < _chapterIdx) beforeCur += _chapPageCounts[i];
      total += _chapPageCounts[i];
    }
    _globalTotalPages = Math.max(1, total);
    _globalCurPage = Math.max(1, Math.min(_globalTotalPages, beforeCur + _pageIdx + 1));
  }

  function scheduleProgressSave() {
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(() => saveProgressNow(), 400);
  }

  async function saveProgressNow() {
    if (!_book) return;
    recomputeGlobalPageStats();
    const percent = Math.min(100, Math.max(0, Math.round((_globalCurPage / Math.max(1, _globalTotalPages)) * 100)));

    if (isPdfCanvasActive()) {
      await window.GranthalayDB.updateBookProgress(_book.id, {
        pdfPage: _pdfPage,
        percent
      });
    } else {
      const scrollEl = $('reader-scroll-body');
      const scrollRatio = scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight
        ? scrollEl.scrollTop / (scrollEl.scrollHeight - scrollEl.clientHeight)
        : 0;
      await window.GranthalayDB.updateBookProgress(_book.id, {
        chapterIdx: _chapterIdx,
        pageIdx: _pageIdx,
        pdfPage: _book.format === 'pdf' ? _globalCurPage : 1,
        scrollRatio,
        percent
      });
    }
    updateFooterInfo(percent);
  }

  function updateFooterInfo(percentOverride) {
    if (!_book) return;
    recomputeGlobalPageStats();
    const chapLabel = $('reader-footer-chap');
    const pageLabel = $('reader-footer-page');
    const miniPage = $('reader-mini-page');
    const slider = $('reader-progress-slider');
    const bmBtn = $('btn-reader-bookmark');

    const total = Math.max(1, _globalTotalPages);
    const cur = Math.max(1, Math.min(total, _globalCurPage));
    const pct = typeof percentOverride === 'number' ? percentOverride : Math.round((cur / total) * 100);

    if (isPdfCanvasActive()) {
      if (chapLabel) chapLabel.textContent = `मूळ PDF पान ${cur}`;
      const txt = `पान ${cur}/${total} • ${pct}%`;
      if (pageLabel) pageLabel.textContent = txt;
      if (miniPage) miniPage.textContent = txt;
    } else {
      const chap = _book.chapters[_chapterIdx];
      if (chapLabel) {
        chapLabel.textContent = _book.format === 'pdf'
          ? `PDF पान ${cur}`
          : (chap ? chap.title : `प्रकरण ${_chapterIdx + 1}`);
      }
      const subTag = (_book.format === 'pdf' && _totalPages > 1 && getPdfChapterRange(_chapterIdx).span === 1)
        ? ` (${_pageIdx + 1}/${_totalPages})`
        : '';
      const txt = `पान ${cur}/${total}${subTag} • ${pct}%`;
      if (pageLabel) pageLabel.textContent = txt;
      if (miniPage) miniPage.textContent = txt;
    }

    if (slider) {
      slider.min = 1;
      slider.max = total;
      slider.value = cur;
    }

    if (bmBtn) {
      const isBm = _bookmarks.some((b) =>
        isPdfCanvasActive()
          ? b.pdfPage === _pdfPage
          : (b.chapterIdx === _chapterIdx && b.pageIdx === _pageIdx)
      );
      bmBtn.classList.toggle('active', isBm);
    }
  }

  // --- Apply Saved Highlights to Current Chapter DOM ---
  function applyHighlightsToDom(container) {
    if (!container || !_highlights.length) return;
    const chapHls = _highlights.filter((h) => h.chapterIdx === _chapterIdx && h.text);
    if (!chapHls.length) return;

    const blocks = container.querySelectorAll('p.gr-p, blockquote.gr-quote, h1.gr-h, h2.gr-h, h3.gr-h, h4.gr-h');
    for (const hl of chapHls) {
      const needle = hl.text.trim();
      if (needle.length < 2) continue;
      for (const blk of blocks) {
        if (blk.textContent.includes(needle)) {
          const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT, null);
          let node;
          while ((node = walker.nextNode())) {
            const idx = node.nodeValue.indexOf(needle);
            if (idx >= 0) {
              const mark = document.createElement('mark');
              mark.className = `gr-hl gr-hl-${hl.color || 'yellow'}`;
              mark.dataset.hlId = hl.id;
              mark.title = hl.note || 'हायलाईट';
              mark.textContent = needle;
              const after = node.splitText(idx);
              after.nodeValue = after.nodeValue.slice(needle.length);
              node.parentNode.insertBefore(mark, after);
              break;
            }
          }
          break;
        }
      }
    }
  }

  // --- Zero-Clip, Zero-Drift Exact Integer Column Pagination ---
  function layoutPaginated(targetPageIdx, animateDir) {
    const p = window.GranthalayDB.getPrefsSync();
    const stage = $('reader-stage');
    const scroller = $('reader-columns');
    const scrollBody = $('reader-scroll-body');
    const pdfWrap = $('reader-pdf-wrap');
    if (!stage || !scroller || !scrollBody || !pdfWrap) return;

    pdfWrap.classList.add('hidden');

    if (p.pageMode === 'scroll') {
      stage.classList.add('hidden');
      scrollBody.classList.remove('hidden');
      _totalPages = 1;
      _pageIdx = 0;
      updateFooterInfo();
      return;
    }

    scrollBody.classList.add('hidden');
    stage.classList.remove('hidden');

    const rect = stage.getBoundingClientRect();
    const colW = Math.max(240, Math.floor(rect.width));
    const colH = Math.max(260, Math.floor(rect.height));

    // ZERO padding & ZERO column-gap on the multi-column container!
    // Horizontal margins live on inner block elements so stride === EXACTLY colW (zero clipping!)
    _colStride = colW;
    scroller.style.padding = '0px';
    scroller.style.width = colW + 'px';
    scroller.style.height = colH + 'px';
    scroller.style.columnWidth = colW + 'px';
    scroller.style.columnGap = '0px';
    scroller.style.columnFill = 'auto';

    // Exact column count from measured scrollWidth
    const rawW = scroller.scrollWidth;
    _totalPages = Math.max(1, Math.round(rawW / colW));

    if (targetPageIdx === 'last') {
      _pageIdx = _totalPages - 1;
    } else if (typeof targetPageIdx === 'number') {
      _pageIdx = Math.max(0, Math.min(_totalPages - 1, targetPageIdx));
    } else {
      _pageIdx = Math.max(0, Math.min(_totalPages - 1, _pageIdx));
    }

    const offsetPx = -(_pageIdx * _colStride);
    if (animateDir && p.pageMode === 'slide') {
      scroller.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
    } else {
      scroller.style.transition = 'none';
    }
    scroller.style.transform = `translate3d(${offsetPx}px, 0, 0)`;
    updateFooterInfo();
  }

  // --- Realistic 3D Corner Page Curl Wrapper ---
  function run3DPageFlip(direction, onMidSwitch) {
    const p = window.GranthalayDB.getPrefsSync();
    if (p.pageMode === 'slide') {
      if (window.PageCurl) window.PageCurl.playFeedback(0.85);
      onMidSwitch();
      return;
    }
    if (p.pageMode !== 'flip' || !window.PageCurl || _isFlipping) {
      onMidSwitch();
      return;
    }

    const contentHost = isPdfCanvasActive() ? $('reader-pdf-canvas-box') : $('reader-columns');
    if (!contentHost) {
      onMidSwitch();
      return;
    }

    _isFlipping = true;
    window.PageCurl.animateTurn(
      direction,
      contentHost,
      isPdfCanvasActive(),
      () => onMidSwitch(),
      () => { _isFlipping = false; }
    );
  }

  // --- Render Current Chapter (EPUB/TXT/PDF-Reflow) ---
  function renderChapter(chapIdx, targetPage) {
    return new Promise((resolve) => {
      if (!_book || !_book.chapters.length) { resolve(); return; }
      _dualRunId++;
      _chapterIdx = Math.max(0, Math.min(_book.chapters.length - 1, chapIdx));
      const chap = _book.chapters[_chapterIdx];
      const p = window.GranthalayDB.getPrefsSync();

      const html = `
        <div class="gr-chapter-wrap">
          <h2 class="gr-chap-title">${esc(chap.title)}</h2>
          ${chap.html}
        </div>
      `;

      const colHost = $('reader-columns');
      const scrollHost = $('reader-scroll-content');
      if (colHost) colHost.innerHTML = html;
      if (scrollHost) scrollHost.innerHTML = html;

      const activeHost = p.pageMode === 'scroll' ? scrollHost : colHost;
      applyHighlightsToDom(activeHost);

      // Measure synchronously first so PageCurl 'prev' clone gets exact layout immediately
      layoutPaginated(targetPage ?? 0, false);

      requestAnimationFrame(() => {
        layoutPaginated(targetPage ?? 0, false);
        if (p.pageMode === 'scroll') {
          const sb = $('reader-scroll-body');
          if (sb) sb.scrollTop = 0;
        }
        if (window.TTS) {
          window.TTS.prepareFromContainer(activeHost);
        }
        scheduleProgressSave();
        if (p.dualView) {
          runDualViewForChapter(activeHost);
        }
        resolve();
      });
    });
  }

  // --- Render PDF HiDPI Sharp Canvas Page ---
  async function renderPdfCanvasPage(pageNum) {
    if (!_book || !_book.pdfData) return;
    const stage = $('reader-stage');
    const scrollBody = $('reader-scroll-body');
    const pdfWrap = $('reader-pdf-wrap');
    if (stage) stage.classList.add('hidden');
    if (scrollBody) scrollBody.classList.add('hidden');
    if (pdfWrap) pdfWrap.classList.remove('hidden');

    try {
      if (!_pdfDoc) {
        const pdfjsLib = await window.BookParser.ensurePdfJs();
        _pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(_book.pdfData.slice(0)) }).promise;
      }
      _pdfPage = Math.max(1, Math.min(_pdfDoc.numPages, pageNum || 1));
      const page = await _pdfDoc.getPage(_pdfPage);
      const wrapW = Math.max(280, (pdfWrap.clientWidth || window.innerWidth) - 16);
      const baseVp = page.getViewport({ scale: 1.0 });
      const fitScale = wrapW / baseVp.width;
      const dpr = Math.min(3, window.devicePixelRatio || 2);
      const vp = page.getViewport({ scale: fitScale * _pdfZoom * dpr });

      const cvs = $('reader-pdf-canvas');
      if (!cvs) return;
      cvs.width = Math.floor(vp.width);
      cvs.height = Math.floor(vp.height);
      cvs.style.width = Math.floor(vp.width / dpr) + 'px';
      cvs.style.height = Math.floor(vp.height / dpr) + 'px';

      const ctx = cvs.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cvs.width, cvs.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const zoomLbl = $('pdf-zoom-lbl');
      if (zoomLbl) zoomLbl.textContent = Math.round(_pdfZoom * 100) + '%';
      scheduleProgressSave();
    } catch (err) {
      window.GranthalayApp.toast('PDF पान लोड करताना त्रुटी: ' + err.message);
    }
  }

  // --- Dual-View Paragraph-by-Paragraph Translation (Cached Offline!) ---
  async function runDualViewForChapter(container) {
    if (!container) return;
    const myRun = ++_dualRunId;
    const prefs = window.GranthalayDB.getPrefsSync();
    const targetLang = prefs.translateTarget || 'mr';
    const paras = Array.from(container.querySelectorAll('p.gr-p, blockquote.gr-quote'));
    if (!paras.length) return;

    window.GranthalayApp.toast('द्विभाषिक अनुवाद सुरू आहे...', 1800);

    for (let i = 0; i < paras.length; i++) {
      if (myRun !== _dualRunId) return;
      const pEl = paras[i];
      if (pEl.nextElementSibling && pEl.nextElementSibling.classList.contains('gr-dual-trans')) continue;
      const txt = pEl.textContent.replace(/\s+/g, ' ').trim();
      if (txt.length < 4) continue;

      const box = document.createElement('div');
      box.className = 'gr-dual-trans loading';
      box.textContent = 'अनुवाद होत आहे...';
      pEl.insertAdjacentElement('afterend', box);

      try {
        const res = await window.GranthalayTranslator.translate(txt, targetLang);
        if (myRun !== _dualRunId) return;
        box.classList.remove('loading');
        box.textContent = res.translated;
        if (i % 3 === 0 || i === paras.length - 1) {
          layoutPaginated(_pageIdx, false);
        }
      } catch (err) {
        box.classList.add('error');
        box.textContent = 'अनुवाद उपलब्ध नाही (इंटरनेट तपासा)';
        break;
      }
    }
    if (myRun === _dualRunId) layoutPaginated(_pageIdx, false);
  }

  function removeDualViewBoxes() {
    _dualRunId++;
    document.querySelectorAll('.gr-dual-trans').forEach((n) => n.remove());
    layoutPaginated(_pageIdx, false);
  }

  // --- Navigation: Next / Prev Page (Auto-hides chrome so bottom bar NEVER covers text!) ---
  function nextPage() {
    if (!_book || _isFlipping) return;
    hideSelectionPopups();
    if (_chromeVisible) setChromeVisible(false);

    if (isPdfCanvasActive()) {
      if (_pdfPage < (_book.totalPages || 1)) {
        run3DPageFlip('next', () => renderPdfCanvasPage(_pdfPage + 1));
      } else {
        window.GranthalayApp.toast('पुस्तकाचे शेवटचे पान!');
      }
      return;
    }

    const p = window.GranthalayDB.getPrefsSync();
    if (p.pageMode === 'scroll') {
      if (_chapterIdx < _book.chapters.length - 1) {
        renderChapter(_chapterIdx + 1, 0);
      } else {
        window.GranthalayApp.toast('पुस्तकाचे शेवटचे प्रकरण!');
      }
      return;
    }

    if (_pageIdx < _totalPages - 1) {
      run3DPageFlip('next', () => {
        layoutPaginated(_pageIdx + 1, true);
        scheduleProgressSave();
      });
    } else if (_chapterIdx < _book.chapters.length - 1) {
      run3DPageFlip('next', () => renderChapter(_chapterIdx + 1, 0));
    } else {
      window.GranthalayApp.toast('पुस्तक पूर्ण झाले! 🎉');
    }
  }

  function prevPage() {
    if (!_book || _isFlipping) return;
    hideSelectionPopups();
    if (_chromeVisible) setChromeVisible(false);

    if (isPdfCanvasActive()) {
      if (_pdfPage > 1) {
        run3DPageFlip('prev', () => renderPdfCanvasPage(_pdfPage - 1));
      }
      return;
    }

    const p = window.GranthalayDB.getPrefsSync();
    if (p.pageMode === 'scroll') {
      if (_chapterIdx > 0) renderChapter(_chapterIdx - 1, 0);
      return;
    }

    if (_pageIdx > 0) {
      run3DPageFlip('prev', () => {
        layoutPaginated(_pageIdx - 1, true);
        scheduleProgressSave();
      });
    } else if (_chapterIdx > 0) {
      run3DPageFlip('prev', () => renderChapter(_chapterIdx - 1, 'last'));
    }
  }

  // --- Jump Anywhere in Whole Book from Bottom Slider ---
  function jumpToGlobalPage(targetPage) {
    if (!_book) return;
    const target = Math.max(1, Math.min(_globalTotalPages, Math.round(Number(targetPage) || 1)));

    // 1. PDF Book (Canvas or Reflow)
    if (_book.format === 'pdf' && (_book.totalPages || 0) > 0) {
      if (isPdfCanvasActive()) {
        renderPdfCanvasPage(target);
        return;
      }
      // Find matching chapter containing real PDF page `target`
      let foundChap = 0;
      let subRatio = 0;
      for (let i = 0; i < _book.chapters.length; i++) {
        const rng = getPdfChapterRange(i);
        if (target >= rng.start && target <= rng.end) {
          foundChap = i;
          subRatio = rng.span > 1 ? ((target - rng.start) / rng.span) : 0;
          break;
        }
        if (target > rng.end) foundChap = i;
      }
      if (foundChap === _chapterIdx) {
        const subPage = Math.floor(subRatio * _totalPages);
        layoutPaginated(subPage, false);
        scheduleProgressSave();
      } else {
        renderChapter(foundChap, 0).then(() => {
          if (subRatio > 0 && _totalPages > 1) {
            layoutPaginated(Math.min(_totalPages - 1, Math.floor(subRatio * _totalPages)), false);
            scheduleProgressSave();
          }
        });
      }
      return;
    }

    // 2. EPUB / TXT Book (Map global page back to exact chapter & sub-page)
    let acc = 0;
    let targetChap = _book.chapters.length - 1;
    let targetSub = 0;
    for (let i = 0; i < _chapPageCounts.length; i++) {
      const cnt = Math.max(1, _chapPageCounts[i]);
      if (target <= acc + cnt) {
        targetChap = i;
        targetSub = Math.max(0, target - acc - 1);
        break;
      }
      acc += cnt;
    }
    if (targetChap === _chapterIdx) {
      layoutPaginated(targetSub, false);
      scheduleProgressSave();
    } else {
      renderChapter(targetChap, targetSub);
    }
  }

  // --- Selection & One-Tap Word Translation ---
  function hideSelectionPopups() {
    const bar = $('reader-sel-bar');
    const pop = $('reader-trans-popup');
    if (bar) bar.classList.add('hidden');
    if (pop) pop.classList.add('hidden');
  }

  function getWordAtPoint(x, y) {
    let range = null;
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    }
    if (!range || !range.startContainer || range.startContainer.nodeType !== 3) return null;
    const text = range.startContainer.nodeValue || '';
    let start = range.startOffset;
    let end = range.startOffset;
    const isWordChar = (ch) => /[\p{L}\p{M}\p{N}'’-]/u.test(ch);
    while (start > 0 && isWordChar(text[start - 1])) start--;
    while (end < text.length && isWordChar(text[end])) end++;
    const word = text.slice(start, end).trim();
    if (!word) return null;
    const pEl = range.startContainer.parentElement ? range.startContainer.parentElement.closest('p, blockquote') : null;
    return { word, context: pEl ? pEl.textContent.trim().slice(0, 220) : word };
  }

  function checkTextSelection() {
    const sel = window.getSelection ? window.getSelection() : null;
    const txt = sel ? sel.toString().replace(/\s+/g, ' ').trim() : '';
    const bar = $('reader-sel-bar');
    if (!bar) return;

    if (!txt || txt.length < 1 || $('view-reader').classList.contains('hidden')) {
      bar.classList.add('hidden');
      return;
    }

    _selText = txt;
    let ctx = txt;
    try {
      const anc = sel.anchorNode && sel.anchorNode.parentElement ? sel.anchorNode.parentElement.closest('p, blockquote') : null;
      if (anc) ctx = anc.textContent.replace(/\s+/g, ' ').trim().slice(0, 240);
    } catch (_) {}
    _selContext = ctx;
    bar.classList.remove('hidden');
  }

  async function openTranslatePopup(text, context) {
    const clean = String(text || _selText || '').trim();
    if (!clean) return;
    const pop = $('reader-trans-popup');
    const bar = $('reader-sel-bar');
    if (bar) bar.classList.add('hidden');
    if (!pop) return;

    pop.classList.remove('hidden');
    pop.innerHTML = `
      <div class="tp-head">
        <span class="tp-word">${esc(clean.slice(0, 120))}${clean.length > 120 ? '…' : ''}</span>
        <div class="tp-head-acts">
          <button type="button" class="icon-btn sm" title="उच्चार ऐका" onclick="GranthalayTranslator.pronounce(decodeURIComponent('${encodeURIComponent(clean)}'))">🔊</button>
          <button type="button" class="icon-btn sm" title="बंद करा" onclick="document.getElementById('reader-trans-popup').classList.add('hidden')">✕</button>
        </div>
      </div>
      <div class="tp-body"><div class="tp-loading">ऑनलाईन अनुवाद शोधत आहे...</div></div>
    `;

    try {
      const res = await window.GranthalayTranslator.translate(clean);
      const dictHtml = (res.dict || []).map((d) =>
        `<div class="tp-dict-row"><span class="tp-pos">${esc(d.pos)}</span> ${esc(d.terms.join(', '))}</div>`
      ).join('');
      const langTag = res.targetLang === 'mr' ? 'मराठी' : res.targetLang === 'hi' ? 'हिन्दी' : 'English';
      pop.querySelector('.tp-body').innerHTML = `
        <div class="tp-trans-main">${esc(res.translated)}</div>
        ${dictHtml}
        <div class="tp-meta">${langTag} • ${esc(res.provider)}${res.cached ? ' (ऑफलाईन कॅशे)' : ''}</div>
        <div class="tp-foot">
          <button type="button" class="btn btn-primary btn-sm" id="tp-save-word-btn">＋ शब्दबँक मध्ये सेव्ह करा</button>
          <button type="button" class="btn btn-secondary btn-sm" id="tp-copy-btn">कॉपी</button>
        </div>
      `;
      const saveBtn = $('tp-save-word-btn');
      if (saveBtn) {
        saveBtn.onclick = async () => {
          await window.GranthalayDB.saveWord({
            word: clean.slice(0, 100),
            translated: res.translated,
            sourceLang: res.detectedSource || 'auto',
            targetLang: res.targetLang || 'mr',
            context: context || _selContext || '',
            bookTitle: _book ? _book.title : '',
            bookId: _book ? _book.id : ''
          });
          saveBtn.textContent = '✓ शब्दबँक मध्ये सेव्ह झाले';
          saveBtn.disabled = true;
          window.GranthalayApp.toast('शब्दबँक मध्ये जतन केले!');
        };
      }
      const copyBtn = $('tp-copy-btn');
      if (copyBtn) {
        copyBtn.onclick = () => {
          navigator.clipboard && navigator.clipboard.writeText(`${clean} — ${res.translated}`);
          window.GranthalayApp.toast('अनुवाद कॉपी झाला.');
        };
      }
    } catch (err) {
      pop.querySelector('.tp-body').innerHTML = `<div class="tp-err">⚠️ ${esc(err.message)}</div>`;
    }
  }

  async function saveHighlight(color, askNote) {
    const clean = String(_selText || '').trim();
    if (!clean || !_book) return;
    let note = '';
    if (askNote) {
      const inp = prompt('या ओळीसाठी तुमची टीप (Note) लिहा:', '');
      if (inp === null) return;
      note = inp.trim();
    }
    const hl = await window.GranthalayDB.addHighlight({
      bookId: _book.id,
      bookTitle: _book.title,
      chapterIdx: _chapterIdx,
      chapterTitle: _book.chapters[_chapterIdx]?.title || '',
      text: clean.slice(0, 400),
      color: color || 'yellow',
      note
    });
    _highlights.unshift(hl);
    if (window.getSelection) window.getSelection().removeAllRanges();
    hideSelectionPopups();

    const p = window.GranthalayDB.getPrefsSync();
    const host = p.pageMode === 'scroll' ? $('reader-scroll-content') : $('reader-columns');
    applyHighlightsToDom(host);
    window.GranthalayApp.toast(note ? 'हायलाईट आणि टीप सेव्ह झाली!' : 'हायलाईट सेव्ह झाले!');
  }

  // --- Touch, Live Interactive 3D Curl Drag, Strict Vertical Brightness & Click Binding ---
  function bindViewportGestures() {
    const area = $('reader-viewport');
    if (!area || area.dataset.bound) return;
    area.dataset.bound = '1';

    area.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || _isFlipping) return;
      if (e.target.closest('.pdf-zoom-bar, .scroll-chap-nav')) return;
      const t = e.touches[0];
      const prefs = window.GranthalayDB.getPrefsSync();
      _tStartX = t.clientX;
      _tStartY = t.clientY;
      _tStartTime = Date.now();
      _brightnessEdgeCandidate = (prefs.brightnessSwipe !== false) && (_tStartX < 28);
      _brightnessGesture = false;
      _brightnessStartVal = prefs.brightness ?? 100;
      _brightnessStartY = t.clientY;
      _liveDragActive = false;
    }, { passive: true });

    area.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - _tStartX;
      const dy = t.clientY - _tStartY;

      // 1. Strict vertical-only left-edge brightness swipe (never fires on horizontal page flips!)
      if (_brightnessEdgeCandidate && !_brightnessGesture) {
        if (Math.abs(dx) > 12) {
          _brightnessEdgeCandidate = false;
        } else if (Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx) * 2.4) {
          _brightnessGesture = true;
          _brightnessStartY = t.clientY;
        }
      }
      if (_brightnessGesture) {
        const bdy = t.clientY - _brightnessStartY;
        const nextB = Math.max(25, Math.min(100, Math.round(_brightnessStartVal - bdy * 0.35)));
        applyBrightness(nextB, true);
        return;
      }

      // 2. Interactive Live Finger-Follow 3D Corner Curl (Right -> Left for Next Page)
      const p = window.GranthalayDB.getPrefsSync();
      if (p.pageMode === 'flip' && window.PageCurl && !isPdfCanvasActive() && !_isFlipping) {
        if (!_liveDragActive && dx < -18 && Math.abs(dx) > Math.abs(dy) * 1.25 && _pageIdx < _totalPages - 1) {
          const sel = window.getSelection ? window.getSelection().toString().trim() : '';
          if (!sel) {
            if (_chromeVisible) setChromeVisible(false);
            const colHost = $('reader-columns');
            _liveDragOrigPage = _pageIdx;
            if (window.PageCurl.startInteractiveNext(colHost, false, () => {
              layoutPaginated(_pageIdx + 1, false);
            })) {
              _liveDragActive = true;
              _suppressNextClick = true;
              hideSelectionPopups();
            }
          }
        }
        if (_liveDragActive) {
          const stageRect = $('reader-stage').getBoundingClientRect();
          window.PageCurl.updateInteractiveDrag(t.clientX - stageRect.left, t.clientY - stageRect.top);
        }
      }
    }, { passive: true });

    area.addEventListener('touchend', (e) => {
      const endTouch = e.changedTouches && e.changedTouches[0];
      const endX = endTouch ? endTouch.clientX : _tStartX;
      const endY = endTouch ? endTouch.clientY : _tStartY;
      const dx = endX - _tStartX;
      const dy = endY - _tStartY;
      const dt = Math.max(1, Date.now() - _tStartTime);

      _brightnessEdgeCandidate = false;
      if (_brightnessGesture) {
        _brightnessGesture = false;
        const bdy = endY - _brightnessStartY;
        const finalB = Math.max(25, Math.min(100, Math.round(_brightnessStartVal - bdy * 0.35)));
        window.GranthalayDB.savePrefs({ brightness: finalB });
        _suppressNextClick = true;
        return;
      }

      if (_liveDragActive) {
        _liveDragActive = false;
        const velocity = Math.abs(dx) / dt;
        const commit = (dx < -(window.innerWidth * 0.22)) || (dx < -45 && velocity > 0.36);
        _isFlipping = true;
        window.PageCurl.finishInteractiveDrag(commit, () => {
          _isFlipping = false;
          if (!commit) {
            layoutPaginated(_liveDragOrigPage, false);
          } else {
            scheduleProgressSave();
          }
        });
        return;
      }

      setTimeout(checkTextSelection, 120);

      // Standard swipe for chapter boundary, prev page, slide mode, or PDF canvas
      const p = window.GranthalayDB.getPrefsSync();
      if ((p.pageMode !== 'scroll' || isPdfCanvasActive()) && Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.25 && dt < 650) {
        _suppressNextClick = true;
        if (dx < 0) nextPage();
        else prevPage();
      }
    }, { passive: true });

    area.addEventListener('click', (e) => {
      if (_suppressNextClick) {
        _suppressNextClick = false;
        return;
      }
      if (_isFlipping) return;
      if (e.target.closest('.pdf-zoom-bar, .scroll-chap-nav')) return;

      const mark = e.target.closest('mark.gr-hl');
      if (mark && mark.dataset.hlId) {
        e.stopPropagation();
        Reader.openHighlightDetail(mark.dataset.hlId);
        return;
      }

      const sel = window.getSelection ? window.getSelection().toString().trim() : '';
      if (sel) return;

      const pop = $('reader-trans-popup');
      if (pop && !pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        return;
      }

      const p = window.GranthalayDB.getPrefsSync();
      if (p.tapWordMode && !isPdfCanvasActive()) {
        const hit = getWordAtPoint(e.clientX, e.clientY);
        if (hit && hit.word) {
          openTranslatePopup(hit.word, hit.context);
          return;
        }
      }

      const w = window.innerWidth;
      const x = e.clientX;
      if (p.pageMode !== 'scroll' || isPdfCanvasActive()) {
        if (x < w * 0.24) { prevPage(); return; }
        if (x > w * 0.76) { nextPage(); return; }
      }
      setChromeVisible(!_chromeVisible);
    });

    document.addEventListener('selectionchange', () => {
      if ($('view-reader') && !$('view-reader').classList.contains('hidden')) {
        setTimeout(checkTextSelection, 60);
      }
    });

    window.addEventListener('resize', () => {
      if (_book && !$('view-reader').classList.contains('hidden') && !isPdfCanvasActive()) {
        layoutPaginated(_pageIdx, false);
      }
    });
  }

  // --- TTS Mini-Player UI Sync ---
  function renderTtsMiniBar(state) {
    const bar = $('reader-tts-bar');
    if (!bar) return;
    if (!_ttsBarOpen) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const prefs = window.GranthalayDB.getPrefsSync();
    const st = state || window.TTS.getState();
    const playIcon = (st.isPlaying && !st.isPaused) ? '⏸' : '▶';
    const sleepMins = st.sleepRemainingMs > 0 ? Math.ceil(st.sleepRemainingMs / 60000) + 'm' : 'टायमर';

    bar.innerHTML = `
      <div class="tts-bar-row">
        <div class="tts-bar-controls">
          <button type="button" class="icon-btn sm" title="मागील वाक्य" onclick="TTS.prev()">⏮</button>
          <button type="button" class="tts-play-btn" title="सुरू/थांबवा" onclick="TTS.togglePause()">${playIcon}</button>
          <button type="button" class="icon-btn sm" title="पुढील वाक्य" onclick="TTS.next()">⏭</button>
        </div>
        <div class="tts-bar-meta">
          <button type="button" class="tts-chip" onclick="GranthalayReader.cycleTtsSpeed()">${Number(prefs.ttsRate || 1).toFixed(2).replace(/\.00$/, '')}x</button>
          <button type="button" class="tts-chip" onclick="GranthalayReader.cycleTtsLang()">${prefs.ttsLang === 'mr-IN' ? 'मराठी' : prefs.ttsLang === 'en-IN' ? 'Eng' : prefs.ttsLang === 'hi-IN' ? 'हिन्दी' : 'Auto'}</button>
          <button type="button" class="tts-chip ${st.sleepRemainingMs > 0 ? 'on' : ''}" onclick="GranthalayReader.openSleepTimerMenu()">🌙 ${sleepMins}</button>
          <button type="button" class="icon-btn sm" title="ऑडिओ बंद" onclick="GranthalayReader.closeTtsBar()">✕</button>
        </div>
      </div>
      <div class="tts-progress-sub">वाक्य ${Math.min(st.curIdx + 1, Math.max(1, st.total))} / ${Math.max(1, st.total)}</div>
    `;
  }

  // --- Reader Public API ---
  const Reader = {
    async openBook(bookId) {
      const book = await window.GranthalayDB.getBook(bookId);
      if (!book) {
        window.GranthalayApp.toast('पुस्तक सापडले नाही.');
        return;
      }
      _book = book;
      _pdfDoc = null;
      _pdfZoom = 1.0;
      _ttsBarOpen = false;
      _isFlipping = false;
      if (window.PageCurl) window.PageCurl.cancel();
      window.TTS.stop(true);
      hideSelectionPopups();

      _bookmarks = await window.GranthalayDB.getBookmarks(book.id);
      _highlights = await window.GranthalayDB.getHighlights(book.id);

      const prog = book.progress || { chapterIdx: 0, pageIdx: 0, pdfPage: 1 };
      _chapterIdx = prog.chapterIdx || 0;
      _pageIdx = prog.pageIdx || 0;
      _pdfPage = prog.pdfPage || 1;

      initBookPageMap();

      window.GranthalayApp.showView('reader');
      const titleEl = $('reader-top-title');
      if (titleEl) titleEl.textContent = book.title;

      const pdfSwitchBtn = $('btn-pdf-mode');
      if (pdfSwitchBtn) {
        pdfSwitchBtn.classList.toggle('hidden', book.format !== 'pdf');
      }

      if (book.format === 'pdf' && book.isScannedPdf) {
        await window.GranthalayDB.savePrefs({ pdfViewMode: 'canvas' });
        window.GranthalayApp.toast('ही स्कॅन केलेली PDF आहे — स्पष्ट पाहण्यासाठी मूळ पान (Canvas) मोड चालू केला आहे.', 3800);
      }

      applyThemeAndTypography();
      bindViewportGestures();
      // Start clean fullscreen (floating ⚙️ मेनू pill stays visible in top-right) so bottom bar NEVER hides text!
      setChromeVisible(false);
      this.syncTopButtons();

      window.TTS.bindCallbacks({
        onStateChange: (st) => renderTtsMiniBar(st),
        onChapterFinished: () => {
          if (_book && _chapterIdx < _book.chapters.length - 1) {
            renderChapter(_chapterIdx + 1, 0).then(() => {
              setTimeout(() => window.TTS.start(), 380);
            });
          } else {
            window.GranthalayApp.toast('ऑडिओ वाचन पूर्ण झाले!');
          }
        }
      });

      if (isPdfCanvasActive()) {
        await renderPdfCanvasPage(_pdfPage);
      } else {
        await renderChapter(_chapterIdx, _pageIdx);
      }
    },

    async closeReader() {
      await saveProgressNow();
      if (window.PageCurl) window.PageCurl.cancel();
      window.TTS.stop(true);
      _ttsBarOpen = false;
      _isFlipping = false;
      renderTtsMiniBar();
      hideSelectionPopups();
      _dualRunId++;
      try {
        if (window.AndroidNative && typeof window.AndroidNative.setBrightness === 'function') {
          window.AndroidNative.setBrightness(-1);
        }
      } catch (_) {}
      const overlay = $('brightness-overlay');
      if (overlay) overlay.style.opacity = '0';
      _book = null;
      window.GranthalayApp.showView('library');
      window.GranthalayApp.renderLibrary();
    },

    showChrome() {
      setChromeVisible(true);
    },

    hideSelectionPopups,

    syncTopButtons() {
      const p = window.GranthalayDB.getPrefsSync();
      const dualBtn = $('btn-reader-dual');
      const tapBtn = $('btn-reader-tapword');
      const pdfBtn = $('btn-pdf-mode');
      if (dualBtn) dualBtn.classList.toggle('active', Boolean(p.dualView));
      if (tapBtn) tapBtn.classList.toggle('active', Boolean(p.tapWordMode));
      if (pdfBtn) pdfBtn.textContent = isPdfCanvasActive() ? 'मजकूर' : 'मूळ पान';
    },

    nextPage,
    prevPage,

    onSliderSeek(val) {
      const target = Math.max(1, Math.min(_globalTotalPages, Math.round(Number(val) || 1)));
      // Update label immediately while sliding
      const pageLabel = $('reader-footer-page');
      const pct = Math.round((target / Math.max(1, _globalTotalPages)) * 100);
      if (pageLabel) pageLabel.textContent = `पान ${target}/${_globalTotalPages} • ${pct}%`;

      clearTimeout(_sliderSeekTimer);
      _sliderSeekTimer = setTimeout(() => {
        jumpToGlobalPage(target);
      }, 60);
    },

    ensureElementVisible(el) {
      if (!el || isPdfCanvasActive()) return;
      const p = window.GranthalayDB.getPrefsSync();
      if (p.pageMode === 'scroll') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      const cols = $('reader-columns');
      if (!cols || !_colStride) return;
      const relLeft = el.offsetLeft;
      const targetPage = Math.max(0, Math.min(_totalPages - 1, Math.floor(relLeft / _colStride)));
      if (targetPage !== _pageIdx) {
        layoutPaginated(targetPage, true);
        scheduleProgressSave();
      }
    },

    async toggleDualView() {
      if (isPdfCanvasActive()) {
        window.GranthalayApp.toast('द्विभाषिक अनुवादासाठी वरून "मजकूर" (Reflow) मोड निवडा.');
        return;
      }
      const p = window.GranthalayDB.getPrefsSync();
      const next = !p.dualView;
      await window.GranthalayDB.savePrefs({ dualView: next });
      this.syncTopButtons();
      if (next) {
        const host = p.pageMode === 'scroll' ? $('reader-scroll-content') : $('reader-columns');
        runDualViewForChapter(host);
      } else {
        removeDualViewBoxes();
      }
    },

    async toggleTapWordMode() {
      const p = window.GranthalayDB.getPrefsSync();
      const next = !p.tapWordMode;
      await window.GranthalayDB.savePrefs({ tapWordMode: next });
      this.syncTopButtons();
      window.GranthalayApp.toast(
        next ? 'शब्द-टॅप मोड चालू: कोणत्याही शब्दावर एकदा टॅप करून अर्थ पाहा.' : 'शब्द-टॅप मोड बंद.',
        2600
      );
    },

    async togglePdfViewMode() {
      if (!_book || _book.format !== 'pdf') return;
      const currentPdfPg = _globalCurPage || _pdfPage || 1;
      const next = isPdfCanvasActive() ? 'reflow' : 'canvas';
      await window.GranthalayDB.savePrefs({ pdfViewMode: next });
      this.syncTopButtons();
      if (next === 'canvas') {
        await renderPdfCanvasPage(currentPdfPg);
      } else {
        jumpToGlobalPage(currentPdfPg);
      }
    },

    zoomPdf(delta) {
      if (!isPdfCanvasActive()) return;
      _pdfZoom = delta === 0 ? 1.0 : Math.max(0.75, Math.min(2.6, Number((_pdfZoom + delta).toFixed(2))));
      renderPdfCanvasPage(_pdfPage);
    },

    async toggleBookmark() {
      if (!_book) return;
      const existing = _bookmarks.find((b) =>
        isPdfCanvasActive() ? b.pdfPage === _pdfPage : (b.chapterIdx === _chapterIdx && b.pageIdx === _pageIdx)
      );
      if (existing) {
        await window.GranthalayDB.deleteBookmark(existing.id);
        _bookmarks = _bookmarks.filter((b) => b.id !== existing.id);
        window.GranthalayApp.toast('बुकमार्क काढला.');
      } else {
        const chap = _book.chapters[_chapterIdx];
        const bm = await window.GranthalayDB.addBookmark({
          bookId: _book.id,
          bookTitle: _book.title,
          chapterIdx: _chapterIdx,
          pageIdx: _pageIdx,
          pdfPage: isPdfCanvasActive() ? _pdfPage : null,
          label: `पान ${_globalCurPage}/${_globalTotalPages} • ${chap?.title || ''}`,
          snippet: (chap?.text || '').slice(0, 100)
        });
        _bookmarks.unshift(bm);
        window.GranthalayApp.toast('बुकमार्क सेव्ह झाला! 🔖');
      }
      updateFooterInfo();
    },

    translateSelected() { openTranslatePopup(_selText, _selContext); },
    highlightSelected(color) { saveHighlight(color, false); },
    noteSelected() { saveHighlight('yellow', true); },
    speakSelected() {
      if (_selText) window.GranthalayTranslator.pronounce(_selText);
      hideSelectionPopups();
    },
    copySelected() {
      if (_selText && navigator.clipboard) {
        navigator.clipboard.writeText(_selText);
        window.GranthalayApp.toast('मजकूर कॉपी झाला.');
      }
      hideSelectionPopups();
    },

    toggleTtsBar() {
      if (isPdfCanvasActive()) {
        window.GranthalayApp.toast('ऑडिओ वाचनासाठी वरून "मजकूर" (Reflow) मोड निवडा.');
        return;
      }
      _ttsBarOpen = !_ttsBarOpen;
      if (_ttsBarOpen) {
        const p = window.GranthalayDB.getPrefsSync();
        const host = p.pageMode === 'scroll' ? $('reader-scroll-content') : $('reader-columns');
        if (window.TTS.getState().total === 0) window.TTS.prepareFromContainer(host);
        window.TTS.start();
      } else {
        window.TTS.stop();
      }
      renderTtsMiniBar();
    },

    closeTtsBar() {
      _ttsBarOpen = false;
      window.TTS.stop();
      renderTtsMiniBar();
    },

    async cycleTtsSpeed() {
      const speeds = [0.8, 1.0, 1.2, 1.4, 1.7, 2.0];
      const cur = Number(window.GranthalayDB.getPrefsSync().ttsRate) || 1.0;
      const next = speeds[(speeds.findIndex((s) => Math.abs(s - cur) < 0.05) + 1) % speeds.length];
      await window.GranthalayDB.savePrefs({ ttsRate: next });
      renderTtsMiniBar();
      window.GranthalayApp.toast(`ऑडिओ वेग: ${next}x`);
    },

    async cycleTtsLang() {
      const langs = ['auto', 'mr-IN', 'en-IN', 'hi-IN'];
      const cur = window.GranthalayDB.getPrefsSync().ttsLang || 'auto';
      const next = langs[(langs.indexOf(cur) + 1) % langs.length];
      await window.GranthalayDB.savePrefs({ ttsLang: next });
      renderTtsMiniBar();
      window.GranthalayApp.toast(`आवाज भाषा: ${next}`);
    },

    openSleepTimerMenu() {
      window.GranthalayApp.openSheet('स्लीप टायमर (ऑडिओ बंद वेळ)', `
        <div class="chip-grid">
          ${[0, 10, 15, 30, 45, 60].map((m) => `
            <button type="button" class="pill-opt" onclick="TTS.setSleepTimer(${m});GranthalayApp.closeSheet();GranthalayApp.toast('${m === 0 ? 'स्लीप टायमर बंद' : m + ' मिनिटांचा टायमर सुरू'}')">
              ${m === 0 ? 'बंद (Off)' : m + ' मिनिटे'}
            </button>
          `).join('')}
        </div>
      `);
    },

    // --- Typography, Theme, Page Curl, Sound & Haptic Sheet (Aa) ---
    openAppearanceSheet() {
      const p = window.GranthalayDB.getPrefsSync();
      const sndOn = p.flipSound !== false;
      const vibOn = p.flipVibrate !== false;
      const brSwipeOn = p.brightnessSwipe !== false;
      const sndVolPct = Math.round((typeof p.flipSoundVol === 'number' ? p.flipSoundVol : 0.35) * 100);

      window.GranthalayApp.openSheet('वाचन सेटिंग्ज (Fonts, 3D Flip & Sound)', `
        <div class="sheet-sec-lbl">थीम (Reading Theme)</div>
        <div class="theme-swatches">
          <button type="button" class="theme-swatch sw-amoled ${p.theme === 'amoled' ? 'active' : ''}" onclick="GranthalayReader.updatePref('theme','amoled')">AMOLED काळा</button>
          <button type="button" class="theme-swatch sw-light ${p.theme === 'light' ? 'active' : ''}" onclick="GranthalayReader.updatePref('theme','light')">पांढरा</button>
          <button type="button" class="theme-swatch sw-sepia ${p.theme === 'sepia' ? 'active' : ''}" onclick="GranthalayReader.updatePref('theme','sepia')">सेपिया</button>
          <button type="button" class="theme-swatch sw-warm ${p.theme === 'warm' ? 'active' : ''}" onclick="GranthalayReader.updatePref('theme','warm')">रात्रीचा वॉर्म</button>
        </div>

        <div class="sheet-sec-lbl">पान उलटण्याची पद्धत (Page Flip)</div>
        <div class="seg-row">
          <button type="button" class="seg-btn ${p.pageMode === 'flip' ? 'active' : ''}" onclick="GranthalayReader.updatePref('pageMode','flip')">📖 3D कर्ल</button>
          <button type="button" class="seg-btn ${p.pageMode === 'slide' ? 'active' : ''}" onclick="GranthalayReader.updatePref('pageMode','slide')">↔ स्लाइड</button>
          <button type="button" class="seg-btn ${p.pageMode === 'scroll' ? 'active' : ''}" onclick="GranthalayReader.updatePref('pageMode','scroll')">↕ स्क्रोल</button>
        </div>

        <div class="sheet-toggle-row">
          <div>
            <div class="st-title">पान उलटण्याचा सौम्य आवाज</div>
            <div class="st-sub">कागद पलटल्यासारखा हलका आवाज</div>
          </div>
          <button type="button" class="switch ${sndOn ? 'on' : ''}" onclick="GranthalayReader.updatePref('flipSound', ${!sndOn})"></button>
        </div>

        ${sndOn ? `
          <div class="sheet-sec-lbl" style="display:flex;justify-content:space-between;align-items:center">
            <span>आवाजाची पातळी: <strong id="lbl-sv">${sndVolPct}%</strong></span>
            <button type="button" class="chip-mini" onclick="PageCurl && PageCurl.playSoftPageSound(1.0)">🔊 तपासा</button>
          </div>
          <div class="slider-row">
            <span>कमी</span>
            <input type="range" min="10" max="100" step="5" value="${sndVolPct}" oninput="document.getElementById('lbl-sv').textContent=this.value+'%';GranthalayReader.updatePref('flipSoundVol',Number(this.value)/100,true)" onchange="PageCurl && PageCurl.playSoftPageSound(1.0)" />
            <span>जास्त</span>
          </div>
        ` : ''}

        <div class="sheet-toggle-row">
          <div>
            <div class="st-title">पान उलटताना हलके व्हायब्रेशन</div>
            <div class="st-sub">हाताला पानाचा सौम्य स्पर्श जाणवेल</div>
          </div>
          <button type="button" class="switch ${vibOn ? 'on' : ''}" onclick="GranthalayReader.toggleVibratePref(${!vibOn})"></button>
        </div>

        <div class="sheet-sec-lbl">अक्षर आकार (Font Size): <strong id="lbl-fs">${p.fontSize}px</strong></div>
        <div class="slider-row">
          <span>अ</span>
          <input type="range" min="14" max="36" step="1" value="${p.fontSize}" oninput="document.getElementById('lbl-fs').textContent=this.value+'px';GranthalayReader.updatePref('fontSize',Number(this.value),true)" />
          <span style="font-size:22px;font-weight:700">अ</span>
        </div>

        <div class="sheet-sec-lbl">ओळींतील अंतर (Line Spacing): <strong id="lbl-lh">${p.lineHeight}</strong></div>
        <div class="slider-row">
          <span>दाट</span>
          <input type="range" min="1.3" max="2.2" step="0.06" value="${p.lineHeight}" oninput="document.getElementById('lbl-lh').textContent=Number(this.value).toFixed(2);GranthalayReader.updatePref('lineHeight',Number(this.value),true)" />
          <span>मोकळे</span>
        </div>

        <div class="sheet-sec-lbl">दोन्ही बाजूंचा समास (Margin): <strong id="lbl-mx">${p.marginX}px</strong></div>
        <div class="slider-row">
          <span>कमी</span>
          <input type="range" min="10" max="40" step="2" value="${p.marginX}" oninput="document.getElementById('lbl-mx').textContent=this.value+'px';GranthalayReader.updatePref('marginX',Number(this.value),true)" />
          <span>जास्त</span>
        </div>

        <div class="sheet-sec-lbl">फॉन्ट स्टाईल (Font Family)</div>
        <div class="seg-row">
          <button type="button" class="seg-btn ${p.fontFamily === 'serif' ? 'active' : ''}" onclick="GranthalayReader.updatePref('fontFamily','serif')">सेरिफ</button>
          <button type="button" class="seg-btn ${p.fontFamily === 'marathi' ? 'active' : ''}" onclick="GranthalayReader.updatePref('fontFamily','marathi')">मराठी स्पष्ट</button>
          <button type="button" class="seg-btn ${p.fontFamily === 'sans' ? 'active' : ''}" onclick="GranthalayReader.updatePref('fontFamily','sans')">सॅन्स</button>
        </div>

        <div class="sheet-toggle-row">
          <div>
            <div class="st-title">जास्त गडद व तीक्ष्ण अक्षरे (Bold Sharp)</div>
            <div class="st-sub">कमी उजेडात अक्षरे अधिक ठळक दिसतात</div>
          </div>
          <button type="button" class="switch ${p.fontBold ? 'on' : ''}" onclick="GranthalayReader.updatePref('fontBold', ${!p.fontBold})"></button>
        </div>

        <div class="sheet-sec-lbl">उजेड (Brightness): <strong id="lbl-br">${p.brightness}%</strong></div>
        <div class="slider-row">
          <span>🌙</span>
          <input type="range" min="25" max="100" step="5" value="${p.brightness}" oninput="document.getElementById('lbl-br').textContent=this.value+'%';GranthalayReader.updatePref('brightness',Number(this.value),true)" />
          <span>☀️</span>
        </div>

        <div class="sheet-toggle-row">
          <div>
            <div class="st-title">डाव्या कडेवरून उजेड स्वाईप</div>
            <div class="st-sub">बंद केल्यास स्वाईपने उजेड कधीच बदलणार नाही</div>
          </div>
          <button type="button" class="switch ${brSwipeOn ? 'on' : ''}" onclick="GranthalayReader.updatePref('brightnessSwipe', ${!brSwipeOn})"></button>
        </div>

        <div style="margin-top:16px">
          <button type="button" class="btn btn-secondary btn-block" onclick="GranthalayApp.closeSheet();GranthalayReader.closeReader()">📚 लायब्ररीत परत जा</button>
        </div>
      `);
    },

    async toggleVibratePref(nextVal) {
      await this.updatePref('flipVibrate', nextVal);
      if (nextVal && window.PageCurl) window.PageCurl.triggerHaptic(true);
    },

    async updatePref(key, val, skipRerenderSheet) {
      const oldMode = window.GranthalayDB.getPrefsSync().pageMode;
      await window.GranthalayDB.savePrefs({ [key]: val });
      applyThemeAndTypography();
      if (['fontSize', 'lineHeight', 'marginX', 'fontFamily'].includes(key)) {
        _chapPageMeasured = _chapPageMeasured.map(() => false);
      }
      if (!isPdfCanvasActive()) {
        if (key === 'pageMode' && oldMode !== val) {
          await renderChapter(_chapterIdx, _pageIdx);
        } else {
          layoutPaginated(_pageIdx, false);
        }
      }
      if (!skipRerenderSheet) this.openAppearanceSheet();
    },

    // --- TOC, Bookmarks & Highlights Drawer ---
    openContentsDrawer(activeTab) {
      if (!_book) return;
      const tab = activeTab || 'toc';
      let bodyHtml = '';

      if (tab === 'toc') {
        bodyHtml = `<div class="drawer-list">
          ${_book.chapters.map((ch, idx) => `
            <button type="button" class="drawer-item ${idx === _chapterIdx ? 'active' : ''}" onclick="GranthalayReader.jumpToChapter(${idx})">
              <span class="di-num">${idx + 1}.</span>
              <span class="di-title">${esc(ch.title)}</span>
            </button>
          `).join('')}
        </div>`;
      } else if (tab === 'bookmarks') {
        bodyHtml = _bookmarks.length === 0
          ? `<div class="empty-mini">अजून एकही बुकमार्क नाही. वाचताना वरच्या 🔖 आयकॉनवर टॅप करा.</div>`
          : `<div class="drawer-list">
              ${_bookmarks.map((bm) => `
                <div class="drawer-card">
                  <div class="dc-main" onclick="GranthalayReader.jumpToBookmark('${bm.id}')">
                    <div class="dc-title">🔖 ${esc(bm.label)}</div>
                    <div class="dc-sub">${esc(bm.snippet || '')}</div>
                  </div>
                  <button type="button" class="icon-btn sm danger" onclick="GranthalayReader.deleteBookmark('${bm.id}')">🗑</button>
                </div>
              `).join('')}
            </div>`;
      } else {
        bodyHtml = `
          <div style="display:flex;justify-content:flex-end;margin-bottom:10px">
            <button type="button" class="btn btn-secondary btn-sm" onclick="GranthalayReader.exportBookNotes()">⬇ नोट्स एक्सपोर्ट (.md)</button>
          </div>
          ${_highlights.length === 0
            ? `<div class="empty-mini">अजून एकही हायलाईट किंवा टीप नाही. वाचताना कोणतीही ओळ सिलेक्ट करा.</div>`
            : `<div class="drawer-list">
                ${_highlights.map((hl) => `
                  <div class="drawer-card hl-border-${hl.color || 'yellow'}">
                    <div class="dc-main" onclick="GranthalayReader.jumpToChapter(${hl.chapterIdx})">
                      <div class="dc-quote">“${esc(hl.text)}”</div>
                      ${hl.note ? `<div class="dc-note">📝 ${esc(hl.note)}</div>` : ''}
                      <div class="dc-meta">${esc(hl.chapterTitle || '')}</div>
                    </div>
                    <button type="button" class="icon-btn sm danger" onclick="GranthalayReader.deleteHighlight('${hl.id}')">🗑</button>
                  </div>
                `).join('')}
              </div>`
          }`;
      }

      window.GranthalayApp.openSheet(_book.title, `
        <div class="seg-row" style="margin-bottom:12px">
          <button type="button" class="seg-btn ${tab === 'toc' ? 'active' : ''}" onclick="GranthalayReader.openContentsDrawer('toc')">अनुक्रमणिका</button>
          <button type="button" class="seg-btn ${tab === 'bookmarks' ? 'active' : ''}" onclick="GranthalayReader.openContentsDrawer('bookmarks')">बुकमार्क (${_bookmarks.length})</button>
          <button type="button" class="seg-btn ${tab === 'highlights' ? 'active' : ''}" onclick="GranthalayReader.openContentsDrawer('highlights')">नोट्स (${_highlights.length})</button>
        </div>
        ${bodyHtml}
      `);
    },

    jumpToChapter(idx) {
      window.GranthalayApp.closeSheet();
      if (isPdfCanvasActive()) {
        const ch = _book.chapters[idx];
        renderPdfCanvasPage(ch?.startPage || (idx + 1));
      } else {
        renderChapter(idx, 0);
      }
    },

    jumpToBookmark(bmId) {
      const bm = _bookmarks.find((b) => b.id === bmId);
      if (!bm) return;
      window.GranthalayApp.closeSheet();
      if (bm.pdfPage && isPdfCanvasActive()) {
        renderPdfCanvasPage(bm.pdfPage);
      } else {
        renderChapter(bm.chapterIdx || 0, bm.pageIdx || 0);
      }
    },

    async deleteBookmark(bmId) {
      await window.GranthalayDB.deleteBookmark(bmId);
      _bookmarks = _bookmarks.filter((b) => b.id !== bmId);
      updateFooterInfo();
      this.openContentsDrawer('bookmarks');
    },

    async deleteHighlight(hlId) {
      await window.GranthalayDB.deleteHighlight(hlId);
      _highlights = _highlights.filter((h) => h.id !== hlId);
      renderChapter(_chapterIdx, _pageIdx);
      this.openContentsDrawer('highlights');
    },

    openHighlightDetail(hlId) {
      const hl = _highlights.find((h) => h.id === hlId);
      if (!hl) return;
      window.GranthalayApp.openSheet('हायलाईट आणि टीप', `
        <div class="dc-quote" style="margin-bottom:12px">“${esc(hl.text)}”</div>
        <div class="field">
          <label>तुमची टीप (Note)</label>
          <textarea id="hl-edit-note" class="textarea" placeholder="टीप लिहा...">${esc(hl.note || '')}</textarea>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <button type="button" class="btn btn-primary" style="flex:1" onclick="GranthalayReader.saveHighlightNote('${hl.id}')">टीप सेव्ह करा</button>
          <button type="button" class="btn btn-danger" onclick="GranthalayReader.deleteHighlight('${hl.id}');GranthalayApp.closeSheet()">काढून टाका</button>
        </div>
      `);
    },

    async saveHighlightNote(hlId) {
      const note = ($('hl-edit-note')?.value || '').trim();
      await window.GranthalayDB.updateHighlight(hlId, { note });
      const idx = _highlights.findIndex((h) => h.id === hlId);
      if (idx >= 0) _highlights[idx].note = note;
      window.GranthalayApp.closeSheet();
      window.GranthalayApp.toast('टीप अपडेट झाली!');
    },

    openSearchSheet() {
      if (!_book) return;
      window.GranthalayApp.openSheet('पुस्तकात शोध (Search)', `
        <div style="display:flex;gap:8px;margin-bottom:12px">
          <input id="book-search-input" type="text" class="input" placeholder="शब्द किंवा वाक्य टाईप करा..." onkeydown="if(event.key==='Enter')GranthalayReader.runBookSearch()" />
          <button type="button" class="btn btn-primary btn-sm" onclick="GranthalayReader.runBookSearch()">शोधा</button>
        </div>
        <div id="book-search-results" class="drawer-list">
          <div class="empty-mini">संपूर्ण पुस्तकात शोधण्यासाठी कोणताही शब्द टाईप करा.</div>
        </div>
      `);
      setTimeout(() => $('book-search-input')?.focus(), 100);
    },

    runBookSearch() {
      const q = ($('book-search-input')?.value || '').trim();
      const box = $('book-search-results');
      if (!box || !q || !_book) return;
      const ql = q.toLowerCase();
      _searchResults = [];

      _book.chapters.forEach((ch, cIdx) => {
        const txt = ch.text || '';
        const low = txt.toLowerCase();
        let pos = 0;
        let foundInChap = 0;
        while ((pos = low.indexOf(ql, pos)) >= 0 && foundInChap < 4 && _searchResults.length < 40) {
          const s = Math.max(0, pos - 40);
          const e = Math.min(txt.length, pos + q.length + 70);
          _searchResults.push({
            chapterIdx: cIdx,
            chapterTitle: ch.title,
            snippet: (s > 0 ? '…' : '') + txt.slice(s, e) + (e < txt.length ? '…' : '')
          });
          pos += q.length;
          foundInChap++;
        }
      });

      if (_searchResults.length === 0) {
        box.innerHTML = `<div class="empty-mini">"${esc(q)}" सापडले नाही.</div>`;
        return;
      }

      box.innerHTML = _searchResults.map((r) => `
        <button type="button" class="drawer-card clickable" onclick="GranthalayReader.jumpToChapter(${r.chapterIdx})">
          <div class="dc-main">
            <div class="dc-title">${esc(r.chapterTitle)}</div>
            <div class="dc-sub">${esc(r.snippet)}</div>
          </div>
        </button>
      `).join('');
    },

    exportBookNotes() {
      if (!_book) return;
      const lines = [
        `# ${_book.title}`,
        `लेखक: ${_book.author}`,
        `एक्सपोर्ट दिनांक: ${new Date().toLocaleString('mr-IN')}`,
        ''
      ];
      if (_highlights.length) {
        lines.push('## हायलाईट्स आणि नोट्स');
        for (const hl of _highlights) {
          lines.push(`- **${hl.chapterTitle || 'प्रकरण'}**: "${hl.text}"`);
          if (hl.note) lines.push(`  - टीप: ${hl.note}`);
        }
        lines.push('');
      }
      if (_bookmarks.length) {
        lines.push('## बुकमार्क');
        for (const bm of _bookmarks) {
          lines.push(`- ${bm.label}`);
        }
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${_book.title.replace(/[^\w\u0900-\u097F-]+/g, '_').slice(0, 40)}_notes.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      window.GranthalayApp.toast('नोट्स फाईल डाऊनलोड झाली!');
    }
  };

  window.__granthalayBackPressed = function () {
    const sh = $('bottom-sheet');
    if (sh && !sh.classList.contains('hidden')) {
      window.GranthalayApp.closeSheet();
      return 'handled';
    }
    const pop = $('reader-trans-popup');
    const bar = $('reader-sel-bar');
    if ((pop && !pop.classList.contains('hidden')) || (bar && !bar.classList.contains('hidden'))) {
      hideSelectionPopups();
      return 'handled';
    }
    const readerView = $('view-reader');
    if (readerView && !readerView.classList.contains('hidden')) {
      Reader.closeReader();
      return 'handled';
    }
    const libView = $('view-library');
    if (libView && libView.classList.contains('hidden')) {
      window.GranthalayApp.showView('library');
      return 'handled';
    }
    return 'exit';
  };

  window.GranthalayReader = Reader;
})();
