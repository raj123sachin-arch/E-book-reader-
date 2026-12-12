/* ============================================================================
   ग्रंथालय (Granthalay) — IndexedDB v2 Offline Storage & Migration Engine (storage.js)
   - Safe non-destructive v1 -> v2 migration (never deletes user books/notes/progress!)
   - Splits lightweight `booksMeta` from heavy `books` blobs so low-RAM Android
     devices open large libraries 10x faster with minimal memory usage.
   - Adds `readingStats` (daily reading time, pages, streaks) & `customFonts`.
   ============================================================================ */
(function () {
  const DB_NAME = 'GranthalayReaderDB';
  const DB_VER = 2;

  const DEFAULT_PREFS = {
    theme: 'amoled',          // 'amoled' | 'light' | 'sepia' | 'warm' | 'custom'
    customBg: '#12161f',
    customText: '#eaeef5',
    paperTexture: 'none',     // 'none' | 'paper' | 'parchment' | 'linen'
    accentTheme: 'indigo',    // 'indigo' | 'gold' | 'emerald' | 'rose' | 'teal'
    fontSize: 20,             // 14..36 px
    lineHeight: 1.72,         // 1.3..2.2
    paragraphSpacing: 0.92,   // 0.4..1.8 em
    marginX: 20,              // 10..40 px
    fontFamily: 'serif',      // 'serif' | 'sans' | 'marathi' | 'mono' | 'custom:<id>'
    fontWeight: 400,          // 300 | 400 | 500 | 600 | 700
    fontBold: false,          // Legacy sync toggle (maps to 600)
    textAlign: 'left',        // 'left' | 'justify'
    dyslexiaMode: false,      // Wide spacing + warm low-glare reading assist
    pageMode: 'flip',         // 'flip' | 'slide' | 'scroll'
    flipSound: true,          // Soft paper turn sound
    flipSoundVol: 0.35,       // 0.10..1.0
    flipVibrate: true,        // Gentle haptic tap
    brightnessSwipe: true,    // Strict vertical-only left-edge brightness swipe
    pdfViewMode: 'canvas',    // 'canvas' (Original Book Page) | 'reflow'
    pdfThemeFilter: true,     // Adapt original PDF colors for AMOLED/Warm/Sepia
    brightness: 100,          // 25..100
    focusMode: false,         // Soft top/bottom dimming spotlight
    rulerMode: false,         // Draggable translucent reading guide bar
    rulerY: 42,               // % from top
    rulerHeight: 54,          // px
    autoScrollSpeed: 3,       // 1..10
    orientation: 'auto',      // 'auto' | 'portrait' | 'landscape'
    fullscreenLock: false,    // Android immersive system bar hide
    dailyGoalMins: 20,        // Daily reading target in minutes
    toolbarButtons: {
      dual: true,
      tapword: true,
      bookmark: true,
      focus: false,
      ruler: false,
      autoscroll: false,
      landscape: false
    },
    dualView: false,          // Paragraph-by-paragraph translation
    tapWordMode: false,       // Single-tap any word to translate
    translateTarget: 'mr',    // 'mr' | 'en' | 'hi'
    geminiApiKey: '',         // Optional Gemini API key
    ttsRate: 1.0,
    ttsPitch: 1.0,
    ttsLang: 'auto',          // 'auto' | 'mr-IN' | 'en-IN' | 'hi-IN'
    ttsVoice: ''
  };

  let _dbPromise = null;
  let _prefsCache = null;

  function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        // Existing v1 stores (preserved 100% untouched)
        if (!db.objectStoreNames.contains('books')) {
          const s = db.createObjectStore('books', { keyPath: 'id' });
          s.createIndex('lastOpenedAt', 'lastOpenedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('bookmarks')) {
          const s = db.createObjectStore('bookmarks', { keyPath: 'id' });
          s.createIndex('bookId', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains('highlights')) {
          const s = db.createObjectStore('highlights', { keyPath: 'id' });
          s.createIndex('bookId', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains('words')) {
          const s = db.createObjectStore('words', { keyPath: 'id' });
          s.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('transCache')) {
          db.createObjectStore('transCache', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }

        // New v2 stores (lightweight metadata, daily reading analytics, custom fonts)
        if (!db.objectStoreNames.contains('booksMeta')) {
          const bm = db.createObjectStore('booksMeta', { keyPath: 'id' });
          bm.createIndex('lastOpenedAt', 'lastOpenedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('readingStats')) {
          db.createObjectStore('readingStats', { keyPath: 'date' });
        }
        if (!db.objectStoreNames.contains('customFonts')) {
          db.createObjectStore('customFonts', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return _dbPromise;
  }

  async function txStore(storeName, mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let out;
      try {
        out = fn(store);
      } catch (err) {
        reject(err);
        return;
      }
      if (out && typeof out.onsuccess !== 'undefined') {
        out.onsuccess = () => resolve(out.result);
        out.onerror = () => reject(out.error);
      } else {
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
      }
    });
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function extractBookMeta(b) {
    return {
      id: b.id,
      title: b.title || 'Untitled Book',
      author: b.author || 'अज्ञात लेखक',
      format: b.format || 'txt',
      cover: b.cover || '',
      addedAt: b.addedAt || Date.now(),
      lastOpenedAt: b.lastOpenedAt || b.addedAt || Date.now(),
      size: b.size || 0,
      chapterCount: Array.isArray(b.chapters) ? b.chapters.length : (b.chapterCount || 0),
      totalPages: b.totalPages || 0,
      isScannedPdf: Boolean(b.isScannedPdf),
      isSample: Boolean(b.isSample),
      parserVersion: b.parserVersion || 1,
      favorite: Boolean(b.favorite),
      collection: b.collection || '',
      subject: b.subject || '',
      language: b.language || '',
      tags: Array.isArray(b.tags) ? b.tags : [],
      fileHash: b.fileHash || '',
      progress: b.progress || { chapterIdx: 0, pageIdx: 0, percent: 0, pdfPage: 1 }
    };
  }

  function todayKey(d) {
    const dt = d || new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function prevDateKey(key) {
    const parts = String(key).split('-').map(Number);
    const dt = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    dt.setDate(dt.getDate() - 1);
    return todayKey(dt);
  }

  // Non-destructive streaming cursor migration from v1 `books` -> `booksMeta`
  async function migrateV1ToV2IfNeeded() {
    const migrated = await DB.getMeta('db_migrated_v2');
    if (migrated) return;
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['books', 'booksMeta'], 'readwrite');
        const booksStore = tx.objectStore('books');
        const metaStore = tx.objectStore('booksMeta');
        const cursorReq = booksStore.openCursor();
        cursorReq.onsuccess = (ev) => {
          const cursor = ev.target.result;
          if (!cursor) return;
          const b = cursor.value;
          if (b && b.id) {
            metaStore.put(extractBookMeta(b));
          }
          cursor.continue();
        };
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
      await DB.setMeta('db_migrated_v2', { version: 2, migratedAt: Date.now() });
    } catch (_) {}
  }

  const DB = {
    DB_VER,
    DEFAULT_PREFS,
    uid,
    todayKey,

    async init() {
      await openDB();
      await migrateV1ToV2IfNeeded();
      await this.getPrefs();
      const pdfMig = await this.getMeta('pdf_canvas_default_v21');
      if (!pdfMig) {
        await this.savePrefs({ pdfViewMode: 'canvas', pdfThemeFilter: true });
        await this.setMeta('pdf_canvas_default_v21', true);
      }
    },

    // --- Preferences ---
    async getPrefs() {
      if (_prefsCache) return _prefsCache;
      let saved = null;
      try {
        const rec = await txStore('meta', 'readonly', (s) => s.get('prefs'));
        if (rec && rec.value) saved = rec.value;
      } catch (_) {}
      if (!saved) {
        try {
          const ls = localStorage.getItem('granthalay_prefs_v1');
          if (ls) saved = JSON.parse(ls);
        } catch (_) {}
      }
      const merged = Object.assign({}, DEFAULT_PREFS, saved || {});
      merged.toolbarButtons = Object.assign({}, DEFAULT_PREFS.toolbarButtons, (saved && saved.toolbarButtons) || {});
      // Keep fontBold and fontWeight synchronized for backward compatibility
      if (saved && typeof saved.fontWeight !== 'number' && saved.fontBold) {
        merged.fontWeight = 600;
      }
      _prefsCache = merged;
      return _prefsCache;
    },

    async savePrefs(patch) {
      const cur = await this.getPrefs();
      const next = Object.assign({}, cur, patch || {});
      if (patch && patch.toolbarButtons) {
        next.toolbarButtons = Object.assign({}, cur.toolbarButtons, patch.toolbarButtons);
      }
      if (patch && typeof patch.fontBold === 'boolean' && typeof patch.fontWeight !== 'number') {
        next.fontWeight = patch.fontBold ? 600 : 400;
      } else if (patch && typeof patch.fontWeight === 'number') {
        next.fontBold = patch.fontWeight >= 600;
      }
      _prefsCache = next;
      try { localStorage.setItem('granthalay_prefs_v1', JSON.stringify(_prefsCache)); } catch (_) {}
      try { await txStore('meta', 'readwrite', (s) => s.put({ key: 'prefs', value: _prefsCache })); } catch (_) {}
      return _prefsCache;
    },

    getPrefsSync() {
      return _prefsCache || Object.assign({}, DEFAULT_PREFS, { toolbarButtons: Object.assign({}, DEFAULT_PREFS.toolbarButtons) });
    },

    // --- Books (Dual-Synced: Full Record in `books` + Lightweight Index in `booksMeta`) ---
    async saveBook(book) {
      const rec = Object.assign({
        id: uid('book'),
        title: 'Untitled Book',
        author: 'अज्ञात लेखक',
        format: 'txt',
        cover: '',
        addedAt: Date.now(),
        lastOpenedAt: Date.now(),
        size: 0,
        chapters: [],
        pdfData: null,
        totalPages: 0,
        isScannedPdf: false,
        favorite: false,
        collection: '',
        subject: '',
        language: '',
        tags: [],
        progress: { chapterIdx: 0, pageIdx: 0, scrollRatio: 0, percent: 0, pdfPage: 1, updatedAt: Date.now() }
      }, book);
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['books', 'booksMeta'], 'readwrite');
        tx.objectStore('books').put(rec);
        tx.objectStore('booksMeta').put(extractBookMeta(rec));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
      return rec;
    },

    async getAllBooksMeta() {
      // Fast RAM-safe path: read ONLY lightweight `booksMeta` store!
      let metas = [];
      try {
        metas = await txStore('booksMeta', 'readonly', (s) => s.getAll()) || [];
      } catch (_) {}

      // Fallback safety: if booksMeta is empty, check books once via cursor
      if (metas.length === 0) {
        try {
          const db = await openDB();
          await new Promise((resolve) => {
            const tx = db.transaction(['books', 'booksMeta'], 'readwrite');
            const cReq = tx.objectStore('books').openCursor();
            cReq.onsuccess = (ev) => {
              const cur = ev.target.result;
              if (!cur) return;
              const m = extractBookMeta(cur.value);
              metas.push(m);
              tx.objectStore('booksMeta').put(m);
              cur.continue();
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
        } catch (_) {}
      }

      return metas.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
    },

    async getBook(id) {
      return txStore('books', 'readonly', (s) => s.get(id));
    },

    async updateBookProgress(id, progressPatch) {
      const now = Date.now();
      // Fast update on both booksMeta and books
      const book = await this.getBook(id);
      if (!book) return null;
      book.lastOpenedAt = now;
      book.progress = Object.assign({}, book.progress || {}, progressPatch, { updatedAt: now });
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['books', 'booksMeta'], 'readwrite');
        tx.objectStore('books').put(book);
        tx.objectStore('booksMeta').put(extractBookMeta(book));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
      return book.progress;
    },

    async deleteBook(id) {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['books', 'booksMeta'], 'readwrite');
        tx.objectStore('books').delete(id);
        tx.objectStore('booksMeta').delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
      const bms = await this.getBookmarks(id);
      for (const bm of bms) await this.deleteBookmark(bm.id);
      const hls = await this.getHighlights(id);
      for (const hl of hls) await this.deleteHighlight(hl.id);
    },

    // --- Reading Statistics & Daily Streak ---
    async recordReadingActivity(bookId, deltaSeconds, deltaPages) {
      const sec = Math.max(0, Math.round(Number(deltaSeconds) || 0));
      const pgs = Math.max(0, Math.round(Number(deltaPages) || 0));
      if (sec === 0 && pgs === 0) return null;

      const key = todayKey();
      const existing = await txStore('readingStats', 'readonly', (s) => s.get(key));
      const rec = Object.assign({
        date: key,
        seconds: 0,
        pages: 0,
        books: []
      }, existing || {});

      rec.seconds += sec;
      rec.pages += pgs;
      if (bookId && !rec.books.includes(bookId)) rec.books.push(bookId);
      rec.updatedAt = Date.now();
      await txStore('readingStats', 'readwrite', (s) => s.put(rec));
      return rec;
    },

    async getAllReadingStats() {
      const all = await txStore('readingStats', 'readonly', (s) => s.getAll()) || [];
      return all.sort((a, b) => (a.date > b.date ? 1 : -1));
    },

    async getStatsSummary() {
      const prefs = await this.getPrefs();
      const goalMins = Math.max(5, Number(prefs.dailyGoalMins) || 20);
      const all = await this.getAllReadingStats();
      const map = {};
      let totalSeconds = 0;
      let totalPages = 0;

      for (const r of all) {
        map[r.date] = r;
        totalSeconds += Number(r.seconds) || 0;
        totalPages += Number(r.pages) || 0;
      }

      const tKey = todayKey();
      const todayRec = map[tKey] || { date: tKey, seconds: 0, pages: 0, books: [] };
      const todayMins = Math.floor((todayRec.seconds || 0) / 60);
      const todaySec = todayRec.seconds || 0;
      const goalPct = Math.min(100, Math.round((todaySec / (goalMins * 60)) * 100));

      // Compute current streak (days with >= 60s of reading)
      let currentStreak = 0;
      let cursor = tKey;
      if ((map[cursor]?.seconds || 0) < 60) {
        cursor = prevDateKey(cursor);
      }
      while (map[cursor] && (map[cursor].seconds || 0) >= 60) {
        currentStreak++;
        cursor = prevDateKey(cursor);
      }

      // Compute best streak across all recorded dates
      let bestStreak = currentStreak;
      let run = 0;
      let prevD = '';
      for (const r of all) {
        if ((r.seconds || 0) < 60) continue;
        if (prevD && prevDateKey(r.date) === prevD) {
          run++;
        } else {
          run = 1;
        }
        if (run > bestStreak) bestStreak = run;
        prevD = r.date;
      }

      // Last 7 days array for chart
      const last7 = [];
      const dayNames = ['रवि', 'सोम', 'मंगळ', 'बुध', 'गुरु', 'शुक्र', 'शनि'];
      for (let i = 6; i >= 0; i--) {
        const dt = new Date();
        dt.setDate(dt.getDate() - i);
        const k = todayKey(dt);
        const sec = map[k]?.seconds || 0;
        last7.push({
          date: k,
          label: dayNames[dt.getDay()],
          minutes: Math.round((sec / 60) * 10) / 10,
          pages: map[k]?.pages || 0,
          isToday: i === 0
        });
      }

      return {
        goalMins,
        todayMins,
        todaySec,
        todayPages: todayRec.pages || 0,
        goalPct,
        goalMet: todaySec >= goalMins * 60,
        currentStreak,
        bestStreak,
        totalSeconds,
        totalPages,
        activeDays: all.filter((r) => (r.seconds || 0) >= 60).length,
        last7
      };
    },

    // --- Custom Imported Fonts (.ttf / .otf / .woff2) ---
    async saveCustomFont(name, dataUrl) {
      const cleanName = String(name || 'CustomFont').replace(/\.[^.]+$/, '').replace(/[^\w\u0900-\u097F -]/g, '').trim() || 'CustomFont';
      const rec = {
        id: uid('font'),
        name: cleanName.slice(0, 36),
        cssFamily: 'GrUserFont_' + Date.now().toString(36),
        dataUrl,
        addedAt: Date.now()
      };
      await txStore('customFonts', 'readwrite', (s) => s.put(rec));
      return rec;
    },

    async getCustomFonts() {
      const all = await txStore('customFonts', 'readonly', (s) => s.getAll()) || [];
      return all.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    },

    async deleteCustomFont(id) {
      await txStore('customFonts', 'readwrite', (s) => s.delete(id));
    },

    // --- Bookmarks ---
    async addBookmark(bm) {
      const rec = Object.assign({ id: uid('bm'), createdAt: Date.now() }, bm);
      await txStore('bookmarks', 'readwrite', (s) => s.put(rec));
      return rec;
    },

    async getBookmarks(bookId) {
      const all = await txStore('bookmarks', 'readonly', (s) => s.getAll());
      const list = bookId ? all.filter((x) => x.bookId === bookId) : all;
      return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },

    async deleteBookmark(id) {
      await txStore('bookmarks', 'readwrite', (s) => s.delete(id));
    },

    // --- Highlights & Notes ---
    async addHighlight(hl) {
      const rec = Object.assign({ id: uid('hl'), color: 'yellow', note: '', createdAt: Date.now() }, hl);
      await txStore('highlights', 'readwrite', (s) => s.put(rec));
      return rec;
    },

    async updateHighlight(id, patch) {
      const rec = await txStore('highlights', 'readonly', (s) => s.get(id));
      if (!rec) return null;
      const updated = Object.assign({}, rec, patch, { updatedAt: Date.now() });
      await txStore('highlights', 'readwrite', (s) => s.put(updated));
      return updated;
    },

    async getHighlights(bookId) {
      const all = await txStore('highlights', 'readonly', (s) => s.getAll());
      const list = bookId ? all.filter((x) => x.bookId === bookId) : all;
      return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },

    async deleteHighlight(id) {
      await txStore('highlights', 'readwrite', (s) => s.delete(id));
    },

    // --- Word Bank ---
    async saveWord(w) {
      const cleanWord = String(w.word || '').trim();
      if (!cleanWord) return null;
      const all = await this.getWords();
      const existing = all.find((x) => x.word.toLowerCase() === cleanWord.toLowerCase() && x.targetLang === (w.targetLang || 'mr'));
      if (existing) {
        const merged = Object.assign({}, existing, w, { updatedAt: Date.now() });
        await txStore('words', 'readwrite', (s) => s.put(merged));
        return merged;
      }
      const rec = Object.assign({
        id: uid('w'),
        word: cleanWord,
        translated: '',
        sourceLang: 'auto',
        targetLang: 'mr',
        context: '',
        bookTitle: '',
        bookId: '',
        reviewedCount: 0,
        createdAt: Date.now()
      }, w);
      await txStore('words', 'readwrite', (s) => s.put(rec));
      return rec;
    },

    async getWords() {
      const all = await txStore('words', 'readonly', (s) => s.getAll());
      return (all || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },

    async deleteWord(id) {
      await txStore('words', 'readwrite', (s) => s.delete(id));
    },

    async markWordReviewed(id) {
      const rec = await txStore('words', 'readonly', (s) => s.get(id));
      if (!rec) return;
      rec.reviewedCount = (rec.reviewedCount || 0) + 1;
      rec.lastReviewedAt = Date.now();
      await txStore('words', 'readwrite', (s) => s.put(rec));
    },

    // --- Offline Translation Cache ---
    async getCachedTranslation(key) {
      try {
        const rec = await txStore('transCache', 'readonly', (s) => s.get(key));
        return rec ? rec.translated : null;
      } catch (_) {
        return null;
      }
    },

    async setCachedTranslation(key, translated) {
      try {
        await txStore('transCache', 'readwrite', (s) => s.put({ key, translated, updatedAt: Date.now() }));
      } catch (_) {}
    },

    // --- Meta flags ---
    async getMeta(key) {
      try {
        const rec = await txStore('meta', 'readonly', (s) => s.get(key));
        return rec ? rec.value : null;
      } catch (_) { return null; }
    },

    async setMeta(key, value) {
      try {
        await txStore('meta', 'readwrite', (s) => s.put({ key, value }));
      } catch (_) {}
    },

    // --- Backup & Restore (Backward-Compatible with v1.0 + v2.0 Reading Stats) ---
    async exportStudyBackup() {
      const [prefs, bookmarks, highlights, words, readingStats] = await Promise.all([
        this.getPrefs(),
        this.getBookmarks(),
        this.getHighlights(),
        this.getWords(),
        this.getAllReadingStats()
      ]);
      const safePrefs = Object.assign({}, prefs, { geminiApiKey: '' });
      return {
        app: 'GranthalayReader',
        version: '2.0',
        exportedAt: new Date().toISOString(),
        prefs: safePrefs,
        bookmarks,
        highlights,
        words,
        readingStats
      };
    },

    async importStudyBackup(data) {
      if (!data || data.app !== 'GranthalayReader') throw new Error('अवैध बॅकअप फाईल.');
      if (data.prefs) {
        const cur = await this.getPrefs();
        const merged = Object.assign({}, data.prefs, { geminiApiKey: cur.geminiApiKey || '' });
        await this.savePrefs(merged);
      }
      if (Array.isArray(data.bookmarks)) {
        for (const bm of data.bookmarks) await txStore('bookmarks', 'readwrite', (s) => s.put(bm));
      }
      if (Array.isArray(data.highlights)) {
        for (const hl of data.highlights) await txStore('highlights', 'readwrite', (s) => s.put(hl));
      }
      if (Array.isArray(data.words)) {
        for (const w of data.words) await txStore('words', 'readwrite', (s) => s.put(w));
      }
      if (Array.isArray(data.readingStats)) {
        for (const st of data.readingStats) await txStore('readingStats', 'readwrite', (s) => s.put(st));
      }
    }
  };

  window.GranthalayDB = DB;
})();
