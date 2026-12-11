/* ============================================================================
   ग्रंथालय (Granthalay) — IndexedDB Offline Storage Engine (storage.js)
   Stores full EPUB/PDF/TXT books, covers, progress, bookmarks, highlights,
   notes, word bank, cached translations, and user preferences 100% offline.
   ============================================================================ */
(function () {
  const DB_NAME = 'GranthalayReaderDB';
  const DB_VER = 1;

  const DEFAULT_PREFS = {
    theme: 'amoled',          // 'amoled' | 'light' | 'sepia' | 'warm'
    fontSize: 20,             // 14..36 px
    lineHeight: 1.72,         // 1.3..2.2
    marginX: 20,              // 10..40 px
    fontFamily: 'serif',      // 'serif' | 'sans' | 'marathi' | 'mono'
    fontBold: false,          // Extra sharp bold weight toggle
    textAlign: 'left',        // 'left' | 'justify'
    pageMode: 'flip',         // 'flip' | 'slide' | 'scroll'
    flipSound: true,          // Ultra-soft paper turn rustle sound
    flipSoundVol: 0.35,       // Gentle calibrated volume (0.10..1.0)
    flipVibrate: true,        // Gentle haptic feedback on page turn
    brightnessSwipe: true,    // Strict vertical-only left-edge brightness swipe
    pdfViewMode: 'reflow',    // 'reflow' | 'canvas'
    brightness: 100,          // 25..100
    dualView: false,          // Paragraph-by-paragraph translation
    tapWordMode: false,       // Single-tap any word to translate
    translateTarget: 'mr',    // 'mr' | 'en' | 'hi'
    geminiApiKey: '',         // Optional Gemini API key for literary translation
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

  const DB = {
    DEFAULT_PREFS,
    uid,

    async init() {
      await openDB();
      await this.getPrefs();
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
      _prefsCache = Object.assign({}, DEFAULT_PREFS, saved || {});
      return _prefsCache;
    },

    async savePrefs(patch) {
      const cur = await this.getPrefs();
      _prefsCache = Object.assign({}, cur, patch || {});
      try { localStorage.setItem('granthalay_prefs_v1', JSON.stringify(_prefsCache)); } catch (_) {}
      try { await txStore('meta', 'readwrite', (s) => s.put({ key: 'prefs', value: _prefsCache })); } catch (_) {}
      return _prefsCache;
    },

    getPrefsSync() {
      return _prefsCache || Object.assign({}, DEFAULT_PREFS);
    },

    // --- Books ---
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
        progress: { chapterIdx: 0, pageIdx: 0, scrollRatio: 0, percent: 0, pdfPage: 1, updatedAt: Date.now() }
      }, book);
      await txStore('books', 'readwrite', (s) => s.put(rec));
      return rec;
    },

    async getAllBooksMeta() {
      const all = await txStore('books', 'readonly', (s) => s.getAll());
      return (all || [])
        .map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          format: b.format,
          cover: b.cover,
          addedAt: b.addedAt,
          lastOpenedAt: b.lastOpenedAt || b.addedAt,
          size: b.size || 0,
          chapterCount: Array.isArray(b.chapters) ? b.chapters.length : 0,
          totalPages: b.totalPages || 0,
          isScannedPdf: Boolean(b.isScannedPdf),
          isSample: Boolean(b.isSample),
          progress: b.progress || { chapterIdx: 0, pageIdx: 0, percent: 0, pdfPage: 1 }
        }))
        .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
    },

    async getBook(id) {
      return txStore('books', 'readonly', (s) => s.get(id));
    },

    async updateBookProgress(id, progressPatch) {
      const book = await this.getBook(id);
      if (!book) return null;
      book.lastOpenedAt = Date.now();
      book.progress = Object.assign({}, book.progress || {}, progressPatch, { updatedAt: Date.now() });
      await txStore('books', 'readwrite', (s) => s.put(book));
      return book.progress;
    },

    async deleteBook(id) {
      await txStore('books', 'readwrite', (s) => s.delete(id));
      const bms = await this.getBookmarks(id);
      for (const bm of bms) await this.deleteBookmark(bm.id);
      const hls = await this.getHighlights(id);
      for (const hl of hls) await this.deleteHighlight(hl.id);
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

    // --- Backup & Restore (Notes, Highlights, Bookmarks, Word Bank, Prefs) ---
    async exportStudyBackup() {
      const [prefs, bookmarks, highlights, words] = await Promise.all([
        this.getPrefs(),
        this.getBookmarks(),
        this.getHighlights(),
        this.getWords()
      ]);
      const safePrefs = Object.assign({}, prefs, { geminiApiKey: '' });
      return {
        app: 'GranthalayReader',
        version: '1.0',
        exportedAt: new Date().toISOString(),
        prefs: safePrefs,
        bookmarks,
        highlights,
        words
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
    }
  };

  window.GranthalayDB = DB;
})();
