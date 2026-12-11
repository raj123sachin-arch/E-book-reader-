/* ============================================================================
   ग्रंथालय (Granthalay) — Complete EPUB, PDF & TXT Book Parser (zip_epub.js)
   - EPUB: Uses bundled offline JSZip (./vendor/jszip.min.js) with automatic
     native DecompressionStream('deflate-raw') fallback so EPUBs always open.
   - PDF: Uses bundled offline PDF.js (./vendor/pdf.min.js) with CDN fallback.
     Supports BOTH Crisp HiDPI Canvas pages AND Sharp Text Reflow extraction.
   - TXT/MD/HTML: Smart Marathi & English chapter detection + crisp cover gen.
   ============================================================================ */
(function () {
  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function resolvePath(baseFile, relPath) {
    if (!relPath) return '';
    const cleanRel = relPath.split('#')[0].split('?')[0];
    if (/^(https?:|data:|mailto:|blob:)/i.test(cleanRel)) return cleanRel;
    const baseParts = String(baseFile || '').split('/');
    baseParts.pop();
    const relParts = decodeURIComponent(cleanRel).split('/');
    const out = cleanRel.startsWith('/') ? [] : baseParts.filter(Boolean);
    for (const part of relParts) {
      if (!part || part === '.') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    return out.join('/');
  }

  function guessMime(path) {
    const p = String(path || '').toLowerCase();
    if (p.endsWith('.png')) return 'image/png';
    if (p.endsWith('.gif')) return 'image/gif';
    if (p.endsWith('.webp')) return 'image/webp';
    if (p.endsWith('.svg')) return 'image/svg+xml';
    return 'image/jpeg';
  }

  function uint8ToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  // --- Dynamic Vendor Script Loader (Offline first, CDN fallback) ---
  const _loadedScripts = {};
  function loadScriptOnce(urls) {
    const key = urls.join('|');
    if (_loadedScripts[key]) return _loadedScripts[key];
    _loadedScripts[key] = (async () => {
      for (const url of urls) {
        try {
          await new Promise((res, rej) => {
            const s = document.createElement('script');
            s.src = url;
            s.onload = () => res(true);
            s.onerror = () => { s.remove(); rej(new Error('Failed: ' + url)); };
            document.head.appendChild(s);
          });
          return url;
        } catch (_) {}
      }
      return null;
    })();
    return _loadedScripts[key];
  }

  // --- Built-in Native ZIP Reader Fallback (STORED + deflate-raw via DecompressionStream) ---
  async function readZipNativeFallback(arrayBuffer) {
    const dv = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    // Locate End of Central Directory (0x06054b50)
    let eocd = -1;
    const minOff = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minOff; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP रचना सापडली नाही.');
    const cdCount = dv.getUint16(eocd + 10, true);
    let offset = dv.getUint32(eocd + 16, true);
    const entries = {};
    const dec = new TextDecoder('utf-8');

    for (let i = 0; i < cdCount; i++) {
      if (dv.getUint32(offset, true) !== 0x02014b50) break;
      const method = dv.getUint16(offset + 10, true);
      const compSize = dv.getUint32(offset + 20, true);
      const nameLen = dv.getUint16(offset + 28, true);
      const extraLen = dv.getUint16(offset + 30, true);
      const commentLen = dv.getUint16(offset + 32, true);
      const localOff = dv.getUint32(offset + 42, true);
      const name = dec.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;
      entries[name] = { method, compSize, localOff };
    }

    async function getUint8(name) {
      const e = entries[name] || entries[decodeURIComponent(name)];
      if (!e) return null;
      const lOff = e.localOff;
      const lNameLen = dv.getUint16(lOff + 26, true);
      const lExtraLen = dv.getUint16(lOff + 28, true);
      const dataStart = lOff + 30 + lNameLen + lExtraLen;
      const raw = bytes.subarray(dataStart, dataStart + e.compSize);
      if (e.method === 0) return raw;
      if (e.method === 8) {
        if (typeof DecompressionStream === 'undefined') {
          throw new Error('या ब्राउझरमध्ये EPUB डीकंप्रेशन सपोर्ट उपलब्ध नाही. कृपया इंटरनेट जोडून किंवा APK मध्ये उघडा.');
        }
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(raw);
        writer.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        return new Uint8Array(buf);
      }
      throw new Error('असमर्थित ZIP कॉम्प्रेशन: ' + e.method);
    }

    return {
      keys: () => Object.keys(entries),
      async text(name) {
        const u8 = await getUint8(name);
        return u8 ? dec.decode(u8) : null;
      },
      async bytes(name) {
        return getUint8(name);
      }
    };
  }

  async function openZip(arrayBuffer) {
    if (!window.JSZip) {
      await loadScriptOnce([
        './vendor/jszip.min.js',
        'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'
      ]);
    }
    if (window.JSZip) {
      const z = await window.JSZip.loadAsync(arrayBuffer);
      const mapLower = {};
      Object.keys(z.files).forEach((k) => { mapLower[k.toLowerCase()] = k; });
      function findFile(name) {
        if (!name) return null;
        if (z.files[name]) return z.files[name];
        const decoded = decodeURIComponent(name);
        if (z.files[decoded]) return z.files[decoded];
        const lk = mapLower[decoded.toLowerCase()];
        return lk ? z.files[lk] : null;
      }
      return {
        keys: () => Object.keys(z.files),
        async text(name) {
          const f = findFile(name);
          return f ? f.async('string') : null;
        },
        async bytes(name) {
          const f = findFile(name);
          return f ? f.async('uint8array') : null;
        }
      };
    }
    return readZipNativeFallback(arrayBuffer);
  }

  // --- Generate Crisp Minimalist Book Cover SVG Data URL ---
  function generateCoverDataUrl(title, author, format) {
    const palettes = [
      ['#152238', '#274472', '#f5c563'],
      ['#2b182a', '#5c2a4d', '#f6b8d0'],
      ['#132a23', '#235347', '#95d5b2'],
      ['#2d1e17', '#6b4226', '#f4c095'],
      ['#1a1b3a', '#35377a', '#a8c7fa'],
      ['#26211d', '#4f4236', '#e6ccb2']
    ];
    let hash = 0;
    const s = String(title || 'Book');
    for (let i = 0; i < s.length; i++) hash = ((hash << 5) - hash) + s.charCodeAt(i);
    const [c1, c2, accent] = palettes[Math.abs(hash) % palettes.length];
    const cleanTitle = s.length > 44 ? s.slice(0, 42) + '…' : s;
    const cleanAuthor = String(author || 'ग्रंथालय').slice(0, 28);
    const badge = String(format || 'BOOK').toUpperCase();

    // Word wrap title into up to 3 lines
    const words = cleanTitle.split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      if ((cur + ' ' + w).trim().length <= 15) {
        cur = (cur + ' ' + w).trim();
      } else {
        if (cur) lines.push(cur);
        cur = w;
        if (lines.length === 2) break;
      }
    }
    if (cur && lines.length < 3) lines.push(cur);

    const lineSvg = lines.map((ln, idx) =>
      `<text x="150" y="${158 + idx * 34}" text-anchor="middle" fill="#faf8f2" font-family="sans-serif" font-size="24" font-weight="700">${escHtml(ln)}</text>`
    ).join('');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="430" viewBox="0 0 300 430">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${c1}"/>
          <stop offset="100%" stop-color="${c2}"/>
        </linearGradient>
      </defs>
      <rect width="300" height="430" rx="16" fill="url(#g)"/>
      <rect x="0" y="0" width="18" height="430" fill="rgba(0,0,0,0.28)"/>
      <rect x="28" y="24" width="248" height="382" rx="10" fill="none" stroke="${accent}" stroke-opacity="0.38" stroke-width="2"/>
      <rect x="114" y="54" width="72" height="24" rx="12" fill="${accent}" fill-opacity="0.22"/>
      <text x="150" y="70" text-anchor="middle" fill="${accent}" font-family="sans-serif" font-size="12" font-weight="700">${escHtml(badge)}</text>
      ${lineSvg}
      <line x1="95" y1="290" x2="205" y2="290" stroke="${accent}" stroke-opacity="0.6" stroke-width="2"/>
      <text x="150" y="332" text-anchor="middle" fill="rgba(255,255,255,0.82)" font-family="sans-serif" font-size="15">${escHtml(cleanAuthor)}</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  // --- Clean XHTML / HTML Chapter into Safe Structured Paragraphs ---
  async function sanitizeChapterHtml(rawXhtml, chapterPath, zip) {
    const parser = new DOMParser();
    let doc = parser.parseFromString(rawXhtml, 'application/xhtml+xml');
    if (doc.querySelector('parsererror') || !doc.body) {
      doc = parser.parseFromString(rawXhtml, 'text/html');
    }
    const body = doc.body || doc.documentElement;
    if (!body) return { html: '', text: '', detectedTitle: '' };

    // Remove unsafe or layout-breaking tags
    body.querySelectorAll('script, style, link, meta, iframe, object, embed, form, nav').forEach((n) => n.remove());

    // Resolve embedded EPUB images to inline base64 dataURLs
    const imgs = Array.from(body.querySelectorAll('img, image'));
    for (const img of imgs) {
      const src = img.getAttribute('src') || img.getAttribute('xlink:href') || img.getAttribute('href') || '';
      if (src && !src.startsWith('data:') && !src.startsWith('http')) {
        const full = resolvePath(chapterPath, src);
        try {
          const u8 = await zip.bytes(full);
          if (u8 && u8.length < 2.5 * 1024 * 1024) {
            const dataUrl = `data:${guessMime(full)};base64,${uint8ToBase64(u8)}`;
            if (img.tagName.toLowerCase() === 'image') {
              const newImg = doc.createElement('img');
              newImg.src = dataUrl;
              newImg.className = 'gr-book-img';
              img.parentNode && img.parentNode.replaceChild(newImg, img);
            } else {
              img.setAttribute('src', dataUrl);
              img.className = 'gr-book-img';
            }
          }
        } catch (_) {}
      }
    }

    // Extract clean semantic blocks
    const blocks = [];
    let detectedTitle = '';
    let pCounter = 0;

    function walkBlocks(root) {
      const children = Array.from(root.childNodes);
      for (const node of children) {
        if (node.nodeType === 3) {
          const txt = node.textContent.replace(/\s+/g, ' ').trim();
          if (txt.length > 1) {
            blocks.push(`<p class="gr-p" data-p="${pCounter++}">${escHtml(txt)}</p>`);
          }
          continue;
        }
        if (node.nodeType !== 1) continue;
        const tag = node.tagName.toLowerCase();
        if (tag === 'img') {
          const src = node.getAttribute('src');
          if (src) blocks.push(`<figure class="gr-fig"><img class="gr-book-img" src="${src}" alt="" /></figure>`);
          continue;
        }
        if (['h1', 'h2', 'h3', 'h4'].includes(tag)) {
          const txt = node.textContent.replace(/\s+/g, ' ').trim();
          if (txt) {
            if (!detectedTitle) detectedTitle = txt;
            blocks.push(`<${tag} class="gr-h" data-p="${pCounter++}">${escHtml(txt)}</${tag}>`);
          }
          continue;
        }
        if (['p', 'blockquote', 'li', 'pre'].includes(tag)) {
          // Check if paragraph contains an image
          const innerImg = node.querySelector('img');
          if (innerImg && innerImg.getAttribute('src')) {
            blocks.push(`<figure class="gr-fig"><img class="gr-book-img" src="${innerImg.getAttribute('src')}" alt="" /></figure>`);
          }
          const txt = node.textContent.replace(/\s+/g, ' ').trim();
          if (txt) {
            const cls = tag === 'blockquote' ? 'gr-quote' : 'gr-p';
            const outTag = tag === 'blockquote' ? 'blockquote' : 'p';
            blocks.push(`<${outTag} class="${cls}" data-p="${pCounter++}">${escHtml(txt)}</${outTag}>`);
          }
          continue;
        }
        if (['div', 'section', 'article', 'main', 'header', 'aside', 'ul', 'ol', 'figure', 'svg', 'table', 'tbody', 'tr', 'td'].includes(tag)) {
          const hasBlockChild = Array.from(node.children).some((c) =>
            ['p', 'div', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'img', 'figure', 'table', 'tr'].includes(c.tagName.toLowerCase())
          );
          if (hasBlockChild) {
            walkBlocks(node);
          } else {
            const txt = node.textContent.replace(/\s+/g, ' ').trim();
            if (txt) blocks.push(`<p class="gr-p" data-p="${pCounter++}">${escHtml(txt)}</p>`);
          }
          continue;
        }
        const fallbackTxt = node.textContent.replace(/\s+/g, ' ').trim();
        if (fallbackTxt) blocks.push(`<p class="gr-p" data-p="${pCounter++}">${escHtml(fallbackTxt)}</p>`);
      }
    }

    walkBlocks(body);
    const html = blocks.join('\n');
    const plain = body.textContent.replace(/\s+/g, ' ').trim();
    return { html, text: plain, detectedTitle };
  }

  // --- EPUB Parser ---
  async function parseEpub(file, onStatus) {
    if (onStatus) onStatus('EPUB फाईल उघडत आहे...');
    const buf = await file.arrayBuffer();
    const zip = await openZip(buf);

    // 1. Read META-INF/container.xml
    const containerXml = await zip.text('META-INF/container.xml');
    if (!containerXml) throw new Error('ही वैध EPUB फाईल दिसत नाही (container.xml गहाळ).');
    const dp = new DOMParser();
    const cDoc = dp.parseFromString(containerXml, 'application/xml');
    const rootfile = cDoc.querySelector('rootfile');
    const opfPath = rootfile ? rootfile.getAttribute('full-path') : '';
    if (!opfPath) throw new Error('EPUB OPF मार्ग सापडला नाही.');

    // 2. Parse OPF metadata, manifest & spine
    const opfXml = await zip.text(opfPath);
    if (!opfXml) throw new Error('EPUB OPF फाईल वाचता आली नाही.');
    const oDoc = dp.parseFromString(opfXml, 'application/xml');

    const titleEl = oDoc.querySelector('metadata title, title');
    const creatorEl = oDoc.querySelector('metadata creator, creator');
    const title = (titleEl && titleEl.textContent.trim()) || file.name.replace(/\.epub$/i, '');
    const author = (creatorEl && creatorEl.textContent.trim()) || 'अज्ञात लेखक';

    const manifest = {};
    let coverHref = '';
    let ncxHref = '';
    let navHref = '';

    // Check meta name="cover"
    let coverId = '';
    oDoc.querySelectorAll('meta').forEach((m) => {
      if ((m.getAttribute('name') || '').toLowerCase() === 'cover') {
        coverId = m.getAttribute('content') || '';
      }
    });

    oDoc.querySelectorAll('manifest > item').forEach((it) => {
      const id = it.getAttribute('id') || '';
      const href = it.getAttribute('href') || '';
      const mediaType = it.getAttribute('media-type') || '';
      const props = (it.getAttribute('properties') || '').toLowerCase();
      manifest[id] = { id, href, mediaType, props };
      if (props.includes('cover-image') || (coverId && id === coverId)) {
        coverHref = resolvePath(opfPath, href);
      }
      if (mediaType === 'application/x-dtbncx+xml' || href.toLowerCase().endsWith('.ncx')) {
        ncxHref = resolvePath(opfPath, href);
      }
      if (props.includes('nav')) {
        navHref = resolvePath(opfPath, href);
      }
    });

    // Extract cover image if found
    let cover = '';
    if (coverHref) {
      try {
        const cBytes = await zip.bytes(coverHref);
        if (cBytes && cBytes.length > 0 && cBytes.length < 3 * 1024 * 1024) {
          cover = `data:${guessMime(coverHref)};base64,${uint8ToBase64(cBytes)}`;
        }
      } catch (_) {}
    }

    // Extract TOC labels (EPUB3 nav or EPUB2 NCX)
    const tocMap = {};
    if (navHref) {
      try {
        const navHtml = await zip.text(navHref);
        if (navHtml) {
          const nDoc = dp.parseFromString(navHtml, 'text/html');
          nDoc.querySelectorAll('nav a[href]').forEach((a) => {
            const target = resolvePath(navHref, a.getAttribute('href'));
            const lbl = a.textContent.replace(/\s+/g, ' ').trim();
            if (target && lbl && !tocMap[target]) tocMap[target] = lbl;
          });
        }
      } catch (_) {}
    }
    if (ncxHref && Object.keys(tocMap).length === 0) {
      try {
        const ncxXml = await zip.text(ncxHref);
        if (ncxXml) {
          const xDoc = dp.parseFromString(ncxXml, 'application/xml');
          xDoc.querySelectorAll('navPoint').forEach((np) => {
            const lbl = np.querySelector('navLabel text')?.textContent?.replace(/\s+/g, ' ')?.trim() || '';
            const src = np.querySelector('content')?.getAttribute('src') || '';
            const target = resolvePath(ncxHref, src);
            if (target && lbl && !tocMap[target]) tocMap[target] = lbl;
          });
        }
      } catch (_) {}
    }

    // 3. Read spine chapters in order
    const spineItems = Array.from(oDoc.querySelectorAll('spine > itemref'));
    const chapters = [];
    for (let i = 0; i < spineItems.length; i++) {
      if (onStatus && i % 4 === 0) onStatus(`प्रकरणे वाचत आहे... (${i + 1}/${spineItems.length})`);
      const idref = spineItems[i].getAttribute('idref');
      const item = manifest[idref];
      if (!item || !item.href) continue;
      const chapPath = resolvePath(opfPath, item.href);
      const raw = await zip.text(chapPath);
      if (!raw) continue;
      const parsed = await sanitizeChapterHtml(raw, chapPath, zip);
      if (!parsed.html && !parsed.text) continue;
      const chapTitle = tocMap[chapPath] || parsed.detectedTitle || `प्रकरण ${chapters.length + 1}`;
      chapters.push({
        title: chapTitle,
        html: parsed.html,
        text: parsed.text
      });
    }

    if (chapters.length === 0) throw new Error('या EPUB मध्ये वाचण्यायोग्य मजकूर सापडला नाही.');
    if (!cover) cover = generateCoverDataUrl(title, author, 'EPUB');

    return {
      title,
      author,
      format: 'epub',
      cover,
      size: file.size || buf.byteLength,
      chapters,
      totalPages: chapters.length,
      isScannedPdf: false
    };
  }

  // --- PDF.js Loader ---
  async function ensurePdfJs() {
    if (window.pdfjsLib) return window.pdfjsLib;
    const loadedUrl = await loadScriptOnce([
      './vendor/pdf.min.js',
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'
    ]);
    if (!window.pdfjsLib) {
      throw new Error('PDF इंजिन लोड होऊ शकले नाही. APK बिल्ड किंवा इंटरनेट कनेक्शन तपासा.');
    }
    if (loadedUrl && loadedUrl.startsWith('./vendor/')) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';
    } else {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
    }
    return window.pdfjsLib;
  }

  // --- PDF Parser (Extracts Cover + Reflow Text + Keeps Binary for Sharp Canvas Mode) ---
  async function parsePdf(file, onStatus) {
    if (onStatus) onStatus('PDF इंजिन सुरू करत आहे...');
    const pdfjsLib = await ensurePdfJs();
    const buf = await file.arrayBuffer();
    const copyForStorage = buf.slice(0);

    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
    const pdf = await loadingTask.promise;
    const numPages = pdf.numPages;

    let title = file.name.replace(/\.pdf$/i, '');
    let author = 'PDF दस्तऐवज';
    try {
      const meta = await pdf.getMetadata();
      if (meta && meta.info) {
        if (meta.info.Title && meta.info.Title.trim()) title = meta.info.Title.trim();
        if (meta.info.Author && meta.info.Author.trim()) author = meta.info.Author.trim();
      }
    } catch (_) {}

    // Render Page 1 Cover Thumbnail
    let cover = '';
    try {
      const p1 = await pdf.getPage(1);
      const vp = p1.getViewport({ scale: 0.7 });
      const cvs = document.createElement('canvas');
      cvs.width = Math.min(360, Math.max(160, Math.round(vp.width)));
      cvs.height = Math.round((cvs.width / vp.width) * vp.height);
      const scale = cvs.width / vp.width;
      await p1.render({ canvasContext: cvs.getContext('2d'), viewport: p1.getViewport({ scale: 0.7 * scale }) }).promise;
      cover = cvs.toDataURL('image/jpeg', 0.82);
    } catch (_) {
      cover = generateCoverDataUrl(title, author, 'PDF');
    }

    // Extract text per page (1 PDF page = 1 exact chapter so slider & page count match 100%!)
    const chapters = [];
    let totalExtractedChars = 0;

    for (let p = 1; p <= numPages; p++) {
      if (onStatus && (p === 1 || p % 5 === 0 || p === numPages)) {
        onStatus(`PDF मजकूर तयार करत आहे... (पान ${p}/${numPages})`);
      }
      const pBlocks = [];
      let pIdx = 0;
      let pagePlain = '';

      try {
        const page = await pdf.getPage(p);
        const tc = await page.getTextContent();

        // Group text items by visual Y-row (sorted top-to-bottom, left-to-right)
        const rawItems = (tc.items || [])
          .filter((it) => it && typeof it.str === 'string' && it.str.length > 0)
          .map((it) => ({
            str: it.str,
            x: it.transform ? it.transform[4] : 0,
            y: it.transform ? it.transform[5] : 0,
            h: Math.abs(it.transform ? it.transform[3] : 12) || 12,
            w: Number(it.width) || 0
          }));

        // Build visual rows (tolerance 4px vertically)
        const rows = [];
        for (const it of rawItems) {
          let row = null;
          for (let r = rows.length - 1; r >= Math.max(0, rows.length - 6); r--) {
            if (Math.abs(rows[r].y - it.y) <= Math.max(4, it.h * 0.42)) {
              row = rows[r];
              break;
            }
          }
          if (!row) {
            row = { y: it.y, h: it.h, items: [] };
            rows.push(row);
          }
          row.items.push(it);
        }

        // Sort rows top-to-bottom (higher Y first in PDF coordinates)
        rows.sort((a, b) => b.y - a.y);

        const lineObjs = [];
        for (const row of rows) {
          row.items.sort((a, b) => a.x - b.x);
          let txt = '';
          let prevEndX = null;
          let wideGaps = 0;
          for (const it of row.items) {
            const piece = it.str;
            if (prevEndX !== null) {
              const xGap = it.x - prevEndX;
              if (xGap > Math.max(22, it.h * 2.1)) {
                txt += '  |  ';
                wideGaps++;
              } else if (xGap > 1.5 && !txt.endsWith(' ') && !piece.startsWith(' ')) {
                txt += ' ';
              }
            }
            txt += piece;
            prevEndX = it.x + (it.w || piece.length * (it.h * 0.48));
          }
          const cleanLine = txt.replace(/[ \t]{2,}/g, (m) => m.includes('|') ? m : ' ').trim();
          if (!cleanLine) continue;
          // Skip lone page number footer if it's just digits matching page number at very bottom
          if (/^\d{1,4}$/.test(cleanLine) && row.y < 68) continue;
          lineObjs.push({ text: cleanLine, y: row.y, h: row.h, isTableRow: wideGaps > 0 });
        }

        // Calculate median vertical line spacing on this page
        const gaps = [];
        for (let i = 1; i < lineObjs.length; i++) {
          const g = lineObjs[i - 1].y - lineObjs[i].y;
          if (g > 4 && g < 60) gaps.push(g);
        }
        gaps.sort((a, b) => a - b);
        const medGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 16;

        // Merge wrapped lines into proper paragraphs using REAL vertical spacing (never cutting short ending lines!)
        const blocks = [];
        let curPara = '';
        let prevObj = null;

        function pushPara() {
          if (curPara.trim()) {
            blocks.push({ type: 'p', text: curPara.replace(/\s+/g, ' ').trim() });
            curPara = '';
          }
        }

        for (const obj of lineObjs) {
          if (obj.isTableRow) {
            pushPara();
            blocks.push({ type: 'table', text: obj.text });
            prevObj = obj;
            continue;
          }

          if (!curPara) {
            curPara = obj.text;
            prevObj = obj;
            continue;
          }

          const yGap = prevObj ? (prevObj.y - obj.y) : medGap;
          const isBullet = /^([*•\-–—]|\d+[.)])\s+/.test(obj.text);
          const isBigGap = yGap > medGap * 1.38;
          const prevWasHeading = prevObj && prevObj.text.length < 52 && !/[.!?।,:;]$/.test(prevObj.text) && yGap > medGap * 1.15;

          if (isBullet || isBigGap || prevWasHeading) {
            pushPara();
            curPara = obj.text;
          } else if (curPara.endsWith('-') && !curPara.endsWith(' -')) {
            curPara = curPara.slice(0, -1) + obj.text;
          } else {
            curPara += ' ' + obj.text;
          }
          prevObj = obj;
        }
        pushPara();

        for (const blk of blocks) {
          totalExtractedChars += blk.text.length;
          pagePlain += blk.text + ' ';
          if (blk.type === 'table') {
            pBlocks.push(`<p class="gr-p gr-table-row" data-p="${pIdx++}">${escHtml(blk.text)}</p>`);
          } else {
            pBlocks.push(`<p class="gr-p" data-p="${pIdx++}">${escHtml(blk.text)}</p>`);
          }
        }
      } catch (_) {}

      chapters.push({
        title: `पान ${p}`,
        startPage: p,
        html: pBlocks.join('\n') || `<p class="gr-p gr-muted-note">या पानावर स्कॅन केलेली प्रतिमा आहे. स्पष्ट पाहण्यासाठी वरून "मूळ पान (Canvas)" मोड निवडा.</p>`,
        text: pagePlain.trim()
      });
    }

    const avgChars = totalExtractedChars / Math.max(1, numPages);
    const isScannedPdf = avgChars < 28;

    return {
      title,
      author,
      format: 'pdf',
      cover,
      size: file.size || copyForStorage.byteLength,
      chapters,
      pdfData: copyForStorage,
      totalPages: numPages,
      isScannedPdf
    };
  }

  // --- TXT / MD / HTML Parser ---
  async function parseTextBook(file, onStatus) {
    if (onStatus) onStatus('मजकूर वाचत आहे...');
    const raw = await file.text();
    const isHtml = /\.html?$/i.test(file.name);
    let title = file.name.replace(/\.(txt|md|html?)$/i, '');
    const author = 'लोकल फाईल';

    let cleanText = raw;
    if (isHtml) {
      const dp = new DOMParser();
      const doc = dp.parseFromString(raw, 'text/html');
      if (doc.title && doc.title.trim()) title = doc.title.trim();
      doc.querySelectorAll('script, style').forEach((n) => n.remove());
      cleanText = doc.body ? doc.body.innerText : raw;
    }

    const rawLines = cleanText.replace(/\r\n/g, '\n').split(/\n\s*\n+/);
    const chapterHeadingRe = /^(?:chapter\s+\d+|part\s+\d+|प्रकरण\s*[०-९\d]+|अध्याय\s*[०-९\d]+|भाग\s*[०-९\d]+|#\s+.+)/i;

    const chapters = [];
    let curTitle = 'प्रकरण १';
    let curParas = [];

    function flushChapter() {
      if (curParas.length === 0) return;
      const html = curParas.map((p, idx) => `<p class="gr-p" data-p="${idx}">${escHtml(p)}</p>`).join('\n');
      chapters.push({
        title: curTitle,
        html,
        text: curParas.join(' ')
      });
      curParas = [];
    }

    for (const block of rawLines) {
      const t = block.replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (chapterHeadingRe.test(t) && t.length < 110) {
        flushChapter();
        curTitle = t.replace(/^#+\s*/, '');
        continue;
      }
      curParas.push(t);
      if (curParas.length >= 45) {
        flushChapter();
        curTitle = `भाग ${chapters.length + 1}`;
      }
    }
    flushChapter();

    if (chapters.length === 0) {
      chapters.push({ title: 'पान १', html: '<p class="gr-p" data-p="0">फाईल रिकामी आहे.</p>', text: '' });
    }

    return {
      title,
      author,
      format: 'txt',
      cover: generateCoverDataUrl(title, author, 'TXT'),
      size: file.size || raw.length,
      chapters,
      totalPages: chapters.length,
      isScannedPdf: false
    };
  }

  window.BookParser = {
    escHtml,
    generateCoverDataUrl,
    ensurePdfJs,
    async parseFile(file, onStatus) {
      const name = String(file.name || '').toLowerCase();
      if (name.endsWith('.epub')) return parseEpub(file, onStatus);
      if (name.endsWith('.pdf')) return parsePdf(file, onStatus);
      if (/\.(txt|md|html?|rtf)$/i.test(name)) return parseTextBook(file, onStatus);
      throw new Error('कृपया EPUB, PDF किंवा TXT पुस्तक निवडा.');
    }
  };
})();
