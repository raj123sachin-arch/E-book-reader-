/* ============================================================================
   ग्रंथालय (Granthalay) — Main App Shell, Bookshelf, Word Bank & Notes (app.js)
   ============================================================================ */
(function () {
  const esc = (s) => window.BookParser ? window.BookParser.escHtml(s) : String(s || '');
  function $(id) { return document.getElementById(id); }

  let _books = [];
  let _libFilter = 'all'; // 'all' | 'reading' | 'done'
  let _libQuery = '';
  let _wordQuery = '';
  let _wordFlashMode = false;
  let _flashIdx = 0;
  let _flashFlipped = false;
  let _cachedWords = [];
  let _toastTimer = null;

  // Built-in bilingual welcome book so user can test every feature instantly
  function buildWelcomeSampleBook() {
    const cover = window.BookParser.generateCoverDataUrl('वाचनाची कला', 'ग्रंथालय डेमो पुस्तक', 'DEMO');
    return {
      id: 'sample_welcome_book_v1',
      title: 'वाचनाची कला — The Art of Deep Reading',
      author: 'ग्रंथालय (डेमो पुस्तक)',
      format: 'epub',
      cover,
      isSample: true,
      size: 4800,
      totalPages: 3,
      chapters: [
        {
          title: 'प्रकरण १: शांत वाचनाची सुरुवात (English + मराठी)',
          html: `
            <p class="gr-p" data-p="0">Reading deeply is one of the finest habits a curious mind can cultivate. When you slow down and absorb every sentence without distraction, ideas connect across time and experience.</p>
            <p class="gr-p" data-p="1">चांगले पुस्तक म्हणजे केवळ छापलेली पाने नाहीत, तर एका अनुभवी मित्राशी साधलेला शांत संवाद असतो. या ग्रंथालय ॲपमध्ये तुम्ही तुमच्या फोनमधील EPUB, PDF आणि TXT पुस्तके पूर्णपणे ऑफलाईन वाचू शकता.</p>
            <p class="gr-p" data-p="2">Try turning on the "अ/A" button in the top bar to see instant paragraph-by-paragraph Marathi translation right below each English paragraph. You can also turn on the "शब्द" button and tap any unfamiliar English word to check its Marathi meaning and pronunciation.</p>
            <blockquote class="gr-quote" data-p="3">“A room without books is like a body without a soul.” — Marcus Tullius Cicero</blockquote>
            <p class="gr-p" data-p="4">स्क्रीनच्या डाव्या कडेवरून बोट वर-खाली फिरवून तुम्ही वाचनाचा उजेड (Brightness) लगेच कमी-जास्त करू शकता. तसेच उजव्या किंवा डाव्या बाजूला टॅप करून किंवा स्वाईप करून 3D पान उलटण्याचा अनुभव घ्या.</p>
          `,
          text: 'Reading deeply is one of the finest habits a curious mind can cultivate. चांगले पुस्तक म्हणजे केवळ छापलेली पाने नाहीत. Try turning on the dual view button.'
        },
        {
          title: 'प्रकरण २: शब्दसंग्रह आणि ऑडिओ वाचन (Vocabulary & Audio)',
          html: `
            <p class="gr-p" data-p="0">Every book introduces remarkable vocabulary that enriches how we think and express ourselves. Words like serendipity, resilience, clarity, and contemplation become permanent tools once you save and review them.</p>
            <p class="gr-p" data-p="1">एखाद्या शब्दाचा अर्थ ऑनलाइन शोधल्यानंतर तो थेट "शब्दबँक" मध्ये सेव्ह करता येतो. नंतर मुख्य स्क्रीनवरील शब्दबँक टॅबमध्ये जाऊन तुम्ही त्या शब्दांची फ्लॅशकार्डद्वारे (Flashcard Review) उजळणी करू शकता.</p>
            <p class="gr-p" data-p="2">When your eyes feel tired in the evening, tap the speaker icon in the reader bar to start Audiobook Mode. The app reads aloud sentence by sentence, highlights the active line, flips pages automatically, and even stops on a Sleep Timer.</p>
            <p class="gr-p" data-p="3">महत्त्वाची ओळ लक्षात ठेवण्यासाठी त्या वाक्यावर बोट दाबून ते सिलेक्ट करा — लगेच पिवळा, हिरवा, निळा किंवा गुलाबी हायलाईट रंग निवडा आणि हवी तर स्वतःची टीप (Note) जोडून ठेवा.</p>
          `,
          text: 'Every book introduces remarkable vocabulary like serendipity, resilience, clarity, and contemplation. Tap the speaker icon to start Audiobook Mode.'
        },
        {
          title: 'प्रकरण ३: तुमची पुस्तके कशी जोडायची?',
          html: `
            <p class="gr-p" data-p="0">मुख्य लायब्ररी पानावर उजव्या खालील कोपऱ्यात असलेले "＋ पुस्तक जोडा" बटण दाबा आणि तुमच्या फोनच्या Downloads किंवा Documents फोल्डरमधील कोणतेही EPUB, PDF किंवा TXT पुस्तक निवडा.</p>
            <p class="gr-p" data-p="1">एकदा पुस्तक जोडले की ते कव्हरसह तुमच्या ॲपमध्ये कायमचे सेव्ह राहते. तुम्ही जिथे वाचन थांबवले असेल, पुन्हा उघडल्यावर पुस्तक थेट त्याच पानावरून सुरू होते.</p>
            <p class="gr-p" data-p="2">सर्वोत्तम आणि काचेसारख्या तीक्ष्ण अक्षरांसाठी शक्यतो EPUB फॉरमॅटची पुस्तके वापरा; आणि PDF पुस्तकांसाठी तुम्ही कधीही "मजकूर (Reflow)" किंवा "मूळ पान (Canvas)" या दोन्ही मोड्समध्ये अदलाबदल करू शकता.</p>
          `,
          text: 'मुख्य लायब्ररी पानावर पुस्तक जोडा बटण दाबा आणि फोनमधील EPUB, PDF किंवा TXT पुस्तक निवडा.'
        }
      ]
    };
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  const App = {
    async init() {
      await window.GranthalayDB.init();
      const prefs = window.GranthalayDB.getPrefsSync();
      if (window.ReadingTools) {
        window.ReadingTools.applyAccentTheme(prefs.accentTheme || 'indigo');
        await window.ReadingTools.loadAllCustomFonts();
      }
      const seeded = await window.GranthalayDB.getMeta('sample_seeded_v1');
      const existing = await window.GranthalayDB.getAllBooksMeta();
      if (!seeded && existing.length === 0) {
        await window.GranthalayDB.saveBook(buildWelcomeSampleBook());
        await window.GranthalayDB.setMeta('sample_seeded_v1', true);
      }
      this.bindInputs();
      this.showView('library');
      await this.renderLibrary();

      // Register offline service worker (safe on http/https; ignored on capacitor://)
      if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      }
    },

    bindInputs() {
      const bookInput = $('input-add-book');
      if (bookInput) {
        bookInput.addEventListener('change', async (e) => {
          const files = Array.from(e.target.files || []);
          bookInput.value = '';
          if (!files.length) return;
          for (const f of files) {
            await this.importBookFile(f);
          }
        });
      }
      const backupInput = $('input-import-backup');
      const fontInput = $('input-import-font');
      if (fontInput) {
        fontInput.addEventListener('change', async (e) => {
          const f = e.target.files?.[0];
          fontInput.value = '';
          if (!f || !window.ReadingTools) return;
          await window.ReadingTools.importFontFile(f);
          if ($('view-settings') && !$('view-settings').classList.contains('hidden')) {
            this.renderSettings();
          } else if ($('bottom-sheet') && !$('bottom-sheet').classList.contains('hidden')) {
            window.GranthalayReader.openAppearanceSheet('font');
          }
        });
      }
      if (backupInput) {
        backupInput.addEventListener('change', async (e) => {
          const f = e.target.files?.[0];
          backupInput.value = '';
          if (!f) return;
          try {
            const json = JSON.parse(await f.text());
            await window.GranthalayDB.importStudyBackup(json);
            this.toast('बॅकअप यशस्वीरीत्या रिस्टोअर झाला!');
            this.renderSettings();
          } catch (err) {
            this.toast('बॅकअप त्रुटी: ' + err.message);
          }
        });
      }
    },

    triggerAddBook() {
      $('input-add-book')?.click();
    },

    async importBookFile(file) {
      const loader = $('import-loader');
      const loaderTxt = $('import-loader-text');
      if (loader) loader.classList.remove('hidden');
      try {
        const parsed = await window.BookParser.parseFile(file, (st) => {
          if (loaderTxt) loaderTxt.textContent = st;
        });
        const saved = await window.GranthalayDB.saveBook(parsed);
        if (loader) loader.classList.add('hidden');
        this.toast(`✓ "${saved.title}" लायब्ररीत जोडले गेले!`);
        await this.renderLibrary();
      } catch (err) {
        if (loader) loader.classList.add('hidden');
        this.toast('❌ ' + (err.message || 'पुस्तक वाचताना अडचण आली.'), 4200);
      }
    },

    showView(viewName) {
      ['library', 'words', 'notes', 'settings', 'reader'].forEach((v) => {
        const el = $('view-' + v);
        if (el) el.classList.toggle('hidden', v !== viewName);
      });
      const nav = $('bottom-nav');
      if (nav) nav.classList.toggle('hidden', viewName === 'reader');
      document.querySelectorAll('.bnav-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.view === viewName);
      });
      if (viewName === 'library') this.renderLibrary();
      if (viewName === 'words') this.renderWordBank();
      if (viewName === 'notes') this.renderNotesVault();
      if (viewName === 'settings') this.renderSettings();
    },

    // --- Library / Bookshelf ---
    async renderLibrary() {
      _books = await window.GranthalayDB.getAllBooksMeta();
      if (window.ReadingTools) window.ReadingTools.renderLibraryGoalWidget();
      const grid = $('library-grid');
      const statsEl = $('library-stats');
      if (!grid) return;

      const q = _libQuery.trim().toLowerCase();
      const filtered = _books.filter((b) => {
        const pct = b.progress?.percent || 0;
        if (_libFilter === 'reading' && (pct <= 0 || pct >= 100)) return false;
        if (_libFilter === 'done' && pct < 100) return false;
        if (q && !(b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q))) return false;
        return true;
      });

      if (statsEl) statsEl.textContent = `${_books.length} पुस्तके सेव्ह`;

      // Continue reading banner (most recently opened book)
      const contBox = $('continue-reading-box');
      if (contBox) {
        const recent = _books[0];
        if (recent && !q && _libFilter === 'all') {
          const pct = recent.progress?.percent || 0;
          contBox.classList.remove('hidden');
          contBox.innerHTML = `
            <div class="cont-card" onclick="GranthalayReader.openBook('${recent.id}')">
              <img class="cont-cover" src="${recent.cover}" alt="" />
              <div class="cont-meta">
                <div class="cont-kicker">पुढे वाचा • ${recent.format.toUpperCase()}</div>
                <div class="cont-title">${esc(recent.title)}</div>
                <div class="cont-author">${esc(recent.author)}</div>
                <div class="cont-prog-row">
                  <div class="cont-bar"><div class="cont-bar-fill" style="width:${pct}%"></div></div>
                  <span>${pct}%</span>
                </div>
              </div>
              <div class="cont-play-ic">▶</div>
            </div>
          `;
        } else {
          contBox.classList.add('hidden');
        }
      }

      if (filtered.length === 0) {
        grid.innerHTML = `
          <div class="empty-shelf">
            <div class="es-ic">📚</div>
            <div class="es-title">इथे कोणतेही पुस्तक नाही</div>
            <div class="es-sub">तुमच्या फोनमधील EPUB, PDF किंवा TXT पुस्तक जोडण्यासाठी खालील "＋ पुस्तक जोडा" बटण दाबा.</div>
          </div>
        `;
        return;
      }

      grid.innerHTML = filtered.map((b) => {
        const pct = b.progress?.percent || 0;
        return `
          <div class="book-card">
            <div class="book-cover-wrap" onclick="GranthalayReader.openBook('${b.id}')">
              <img class="book-cover-img" src="${b.cover}" alt="${esc(b.title)}" loading="lazy" />
              <span class="book-fmt-badge">${esc(b.format.toUpperCase())}</span>
              <button type="button" class="book-more-btn" title="पर्याय" onclick="event.stopPropagation();GranthalayApp.openBookMenu('${b.id}')">⋮</button>
              <div class="book-prog-bar"><div class="book-prog-fill" style="width:${pct}%"></div></div>
            </div>
            <div class="book-info" onclick="GranthalayReader.openBook('${b.id}')">
              <div class="book-title">${esc(b.title)}</div>
              <div class="book-sub">${esc(b.author)} • ${pct}%</div>
            </div>
          </div>
        `;
      }).join('');
    },

    setLibFilter(f) {
      _libFilter = f;
      document.querySelectorAll('.lib-pill').forEach((b) => b.classList.toggle('active', b.dataset.filter === f));
      this.renderLibrary();
    },

    async reparsePdfBook(bookId) {
      this.closeSheet();
      const book = await window.GranthalayDB.getBook(bookId);
      if (!book || !book.pdfData) {
        this.toast('या PDF चा मूळ डेटा उपलब्ध नाही — कृपया फाईल पुन्हा जोडा.');
        return;
      }
      const loader = $('import-loader');
      const loaderTxt = $('import-loader-text');
      if (loader) loader.classList.remove('hidden');
      try {
        const res = await window.BookParser.reparsePdfBuffer(book.pdfData, (st) => {
          if (loaderTxt) loaderTxt.textContent = st;
        });
        book.chapters = res.chapters;
        book.totalPages = res.totalPages;
        book.isScannedPdf = res.isScannedPdf;
        book.parserVersion = res.parserVersion;
        if (res.cover && !book.cover) book.cover = res.cover;
        await window.GranthalayDB.saveBook(book);
        if (loader) loader.classList.add('hidden');
        this.toast('✓ PDF मधील टेबल, परिच्छेद आणि फोटो यशस्वीरीत्या अपडेट झाले!');
        await this.renderLibrary();
      } catch (err) {
        if (loader) loader.classList.add('hidden');
        this.toast('❌ ' + (err.message || 'PDF अपडेट करताना त्रुटी आली.'), 3800);
      }
    },

    onLibSearch(val) {
      _libQuery = val || '';
      this.renderLibrary();
    },

    openBookMenu(bookId) {
      const b = _books.find((x) => x.id === bookId);
      if (!b) return;
      this.openSheet(b.title, `
        <div class="meta-box">
          <div><strong>लेखक:</strong> ${esc(b.author)}</div>
          <div><strong>फॉरमॅट:</strong> ${esc(b.format.toUpperCase())} • ${formatSize(b.size)}</div>
          <div><strong>वाचन प्रगती:</strong> ${b.progress?.percent || 0}%</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px">
          <button type="button" class="btn btn-primary btn-block" onclick="GranthalayApp.closeSheet();GranthalayReader.openBook('${b.id}')">📖 पुस्तक उघडा</button>
          ${b.format === 'pdf' ? `<button type="button" class="btn btn-secondary btn-block" onclick="GranthalayApp.reparsePdfBook('${b.id}')">🔄 PDF टेबल व फोटो पुन्हा वाचा</button>` : ''}
          <button type="button" class="btn btn-danger btn-block" onclick="GranthalayApp.deleteBookConfirm('${b.id}')">🗑 लायब्ररीतून काढून टाका</button>
        </div>
      `);
    },

    async deleteBookConfirm(bookId) {
      if (!confirm('हे पुस्तक लायब्ररीतून कायमचे काढून टाकायचे का?')) return;
      await window.GranthalayDB.deleteBook(bookId);
      this.closeSheet();
      this.toast('पुस्तक काढून टाकले.');
      this.renderLibrary();
    },

    // --- Word Bank View + Flashcard Review ---
    async renderWordBank() {
      _cachedWords = await window.GranthalayDB.getWords();
      const body = $('words-body');
      const countEl = $('words-count');
      if (!body) return;
      if (countEl) countEl.textContent = `${_cachedWords.length} शब्द`;

      const q = _wordQuery.trim().toLowerCase();
      const list = _cachedWords.filter((w) =>
        !q || w.word.toLowerCase().includes(q) || (w.translated || '').toLowerCase().includes(q)
      );

      if (list.length === 0) {
        body.innerHTML = `
          <div class="empty-shelf">
            <div class="es-ic">🧠</div>
            <div class="es-title">शब्दबँक अजून रिकामी आहे</div>
            <div class="es-sub">पुस्तक वाचताना कोणत्याही शब्दावर टॅप करून ऑनलाइन अर्थ पहा आणि "शब्दबँक मध्ये सेव्ह करा" दाबा.</div>
          </div>
        `;
        return;
      }

      if (_wordFlashMode) {
        _flashIdx = Math.max(0, Math.min(list.length - 1, _flashIdx));
        const cur = list[_flashIdx];
        body.innerHTML = `
          <div class="flash-wrap">
            <div class="flash-counter">कार्ड ${_flashIdx + 1} / ${list.length}</div>
            <div class="flash-card ${_flashFlipped ? 'flipped' : ''}" onclick="GranthalayApp.flipFlashcard()">
              <div class="flash-tag">${_flashFlipped ? 'अर्थ (Meaning)' : 'शब्द (Word)'}</div>
              <div class="flash-main">${esc(_flashFlipped ? cur.translated : cur.word)}</div>
              ${_flashFlipped && cur.context ? `<div class="flash-ctx">“${esc(cur.context)}”</div>` : ''}
              <div class="flash-hint">अर्थ पाहण्यासाठी कार्डवर टॅप करा</div>
            </div>
            <div class="flash-actions">
              <button type="button" class="btn btn-secondary" onclick="GranthalayApp.stepFlashcard(-1)">◀ मागील</button>
              <button type="button" class="btn btn-secondary" onclick="GranthalayTranslator.pronounce(decodeURIComponent('${encodeURIComponent(cur.word)}'))">🔊 उच्चार</button>
              <button type="button" class="btn btn-primary" onclick="GranthalayApp.stepFlashcard(1)">पुढील ▶</button>
            </div>
          </div>
        `;
        return;
      }

      body.innerHTML = `
        <div class="word-list">
          ${list.map((w) => `
            <div class="word-card">
              <div class="wc-top">
                <div>
                  <div class="wc-word">${esc(w.word)}</div>
                  <div class="wc-trans">${esc(w.translated)}</div>
                </div>
                <div class="wc-btns">
                  <button type="button" class="icon-btn sm" title="उच्चार" onclick="GranthalayTranslator.pronounce(decodeURIComponent('${encodeURIComponent(w.word)}'))">🔊</button>
                  <button type="button" class="icon-btn sm danger" title="काढा" onclick="GranthalayApp.deleteWord('${w.id}')">🗑</button>
                </div>
              </div>
              ${w.context ? `<div class="wc-ctx">“${esc(w.context)}”</div>` : ''}
              ${w.bookTitle ? `<div class="wc-book">📖 ${esc(w.bookTitle)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      `;
    },

    onWordSearch(val) {
      _wordQuery = val || '';
      this.renderWordBank();
    },

    toggleFlashcardMode() {
      _wordFlashMode = !_wordFlashMode;
      _flashIdx = 0;
      _flashFlipped = false;
      const btn = $('btn-word-flash');
      if (btn) btn.classList.toggle('active', _wordFlashMode);
      this.renderWordBank();
    },

    flipFlashcard() {
      _flashFlipped = !_flashFlipped;
      this.renderWordBank();
    },

    stepFlashcard(delta) {
      _flashIdx = (_flashIdx + delta + _cachedWords.length) % Math.max(1, _cachedWords.length);
      _flashFlipped = false;
      this.renderWordBank();
    },

    async deleteWord(id) {
      await window.GranthalayDB.deleteWord(id);
      this.renderWordBank();
    },

    async exportWordBank() {
      const words = await window.GranthalayDB.getWords();
      if (!words.length) return this.toast('एक्सपोर्ट करण्यासाठी शब्द नाहीत.');
      const rows = ['Word,Meaning,Context,Book'];
      for (const w of words) {
        const csvEsc = (v) => '"' + String(v || '').replace(/"/g, '""') + '"';
        rows.push([w.word, w.translated, w.context, w.bookTitle].map(csvEsc).join(','));
      }
      const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Granthalay_WordBank_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      this.toast('शब्दबँक CSV फाईल डाऊनलोड झाली!');
    },

    // --- All Notes & Highlights Vault ---
    async renderNotesVault() {
      const body = $('notes-body');
      if (!body) return;
      const hls = await window.GranthalayDB.getHighlights();
      const bms = await window.GranthalayDB.getBookmarks();

      if (hls.length === 0 && bms.length === 0) {
        body.innerHTML = `
          <div class="empty-shelf">
            <div class="es-ic">✍️</div>
            <div class="es-title">अजून नोट्स किंवा हायलाईट्स नाहीत</div>
            <div class="es-sub">पुस्तक वाचताना महत्त्वाची ओळ सिलेक्ट करून हायलाईट करा किंवा टीप लिहा.</div>
          </div>
        `;
        return;
      }

      body.innerHTML = `
        <div class="word-list">
          ${hls.map((h) => `
            <div class="word-card hl-border-${h.color || 'yellow'}">
              <div class="dc-quote">“${esc(h.text)}”</div>
              ${h.note ? `<div class="dc-note" style="margin-top:6px">📝 ${esc(h.note)}</div>` : ''}
              <div class="wc-book" style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
                <span>📖 ${esc(h.bookTitle || 'पुस्तक')} • ${esc(h.chapterTitle || '')}</span>
                <button type="button" class="btn btn-secondary btn-sm" onclick="GranthalayReader.openBook('${h.bookId}')">उघडा</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    },

    async exportAllNotes() {
      const hls = await window.GranthalayDB.getHighlights();
      if (!hls.length) return this.toast('एक्सपोर्ट करण्यासाठी नोट्स नाहीत.');
      const lines = ['# ग्रंथालय — सर्व हायलाईट्स आणि नोट्स', ''];
      for (const h of hls) {
        lines.push(`### ${h.bookTitle || 'पुस्तक'} (${h.chapterTitle || ''})`);
        lines.push(`> ${h.text}`);
        if (h.note) lines.push(`**टीप:** ${h.note}`);
        lines.push('');
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Granthalay_All_Notes_${new Date().toISOString().slice(0, 10)}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      this.toast('सर्व नोट्स एक्सपोर्ट झाल्या!');
    },

    // --- Settings View (v2.0 MD3: Accent Colors, Reading Comfort, Fonts, Analytics, Translation & Backup) ---
    async renderSettings() {
      const p = await window.GranthalayDB.getPrefs();
      const body = $('settings-body');
      if (!body) return;

      const sndOn = p.flipSound !== false;
      const vibOn = p.flipVibrate !== false;
      const brSwipeOn = p.brightnessSwipe !== false;
      const sndVolPct = Math.round((typeof p.flipSoundVol === 'number' ? p.flipSoundVol : 0.35) * 100);
      const customFonts = (window.ReadingTools && window.ReadingTools.getCustomFonts()) || [];
      const palettes = (window.ReadingTools && window.ReadingTools.ACCENT_PALETTES) || {};

      body.innerHTML = `
        <div class="set-card">
          <div class="set-title">अ‍ॅप रंगछटा व डॅशबोर्ड (Material Design 3)</div>
          <div class="sheet-sec-lbl">अ‍ॅक्सेंट रंग (Accent Color)</div>
          <div class="accent-swatches">
            ${Object.keys(palettes).map((k) => {
              const pal = palettes[k];
              const act = (p.accentTheme || 'indigo') === k;
              return `<button type="button" class="accent-dot-btn ${act ? 'active' : ''}" onclick="GranthalayApp.setAccentTheme('${k}')">
                <span class="accent-dot" style="background:${pal.solid}"></span>
                <span>${pal.name}</span>
              </button>`;
            }).join('')}
          </div>
          <div style="display:flex;gap:8px;margin-top:12px">
            <button type="button" class="btn btn-primary btn-sm" style="flex:1" onclick="ReadingTools.openAnalyticsDashboard()">📊 वाचन आकडेवारी व ध्येय</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="ReadingTools.exportStatsCsv()">⬇ Stats CSV</button>
          </div>
        </div>

        <div class="set-card">
          <div class="set-title">वाचन थीम, कागदी पोत व पान फ्लिप</div>

          <div class="sheet-sec-lbl">थीम (Reading Theme)</div>
          <div class="theme-swatches five">
            <button type="button" class="theme-swatch sw-amoled ${p.theme === 'amoled' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('theme','amoled')">AMOLED</button>
            <button type="button" class="theme-swatch sw-light ${p.theme === 'light' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('theme','light')">पांढरा</button>
            <button type="button" class="theme-swatch sw-sepia ${p.theme === 'sepia' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('theme','sepia')">सेपिया</button>
            <button type="button" class="theme-swatch sw-warm ${p.theme === 'warm' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('theme','warm')">वॉर्म</button>
            <button type="button" class="theme-swatch sw-custom ${p.theme === 'custom' ? 'active' : ''}" style="background:${esc(p.customBg || '#12161f')};color:${esc(p.customText || '#eaeef5')}" onclick="GranthalayApp.updateSettingPref('theme','custom')">कस्टम</button>
          </div>

          ${p.theme === 'custom' ? `
            <div class="color-pair-row">
              <label class="color-pick-box"><span>पार्श्वभूमी रंग</span><input type="color" value="${esc(p.customBg || '#12161f')}" oninput="GranthalayApp.updateSettingPref('customBg', this.value, true)" /></label>
              <label class="color-pick-box"><span>अक्षर रंग</span><input type="color" value="${esc(p.customText || '#eaeef5')}" oninput="GranthalayApp.updateSettingPref('customText', this.value, true)" /></label>
            </div>
          ` : ''}

          <div class="sheet-sec-lbl">कागदाचा पोत (Paper Texture)</div>
          <div class="seg-row four">
            <button type="button" class="seg-btn ${(p.paperTexture || 'none') === 'none' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('paperTexture','none')">साधा</button>
            <button type="button" class="seg-btn ${p.paperTexture === 'paper' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('paperTexture','paper')">कागद</button>
            <button type="button" class="seg-btn ${p.paperTexture === 'parchment' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('paperTexture','parchment')">जुना कागद</button>
            <button type="button" class="seg-btn ${p.paperTexture === 'linen' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('paperTexture','linen')">लिनन</button>
          </div>

          <div class="sheet-sec-lbl">पान उलटण्याची पद्धत (Page Flip)</div>
          <div class="seg-row">
            <button type="button" class="seg-btn ${p.pageMode === 'flip' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('pageMode','flip')">📖 3D कर्ल</button>
            <button type="button" class="seg-btn ${p.pageMode === 'slide' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('pageMode','slide')">↔ स्लाइड</button>
            <button type="button" class="seg-btn ${p.pageMode === 'scroll' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('pageMode','scroll')">↕ स्क्रोल</button>
          </div>

          <div class="sheet-toggle-row">
            <div>
              <div class="st-title">पान उलटण्याचा सौम्य आवाज</div>
              <div class="st-sub">कागद पलटल्यासारखा हलका आवाज</div>
            </div>
            <button type="button" class="switch ${sndOn ? 'on' : ''}" onclick="GranthalayApp.updateSettingPref('flipSound', ${!sndOn})"></button>
          </div>

          ${sndOn ? `
            <div class="sheet-sec-lbl" style="display:flex;justify-content:space-between;align-items:center">
              <span>आवाजाची पातळी: <strong id="set-lbl-sv">${sndVolPct}%</strong></span>
              <button type="button" class="chip-mini" onclick="PageCurl && PageCurl.playSoftPageSound(1.0)">🔊 तपासा</button>
            </div>
            <div class="slider-row">
              <span>कमी</span>
              <input type="range" min="10" max="100" step="5" value="${sndVolPct}" oninput="document.getElementById('set-lbl-sv').textContent=this.value+'%';GranthalayApp.updateSettingPref('flipSoundVol',Number(this.value)/100,true)" onchange="PageCurl && PageCurl.playSoftPageSound(1.0)" />
              <span>जास्त</span>
            </div>
          ` : ''}

          <div class="sheet-toggle-row">
            <div>
              <div class="st-title">पान उलटताना हलके व्हायब्रेशन</div>
              <div class="st-sub">हाताला पानाचा सौम्य स्पर्श जाणवेल</div>
            </div>
            <button type="button" class="switch ${vibOn ? 'on' : ''}" onclick="GranthalayApp.toggleSettingVibrate(${!vibOn})"></button>
          </div>
        </div>

        <div class="set-card">
          <div class="set-title">अक्षरे, कस्टम फॉन्ट व वाचन सहाय्य</div>

          <div class="sheet-sec-lbl">अक्षर आकार (Font Size): <strong id="set-lbl-fs">${p.fontSize}px</strong></div>
          <div class="slider-row">
            <span>अ</span>
            <input type="range" min="14" max="36" step="1" value="${p.fontSize}" oninput="document.getElementById('set-lbl-fs').textContent=this.value+'px';GranthalayApp.updateSettingPref('fontSize',Number(this.value),true)" />
            <span style="font-size:22px;font-weight:700">अ</span>
          </div>

          <div class="sheet-sec-lbl">अक्षर जाडी (Font Weight): <strong>${p.fontWeight || 400}</strong></div>
          <div class="seg-row five">
            ${[300, 400, 500, 600, 700].map((w) => `
              <button type="button" class="seg-btn ${(p.fontWeight || 400) === w ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('fontWeight',${w})">${w}</button>
            `).join('')}
          </div>

          <div class="sheet-sec-lbl">ओळींतील अंतर (Line Spacing): <strong id="set-lbl-lh">${p.lineHeight}</strong></div>
          <div class="slider-row">
            <span>दाट</span>
            <input type="range" min="1.3" max="2.2" step="0.06" value="${p.lineHeight}" oninput="document.getElementById('set-lbl-lh').textContent=Number(this.value).toFixed(2);GranthalayApp.updateSettingPref('lineHeight',Number(this.value),true)" />
            <span>मोकळे</span>
          </div>

          <div class="sheet-sec-lbl">परिच्छेदातील अंतर (Paragraph): <strong id="set-lbl-ps">${Number(p.paragraphSpacing ?? 0.92).toFixed(2)}</strong></div>
          <div class="slider-row">
            <span>कमी</span>
            <input type="range" min="0.4" max="1.8" step="0.1" value="${p.paragraphSpacing ?? 0.92}" oninput="document.getElementById('set-lbl-ps').textContent=Number(this.value).toFixed(2);GranthalayApp.updateSettingPref('paragraphSpacing',Number(this.value),true)" />
            <span>जास्त</span>
          </div>

          <div class="sheet-sec-lbl">दोन्ही बाजूंचा समास (Margin): <strong id="set-lbl-mx">${p.marginX}px</strong></div>
          <div class="slider-row">
            <span>कमी</span>
            <input type="range" min="10" max="40" step="2" value="${p.marginX}" oninput="document.getElementById('set-lbl-mx').textContent=this.value+'px';GranthalayApp.updateSettingPref('marginX',Number(this.value),true)" />
            <span>जास्त</span>
          </div>

          <div class="sheet-sec-lbl" style="display:flex;justify-content:space-between;align-items:center">
            <span>फॉन्ट स्टाईल व कस्टम फॉन्ट</span>
            <button type="button" class="chip-mini" onclick="document.getElementById('input-import-font').click()">＋ फॉन्ट जोडा (.ttf)</button>
          </div>
          <div class="seg-row">
            <button type="button" class="seg-btn ${p.fontFamily === 'serif' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('fontFamily','serif')">सेरिफ</button>
            <button type="button" class="seg-btn ${p.fontFamily === 'marathi' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('fontFamily','marathi')">मराठी स्पष्ट</button>
            <button type="button" class="seg-btn ${p.fontFamily === 'sans' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('fontFamily','sans')">सॅन्स</button>
          </div>
          ${customFonts.length ? `
            <div class="custom-font-list">
              ${customFonts.map((cf) => `
                <div class="cf-row">
                  <button type="button" class="chip-mini ${p.fontFamily === ('custom:' + cf.id) ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('fontFamily','custom:${cf.id}')">${esc(cf.name)}</button>
                  <button type="button" class="icon-btn sm danger" title="फॉन्ट काढा" onclick="GranthalayApp.deleteCustomFont('${cf.id}')">🗑</button>
                </div>
              `).join('')}
            </div>
          ` : ''}

          <div class="sheet-toggle-row">
            <div><div class="st-title">डिस्लेक्सिया-फ्रेंडली मोड</div><div class="st-sub">मोकळी अक्षर-रचना व डोळ्यांना आराम</div></div>
            <button type="button" class="switch ${p.dyslexiaMode ? 'on' : ''}" onclick="GranthalayApp.updateSettingPref('dyslexiaMode', ${!p.dyslexiaMode})"></button>
          </div>

          <div class="sheet-toggle-row">
            <div><div class="st-title">डाव्या कडेवरून उजेड स्वाईप</div><div class="st-sub">बंद केल्यास स्वाईपने उजेड बदलणार नाही</div></div>
            <button type="button" class="switch ${brSwipeOn ? 'on' : ''}" onclick="GranthalayApp.updateSettingPref('brightnessSwipe', ${!brSwipeOn})"></button>
          </div>
        </div>

        <div class="set-card">
          <div class="set-title">ऑनलाईन अनुवाद सेटिंग्ज</div>
          <div class="field">
            <label>अनुवाद भाषा (Target Language)</label>
            <select id="set-trans-lang" class="select" onchange="GranthalayApp.saveSetting('translateTarget', this.value)">
              <option value="mr" ${p.translateTarget === 'mr' ? 'selected' : ''}>मराठी (Marathi)</option>
              <option value="hi" ${p.translateTarget === 'hi' ? 'selected' : ''}>हिन्दी (Hindi)</option>
              <option value="en" ${p.translateTarget === 'en' ? 'selected' : ''}>English</option>
            </select>
          </div>
          <div class="field" style="margin-bottom:0">
            <label>पर्यायी Gemini API Key (ऐच्छिक — अधिक साहित्यिक मराठी अनुवादासाठी)</label>
            <div style="display:flex;gap:8px">
              <input id="set-gemini-key" type="password" class="input" value="${esc(p.geminiApiKey || '')}" placeholder="AIzaSy... (रिकामे ठेवले तरी मोफत अनुवाद चालतो)" />
              <button type="button" class="btn btn-primary btn-sm" onclick="GranthalayApp.saveGeminiKey()">सेव्ह</button>
            </div>
          </div>
        </div>

        <div class="set-card">
          <div class="set-title">अभ्यास डेटा बॅकअप (शब्दबँक, नोट्स, आकडेवारी व बुकमार्क)</div>
          <div class="set-sub">तुमचे सर्व जतन केलेले शब्द, हायलाईट्स, नोट्स आणि वाचन आकडेवारी JSON फाईलमध्ये सुरक्षित ठेवा.</div>
          <div style="display:flex;gap:10px;margin-top:12px">
            <button type="button" class="btn btn-primary" style="flex:1" onclick="GranthalayApp.downloadBackup()">⬇ बॅकअप घ्या</button>
            <button type="button" class="btn btn-secondary" style="flex:1" onclick="document.getElementById('input-import-backup').click()">⬆ रिस्टोअर करा</button>
          </div>
        </div>

        <div class="set-card">
          <div class="set-title">PDF वाचन प्राधान्य (Original Book Fidelity)</div>
          <div class="sheet-sec-lbl">PDF उघडण्याचा डिफॉल्ट मोड</div>
          <div class="seg-row two">
            <button type="button" class="seg-btn ${p.pdfViewMode !== 'reflow' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('pdfViewMode','canvas')">📄 मूळ पुस्तक पान (शिफारस)</button>
            <button type="button" class="seg-btn ${p.pdfViewMode === 'reflow' ? 'active' : ''}" onclick="GranthalayApp.updateSettingPref('pdfViewMode','reflow')">🔤 मोठी अक्षरे (Reflow)</button>
          </div>
          <div class="sheet-toggle-row">
            <div><div class="st-title">PDF ला थीम रंग लागू करा</div><div class="st-sub">रात्री काळ्या/वॉर्म थीमवर मूळ PDF पानाला मऊ रंग</div></div>
            <button type="button" class="switch ${p.pdfThemeFilter !== false ? 'on' : ''}" onclick="GranthalayApp.updateSettingPref('pdfThemeFilter', ${p.pdfThemeFilter === false})"></button>
          </div>
        </div>

        <div class="set-card">
          <div class="set-title">ग्रंथालय (Granthalay) v2.1 • मूळ पुस्तक अचूकता</div>
          <div class="set-sub">वेगवान IndexedDB v2 इंजिन • ऑटो-स्क्रोल • फोकस मोड • वाचन पट्टी • कागदी पोत • कस्टम फॉन्ट • डिस्लेक्सिया मोड • लँडस्केप व पूर्ण-स्क्रीन • दैनिक वाचन ध्येय व स्ट्रीक डॅशबोर्ड • 3D पेपर कर्ल व सौम्य आवाज.</div>
        </div>
      `;
    },

    async setAccentTheme(key) {
      await window.GranthalayDB.savePrefs({ accentTheme: key });
      if (window.ReadingTools) window.ReadingTools.applyAccentTheme(key);
      await this.renderSettings();
      this.toast('अ‍ॅप रंगछटा बदलली!');
    },

    async deleteCustomFont(id) {
      await window.GranthalayDB.deleteCustomFont(id);
      const p = window.GranthalayDB.getPrefsSync();
      if (p.fontFamily === ('custom:' + id)) {
        await window.GranthalayDB.savePrefs({ fontFamily: 'serif' });
      }
      if (window.ReadingTools) await window.ReadingTools.loadAllCustomFonts();
      await this.renderSettings();
      this.toast('कस्टम फॉन्ट काढून टाकला.');
    },

    async updateSettingPref(key, val, skipRerender) {
      await window.GranthalayDB.savePrefs({ [key]: val });
      if (!skipRerender) {
        await this.renderSettings();
        this.toast('सेटिंग सेव्ह झाली!');
      }
    },

    async toggleSettingVibrate(nextVal) {
      await this.updateSettingPref('flipVibrate', nextVal);
      if (nextVal && window.PageCurl) window.PageCurl.triggerHaptic(true);
    },

    async saveSetting(k, v) {
      await window.GranthalayDB.savePrefs({ [k]: v });
      this.toast('सेटिंग सेव्ह झाली.');
    },

    async saveGeminiKey() {
      const v = ($('set-gemini-key')?.value || '').trim();
      await window.GranthalayDB.savePrefs({ geminiApiKey: v });
      this.toast(v ? 'Gemini API Key सेव्ह झाली!' : 'Gemini API Key काढली — मोफत अनुवाद सक्रिय.');
    },

    async downloadBackup() {
      const data = await window.GranthalayDB.exportStudyBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Granthalay_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      this.toast('बॅकअप फाईल डाऊनलोड झाली!');
    },

    // --- Bottom Sheet & Toast ---
    openSheet(title, html) {
      const bd = $('sheet-backdrop');
      const sh = $('bottom-sheet');
      if (!bd || !sh) return;
      sh.innerHTML = `
        <div class="sheet-handle-bar"><div class="sheet-handle"></div></div>
        <div class="sheet-head">
          <div class="sheet-title">${esc(title)}</div>
          <button type="button" class="icon-btn sm" onclick="GranthalayApp.closeSheet()">✕</button>
        </div>
        <div class="sheet-body">${html}</div>
      `;
      bd.classList.remove('hidden');
      sh.classList.remove('hidden');
    },

    closeSheet() {
      $('sheet-backdrop')?.classList.add('hidden');
      $('bottom-sheet')?.classList.add('hidden');
    },

    toast(msg, durationMs) {
      const t = $('app-toast');
      if (!t) return;
      t.textContent = msg;
      t.classList.remove('hidden');
      clearTimeout(_toastTimer);
      _toastTimer = setTimeout(() => t.classList.add('hidden'), durationMs || 2400);
    }
  };

  window.GranthalayApp = App;
  document.addEventListener('DOMContentLoaded', () => App.init());
})();
