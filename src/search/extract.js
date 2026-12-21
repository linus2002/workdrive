// Pull searchable text out of a file: plain text, PDF text layers, Office Open XML (docx/xlsx/pptx),
// ZIP listings, and OCR for images and scanned PDFs.
import { blobRegistry, loadBlob } from '../store/DriveStore';
import { isServerMode } from '../data/storage/mode';
import { getFileType } from '../utils/fileTypes';
import { dataUrlToBlob } from '../utils/exporters';
import { sampleSheet, sampleSlides, sampleText } from '../utils/sampleContent';
import { readZip, readZipIndex } from '../utils/zip';
import { loadPdfjs } from '../utils/pdfThumb';
import { recognize } from './ocr';

export const MAX_TEXT = 60000; // characters kept per file

const decodeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const stripXml = (xml) => decodeXml(xml.replace(/<[^>]+>/g, ''));
const tidy = (t) => t.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);

/** Server mode: the search index reads files up to this size (bigger ones are found by name only). */
export const INDEX_FETCH_MAX = 5 * 1024 * 1024;

/** The file has real bytes somewhere (here, on the server, or as an embedded data URL). */
const hasBytes = (item) => blobRegistry.known(item.id) || !!item.dataUrl;

/**
 * The file's real bytes, if it has any (uploads, or small files stored as data URLs), or null.
 * forIndex: for the background search index. Server mode then downloads the bytes once without keeping them
 * (no copy stays in memory, the app doesn't re-render) and only for files up to INDEX_FETCH_MAX.
 */
async function realBlob(item, { forIndex = false } = {}) {
  const here = blobRegistry.peek(item.id);
  if (here?.blob) return here.blob;
  if (item.dataUrl) return dataUrlToBlob(item.dataUrl);
  if (!isServerMode() || !blobRegistry.known(item.id)) return null;
  if (forIndex) {
    if ((item.size || 0) > INDEX_FETCH_MAX) return null; // found by name only
    const b = await blobRegistry.fetchOnce(item.id);
    if (!b) throw new Error('The file couldn’t be downloaded'); // the indexer tries again later
    return b;
  }
  return (await loadBlob(item.id))?.blob || null;
}

/**
 * Made-up sample contents may only stand in for the demo's own sample files (browser mode, never uploaded).
 * Anything real whose contents can't be read is found by its name only.
 */
const sampleAllowed = (item) => !isServerMode() && !item.mime;

/** Text of a document edited in the app (stored as HTML). */
const htmlText = (html) => decodeXml(String(html).replace(/<\/(p|div|h[1-6]|li|tr|br)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '));

/** Readable values out of a stored workbook or deck (strings only; formatting and ids are skipped). */
const SKIP_KEYS = new Set(['id', 'style', 'styles', 'fmt', 'format', 'color', 'fill', 'font', 'align', 'type', 'src', 'url', 'dataUrl', 'media', 'theme', 'layout', 'formula', 'f']);
function valuesText(v, out = [], depth = 0) {
  if (out.length > 20000 || depth > 12 || v == null) return out;
  if (typeof v === 'string') { if (v && !/^(wdmedia:|data:|#[0-9a-f]{3,8}$)/i.test(v)) out.push(v); return out; }
  if (typeof v === 'number') { out.push(String(v)); return out; }
  if (Array.isArray(v)) { for (const x of v) valuesText(x, out, depth + 1); return out; }
  if (typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!SKIP_KEYS.has(k)) valuesText(x, out, depth + 1);
  return out;
}

/** Text an item carries itself (edited in the app), or null. */
function inlineText(item, cat) {
  if (cat === 'spreadsheet') {
    if (item.sheet) return item.sheet.map((r) => (Array.isArray(r) ? r.join(' ') : '')).join('\n');
    if (item.book) return valuesText(item.book).join(' ');
    return item.content ?? null;
  }
  if (cat === 'presentation') {
    if (item.slides?.length) return item.slides.map((x) => `${x.title || ''}\n${x.body || ''}`).join('\n\n');
    if (item.deck) return valuesText(item.deck).join(' ');
    return item.content ?? null;
  }
  if (item.html) return htmlText(item.html);
  return item.content ?? null;
}

/** Nothing to read: the file is found by its name only. */
const nameOnly = (source, extra = {}) => ({ text: '', source, nameOnly: true, ...extra });
const isSvg = (blob) => blob?.type === 'image/svg+xml';

/* ---------------- Office Open XML ---------------- */
async function zipEntries(blob, test) {
  const entries = await readZip(blob, { maxEntries: 5000, only: test }); // only the parts we read get unpacked
  return entries.filter((e) => !e.dir && test(e.path)).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}
const xmlOf = (e) => new TextDecoder().decode(e.data);
/**
 * A slide's XML without the elements that only hold an id (a table's style GUID in <a:tableStyleId>): they aren't
 * words on the slide, so they stay out of its text and the search index. Table cells are kept apart.
 */
const slideXml = (e) => xmlOf(e).replace(/<a:tableStyleId>[^<]*<\/a:tableStyleId>/g, '').replace(/<\/a:tc>/g, ' </a:tc>');

async function docxText(blob) {
  const [doc] = await zipEntries(blob, (p) => p === 'word/document.xml');
  if (!doc) return '';
  return stripXml(xmlOf(doc).replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n'));
}
/* ---- Structured first-page content for grid thumbnails ---- */

/** Paragraphs of a .docx: [{ text, heading }] (headings: Title / Heading styles). */
export async function docxParagraphs(blob, max = 60) {
  const [doc] = await zipEntries(blob, (p) => p === 'word/document.xml');
  if (!doc) return [];
  const out = [];
  for (const p of xmlOf(doc).split('</w:p>')) {
    if (out.length >= max) break;
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] || '';
    const text = stripXml(p.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n')).trim();
    if (!text) continue; // empty paragraphs are just spacing
    // Headings: a Title/Heading style, or a short paragraph whose runs are all bold.
    const runs = p.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || [];
    const allBold = runs.length > 0 && runs.every((r) => !/<w:t[ >]/.test(r) || /<w:b(?: w:val="(?:1|true)")?\/>/.test(r));
    out.push({ text, heading: /^(Title|Heading|Subtitle)/i.test(style) || (allBold && text.length < 120) });
  }
  return out;
}

/** Top-left cells of the first worksheet of an .xlsx as rows of strings. */
export async function xlsxGrid(blob, maxRows = 30, maxCols = 10) {
  const parts = await zipEntries(blob, (p) => p === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(p));
  const shared = parts.find((e) => e.path === 'xl/sharedStrings.xml');
  const sheet = parts.find((e) => e.path.startsWith('xl/worksheets/'));
  if (!sheet) return [];
  const strings = shared ? xmlOf(shared).split('</si>').slice(0, -1).map((si) => stripXml(si.replace(/<rPh[\s\S]*?<\/rPh>/g, ''))) : [];
  const colNo = (ref) => [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const rows = [];
  const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  const xml = xmlOf(sheet);
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const ref = /\br="([A-Z]+)(\d+)"/.exec(m[1]);
    if (!ref) continue;
    const r = Number(ref[2]) - 1; const c = colNo(ref[1]);
    if (r >= maxRows) break;
    if (c >= maxCols) continue;
    const type = /\bt="(\w+)"/.exec(m[1])?.[1];
    const body = m[2] || '';
    const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
    const val = type === 's' ? strings[Number(v)] ?? '' : type === 'inlineStr' ? stripXml(body) : decodeXml(v ?? '');
    (rows[r] ||= [])[c] = val;
  }
  let width = 0;
  for (let i = 0; i < rows.length; i++) width = Math.max(width, rows[i]?.length || 0);
  return Array.from({ length: rows.length }, (_, i) => Array.from({ length: width }, (__, j) => rows[i]?.[j] ?? ''));
}

/** Title and body of the first slide of a .pptx. */
export async function pptxFirstSlide(blob) {
  const [slide] = await zipEntries(blob, (p) => /^ppt\/slides\/slide1\.xml$/.test(p));
  if (!slide) return null;
  const lines = slideXml(slide).split('</a:p>').map((p) => stripXml(p).trim()).filter(Boolean);
  return { title: lines[0] || '', body: lines.slice(1).join('\n') };
}

/** Title and text of every slide of a .pptx, in order. */
export async function pptxSlides(blob, max = 200) {
  const slides = await zipEntries(blob, (p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  return slides.slice(0, max).map((e) => {
    const lines = slideXml(e).split('</a:p>').map((p) => stripXml(p).trim()).filter(Boolean);
    return { title: lines[0] || '', body: lines.slice(1).join('\n') };
  });
}

async function xlsxText(blob) {
  const parts = await zipEntries(blob, (p) => p === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(p));
  return parts.map((e) => stripXml(xmlOf(e).replace(/<\/(si|row|c)>/g, (m) => (m === '</c>' ? ' ' : '\n')))).join('\n');
}
/** The words of a .pptx, slide after slide (a blank line between slides; no "Slide N" headings in any language). */
export async function pptxText(blob) {
  const slides = await zipEntries(blob, (p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  return slides.map((e) => stripXml(slideXml(e).replace(/<\/a:p>/g, '\n')).trim()).filter(Boolean).join('\n\n');
}

/* ---------------- PDF ---------------- */
async function pdfDoc(blob) {
  const lib = await loadPdfjs();
  return lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
}
async function pdfText(blob, maxPages = 60) {
  const doc = await pdfDoc(blob);
  try {
    const pages = Math.min(doc.numPages, maxPages);
    const out = [];
    for (let i = 1; i <= pages; i++) {
      const page = await doc.getPage(i); // eslint-disable-line no-await-in-loop
      const tc = await page.getTextContent(); // eslint-disable-line no-await-in-loop
      out.push(tc.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join(''));
    }
    return { text: out.join('\n\n'), pages };
  } finally { doc.destroy(); }
}
/** Scanned PDFs have no text layer: render each page and OCR it. */
async function pdfOcr(blob, maxPages = 10) {
  const doc = await pdfDoc(blob);
  try {
    const pages = Math.min(doc.numPages, maxPages);
    const out = []; let conf = 0;
    for (let i = 1; i <= pages; i++) {
      const page = await doc.getPage(i); // eslint-disable-line no-await-in-loop
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise; // eslint-disable-line no-await-in-loop
      const r = await recognize(canvas); // eslint-disable-line no-await-in-loop
      out.push(r.text); conf += r.confidence;
    }
    return { text: out.join('\n\n'), confidence: pages ? Math.round(conf / pages) : 0 };
  } finally { doc.destroy(); }
}

/* ---------------- Images ---------------- */
async function imageOcr(blob) {
  // Tesseract can't read SVG; rasterize it first (large enough for small print).
  return recognize(isSvg(blob) ? await rasterizeSvg(blob) : blob);
}

/** SVG → canvas at 2× its own size (keeps proportions, so text isn't stretched). */
async function rasterizeSvg(blob, scale = 2) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const w = Math.min(4000, (img.naturalWidth || 800) * scale); const h = Math.min(6000, (img.naturalHeight || 600) * scale);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Extract text for the search index.
 * Returns { text, source, confidence?, nameOnly? } — source: text | document | spreadsheet | slides | pdf | ocr | archive
 * or null when the type has no text to extract (video, legacy binary formats, decorative sample images).
 * nameOnly: the file's contents couldn't be read (too big to fetch for the index, or not available); it's found by name.
 * opts.ocr: read text out of images and scanned PDFs. opts.forIndex: see realBlob.
 */
export async function extractText(item, { ocr = true, forIndex = false } = {}) {
  const cat = getFileType(item.ext).category;
  const inline = inlineText(item, cat);
  // An item's own edited text is newer than any bytes it had (saving an edit removes them).
  const needBytes = !(inline != null && ['text', 'document', 'spreadsheet', 'presentation'].includes(cat));
  const blob = needBytes && hasBytes(item) ? await realBlob(item, { forIndex }) : null;
  const unreadable = needBytes && hasBytes(item) && !blob;
  const sample = sampleAllowed(item) && !hasBytes(item);

  // Only MAX_TEXT characters are kept: read just the start of a big file (UTF-8 is at most 4 bytes a character).
  if (cat === 'text') {
    if (inline != null) return { text: tidy(inline), source: 'text' };
    if (blob) return { text: tidy(await blob.slice(0, MAX_TEXT * 4).text()), source: 'text' };
    return unreadable ? nameOnly('text') : { text: '', source: 'text' };
  }

  if (cat === 'pdf') {
    if (!blob) {
      if (inline != null) return { text: tidy(inline), source: 'pdf' };
      return sample ? { text: tidy(sampleText(item)), source: 'pdf' } : nameOnly('pdf');
    }
    const { text } = await pdfText(blob);
    // A PDF with any text layer is indexed from it (short ones too); only one with none at all is treated as a scan.
    if (text.replace(/\s/g, '').length > 0 || !ocr) return { text: tidy(text), source: 'pdf' };
    const r = await pdfOcr(blob);
    return { text: tidy(r.text), source: 'ocr', confidence: r.confidence };
  }

  if (cat === 'document') {
    if (inline != null) return { text: tidy(inline), source: 'document' };
    if (item.ext === 'docx' && blob) return { text: tidy(await docxText(blob)), source: 'document' };
    if (blob) return null; // legacy .doc / .odt bytes
    return sample ? { text: tidy(sampleText(item)), source: 'document' } : nameOnly('document');
  }
  if (cat === 'spreadsheet') {
    if (inline != null) return { text: tidy(inline), source: 'spreadsheet' };
    if (item.ext === 'csv' && blob) return { text: tidy(await blob.slice(0, MAX_TEXT * 4).text()), source: 'spreadsheet' };
    if (item.ext === 'xlsx' && blob) return { text: tidy(await xlsxText(blob)), source: 'spreadsheet' };
    if (blob) return null;
    return sample ? { text: tidy(sampleSheet(item).map((r) => r.join(' ')).join('\n')), source: 'spreadsheet' } : nameOnly('spreadsheet');
  }
  if (cat === 'presentation') {
    if (inline != null) return { text: tidy(inline), source: 'slides' };
    if (item.ext === 'pptx' && blob) return { text: tidy(await pptxText(blob)), source: 'slides' };
    if (blob) return null;
    return sample ? { text: tidy(sampleSlides(item).map((x) => `${x.title}\n${x.body}`).join('\n\n')), source: 'slides' } : nameOnly('slides');
  }
  if (cat === 'archive' && item.ext === 'zip') {
    if (!blob) return unreadable ? nameOnly('archive') : null;
    const names = readZipIndex(await blob.arrayBuffer()).filter((e) => !e.dir).map((e) => e.path);
    return { text: tidy(names.join('\n')), source: 'archive' };
  }
  if (cat === 'image') {
    if (!blob) return unreadable ? nameOnly('ocr') : null; // generated sample artwork has no text worth reading
    if (!ocr) return { text: '', source: 'ocr', skipped: true };
    const r = await imageOcr(blob);
    return { text: tidy(r.text), source: 'ocr', confidence: r.confidence };
  }
  return null;
}

/** Does reading this item's text need its bytes (a download in server mode)? */
export function extractNeedsBytes(item, { ocr = true } = {}) {
  const cat = getFileType(item.ext).category;
  if (inlineText(item, cat) != null && ['text', 'document', 'spreadsheet', 'presentation'].includes(cat)) return false;
  if (cat === 'image' && !ocr) return false;
  if (cat === 'video' || cat === 'audio') return false;
  return hasBytes(item);
}
