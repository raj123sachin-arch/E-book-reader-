/* ============================================================================
   ग्रंथालय (Granthalay) — Audiobook Read Aloud Engine (tts_engine.js)
   - Uses Native Android TextToSpeech bridge (window.AndroidTTS) when in APK
     for crisp Marathi (mr-IN), Hindi (hi-IN) & English (en-IN) offline voices.
   - Falls back cleanly to Web SpeechSynthesis API in desktop/mobile browsers.
   - Sentence-by-sentence highlight, auto-page/chapter turn, speed & Sleep Timer.
   ============================================================================ */
(function () {
  let _sentences = [];      // [{ el, text, origHtml }]
  let _curIdx = 0;
  let _isPlaying = false;
  let _isPaused = false;
  let _speakToken = 0;
  let _onStateChange = null;
  let _onChapterFinished = null;
  let _sleepTimerId = null;
  let _sleepEndTs = 0;
  let _sleepTickId = null;

  // Hook for Native AndroidTTS callback
  window.__granthalayTtsDone = function (token) {
    if (Number(token) !== _speakToken) return;
    if (!_isPlaying || _isPaused) return;
    _curIdx++;
    speakCurrent();
  };

  function detectLang(text, prefLang) {
    if (prefLang && prefLang !== 'auto') return prefLang;
    const dev = (String(text || '').match(/[\u0900-\u097F]/g) || []).length;
    const lat = (String(text || '').match(/[A-Za-z]/g) || []).length;
    if (dev > lat) return 'mr-IN';
    return 'en-IN';
  }

  function splitSentences(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    // Split on English . ! ? and Devanagari danda । ॥
    const parts = clean.split(/(?<=[.!?।॥])\s+/);
    const out = [];
    for (const p of parts) {
      const t = p.trim();
      if (!t) continue;
      if (t.length > 260) {
        // Sub-split very long sentences at commas/semicolons for smoother highlighting
        const subs = t.split(/(?<=[,;—–])\s+/);
        let acc = '';
        for (const s of subs) {
          if ((acc + ' ' + s).trim().length > 180 && acc) {
            out.push(acc.trim());
            acc = s;
          } else {
            acc = (acc + ' ' + s).trim();
          }
        }
        if (acc) out.push(acc.trim());
      } else {
        out.push(t);
      }
    }
    return out;
  }

  function clearHighlights() {
    document.querySelectorAll('.gr-tts-active').forEach((el) => el.classList.remove('gr-tts-active'));
  }

  function notify() {
    if (typeof _onStateChange === 'function') {
      _onStateChange({
        isPlaying: _isPlaying,
        isPaused: _isPaused,
        curIdx: _curIdx,
        total: _sentences.length,
        sleepRemainingMs: _sleepEndTs > Date.now() ? (_sleepEndTs - Date.now()) : 0
      });
    }
  }

  function stopNativeAndWeb() {
    _speakToken++;
    try {
      if (window.AndroidTTS && typeof window.AndroidTTS.stop === 'function') {
        window.AndroidTTS.stop();
      }
    } catch (_) {}
    try {
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}
  }

  function speakCurrent() {
    clearHighlights();
    if (!_isPlaying || _isPaused) return;
    if (_curIdx >= _sentences.length) {
      _isPlaying = false;
      _isPaused = false;
      notify();
      if (typeof _onChapterFinished === 'function') {
        _onChapterFinished();
      }
      return;
    }

    const item = _sentences[_curIdx];
    if (item && item.el) {
      item.el.classList.add('gr-tts-active');
      // Ask reader to ensure this element is visible (scroll or flip page!)
      if (window.GranthalayReader && typeof window.GranthalayReader.ensureElementVisible === 'function') {
        window.GranthalayReader.ensureElementVisible(item.el);
      }
    }

    notify();
    const prefs = window.GranthalayDB.getPrefsSync();
    const lang = detectLang(item.text, prefs.ttsLang);
    const rate = Math.max(0.6, Math.min(2.2, Number(prefs.ttsRate) || 1.0));
    const pitch = Math.max(0.7, Math.min(1.4, Number(prefs.ttsPitch) || 1.0));
    const myToken = ++_speakToken;

    // 1. Prefer Native Android TTS Bridge when inside APK
    if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
      try {
        window.AndroidTTS.speak(item.text, lang, prefs.ttsVoice || '', rate, pitch, String(myToken));
        return;
      } catch (_) {}
    }

    // 2. Web SpeechSynthesis fallback
    if (typeof window.speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined') {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(item.text);
        u.lang = lang;
        u.rate = rate;
        u.pitch = pitch;
        const voices = window.speechSynthesis.getVoices() || [];
        const matched = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
        if (matched) u.voice = matched;
        u.onend = () => {
          if (myToken !== _speakToken || !_isPlaying || _isPaused) return;
          _curIdx++;
          speakCurrent();
        };
        u.onerror = () => {
          if (myToken !== _speakToken || !_isPlaying || _isPaused) return;
          _curIdx++;
          setTimeout(speakCurrent, 150);
        };
        window.speechSynthesis.speak(u);
        return;
      } catch (_) {}
    }

    // If neither engine available
    _isPlaying = false;
    notify();
    if (window.GranthalayApp) window.GranthalayApp.toast('या डिव्हाइसवर TTS आवाज इंजिन उपलब्ध नाही.');
  }

  function clearSleepTimer() {
    if (_sleepTimerId) { clearTimeout(_sleepTimerId); _sleepTimerId = null; }
    if (_sleepTickId) { clearInterval(_sleepTickId); _sleepTickId = null; }
    _sleepEndTs = 0;
  }

  const TTS = {
    bindCallbacks({ onStateChange, onChapterFinished }) {
      _onStateChange = onStateChange;
      _onChapterFinished = onChapterFinished;
    },

    prepareFromContainer(containerEl) {
      this.stop(true);
      _sentences = [];
      _curIdx = 0;
      if (!containerEl) return 0;
      const blocks = Array.from(containerEl.querySelectorAll('p.gr-p, blockquote.gr-quote, h1.gr-h, h2.gr-h, h3.gr-h, h4.gr-h, li'));
      for (const blk of blocks) {
        const txt = blk.textContent.replace(/\s+/g, ' ').trim();
        if (!txt) continue;
        const sents = splitSentences(txt);
        for (const s of sents) {
          _sentences.push({ el: blk, text: s });
        }
      }
      return _sentences.length;
    },

    prepareFromPdfTextLayer(layerEl, fallbackPlainText) {
      this.stop(true);
      _sentences = [];
      _curIdx = 0;
      const spans = layerEl ? Array.from(layerEl.querySelectorAll('.pdf-tl-span')) : [];
      if (spans.length > 0) {
        // Group consecutive spans into readable lines/sentences while keeping direct DOM reference for highlighting!
        let curText = '';
        let curEl = null;
        for (const sp of spans) {
          const t = sp.textContent.replace(/\s+/g, ' ').trim();
          if (!t) continue;
          if (!curEl) curEl = sp;
          curText += (curText ? ' ' : '') + t;
          if (/[.!?।॥]$/.test(t) || curText.length >= 130) {
            _sentences.push({ el: curEl, text: curText.trim() });
            curText = '';
            curEl = null;
          }
        }
        if (curText.trim()) _sentences.push({ el: curEl, text: curText.trim() });
      } else if (fallbackPlainText) {
        const sents = splitSentences(fallbackPlainText);
        for (const s of sents) _sentences.push({ el: null, text: s });
      }
      return _sentences.length;
    },

    start(startFromEl) {
      if (_sentences.length === 0) return false;
      if (startFromEl) {
        const found = _sentences.findIndex((s) => s.el === startFromEl);
        if (found >= 0) _curIdx = found;
      }
      _isPlaying = true;
      _isPaused = false;
      speakCurrent();
      return true;
    },

    togglePause() {
      if (!_isPlaying) {
        return this.start();
      }
      if (_isPaused) {
        _isPaused = false;
        speakCurrent();
      } else {
        _isPaused = true;
        stopNativeAndWeb();
        notify();
      }
      return true;
    },

    prev() {
      if (_sentences.length === 0) return;
      _curIdx = Math.max(0, _curIdx - 1);
      if (_isPlaying && !_isPaused) {
        stopNativeAndWeb();
        speakCurrent();
      } else {
        notify();
      }
    },

    next() {
      if (_sentences.length === 0) return;
      _curIdx = Math.min(_sentences.length - 1, _curIdx + 1);
      if (_isPlaying && !_isPaused) {
        stopNativeAndWeb();
        speakCurrent();
      } else {
        notify();
      }
    },

    stop(silent) {
      _isPlaying = false;
      _isPaused = false;
      stopNativeAndWeb();
      clearHighlights();
      if (!silent) notify();
    },

    speakOnce(text, lang) {
      const clean = String(text || '').trim();
      if (!clean) return;
      const wasPlaying = _isPlaying && !_isPaused;
      if (wasPlaying) {
        _isPaused = true;
        stopNativeAndWeb();
        notify();
      }
      const l = detectLang(clean, lang || 'auto');
      if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
        try {
          window.AndroidTTS.speak(clean, l, '', 0.95, 1.0, 'pronounce_' + Date.now());
          return;
        } catch (_) {}
      }
      if (typeof window.speechSynthesis !== 'undefined') {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(clean);
          u.lang = l;
          u.rate = 0.95;
          window.speechSynthesis.speak(u);
        } catch (_) {}
      }
    },

    setSleepTimer(minutes) {
      clearSleepTimer();
      const mins = Number(minutes) || 0;
      if (mins <= 0) {
        notify();
        return;
      }
      const ms = mins * 60 * 1000;
      _sleepEndTs = Date.now() + ms;
      _sleepTimerId = setTimeout(() => {
        clearSleepTimer();
        this.stop();
        if (window.GranthalayApp) window.GranthalayApp.toast('स्लीप टायमर पूर्ण — ऑडिओ वाचन बंद केले.');
      }, ms);
      _sleepTickId = setInterval(() => notify(), 15000);
      notify();
    },

    getState() {
      return {
        isPlaying: _isPlaying,
        isPaused: _isPaused,
        curIdx: _curIdx,
        total: _sentences.length,
        sleepRemainingMs: _sleepEndTs > Date.now() ? (_sleepEndTs - Date.now()) : 0
      };
    }
  };

  window.TTS = TTS;
})();
