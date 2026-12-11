/* ============================================================================
   ग्रंथालय (Granthalay) — Online Translation, Dual-View & Word Bank (translator.js)
   - Primary: Free Google Translate GTX endpoint (no API key needed)
   - Fallback 1: MyMemory Translation API (CORS-friendly)
   - Optional Pro Mode: User's own Gemini API Key for literary Marathi accuracy
   - Caches paragraph translations in IndexedDB so re-reads work 100% offline!
   ============================================================================ */
(function () {
  function detectScriptLang(text) {
    const dev = (String(text || '').match(/[\u0900-\u097F]/g) || []).length;
    const lat = (String(text || '').match(/[A-Za-z]/g) || []).length;
    if (dev > lat) return 'mr';
    return 'en';
  }

  function cacheKey(text, targetLang) {
    const clean = String(text || '').trim().slice(0, 600);
    return `${targetLang}::${clean}`;
  }

  async function translateWithGemini(text, targetLang, apiKey) {
    const langName = targetLang === 'mr' ? 'natural, clear Devanagari Marathi' : targetLang === 'hi' ? 'natural Hindi' : 'clear English';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [{ text: `Translate the following text into ${langName}. Output ONLY the clean translation, no explanations or quotes:\n\n${text}` }]
        }]
      })
    });
    if (!res.ok) throw new Error('Gemini API error ' + res.status);
    const data = await res.json();
    const out = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!out) throw new Error('Empty Gemini response');
    return { translated: out, dict: [], provider: 'Gemini' };
  }

  async function translateWithGoogleGTX(text, sourceLang, targetLang) {
    const sl = sourceLang || 'auto';
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(targetLang)}&dt=t&dt=bd&q=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('GTX HTTP ' + res.status);
    const data = await res.json();
    let translated = '';
    if (Array.isArray(data?.[0])) {
      translated = data[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('').trim();
    }
    const dict = [];
    if (Array.isArray(data?.[1])) {
      for (const grp of data[1].slice(0, 3)) {
        const pos = grp[0] || '';
        const terms = Array.isArray(grp[1]) ? grp[1].slice(0, 4) : [];
        if (terms.length) dict.push({ pos, terms });
      }
    }
    if (!translated) throw new Error('Empty GTX output');
    return { translated, dict, detectedSource: data?.[2] || sl, provider: 'Google' };
  }

  async function translateWithMyMemory(text, sourceLang, targetLang) {
    const sl = sourceLang && sourceLang !== 'auto' ? sourceLang : detectScriptLang(text);
    const tl = targetLang === sl ? (sl === 'mr' ? 'en' : 'mr') : targetLang;
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 480))}&langpair=${encodeURIComponent(sl + '|' + tl)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('MyMemory HTTP ' + res.status);
    const data = await res.json();
    const out = data?.responseData?.translatedText?.trim();
    if (!out) throw new Error('Empty MyMemory output');
    return { translated: out, dict: [], detectedSource: sl, provider: 'MyMemory' };
  }

  const Translator = {
    detectScriptLang,

    async translate(text, overrideTarget) {
      const clean = String(text || '').replace(/\s+/g, ' ').trim();
      if (!clean) return { translated: '', dict: [], provider: 'none' };

      const prefs = window.GranthalayDB.getPrefsSync();
      const srcGuess = detectScriptLang(clean);
      let target = overrideTarget || prefs.translateTarget || 'mr';
      // Smart auto-flip: if reading Marathi and translating Marathi text, offer English!
      if (!overrideTarget && srcGuess === target) {
        target = target === 'mr' ? 'en' : 'mr';
      }

      // Check offline cache first
      const cKey = cacheKey(clean, target);
      const cached = await window.GranthalayDB.getCachedTranslation(cKey);
      if (cached) {
        return { translated: cached, dict: [], detectedSource: srcGuess, targetLang: target, provider: 'Cache', cached: true };
      }

      if (!navigator.onLine) {
        throw new Error('ऑनलाईन अनुवादासाठी इंटरनेट आवश्यक आहे.');
      }

      // 1. Optional Gemini Key (if user provided one and text is a sentence/paragraph)
      if (prefs.geminiApiKey && prefs.geminiApiKey.trim().length > 15 && clean.length > 24) {
        try {
          const g = await translateWithGemini(clean, target, prefs.geminiApiKey.trim());
          await window.GranthalayDB.setCachedTranslation(cKey, g.translated);
          return Object.assign(g, { detectedSource: srcGuess, targetLang: target });
        } catch (_) {}
      }

      // 2. Primary Google GTX
      try {
        const res = await translateWithGoogleGTX(clean, 'auto', target);
        await window.GranthalayDB.setCachedTranslation(cKey, res.translated);
        return Object.assign(res, { targetLang: target });
      } catch (_) {}

      // 3. Fallback MyMemory
      const fb = await translateWithMyMemory(clean, srcGuess, target);
      await window.GranthalayDB.setCachedTranslation(cKey, fb.translated);
      return Object.assign(fb, { targetLang: target });
    },

    pronounce(text, lang) {
      const clean = String(text || '').trim();
      if (!clean) return;
      const guess = lang || (detectScriptLang(clean) === 'mr' ? 'mr-IN' : 'en-US');
      if (window.TTS && window.TTS.speakOnce) {
        window.TTS.speakOnce(clean, guess);
      }
    }
  };

  window.GranthalayTranslator = Translator;
})();
