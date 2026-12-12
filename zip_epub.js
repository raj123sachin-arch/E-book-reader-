/* ============================================================================
   ग्रंथालय (Granthalay) — Complete EPUB, PDF & TXT Book Parser (zip_epub.js v1.3)
   - EPUB: Bundled offline JSZip + native fallback + preserves real HTML tables & images.
   - PDF: Bundled offline PDF.js — extracts:
       1) Clean paragraphs (using 25th-percentile line gap + font-size + line-width)
       2) Text-based tables -> real bordered HTML <table>
       3) Embedded raster images / screenshot tables -> crisp cropped inline <img>
          placed at exact original Y-position between paragraphs!
   - TXT/MD/HTML: Smart Marathi & English chapter detection + crisp cover gen.
   ============================================================================ */
(function () {
  const PDF_PARSER_VERSION = 3;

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

  // --- Built-in Native ZIP Reader Fallback ---
  async function readZipNativeFallback(arrayBuffer) {
    const dv = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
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
          throw new Error('या ब्राउझरमध्ये EPUB डीकंप्रेशन सपोर्ट उपलब्ध नाही. कृपया APK मध्ये उघडा.');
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

  // --- Render Clean Bordered HTML Table from 2D Row Array ---
  function buildHtmlTable(rowsArray, firstRowHeader) {
    if (!rowsArray || !rowsArray.length) return '';
    const maxCols = Math.max(...rowsArray.map((r) => r.length));
    const renderRow = (cells, isHead) => {
      const tag = isHead ? 'th' : 'td';
      const padded = cells.slice();
      while (padded.length < maxCols) padded.push('');
      return '<tr>' + padded.map((c) => `<${tag}>${escHtml(c)}</${tag}>`).join('') + '</tr>';
    };
    let html = '<div class="gr-table-wrap"><table class="gr-table">';
    if (firstRowHeader && rowsArray.length > 1) {
      html += '<thead>' + renderRow(rowsArray[0], true) + '</thead><tbody>';
      for (let i = 1; i < rowsArray.length; i++) html += renderRow(rowsArray[i], false);
      html += '</tbody>';
    } else {
      html += '<tbody>';
      for (let i = 0; i < rowsArray.length; i++) html += renderRow(rowsArray[i], false);
      html += '</tbody>';
    }
    html += '</table></div>';
    return html;
  }

  // --- Clean XHTML / HTML Chapter into Safe Structured Paragraphs & Tables ---
  async function sanitizeChapterHtml(rawXhtml, chapterPath, zip) {
    const parser = new DOMParser();
    let doc = parser.parseFromString(rawXhtml, 'application/xhtml+xml');
    if (doc.querySelector('parsererror') || !doc.body) {
      doc = parser.parseFromString(rawXhtml, 'text/html');
    }
    const body = doc.body || doc.documentElement;
    if (!body) return { html: '', text: '', detectedTitle: '' };

    body.querySelectorAll('script, style, link, meta, iframe, object, embed, form, nav').forEach((n) => n.remove());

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
        if (tag === 'table') {
          const trs = Array.from(node.querySelectorAll('tr'));
          const tableRows = [];
          let hasTh = false;
          for (const tr of trs) {
            const cells = Array.from(tr.children).filter((c) => c.tagName && /^(td|th)$/i.test(c.tagName));
            if (cells.some((c) => c.tagName.toLowerCase() === 'th')) hasTh = true;
            const rowVals = cells.map((c) => c.textContent.replace(/\s+/g, ' ').trim());
            if (rowVals.some(Boolean)) tableRows.push(rowVals);
          }
          if (tableRows.length) {
            blocks.push(buildHtmlTable(tableRows, hasTh));
          }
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
        if (['div', 'section', 'article', 'main', 'header', 'aside', 'ul', 'ol', 'figure', 'svg'].includes(tag)) {
          const hasBlockChild = Array.from(node.children).some((c) =>
            ['p', 'div', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'img', 'figure', 'table'].includes(c.tagName.toLowerCase())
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

    const containerXml = await zip.text('META-INF/container.xml');
    if (!containerXml) throw new Error('ही वैध EPUB फाईल दिसत नाही (container.xml गहाळ).');
    const dp = new DOMParser();
    const cDoc = dp.parseFromString(containerXml, 'application/xml');
    const rootfile = cDoc.querySelector('rootfile');
    const opfPath = rootfile ? rootfile.getAttribute('full-path') : '';
    if (!opfPath) throw new Error('EPUB OPF मार्ग सापडला नाही.');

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

    let cover = '';
    if (coverHref) {
      try {
        const cBytes = await zip.bytes(coverHref);
        if (cBytes && cBytes.length > 0 && cBytes.length < 3 * 1024 * 1024) {
          cover = `data:${guessMime(coverHref)};base64,${uint8ToBase64(cBytes)}`;
        }
      } catch (_) {}
    }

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

  // --- 2D Affine Matrix Multiply for PDF CTM Tracking ---
  function matMul(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }

  function applyMat(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  // --- Extract Embedded Images / Screenshot Tables from a PDF Page ---
  async function extractPdfPageImages(page, pdfjsLib) {
    try {
      const OPS = pdfjsLib.OPS || {};
      const opList = await page.getOperatorList();
      if (!opList || !opList.fnArray || !opList.fnArray.length) return [];

      const baseVp = page.getViewport({ scale: 1.0 });
      const pageW = baseVp.width;
      const pageH = baseVp.height;

      const imgOps = new Set([
        OPS.paintImageXObject,
        OPS.paintJpegXObject,
        OPS.paintInlineImageXObject,
        OPS.paintImageXObjectRepeat,
        OPS.paintImageMaskXObject
      ].filter((x) => typeof x === 'number'));

      let ctm = [1, 0, 0, 1, 0, 0];
      const stack = [];
      const rawBoxes = [];

      for (let i = 0; i < opList.fnArray.length; i++) {
        const fn = opList.fnArray[i];
        const args = opList.argsArray[i];
        if (fn === OPS.save) {
          stack.push(ctm.slice());
        } else if (fn === OPS.restore) {
          if (stack.length) ctm = stack.pop();
        } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
          ctm = matMul(ctm, args);
        } else if (fn === OPS.paintFormXObjectBegin) {
          stack.push(ctm.slice());
          if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
            ctm = matMul(ctm, args[0]);
          }
        } else if (fn === OPS.paintFormXObjectEnd) {
          if (stack.length) ctm = stack.pop();
        } else if (imgOps.has(fn)) {
          const pts = [
            applyMat(ctm, 0, 0),
            applyMat(ctm, 1, 0),
            applyMat(ctm, 1, 1),
            applyMat(ctm, 0, 1)
          ];
          const xs = pts.map((p) => p[0]);
          const ys = pts.map((p) => p[1]);
          const minX = Math.min(...xs), maxX = Math.max(...xs);
          const minY = Math.min(...ys), maxY = Math.max(...ys);
          const w = maxX - minX;
          const h = maxY - minY;
          // Keep real tables/diagrams/photos; ignore 1px lines/tiny bullets and full-page scans
          if (w >= 42 && h >= 18 && !(w > pageW * 0.94 && h > pageH * 0.94)) {
            rawBoxes.push({ minX, minY, maxX, maxY, w, h });
          }
        }
      }

      if (!rawBoxes.length) return [];

      // Merge overlapping / tiled image chunks into single clean bounding boxes
      const merged = [];
      for (const b of rawBoxes) {
        let joined = false;
        for (const m of merged) {
          const ox = Math.max(0, Math.min(m.maxX, b.maxX) - Math.max(m.minX, b.minX));
          const oy = Math.max(0, Math.min(m.maxY, b.maxY) - Math.max(m.minY, b.minY));
          if (ox > 0 && oy > 0) {
            m.minX = Math.min(m.minX, b.minX);
            m.minY = Math.min(m.minY, b.minY);
            m.maxX = Math.max(m.maxX, b.maxX);
            m.maxY = Math.max(m.maxY, b.maxY);
            joined = true;
            break;
          }
        }
        if (!joined) merged.push(Object.assign({}, b));
      }

      // Render page ONCE at crisp 1.65x scale to crop each embedded table/image cleanly
      const renderScale = 1.65;
      const vp = page.getViewport({ scale: renderScale });
      const cvs = document.createElement('canvas');
      cvs.width = Math.max(1, Math.round(vp.width));
      cvs.height = Math.max(1, Math.round(vp.height));
      const ctx = cvs.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cvs.width, cvs.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const out = [];
      for (const box of merged.slice(0, 6)) {
        const vr = vp.convertToViewportRectangle([box.minX, box.minY, box.maxX, box.maxY]);
        const sx = Math.max(0, Math.floor(Math.min(vr[0], vr[2])) - 5);
        const sy = Math.max(0, Math.floor(Math.min(vr[1], vr[3])) - 5);
        const ex = Math.min(cvs.width, Math.ceil(Math.max(vr[0], vr[2])) + 5);
        const ey = Math.min(cvs.height, Math.ceil(Math.max(vr[1], vr[3])) + 5);
        const sw = ex - sx;
        const sh = ey - sy;
        if (sw < 40 || sh < 20) continue;

        const crop = document.createElement('canvas');
        crop.width = sw;
        crop.height = sh;
        crop.getContext('2d').drawImage(cvs, sx, sy, sw, sh, 0, 0, sw, sh);
        const dataUrl = crop.toDataURL('image/jpeg', 0.88);
        out.push({ type: 'image', y: box.maxY, src: dataUrl });
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  // --- Shared PDF Binary Extraction Engine (used by initial import AND auto-upgrade!) ---
  async function extractPdfChaptersFromBuffer(arrayBuffer, onStatus) {
    const pdfjsLib = await ensurePdfJs();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;
    const numPages = pdf.numPages;

    let metaTitle = '';
    let metaAuthor = '';
    try {
      const meta = await pdf.getMetadata();
      if (meta && meta.info) {
        if (meta.info.Title && meta.info.Title.trim()) metaTitle = meta.info.Title.trim();
        if (meta.info.Author && meta.info.Author.trim()) metaAuthor = meta.info.Author.trim();
      }
    } catch (_) {}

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
    } catch (_) {}

    const chapters = [];
    let totalExtractedChars = 0;

    for (let p = 1; p <= numPages; p++) {
      if (onStatus && (p === 1 || p % 4 === 0 || p === numPages)) {
        onStatus(`PDF पान, टेबल व फोटो तयार करत आहे... (${p}/${numPages})`);
      }

      const flowItems = []; // { y, html }
      let pagePlain = '';
      let pIdx = 0;

      try {
        const page = await pdf.getPage(p);
        const [tc, imgItems] = await Promise.all([
          page.getTextContent(),
          extractPdfPageImages(page, pdfjsLib)
        ]);

        // 1. Add extracted embedded table/diagram images into Y-sorted flow
        for (const im of imgItems) {
          flowItems.push({
            y: im.y,
            html: `<figure class="gr-fig gr-pdf-img-fig"><img class="gr-book-img" src="${im.src}" alt="टेबल / प्रतिमा" /></figure>`
          });
        }

        // 2. Group text items by visual Y-row
        const rawItems = (tc.items || [])
          .filter((it) => it && typeof it.str === 'string' && it.str.length > 0)
          .map((it) => ({
            str: it.str,
            x: it.transform ? it.transform[4] : 0,
            y: it.transform ? it.transform[5] : 0,
            h: Math.abs(it.transform ? it.transform[3] : 12) || 12,
            w: Number(it.width) || 0
          }));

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

        rows.sort((a, b) => b.y - a.y);

        const lineObjs = [];
        let pageMaxEndX = 0;

        for (const row of rows) {
          row.items.sort((a, b) => a.x - b.x);
          const cells = [];
          let curCell = '';
          let prevEndX = null;
          let maxEndX = 0;

          for (const it of row.items) {
            const piece = it.str;
            if (prevEndX !== null) {
              const xGap = it.x - prevEndX;
              if (xGap > Math.max(20, it.h * 1.9)) {
                if (curCell.trim()) cells.push(curCell.trim());
                curCell = piece;
              } else {
                curCell += (xGap > 1.5 && !curCell.endsWith(' ') && !piece.startsWith(' ') ? ' ' : '') + piece;
              }
            } else {
              curCell = piece;
            }
            const endX = it.x + (it.w || piece.length * (it.h * 0.48));
            prevEndX = endX;
            if (endX > maxEndX) maxEndX = endX;
          }
          if (curCell.trim()) cells.push(curCell.trim());
          if (cells.length === 0) continue;

          const joined = cells.join(' ').replace(/\s+/g, ' ').trim();
          if (!joined) continue;
          // Skip lone footer page number at very bottom
          if (/^\d{1,4}$/.test(joined) && row.y < 68) continue;

          if (maxEndX > pageMaxEndX) pageMaxEndX = maxEndX;
          lineObjs.push({
            text: joined,
            cells,
            isTableRow: cells.length >= 2,
            y: row.y,
            h: row.h,
            maxEndX
          });
        }

        // Compute true single-line wrap spacing using 25th percentile + font height
        const gaps = [];
        for (let i = 1; i < lineObjs.length; i++) {
          const g = lineObjs[i - 1].y - lineObjs[i].y;
          if (g > 4 && g < 48) gaps.push(g);
        }
        gaps.sort((a, b) => a - b);
        const baseGap = gaps.length ? gaps[Math.floor(gaps.length * 0.25)] : 15;

        // Build clean paragraphs AND real HTML <table> blocks with exact Y-coordinates!
        let curPara = '';
        let curParaY = 0;
        let prevObj = null;
        let tableBuf = [];
        let tableY = 0;

        function flushPara() {
          if (curPara.trim()) {
            const clean = curPara.replace(/\s+/g, ' ').trim();
            totalExtractedChars += clean.length;
            pagePlain += clean + ' ';
            flowItems.push({ y: curParaY, html: `<p class="gr-p" data-p="${pIdx++}">${escHtml(clean)}</p>` });
            curPara = '';
          }
        }

        function flushTable() {
          if (!tableBuf.length) return;
          if (tableBuf.length >= 2) {
            const plainTbl = tableBuf.map((r) => r.join(' | ')).join(' ');
            totalExtractedChars += plainTbl.length;
            pagePlain += plainTbl + ' ';
            flowItems.push({ y: tableY, html: buildHtmlTable(tableBuf, true) });
          } else {
            const single = tableBuf[0].join('  —  ');
            totalExtractedChars += single.length;
            pagePlain += single + ' ';
            flowItems.push({ y: tableY, html: `<p class="gr-p gr-table-row" data-p="${pIdx++}">${escHtml(single)}</p>` });
          }
          tableBuf = [];
        }

        for (const obj of lineObjs) {
          if (obj.isTableRow) {
            flushPara();
            if (!tableBuf.length) tableY = obj.y;
            tableBuf.push(obj.cells);
            prevObj = obj;
            continue;
          }

          flushTable();

          if (!curPara) {
            curPara = obj.text;
            curParaY = obj.y;
            prevObj = obj;
            continue;
          }

          const yGap = prevObj ? (prevObj.y - obj.y) : baseGap;
          const fontH = prevObj ? prevObj.h : 12;
          const isBigGap = yGap > Math.max(baseGap * 1.30, fontH * 1.52);
          const isBullet = /^([*•\-–—]|\d+[.)])\s+/.test(obj.text);
          const isDivider = /^[-–—oO0*•_=.\s]{5,}$/.test(obj.text) || (prevObj && /^[-–—oO0*•_=.\s]{5,}$/.test(prevObj.text));
          const isShortEndedSentence = prevObj && /[.!?।:]$/.test(prevObj.text) && pageMaxEndX > 180 && prevObj.maxEndX < (pageMaxEndX - fontH * 4.5);
          const prevWasHeading = prevObj && prevObj.text.length < 56 && !/[.!?।,:;]$/.test(prevObj.text) && (yGap > baseGap * 1.12 || prevObj.text === prevObj.text.toUpperCase());
          const hasImageBetween = prevObj && imgItems.some((im) => im.y < prevObj.y && im.y > obj.y);

          if (isBigGap || isBullet || isDivider || isShortEndedSentence || prevWasHeading || hasImageBetween) {
            flushPara();
            curPara = obj.text;
            curParaY = obj.y;
          } else if (curPara.endsWith('-') && !curPara.endsWith(' -')) {
            curPara = curPara.slice(0, -1) + obj.text;
          } else {
            curPara += ' ' + obj.text;
          }
          prevObj = obj;
        }
        flushPara();
        flushTable();

        // Sort combined paragraphs, HTML tables & cropped image tables strictly top-to-bottom!
        flowItems.sort((a, b) => b.y - a.y);
      } catch (_) {}

      chapters.push({
        title: `पान ${p}`,
        startPage: p,
        html: flowItems.map((x) => x.html).join('\n') || `<p class="gr-p gr-muted-note">या पानावर स्कॅन केलेली प्रतिमा आहे. स्पष्ट पाहण्यासाठी वरून "मूळ पान (Canvas)" मोड निवडा.</p>`,
        text: pagePlain.trim()
      });
    }

    const avgChars = totalExtractedChars / Math.max(1, numPages);
    const isScannedPdf = avgChars < 28;

    return {
      metaTitle,
      metaAuthor,
      cover,
      chapters,
      totalPages: numPages,
      isScannedPdf,
      parserVersion: PDF_PARSER_VERSION
    };
  }

  async function parsePdf(file, onStatus) {
    if (onStatus) onStatus('PDF इंजिन सुरू करत आहे...');
    const buf = await file.arrayBuffer();
    const copyForStorage = buf.slice(0);
    const extracted = await extractPdfChaptersFromBuffer(buf, onStatus);
    const title = extracted.metaTitle || file.name.replace(/\.pdf$/i, '');
    const author = extracted.metaAuthor || 'PDF दस्तऐवज';
    const cover = extracted.cover || generateCoverDataUrl(title, author, 'PDF');

    return {
      title,
      author,
      format: 'pdf',
      cover,
      size: file.size || copyForStorage.byteLength,
      chapters: extracted.chapters,
      pdfData: copyForStorage,
      totalPages: extracted.totalPages,
      isScannedPdf: extracted.isScannedPdf,
      parserVersion: extracted.parserVersion
    };
  }

  async function reparsePdfBuffer(arrayBuffer, onStatus) {
    return extractPdfChaptersFromBuffer(arrayBuffer.slice(0), onStatus);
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
    PDF_PARSER_VERSION,
    escHtml,
    generateCoverDataUrl,
    ensurePdfJs,
    reparsePdfBuffer,
    async parseFile(file, onStatus) {
      const name = String(file.name || '').toLowerCase();
      if (name.endsWith('.epub')) return parseEpub(file, onStatus);
      if (name.endsWith('.pdf')) return parsePdf(file, onStatus);
      if (/\.(txt|md|html?|rtf)$/i.test(name)) return parseTextBook(file, onStatus);
      throw new Error('कृपया EPUB, PDF किंवा TXT पुस्तक निवडा.');
    }
  };
})();
