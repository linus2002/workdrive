// Tiny, dependency-free generators so downloads of sample files produce real, openable files.

const enc = new TextEncoder();

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/*
 * Raw deflate (RFC 1951), synchronous and small: LZ77 over a 32 KB window with hash chains, coded with the fixed
 * Huffman tables (one block). Office's XML parts shrink to a fraction of their size (not quite as small as zlib's
 * dynamic tables would make them, but every caller of makeZip stays synchronous). Returns null when the result
 * wouldn't be smaller than the input (the entry is then stored as it is).
 */
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const reverseBits = (v, n) => { let r = 0; for (let i = 0; i < n; i++) { r = (r << 1) | (v & 1); v >>>= 1; } return r; };
let FIXED = null;
function fixedTables() {
  if (FIXED) return FIXED;
  // Literal/length codes 0-287 as the bits to write (Huffman codes go out most significant bit first).
  const litCode = new Uint16Array(288); const litBits = new Uint8Array(288);
  for (let v = 0; v < 288; v++) {
    const [code, n] = v < 144 ? [0x30 + v, 8] : v < 256 ? [0x190 + v - 144, 9] : v < 280 ? [v - 256, 7] : [0xc0 + v - 280, 8];
    litCode[v] = reverseBits(code, n); litBits[v] = n;
  }
  const lenSym = new Uint16Array(259);
  for (let c = 0; c < 29; c++) for (let l = LEN_BASE[c]; l < (c === 28 ? 259 : LEN_BASE[c + 1]); l++) lenSym[l] = c;
  lenSym[258] = 28;
  // Distance -> code, as zlib does: distances up to 256 directly, larger ones by 128s.
  const distSym = new Uint8Array(512);
  for (let c = 0; c < 30; c++) {
    for (let d = DIST_BASE[c]; d < DIST_BASE[c] + (1 << DIST_EXTRA[c]); d++) {
      if (d - 1 < 256) distSym[d - 1] = c; else distSym[256 + ((d - 1) >> 7)] = c;
    }
  }
  const distCode = new Uint8Array(30);
  for (let c = 0; c < 30; c++) distCode[c] = reverseBits(c, 5);
  FIXED = { litCode, litBits, lenSym, distSym, distCode };
  return FIXED;
}

export function deflateRaw(data) {
  const n = data.length;
  if (n < 16) return null;
  const { litCode, litBits, lenSym, distSym, distCode } = fixedTables();
  const out = new Uint8Array(n);
  let pos = 0; let buf = 0; let cnt = 0;
  const put = (v, bits) => {
    buf |= v << cnt; cnt += bits;
    while (cnt >= 8) { out[pos++] = buf & 0xff; buf >>>= 8; cnt -= 8; }
  };
  const WSIZE = 32768; const WMASK = WSIZE - 1; const HBITS = 15; const HMASK = (1 << HBITS) - 1;
  const MAX_CHAIN = 32; const NICE = 64; // how far to look for a longer match, and when one is long enough
  const head = new Int32Array(1 << HBITS).fill(-1);
  const prev = new Int32Array(WSIZE);
  const hashAt = (i) => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & HMASK;
  const insert = (i) => { const h = hashAt(i); prev[i & WMASK] = head[h]; head[h] = i; };
  put(1, 1); put(1, 2); // the last block, fixed Huffman codes
  let i = 0;
  while (i < n) {
    if (pos > n - 8) return null; // no smaller than the input: store it instead
    let best = 0; let bestDist = 0;
    if (i + 2 < n) {
      const max = Math.min(258, n - i);
      let cand = head[hashAt(i)]; let chain = MAX_CHAIN;
      while (cand >= 0 && i - cand <= WSIZE && chain-- > 0) {
        if (data[cand + best] === data[i + best]) {
          let l = 0;
          while (l < max && data[cand + l] === data[i + l]) l++;
          if (l > best) { best = l; bestDist = i - cand; if (l >= max || l >= NICE) break; }
        }
        const p = prev[cand & WMASK];
        if (p >= cand) break; // a stale link (the window has moved on)
        cand = p;
      }
      insert(i);
    }
    if (best >= 3) {
      const ls = lenSym[best];
      put(litCode[257 + ls], litBits[257 + ls]);
      if (LEN_EXTRA[ls]) put(best - LEN_BASE[ls], LEN_EXTRA[ls]);
      const ds = distSym[bestDist - 1 < 256 ? bestDist - 1 : 256 + ((bestDist - 1) >> 7)];
      put(distCode[ds], 5);
      if (DIST_EXTRA[ds]) put(bestDist - DIST_BASE[ds], DIST_EXTRA[ds]);
      for (let k = i + 1; k < i + best && k + 2 < n; k++) insert(k);
      i += best;
    } else {
      put(litCode[data[i]], litBits[data[i]]);
      i++;
    }
  }
  put(litCode[256], litBits[256]); // end of block
  if (cnt > 0) put(0, 8 - cnt);
  return pos < n ? out.subarray(0, pos) : null;
}

/** Already-compressed kinds of file: stored as they are (deflating them again costs time and saves nothing). */
const PACKED = /\.(png|jpe?g|gif|webp|avif|heic|mp4|m4v|mov|webm|mkv|avi|mp3|m4a|aac|ogg|oga|opus|flac|zip|gz|tgz|bz2|xz|7z|rar|docx|xlsx|pptx|odt|ods|odp|jar|apk|woff2?|pdf)$/i;
/** Larger entries are deflated only when they are text-like (deflating big binaries in a browser tab is slow). */
const TEXTY = /\.(xml|rels|vml|json|txt|csv|tsv|html?|eml|svg|md|css|js|log|rtf|ics|vcf)$/i;
const DEFLATE_ANY_UP_TO = 4 * 1024 * 1024;
const DEFLATE_TEXT_UP_TO = 256 * 1024 * 1024;
/** Most entries one archive may hold without ZIP64 (0xffff itself marks a ZIP64 archive). */
export const ZIP_MAX_ENTRIES = 0xfffe;

/**
 * Build a ZIP. entries: [{ path, data: Uint8Array|string }]. Parts are deflated (Office's XML, text, JSON) unless
 * they are already compressed or deflating wouldn't make them smaller; those are stored. Archives that would need
 * ZIP64 (more than ZIP_MAX_ENTRIES entries, or past 4 GB) are refused with an Error whose code is 'zip_limit'.
 */
export function makeZip(entries) {
  if (entries.length > ZIP_MAX_ENTRIES) throw Object.assign(new Error(`Too many files for one .zip (at most ${ZIP_MAX_ENTRIES.toLocaleString('en-US')})`), { code: 'zip_limit' });
  const files = entries.map((e) => ({ name: enc.encode(e.path), data: typeof e.data === 'string' ? enc.encode(e.data) : e.data }));
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [idx, f] of files.entries()) {
    const crc = crc32(f.data);
    const path = entries[idx].path;
    const size = f.data.length;
    const packed = !PACKED.test(path) && (size <= DEFLATE_ANY_UP_TO || (TEXTY.test(path) && size <= DEFLATE_TEXT_UP_TO)) ? deflateRaw(f.data) : null;
    const body = packed || f.data;
    const method = packed ? 8 : 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, method, true); local.setUint32(14, crc, true); local.setUint32(18, body.length, true);
    local.setUint32(22, size, true); local.setUint16(26, f.name.length, true);
    chunks.push(new Uint8Array(local.buffer), f.name, body);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, method, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, body.length, true); cd.setUint32(24, size, true);
    cd.setUint16(28, f.name.length, true); cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), f.name);
    offset += 30 + f.name.length + body.length;
    if (offset > 0xffffffff) throw Object.assign(new Error('This .zip would be larger than 4 GB'), { code: 'zip_limit' });
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  if (offset + cdSize > 0xffffffff) throw Object.assign(new Error('This .zip would be larger than 4 GB'), { code: 'zip_limit' });
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

const pdfEsc = (s) => s.replace(/[^\x20-\x7E]/g, (c) => (c === '•' ? '-' : c === '—' ? '-' : c === '→' ? '->' : '')).replace(/([\\()])/g, '\\$1');

/** Single/multi page PDF with plain text. */
export function makePdf(title, text) {
  const wrap = (line, n = 92) => {
    const out = [];
    let cur = '';
    for (const w of line.split(' ')) {
      if ((cur + ' ' + w).trim().length > n) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
    }
    out.push(cur);
    return out;
  };
  const lines = [title, '', ...String(text || '').split('\n').flatMap((l) => wrap(l))];
  const pages = [];
  for (let i = 0; i < lines.length; i += 48) pages.push(lines.slice(i, i + 48));
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  const kids = [];
  pages.forEach((pl, idx) => {
    const pageId = 4 + idx * 2, contentId = pageId + 1;
    kids.push(`${pageId} 0 R`);
    const body = pl.map((l, j) => `BT /F1 ${idx === 0 && j === 0 ? 16 : 11} Tf 56 ${780 - j * 15} Td (${pdfEsc(l)}) Tj ET`).join('\n');
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objs[contentId] = `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function makeDocx(text) {
  const paras = String(text || '').split('\n').map((l) => `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(l)}</w:t></w:r></w:p>`).join('');
  return makeZip([
    { path: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { path: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}<w:sectPr/></w:body></w:document>` },
  ]);
}

const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

/** rows of values → .xlsx. `text: true` keeps every cell as text (IDs like "00123" keep their zeros). */
export function makeXlsx(rows, { text = false } = {}) {
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${colName(ci)}${ri + 1}`;
    return !text && v !== '' && !isNaN(Number(v)) ? `<c r="${ref}"><v>${Number(v)}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(v ?? '')}</t></is></c>`;
  }).join('')}</row>`).join('');
  return makeZip([
    { path: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>' },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { path: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { path: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet}</sheetData></worksheet>` },
  ]);
}

/** Rasterize an SVG data URL into a PNG/JPEG blob. */
export function svgToRaster(svgUrl, type = 'image/png', w = 1280, h = 800) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('raster failed'))), type, 0.92);
    };
    img.onerror = reject;
    img.src = svgUrl;
  });
}

/** Rasterize an SVG data URL at `scale` × its own size, keeping its proportions. */
export function svgToRasterNatural(svgUrl, type = 'image/png', scale = 2) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = Math.round((img.naturalWidth || 800) * scale); const h = Math.round((img.naturalHeight || 600) * scale);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('raster failed'))), type, 0.92);
    };
    img.onerror = reject;
    img.src = svgUrl;
  });
}

export function dataUrlToBlob(dataUrl) {
  const [head, body] = dataUrl.split(',');
  const mime = head.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
  if (head.includes(';base64')) {
    const bin = atob(body);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
