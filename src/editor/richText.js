// Rich documents: a document's formatted body is kept as sanitized HTML in `item.html`, with a plain-text copy in
// `item.content` (search, compare, card previews and older code keep reading that). This module converts between
// that HTML, plain text and real Word (.docx) files, and decides which HTML is allowed in at all.
//
// The stored HTML is: <div class="wd-doc" data-size=… data-orient=… data-margins=…>…body…</div>
// where the wrapper carries the page setup (Layout tab) and the body holds paragraphs, lists, tables and images.

import { makeZip } from '../utils/exporters';
import { readZip } from '../utils/zip';
import { validSources, CITE_STYLES } from './refs';
import { DEFAULT_MERGE, validMerge, mfLabel } from './mail';
import { DEFAULT_DESIGN, validDesign, isDefaultDesign, designVars, designClass, cssVarText, watermarkSize, COLOR_SETS, FONT_SETS, SPACING, BORDERS } from './design';

/* ---------------- Page setup ---------------- */

export const PAGE_SIZES = {
  letter: { label: 'Letter', detail: '8.5" × 11"', w: 8.5, h: 11 },
  a4: { label: 'A4', detail: '21 cm × 29.7 cm', w: 8.27, h: 11.69 },
  legal: { label: 'Legal', detail: '8.5" × 14"', w: 8.5, h: 14 },
  executive: { label: 'Executive', detail: '7.25" × 10.5"', w: 7.25, h: 10.5 },
  tabloid: { label: 'Tabloid', detail: '11" × 17"', w: 11, h: 17 },
  a3: { label: 'A3', detail: '29.7 cm × 42 cm', w: 11.69, h: 16.54 },
  a5: { label: 'A5', detail: '14.8 cm × 21 cm', w: 5.83, h: 8.27 },
  b5: { label: 'B5 (JIS)', detail: '18.2 cm × 25.7 cm', w: 7.17, h: 10.12 },
};
/** Margins in inches: [top, right, bottom, left]. */
export const MARGINS = {
  normal: { label: 'Normal', detail: 'All sides 1"', m: [1, 1, 1, 1] },
  narrow: { label: 'Narrow', detail: 'All sides 0.5"', m: [0.5, 0.5, 0.5, 0.5] },
  moderate: { label: 'Moderate', detail: 'Top/bottom 1", sides 0.75"', m: [1, 0.75, 1, 0.75] },
  wide: { label: 'Wide', detail: 'Top/bottom 1", sides 2"', m: [1, 2, 1, 2] },
  office2003: { label: 'Office 2003 Default', detail: 'Top/bottom 1", sides 1.25"', m: [1, 1.25, 1, 1.25] },
};
export const LINE_NUMBERS = { none: 'None', continuous: 'Continuous', page: 'Restart Each Page' };
export const DEFAULT_SETUP = { size: 'letter', orient: 'portrait', margins: 'normal', header: '', headerAlign: 'center', footer: '', footerAlign: 'center', design: { ...DEFAULT_DESIGN },
  sizeCustom: { w: 8.5, h: 11 }, marginsCustom: [1, 1, 1, 1], columns: { n: 1, gap: 0.5, line: false }, lineNumbers: 'none', hyphenate: false, sources: [], citeStyle: 'apa', merge: { ...DEFAULT_MERGE },
  review: { track: false, lock: null, protect: { mode: 'none', hash: null }, lang: 'en-US', noProof: false } };
export const DEFAULT_FONT = 'Aptos';
export const DEFAULT_SIZE_PT = 12;

/** Page width and height in inches for a setup. */
export function pageInches(setup) {
  const s = setup.size === 'custom' && setup.sizeCustom ? setup.sizeCustom : PAGE_SIZES[setup.size] || PAGE_SIZES.letter;
  return setup.orient === 'landscape' ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

const ALIGNS = ['left', 'center', 'right'];
const hfText = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').slice(0, 300);
// Header and footer text may hold the fields {PAGE}, {NUMPAGES}, {DATE} and {TITLE}.
const validSetup = (o = {}) => ({
  size: PAGE_SIZES[o.size] || o.size === 'custom' ? o.size : DEFAULT_SETUP.size,
  orient: o.orient === 'landscape' ? 'landscape' : 'portrait',
  margins: MARGINS[o.margins] || o.margins === 'custom' ? o.margins : DEFAULT_SETUP.margins,
  sizeCustom: { w: num(o.sizeCustom?.w, 1, 22, 8.5), h: num(o.sizeCustom?.h, 1, 22, 11) },
  marginsCustom: [0, 1, 2, 3].map((i) => num(o.marginsCustom?.[i], 0, 5, 1)),
  columns: { n: Math.round(num(o.columns?.n, 1, 4, 1)), gap: num(o.columns?.gap, 0, 3, 0.5), line: !!o.columns?.line },
  lineNumbers: LINE_NUMBERS[o.lineNumbers] ? o.lineNumbers : 'none',
  hyphenate: !!o.hyphenate,
  sources: validSources(o.sources),
  citeStyle: CITE_STYLES[o.citeStyle] ? o.citeStyle : 'apa',
  merge: validMerge(o.merge),
  review: validReview(o.review),
  header: hfText(o.header),
  headerAlign: ALIGNS.includes(o.headerAlign) ? o.headerAlign : 'center',
  footer: hfText(o.footer),
  footerAlign: ALIGNS.includes(o.footerAlign) ? o.footerAlign : 'center',
  design: validDesign(typeof o.design === 'string' ? parseJson(o.design) : o.design),
});
/** A stored password digest (hashSecret) — only its own fields. */
const validHash = (h) => (h && typeof h === 'object' && typeof h.hash === 'string' && typeof h.salt === 'string'
  ? { alg: String(h.alg || '').slice(0, 30), iter: Math.min(1e7, Math.max(1, Number(h.iter) || 1)), salt: h.salt.slice(0, 100), hash: h.hash.slice(0, 200) } : null);
/** Review tab: Track Changes (and its lock), Restrict Editing, proofing language. */
function validReview(r) {
  const o = r && typeof r === 'object' ? r : {};
  const mode = ['readonly', 'comments', 'tracked'].includes(o.protect?.mode) ? o.protect.mode : 'none';
  return {
    track: !!o.track || mode === 'tracked',
    lock: o.lock ? { hash: validHash(o.lock.hash) } : null,
    protect: { mode, hash: mode === 'none' ? null : validHash(o.protect?.hash) },
    lang: /^[a-z]{2,3}(-[A-Z]{2})?$/.test(o.lang || '') ? o.lang : 'en-US',
    noProof: !!o.noProof,
  };
}
function parseJson(t) { try { return JSON.parse(t); } catch { return null; } }
function num(v, lo, hi, def) { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 1000) / 1000)) : def; }

/** Margins in inches [top, right, bottom, left] for a setup (a preset or Custom Margins). */
export function marginsOf(setup) {
  if (setup?.margins === 'custom' && setup.marginsCustom) return setup.marginsCustom;
  return (MARGINS[setup?.margins] || MARGINS.normal).m;
}
/** Body CSS for Layout → Columns. */
export function columnStyle(setup) {
  const c = setup?.columns;
  if (!c || c.n < 2) return {};
  return { columnCount: c.n, columnGap: `${c.gap}in`, columnRule: c.line ? '1px solid #000' : undefined };
}
/** Page-layout settings that live in the wrapper's data-layout (only when they differ from the defaults). */
function layoutOf(s) {
  const o = {};
  if (s.size === 'custom') o.sizeCustom = s.sizeCustom;
  if (s.margins === 'custom') o.marginsCustom = s.marginsCustom;
  if (s.columns.n > 1) o.columns = s.columns;
  if (s.lineNumbers !== 'none') o.lineNumbers = s.lineNumbers;
  if (s.hyphenate) o.hyphenate = true;
  return Object.keys(o).length ? o : null;
}
const unesc = (v) => (v == null ? v : v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));

/** Header / footer text with its fields filled in. */
export function hfFill(text, { page = 1, pages = 1, title = '', date = new Date() } = {}) {
  return String(text || '').replace(/\{PAGE\}/g, String(page)).replace(/\{NUMPAGES\}/g, String(pages))
    .replace(/\{DATE\}/g, date.toLocaleDateString()).replace(/\{TITLE\}/g, title);
}

const hasDom = () => typeof DOMParser !== 'undefined';
const parseHtml = (html) => new DOMParser().parseFromString(`<!doctype html><body>${html || ''}</body>`, 'text/html');

/** Split stored HTML into its page setup and body HTML. */
export function splitDoc(html) {
  if (!html) return { setup: { ...DEFAULT_SETUP }, body: '' };
  if (!hasDom()) {
    const m = /^<div class="wd-doc"([^>]*)>([\s\S]*)<\/div>$/.exec(html.trim());
    if (!m) return { setup: { ...DEFAULT_SETUP }, body: html };
    const attr = (k) => new RegExp(`data-${k}="([^"]*)"`).exec(m[1])?.[1];
    return { setup: validSetup({ ...parseJson(unesc(attr('layout')) || 'null'), ...parseJson(unesc(attr('refs')) || 'null'), merge: parseJson(unesc(attr('merge')) || 'null'), review: parseJson(unesc(attr('review')) || 'null'), size: attr('size'), orient: attr('orient'), margins: attr('margins'), header: unesc(attr('header')), headerAlign: attr('header-align'), footer: unesc(attr('footer')), footerAlign: attr('footer-align'), design: unesc(attr('design')) }), body: m[2] };
  }
  const doc = parseHtml(html);
  const root = doc.body.firstElementChild;
  if (root && root.classList.contains('wd-doc') && doc.body.children.length === 1) {
    const d = root.dataset;
    return { setup: validSetup({ ...parseJson(d.layout || 'null'), ...parseJson(d.refs || 'null'), merge: parseJson(d.merge || 'null'), review: parseJson(d.review || 'null'), size: d.size, orient: d.orient, margins: d.margins, header: d.header, headerAlign: d.headerAlign, footer: d.footer, footerAlign: d.footerAlign, design: d.design }), body: root.innerHTML };
  }
  return { setup: { ...DEFAULT_SETUP }, body: doc.body.innerHTML };
}

/** Wrap body HTML and its page setup back into the stored form. */
export function joinDoc(setup, body) {
  const s = validSetup(setup);
  const hf = `${s.header ? ` data-header="${esc(s.header)}" data-header-align="${s.headerAlign}"` : ''}${s.footer ? ` data-footer="${esc(s.footer)}" data-footer-align="${s.footerAlign}"` : ''}`;
  const design = isDefaultDesign(s.design) ? '' : ` data-design="${esc(JSON.stringify(s.design))}"`;
  const lay = layoutOf(s);
  const layout = lay ? ` data-layout="${esc(JSON.stringify(lay))}"` : '';
  const merge = s.merge.type !== 'normal' || s.merge.fields.length ? ` data-merge="${esc(JSON.stringify(s.merge))}"` : '';
  const rv = s.review;
  const review = rv.track || rv.lock || rv.protect.mode !== 'none' || rv.lang !== 'en-US' || rv.noProof ? ` data-review="${esc(JSON.stringify(rv))}"` : '';
  const refs = s.sources.length || s.citeStyle !== 'apa' ? ` data-refs="${esc(JSON.stringify({ sources: s.sources, citeStyle: s.citeStyle }))}"` : '';
  return `<div class="wd-doc" data-size="${s.size}" data-orient="${s.orient}" data-margins="${s.margins}"${hf}${design}${layout}${refs}${merge}${review}>${body || ''}</div>`;
}

/* ---------------- Sanitizing ---------------- */

// Tags kept as they are. Anything else is unwrapped (its text stays), except DROP tags whose contents go too.
const KEEP = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'span', 'a', 'img', 'div', 'code', 'mark', 'small', 'big']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'head', 'meta', 'link', 'title', 'svg', 'math', 'template', 'noscript', 'canvas', 'audio', 'video', 'form', 'input', 'button', 'select', 'textarea', 'xml']);
const CLASSES = new Set(['no-spacing', 'doc-title', 'doc-subtitle', 'doc-quote', 'doc-intense', 'page-break', 'fx-shadow', 'fx-outline', 'fx-glow',
  // Insert tab: cover pages, text boxes, online videos, comments, bookmarks, equations, eSignature fields, signature
  // lines, drop caps and WordArt.
  'doc-cover', 'cover-classic', 'cover-banded', 'cover-bold', 'cover-kicker', 'cover-meta', 'doc-textbox', 'tb-sidebar', 'tb-quote', 'doc-video',
  'doc-comment', 'doc-bookmark', 'doc-eq', 'doc-esign', 'doc-sigline', 'sig-x', 'sig-name', 'sig-title', 'dc-drop', 'dc-margin',
  'wa-1', 'wa-2', 'wa-3', 'wa-4', 'wa-5', 'wa-6',
  // Layout tab: picture text wrapping, column breaks, paragraphs left out of line numbering.
  'wrap-left', 'wrap-right', 'wrap-tb', 'wrap-behind', 'wrap-front', 'col-break', 'ln-skip', 'obj-hidden',
  // References tab: tables of contents / figures / authorities, notes, citations, bibliography, captions, index.
  'doc-toc', 'toc-title', 'toc-1', 'toc-2', 'toc-3', 'toc-pg', 'toc-dots', 'toc-nopg', 'fn-ref', 'en-ref', 'doc-notes', 'fn-notes', 'en-notes', 'fn-note',
  'fn-back', 'doc-cite', 'doc-biblio', 'biblio-title', 'biblio-entry', 'doc-caption', 'cap-figure', 'cap-table', 'cap-equation', 'cap-num', 'doc-tof',
  'tof-entry', 'doc-xe', 'doc-index', 'index-letter', 'index-entry', 'index-sub', 'doc-ta', 'doc-toa', 'toa-cat', 'toa-entry',
  // Mailings tab: merge fields and label sheets.
  'doc-mf', 'label-sheet', 'lbl-gap',
  // Review tab: tracked insertions and deletions.
  'rev-ins', 'rev-del',
  // Presentation tables: table styles and Table Style Options.
  'pp-tbl', 'ts-plain', 'ts-light1', 'ts-light2', 'ts-medium2', 'ts-medium2b', 'ts-medium4', 'ts-dark1', 'ts-themed', 'tb-hdr', 'tb-total', 'tb-band', 'tb-first', 'tb-last', 'tb-bandc']);
// Generated blocks and fields are kept whole; only the References commands change them.
const LOCKED = /(^| )(doc-toc|doc-biblio|doc-tof|doc-index|doc-toa|doc-cite|doc-xe|doc-ta|fn-ref|en-ref|doc-mf)( |$)/;
const SAFE_ID = /^[A-Za-z][\w-]{0,63}$/;
const STYLE_PROPS = new Set(['font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line', 'color', 'background-color',
  'text-align', 'line-height', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'text-indent', 'padding-left', 'vertical-align', 'list-style-type',
  'border-top', 'border-bottom', 'border-left', 'border-right', 'width', 'height', 'padding-top', 'padding-right', 'padding-bottom', 'letter-spacing', 'text-transform', 'white-space']);
// A style value may only hold plain tokens: no url(), expression(), escapes or markup.
const SAFE_VALUE = /^[#\w\s.,%'"()+-]*$/;
const UNSAFE_VALUE = /url\s*\(|expression|javascript|@import|\\/i;
const SAFE_IMG = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;
const SAFE_HREF = /^(https?:|mailto:|tel:|#)/i;

function cleanStyle(style) {
  if (!style) return '';
  const out = [];
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const value = decl.slice(i + 1).trim().replace(/\s*!important$/i, '');
    if (!STYLE_PROPS.has(prop) || !value || !SAFE_VALUE.test(value) || UNSAFE_VALUE.test(value)) continue;
    if (prop === 'background-color' && /^(transparent|initial|inherit|rgba\(0,\s*0,\s*0,\s*0\))$/i.test(value)) continue;
    out.push(`${prop}: ${value}`);
  }
  return out.join('; ');
}

function cleanNode(src, doc, out) {
  for (const n of [...src.childNodes]) {
    if (n.nodeType === 3) { out.appendChild(doc.createTextNode(n.nodeValue.replace(/\u200B/g, ''))); continue; }
    if (n.nodeType !== 1) continue; // comments (Word's <!--[if …]>), processing instructions
    let tag = n.tagName.toLowerCase();
    if (DROP.has(tag) || /^(v|w|m):/.test(tag)) continue; // Word's VML shapes and field markup (o:p is just unwrapped)
    if (tag === 'font') { // old-style <font> from execCommand / pasted pages: becomes a styled span
      const span = doc.createElement('span');
      const st = [];
      if (n.getAttribute('face')) st.push(`font-family: ${n.getAttribute('face')}`);
      if (n.getAttribute('color')) st.push(`color: ${n.getAttribute('color')}`);
      const css = cleanStyle([...st, n.getAttribute('style') || ''].join(';'));
      if (css) span.setAttribute('style', css);
      cleanNode(n, doc, span);
      out.appendChild(span);
      continue;
    }
    if (!KEEP.has(tag)) { cleanNode(n, doc, out); continue; } // unwrap
    if (tag === 'img') {
      const src2 = n.getAttribute('src') || '';
      if (!SAFE_IMG.test(src2)) continue;
    }
    const tracked = (tag === 'ins' || tag === 'del') && /(^| )rev-(ins|del)( |$)/.test(n.getAttribute('class') || '');
    if (tag === 'strike' || (tag === 'del' && !tracked)) tag = 's';
    const el = doc.createElement(tag);
    const css = cleanStyle(n.getAttribute('style'));
    if (css) el.setAttribute('style', css);
    const cls = (n.getAttribute('class') || '').split(/\s+/).filter((c) => CLASSES.has(c));
    if (cls.length) el.setAttribute('class', cls.join(' '));
    if (tag === 'a') {
      const href = (n.getAttribute('href') || '').trim();
      if (/^#[A-Za-z][\w-]{0,63}$/.test(href)) el.setAttribute('href', href); // a cross-reference within the document
      else if (SAFE_HREF.test(href) && !href.startsWith('#')) { el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
    }
    const id = n.getAttribute('id');
    if (id && SAFE_ID.test(id)) el.setAttribute('id', id); // bookmarks and cross-reference targets
    if (tag === 'span' && el.classList.contains('doc-comment')) {
      const cid = n.getAttribute('data-cid');
      if (/^[\w-]{1,40}$/.test(cid || '')) el.setAttribute('data-cid', cid);
      el.setAttribute('data-comment', (n.getAttribute('data-comment') || '').slice(0, 4000));
      el.setAttribute('data-author', (n.getAttribute('data-author') || '').slice(0, 120));
      const at = n.getAttribute('data-at');
      if (/^\d{1,15}$/.test(at || '')) el.setAttribute('data-at', at);
    }
    if (tag === 'span' && el.classList.contains('doc-esign')) el.setAttribute('contenteditable', 'false');
    if (tracked) {
      el.setAttribute('data-author', (n.getAttribute('data-author') || '').slice(0, 120));
      const at = n.getAttribute('data-at');
      if (/^\d{1,15}$/.test(at || '')) el.setAttribute('data-at', at);
    }
    if (tag === 'span' && el.classList.contains('doc-comment')) {
      const rp = n.getAttribute('data-replies');
      if (rp && rp.length < 8000) { try { const arr = JSON.parse(rp); if (Array.isArray(arr)) el.setAttribute('data-replies', JSON.stringify(arr.slice(0, 50).map((x) => ({ a: String(x.a || '').slice(0, 120), t: String(x.t || '').slice(0, 2000), at: Number(x.at) || 0 })))); } catch { /* drop */ } }
      if (n.getAttribute('data-resolved') === '1') el.setAttribute('data-resolved', '1');
    }
    if (LOCKED.test(el.getAttribute('class') || '')) el.setAttribute('contenteditable', 'false');
    if (tag === 'span' && el.classList.contains('doc-mf')) {
      const mf = (n.getAttribute('data-mf') || '').slice(0, 60);
      const opt = (n.getAttribute('data-opt') || '').slice(0, 1000);
      if (!mf) continue;
      el.setAttribute('data-mf', mf);
      if (opt) el.setAttribute('data-opt', opt);
      el.textContent = mfLabel(mf, opt);
      out.appendChild(el);
      continue;
    }
    if (tag === 'span' && el.classList.contains('doc-cite') && /^[\w-]{1,40}$/.test(n.getAttribute('data-src') || '')) el.setAttribute('data-src', n.getAttribute('data-src'));
    if (tag === 'span' && el.classList.contains('doc-xe')) el.setAttribute('data-xe', (n.getAttribute('data-xe') || '').slice(0, 200));
    if (tag === 'span' && el.classList.contains('doc-ta')) el.setAttribute('data-ta', (n.getAttribute('data-ta') || '').slice(0, 400));
    if (tag === 'img') {
      el.setAttribute('src', n.getAttribute('src'));
      el.setAttribute('alt', (n.getAttribute('alt') || '').slice(0, 300));
      for (const a of ['width', 'height']) { const v = n.getAttribute(a); if (/^\d{1,4}$/.test(v || '')) el.setAttribute(a, v); }
    }
    if (tag === 'td' || tag === 'th') for (const a of ['colspan', 'rowspan']) { const v = n.getAttribute(a); if (/^\d{1,2}$/.test(v || '')) el.setAttribute(a, v); }
    if (tag === 'ol') { const v = n.getAttribute('start'); if (/^\d{1,5}$/.test(v || '')) el.setAttribute('start', v); }
    if (tag === 'div' && (el.classList.contains('page-break') || el.classList.contains('col-break'))) el.setAttribute('contenteditable', 'false');
    cleanNode(n, doc, el);
    out.appendChild(el);
  }
}

/**
 * Only the tags, classes, attributes and CSS a document needs survive: no scripts, event handlers, external
 * images or links to javascript:. Used for everything that enters a document (paste, .docx import, saving) and
 * again before any stored document HTML is shown.
 */
export function sanitizeHtml(html) {
  if (!hasDom()) return String(html || '').replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, '').replace(/\son\w+="[^"]*"/gi, '');
  const src = parseHtml(html);
  const doc = document.implementation.createHTMLDocument('');
  const wrap = doc.createElement('div');
  cleanNode(src.body, doc, wrap);
  return wrap.innerHTML;
}

/** Sanitize a full stored document (keeps the page-setup wrapper). */
export function sanitizeDoc(html) {
  const { setup, body } = splitDoc(html);
  return joinDoc(setup, sanitizeHtml(body));
}

/* ---------------- Plain text ---------------- */

const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'LI', 'DIV', 'TR', 'TABLE', 'UL', 'OL', 'HR']);

/** Plain text of document HTML: one line per paragraph, "• " / "1. " before list items, tabs between table cells. */
export function htmlToText(html) {
  if (!html) return '';
  if (!hasDom()) {
    return html.replace(/<\/(p|h\d|li|div|tr|blockquote)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
  }
  const { body } = splitDoc(html);
  const root = parseHtml(body).body;
  let out = '';
  const nl = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { out += n.nodeValue.replace(/\u200B/g, '').replace(/\n/g, ' '); continue; }
      if (n.nodeType !== 1) continue;
      const t = n.tagName;
      if (t === 'BR') { out += '\n'; continue; }
      if (t === 'IMG') { out += n.getAttribute('alt') ? `[${n.getAttribute('alt')}]` : ''; continue; }
      if (t === 'DEL' && n.classList.contains('rev-del')) continue;
      if (t === 'TD' || t === 'TH') { if (n.previousElementSibling) out += '\t'; walk(n); continue; }
      if (BLOCKS.has(t)) nl();
      if (t === 'LI') {
        const list = n.parentElement;
        const depth = Math.max(0, ancestors(n, 'LI') );
        const marker = list?.tagName === 'OL' ? `${[...list.children].indexOf(n) + (Number(list.getAttribute('start')) || 1)}. ` : '• ';
        out += '  '.repeat(depth) + marker;
      }
      walk(n);
      if (BLOCKS.has(t)) nl();
    }
  };
  walk(root);
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const ancestors = (el, tag) => { let n = 0; for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === tag) n++; return n; };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Document HTML for plain text (older documents, templates, sample files): blank lines separate paragraphs,
 * runs of "• " / "- " lines become bullet lists, and a short first line becomes the heading.
 */
export function textToHtml(text) {
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/).map((b) => b.replace(/^\n+|\n+$/g, '')).filter((b) => b.trim());
  if (!blocks.length) return '<p><br></p>';
  const out = [];
  blocks.forEach((b, i) => {
    const lines = b.split('\n');
    if (i === 0 && lines.length === 1 && b.length <= 80 && blocks.length > 1) { out.push(`<h1>${esc(b)}</h1>`); return; }
    let para = [];
    let list = [];
    const flushPara = () => { if (para.length) out.push(`<p>${para.map(esc).join('<br>')}</p>`); para = []; };
    const flushList = () => { if (list.length) out.push(`<ul>${list.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`); list = []; };
    for (const l of lines) {
      const m = /^\s*[•\-*]\s+(.*)$/.exec(l);
      if (m) { flushPara(); list.push(m[1]); } else { flushList(); para.push(l); }
    }
    flushPara(); flushList();
  });
  return out.join('');
}

/** Stored document HTML for an item: its rich body, or one made from its plain text. */
export function docHtmlOf(item, fallbackText = '') {
  if (item?.html) return sanitizeDoc(item.html);
  return joinDoc(DEFAULT_SETUP, textToHtml(item?.content ?? fallbackText));
}

/* ---------------- Units & colours ---------------- */

/** CSS length → points (px, pt, in, cm, mm, em relative to 12pt). */
export function toPt(v, base = DEFAULT_SIZE_PT) {
  const m = /^(-?[\d.]+)\s*(px|pt|in|cm|mm|em|rem|%)?$/.exec(String(v || '').trim());
  if (!m) {
    const named = { 'xx-small': 7, 'x-small': 7.5, small: 10, medium: 12, large: 13.5, 'x-large': 18, 'xx-large': 24, 'xxx-large': 36 }[String(v).trim()];
    return named || null;
  }
  const n = Number(m[1]);
  switch (m[2]) {
    case 'px': return n * 0.75;
    case 'in': return n * 72;
    case 'cm': return (n * 72) / 2.54;
    case 'mm': return (n * 72) / 25.4;
    case 'em': case 'rem': return n * base;
    case '%': return (n / 100) * base;
    default: return n;
  }
}

const NAMED = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', cyan: '00FFFF', magenta: 'FF00FF', gray: '808080', grey: '808080', darkblue: '00008B', darkred: '8B0000', darkgreen: '006400', orange: 'FFA500', purple: '800080', navy: '000080', teal: '008080', silver: 'C0C0C0', maroon: '800000', olive: '808000', lime: '00FF00', aqua: '00FFFF', fuchsia: 'FF00FF' };
/** CSS colour → "RRGGBB", or null (transparent / unknown). */
export function toHex(c) {
  if (!c) return null;
  const s = String(c).trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return m[1].split('').map((x) => x + x).join('').toUpperCase();
  m = /^#([0-9a-f]{6})$/.exec(s);
  if (m) return m[1].toUpperCase();
  m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/.exec(s);
  if (m) {
    if (m[4] !== undefined && Number(m[4]) === 0) return null;
    return [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  return null;
}

// Word's highlight colours (w:highlight) and their RGB.
const HIGHLIGHT = { yellow: 'FFFF00', green: '00FF00', cyan: '00FFFF', magenta: 'FF00FF', blue: '0000FF', red: 'FF0000', darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080', darkRed: '800000', darkYellow: '808000', darkGray: '808080', lightGray: 'C0C0C0', black: '000000', white: 'FFFFFF' };

/* ---------------- .docx import ---------------- */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const wAttr = (el, name) => el?.getAttributeNS(W, name) ?? el?.getAttribute(`w:${name}`) ?? null;
const kids = (el, local) => [...(el?.childNodes || [])].filter((n) => n.nodeType === 1 && n.localName === local);
const kid = (el, local) => kids(el, local)[0] || null;
const toggleOn = (el) => !!el && !/^(0|false|off|none)$/i.test(wAttr(el, 'val') || '');
const MAX_IMPORT_IMAGE = 3 * 1024 * 1024;

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Read a Word (.docx) file into document HTML (with its page setup), keeping the formatting the editor supports. */
export async function docxToHtml(blob) {
  const entries = await readZip(blob, {
    maxEntries: 5000,
    only: (p) => p === 'word/document.xml' || p === 'word/numbering.xml' || p === 'word/_rels/document.xml.rels' || p === 'word/styles.xml' || /^word\/media\//.test(p),
  });
  const get = (p) => entries.find((e) => e.path === p);
  const docEntry = get('word/document.xml');
  if (!docEntry) throw new Error('This file doesn’t look like a Word document.');
  const xml = (e) => (e ? new DOMParser().parseFromString(new TextDecoder().decode(e.data), 'application/xml') : null);
  const doc = xml(docEntry);
  const relsDoc = xml(get('word/_rels/document.xml.rels'));
  const rels = {};
  for (const r of relsDoc ? [...relsDoc.getElementsByTagName('Relationship')] : []) rels[r.getAttribute('Id')] = { target: r.getAttribute('Target'), mode: r.getAttribute('TargetMode') };

  // Numbering: numId → abstract → per-level format (bullet / decimal / letters / roman).
  const numFmt = {};
  const numDoc = xml(get('word/numbering.xml'));
  if (numDoc) {
    const abs = {};
    for (const a of numDoc.getElementsByTagNameNS(W, 'abstractNum')) {
      const lv = {};
      for (const l of kids(a, 'lvl')) lv[wAttr(l, 'ilvl')] = wAttr(kid(l, 'numFmt'), 'val') || 'decimal';
      abs[wAttr(a, 'abstractNumId')] = lv;
    }
    for (const n of numDoc.getElementsByTagNameNS(W, 'num')) numFmt[wAttr(n, 'numId')] = abs[wAttr(kid(n, 'abstractNumId'), 'val')] || {};
  }
  // Style names → ids for headings etc. (styleId is usually the English name without spaces).
  const styleName = {};
  const stylesDoc = xml(get('word/styles.xml'));
  if (stylesDoc) for (const s of stylesDoc.getElementsByTagNameNS(W, 'style')) styleName[wAttr(s, 'styleId')] = (wAttr(kid(s, 'name'), 'val') || '').toLowerCase();

  const imgData = (rid) => {
    const rel = rels[rid];
    if (!rel || rel.mode === 'External') return null;
    const e = get(`word/${rel.target.replace(/^\.?\//, '').replace(/^word\//, '')}`);
    if (!e || e.data.length > MAX_IMPORT_IMAGE) return null;
    const ext = rel.target.split('.').pop().toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' }[ext];
    return mime ? `data:${mime};base64,${bytesToB64(e.data)}` : null;
  };

  const runHtml = (r, link) => {
    const rPr = kid(r, 'rPr');
    const st = [];
    let open = '';
    let close = '';
    const wrap = (tag) => { open += `<${tag}>`; close = `</${tag}>${close}`; };
    if (rPr) {
      if (toggleOn(kid(rPr, 'b'))) wrap('b');
      if (toggleOn(kid(rPr, 'i'))) wrap('i');
      const u = kid(rPr, 'u');
      if (u && wAttr(u, 'val') !== 'none') wrap('u');
      if (toggleOn(kid(rPr, 'strike')) || toggleOn(kid(rPr, 'dstrike'))) wrap('s');
      const va = wAttr(kid(rPr, 'vertAlign'), 'val');
      if (va === 'superscript') wrap('sup');
      if (va === 'subscript') wrap('sub');
      const color = wAttr(kid(rPr, 'color'), 'val');
      if (color && /^[0-9a-f]{6}$/i.test(color)) st.push(`color: #${color}`);
      const hl = wAttr(kid(rPr, 'highlight'), 'val');
      const shd = wAttr(kid(rPr, 'shd'), 'fill');
      if (hl && HIGHLIGHT[hl]) st.push(`background-color: #${HIGHLIGHT[hl]}`);
      else if (shd && /^[0-9a-f]{6}$/i.test(shd)) st.push(`background-color: #${shd}`);
      const sz = Number(wAttr(kid(rPr, 'sz'), 'val'));
      if (sz) st.push(`font-size: ${sz / 2}pt`);
      const fonts = kid(rPr, 'rFonts');
      const face = wAttr(fonts, 'ascii') || wAttr(fonts, 'hAnsi');
      if (face && /^[\w\s-]+$/.test(face)) st.push(`font-family: '${face}'`);
      if (toggleOn(kid(rPr, 'caps'))) st.push('text-transform: uppercase');
    }
    let inner = '';
    for (const c of r.childNodes) {
      if (c.nodeType !== 1) continue;
      if (c.localName === 't') inner += esc(c.textContent);
      else if (c.localName === 'tab') inner += '\t';
      else if (c.localName === 'br') inner += wAttr(c, 'type') === 'page' ? '\u0000PAGE\u0000' : '<br>';
      else if (c.localName === 'drawing' || c.localName === 'pict') {
        const blip = c.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'blip')[0];
        const rid = blip?.getAttributeNS(R, 'embed') || blip?.getAttribute('r:embed');
        const src = rid && imgData(rid);
        const ext = c.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'extent')[0];
        const w = ext ? Math.round(Number(ext.getAttribute('cx')) / 9525) : 0;
        if (src) inner += `<img src="${src}" alt=""${w ? ` width="${Math.min(w, 1600)}"` : ''}>`;
      }
    }
    if (!inner) return '';
    let html = `${open}${inner}${close}`;
    if (st.length) html = `<span style="${st.join('; ')}">${html}</span>`;
    if (link) html = `<a href="${esc(link)}">${html}</a>`;
    return html;
  };

  const inlineHtml = (p) => {
    let html = '';
    for (const c of p.childNodes) {
      if (c.nodeType !== 1) continue;
      if (c.localName === 'r') html += runHtml(c);
      else if (c.localName === 'hyperlink') {
        const rid = c.getAttributeNS(R, 'id') || c.getAttribute('r:id');
        const href = rid && rels[rid]?.mode === 'External' ? rels[rid].target : null;
        for (const r of kids(c, 'r')) html += runHtml(r, href && SAFE_HREF.test(href) ? href : null);
      } else if (['ins', 'smartTag', 'sdt', 'fldSimple'].includes(c.localName)) {
        const content = c.localName === 'sdt' ? kid(c, 'sdtContent') : c;
        html += inlineHtml(content || c);
      }
    }
    return html;
  };

  const paraInfo = (p) => {
    const pPr = kid(p, 'pPr');
    const sid = wAttr(kid(pPr, 'pStyle'), 'val') || '';
    const name = styleName[sid] || sid.toLowerCase();
    let tag = 'p';
    let cls = '';
    const hm = /^heading\s*([1-6])$/.exec(name) || /^heading([1-6])$/i.exec(sid);
    if (hm) tag = `h${Math.min(3, Number(hm[1]))}`;
    else if (name === 'title') cls = 'doc-title';
    else if (name === 'subtitle') cls = 'doc-subtitle';
    else if (name === 'quote') cls = 'doc-quote';
    else if (name === 'intense quote') cls = 'doc-intense';
    else if (name === 'no spacing') cls = 'no-spacing';
    const st = [];
    const jc = wAttr(kid(pPr, 'jc'), 'val');
    if (jc) st.push(`text-align: ${{ both: 'justify', center: 'center', right: 'right', end: 'right' }[jc] || 'left'}`);
    const sp = kid(pPr, 'spacing');
    if (sp) {
      const line = Number(wAttr(sp, 'line'));
      if (line && (wAttr(sp, 'lineRule') || 'auto') === 'auto') st.push(`line-height: ${Math.round((line / 240) * 100) / 100}`);
      const before = wAttr(sp, 'before');
      const after = wAttr(sp, 'after');
      if (before != null) st.push(`margin-top: ${Number(before) / 20}pt`);
      if (after != null) st.push(`margin-bottom: ${Number(after) / 20}pt`);
    }
    const ind = kid(pPr, 'ind');
    const numPr = kid(pPr, 'numPr');
    if (ind && !numPr) {
      const left = Number(wAttr(ind, 'left') || wAttr(ind, 'start'));
      if (left) st.push(`margin-left: ${left / 20}pt`);
      const first = Number(wAttr(ind, 'firstLine'));
      if (first) st.push(`text-indent: ${first / 20}pt`);
    }
    const shd = wAttr(kid(pPr, 'shd'), 'fill');
    if (shd && /^[0-9a-f]{6}$/i.test(shd)) st.push(`background-color: #${shd}`);
    const bdr = kid(pPr, 'pBdr');
    if (bdr) for (const side of ['top', 'bottom', 'left', 'right']) { const b = kid(bdr, side); if (b && wAttr(b, 'val') !== 'none' && wAttr(b, 'val') !== 'nil') st.push(`border-${side}: 1px solid #${/^[0-9a-f]{6}$/i.test(wAttr(b, 'color') || '') ? wAttr(b, 'color') : '000000'}`); }
    const list = numPr ? { numId: wAttr(kid(numPr, 'numId'), 'val'), lvl: Number(wAttr(kid(numPr, 'ilvl'), 'val') || 0) } : null;
    return { tag, cls, style: st.join('; '), list: list && list.numId !== '0' ? list : null };
  };

  const LIST_TYPE = { lowerLetter: 'lower-alpha', upperLetter: 'upper-alpha', lowerRoman: 'lower-roman', upperRoman: 'upper-roman' };
  const out = [];
  const stack = []; // open lists: { numId, lvl, tag }
  const closeLists = (toDepth) => { while (stack.length > toDepth) out.push(`</li></${stack.pop().tag}>`); };

  const paraHtml = (p, info) => {
    let inner = inlineHtml(p);
    const pages = inner.split('\u0000PAGE\u0000');
    const attrs = `${info.cls ? ` class="${info.cls}"` : ''}${info.style ? ` style="${info.style}"` : ''}`;
    return pages.map((h, i) => (i ? '<div class="page-break" contenteditable="false"></div>' : '') + (h || i === 0 ? `<${info.tag}${attrs}>${h || '<br>'}</${info.tag}>` : '')).join('');
  };

  const body = kid(doc.documentElement, 'body');
  const blockHtml = (node) => {
    if (node.localName === 'p') {
      const info = paraInfo(node);
      if (info.list) {
        const fmt = numFmt[info.list.numId]?.[info.list.lvl] || 'bullet';
        const tag = fmt === 'bullet' ? 'ul' : 'ol';
        const depth = info.list.lvl + 1;
        if (stack.length >= depth && (stack[depth - 1].numId !== info.list.numId || stack[depth - 1].tag !== tag)) closeLists(depth - 1);
        if (stack.length > depth) closeLists(depth);
        if (stack.length === depth) out.push('</li>');
        while (stack.length < depth) {
          const t = LIST_TYPE[fmt];
          out.push(`<${tag}${t ? ` style="list-style-type: ${t}"` : ''}>`);
          stack.push({ numId: info.list.numId, lvl: stack.length, tag });
          if (stack.length < depth) out.push('<li>');
        }
        out.push(`<li${info.style ? ` style="${info.style}"` : ''}>${inlineHtml(node) || '<br>'}`);
        return;
      }
      closeLists(0);
      out.push(paraHtml(node, info));
    } else if (node.localName === 'tbl') {
      closeLists(0);
      const rows = kids(node, 'tr').map((tr) => `<tr>${kids(tr, 'tc').map((tc) => {
        const span = Number(wAttr(kid(kid(tc, 'tcPr'), 'gridSpan'), 'val')) || 1;
        const cell = kids(tc, 'p').map((p) => inlineHtml(p)).filter(Boolean).join('<br>') || '<br>';
        return `<td${span > 1 ? ` colspan="${span}"` : ''}>${cell}</td>`;
      }).join('')}</tr>`).join('');
      out.push(`<table><tbody>${rows}</tbody></table>`);
    } else if (node.localName === 'sdt') {
      for (const c of kids(kid(node, 'sdtContent'), 'p').concat(kids(kid(node, 'sdtContent'), 'tbl'))) blockHtml(c);
    }
  };
  for (const node of body ? [...body.childNodes] : []) if (node.nodeType === 1) blockHtml(node);
  closeLists(0);

  // Page setup from the last section.
  const sect = kid(body, 'sectPr');
  const setup = { ...DEFAULT_SETUP };
  const pgSz = kid(sect, 'pgSz');
  if (pgSz) {
    const w = Number(wAttr(pgSz, 'w')) / 1440;
    const h = Number(wAttr(pgSz, 'h')) / 1440;
    const long = Math.max(w, h);
    setup.orient = wAttr(pgSz, 'orient') === 'landscape' || w > h ? 'landscape' : 'portrait';
    setup.size = long > 13 ? 'legal' : long > 11.3 ? 'a4' : 'letter';
  }
  const mar = kid(sect, 'pgMar');
  if (mar) {
    const side = Number(wAttr(mar, 'left')) / 1440;
    setup.margins = side <= 0.6 ? 'narrow' : side >= 1.75 ? 'wide' : side <= 0.8 ? 'moderate' : 'normal';
  }
  return joinDoc(setup, sanitizeHtml(out.join('')) || '<p><br></p>');
}

/* ---------------- .docx export ---------------- */

const TA_CATS = ['Cases', 'Statutes', 'Other Authorities', 'Rules', 'Treatises', 'Regulations', 'Constitutional Provisions'];
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const twip = (pt) => Math.round(pt * 20);

const NUM_FORMATS = [
  { key: 'disc', fmt: 'bullet', text: '•', font: 'Symbol' },
  { key: 'circle', fmt: 'bullet', text: 'o', font: 'Courier New' },
  { key: 'square', fmt: 'bullet', text: '▪', font: 'Wingdings' },
  { key: 'decimal', fmt: 'decimal' },
  { key: 'lower-alpha', fmt: 'lowerLetter' },
  { key: 'upper-alpha', fmt: 'upperLetter' },
  { key: 'lower-roman', fmt: 'lowerRoman' },
  { key: 'upper-roman', fmt: 'upperRoman' },
];

function numberingXml(nums) {
  const abstract = NUM_FORMATS.map((f, i) => `<w:abstractNum w:abstractNumId="${i}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, l) => {
    const text = f.fmt === 'bullet' ? (l % 3 === 0 ? f.text : l % 3 === 1 ? 'o' : '▪') : `%${l + 1}.`;
    const font = f.fmt === 'bullet' ? `<w:rPr><w:rFonts w:ascii="${l % 3 === 1 ? 'Courier New' : 'Arial'}" w:hAnsi="${l % 3 === 1 ? 'Courier New' : 'Arial'}" w:hint="default"/></w:rPr>` : '';
    return `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${f.fmt}"/><w:lvlText w:val="${xmlEsc(text.replace('•', '•'))}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (l + 1)}" w:hanging="360"/></w:pPr>${font}</w:lvl>`;
  }).join('')}</w:abstractNum>`).join('');
  const instances = nums.map((n, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${n.abstract}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${n.start}"/></w:lvlOverride></w:num>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}">${abstract}${instances}</w:numbering>`;
}

function stylesXml(design = DEFAULT_DESIGN) {
  const d = validDesign(design);
  const f = FONT_SETS[d.fonts]; const c = COLOR_SETS[d.colors]; const sp = SPACING[d.spacing];
  const hx = (v) => v.replace('#', '').toUpperCase();
  const hf = `<w:rFonts w:ascii="${f.h}" w:hAnsi="${f.h}" w:cs="${f.h}"/>`;
  const caps = ['elegant', 'casual'].includes(d.styleSet) ? '<w:caps/>' : '';
  const bold = ['bold', 'casual', 'distinctive'].includes(d.styleSet) ? '<w:b/>' : '';
  const hColor = ['elegant', 'casual'].includes(d.styleSet) ? '000000' : d.styleSet === 'simple' ? hx(c.a) : d.styleSet === 'minimalist' ? '404040' : d.styleSet === 'shaded' ? 'FFFFFF' : hx(c.h);
  const hPara = (d.styleSet === 'centered' ? '<w:jc w:val="center"/>' : '')
    + (['distinctive', 'lines'].includes(d.styleSet) ? `<w:pBdr><w:bottom w:val="single" w:sz="${d.styleSet === 'lines' ? 4 : 12}" w:space="1" w:color="${d.styleSet === 'lines' ? 'BFBFBF' : hx(c.a)}"/></w:pBdr>` : '')
    + (d.styleSet === 'shaded' ? `<w:shd w:val="clear" w:color="auto" w:fill="${hx(c.h)}"/>` : '');
  const titlePara = ['centered'].includes(d.styleSet) ? '<w:jc w:val="center"/>' : ['elegant', 'lines'].includes(d.styleSet) ? '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="000000"/></w:pBdr>' : '';
  const DEFAULT_FONT = f.b; // eslint-disable-line no-shadow -- the theme's body font replaces the default below
  const st = (id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>${extra}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}">`
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${DEFAULT_FONT}" w:hAnsi="${DEFAULT_FONT}" w:eastAsia="${DEFAULT_FONT}" w:cs="${DEFAULT_FONT}"/><w:sz w:val="${DEFAULT_SIZE_PT * 2}"/><w:szCs w:val="${DEFAULT_SIZE_PT * 2}"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>`
    + `<w:pPrDefault><w:pPr><w:spacing w:after="${Math.round(sp.after * 20)}" w:line="${Math.round(sp.line * 240)}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + st('Heading1', 'heading 1', `<w:keepNext/>${hPara}<w:spacing w:before="360" w:after="80"/><w:outlineLvl w:val="0"/>`, `${hf}${bold}${caps}<w:color w:val="${hColor}"/><w:sz w:val="${caps ? 26 : 40}"/>`)
    + st('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="1"/>', `${hf}${bold}${caps}<w:color w:val="${d.styleSet === 'shaded' ? hx(c.h) : hColor}"/><w:sz w:val="${caps ? 24 : 32}"/>`)
    + st('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="2"/>', `${hf}<w:color w:val="${hx(c.h)}"/><w:sz w:val="28"/>`)
    + st('Title', 'Title', `${titlePara}<w:spacing w:after="80" w:line="240" w:lineRule="auto"/>`, `${hf}${d.styleSet === 'elegant' || d.styleSet === 'centered' ? '<w:caps/>' : ''}${d.styleSet === 'bold' ? '<w:b/>' : ''}<w:spacing w:val="-10"/><w:kern w:val="28"/><w:sz w:val="56"/>`)
    + st('Subtitle', 'Subtitle', '', '<w:color w:val="595959"/><w:spacing w:val="15"/><w:sz w:val="28"/>')
    + st('Quote', 'Quote', '<w:spacing w:before="160"/><w:jc w:val="center"/>', '<w:i/><w:color w:val="404040"/>')
    + st('IntenseQuote', 'Intense Quote', `<w:pBdr><w:top w:val="single" w:sz="4" w:space="10" w:color="${hx(c.h)}"/><w:bottom w:val="single" w:sz="4" w:space="10" w:color="${hx(c.h)}"/></w:pBdr><w:spacing w:before="360" w:after="360"/><w:ind w:left="864" w:right="864"/><w:jc w:val="center"/>`, `<w:i/><w:color w:val="${hx(c.h)}"/>`)
    + st('Caption', 'caption', '<w:spacing w:after="200" w:line="240" w:lineRule="auto"/>', `<w:i/><w:iCs/><w:color w:val="${hx(c.h)}"/><w:sz w:val="18"/><w:szCs w:val="18"/>`)
    + st('FootnoteText', 'footnote text', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="20"/><w:szCs w:val="20"/>')
    + st('NoSpacing', 'No Spacing', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '')
    + st('ListParagraph', 'List Paragraph', '<w:ind w:left="720"/><w:contextualSpacing/>', '')
    + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="467886"/><w:u w:val="single"/></w:rPr></w:style>'
    + '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>'
    + '</w:styles>';
}

/** Parse an inline style attribute into a { prop: value } map. */
function styleMap(el) {
  const out = {};
  for (const decl of (el.getAttribute?.('style') || '').split(';')) {
    const i = decl.indexOf(':');
    if (i > 0) out[decl.slice(0, i).trim().toLowerCase()] = decl.slice(i + 1).trim();
  }
  return out;
}

/** Build a real Word (.docx) file from document HTML. */
export function htmlToDocx(html, { title = '' } = {}) {
  const { setup, body } = splitDoc(html);
  let bmId = 0;
  /** Word bookmark around an element's runs (bookmarks and headings a cross-reference points to). */
  const bm = (el, runs) => {
    const id = el.getAttribute?.('id');
    if (!id) return runs;
    const n = bmId++;
    return `<w:bookmarkStart w:id="${n}" w:name="${xmlEsc(id.slice(0, 40))}"/>${runs}<w:bookmarkEnd w:id="${n}"/>`;
  };
  const root = parseHtml(sanitizeHtml(body)).body;
  const media = []; // { path, data, rid, ext }
  const links = []; // { rid, href }
  const nums = []; // { abstract, start }
  let rel = 10;
  let drawingId = 1;
  const pageIn = pageInches(setup);
  const mar = marginsOf(setup);
  const contentWidthPx = (pageIn.w - mar[1] - mar[3]) * 96;

  const runProps = (fmt) => {
    let p = '';
    if (fmt.font) p += `<w:rFonts w:ascii="${xmlEsc(fmt.font)}" w:hAnsi="${xmlEsc(fmt.font)}" w:cs="${xmlEsc(fmt.font)}"/>`;
    if (fmt.b) p += '<w:b/><w:bCs/>';
    if (fmt.i) p += '<w:i/><w:iCs/>';
    if (fmt.caps) p += '<w:caps/>';
    if (fmt.s) p += '<w:strike/>';
    if (fmt.color) p += `<w:color w:val="${fmt.color}"/>`;
    if (fmt.size) p += `<w:sz w:val="${Math.round(fmt.size * 2)}"/><w:szCs w:val="${Math.round(fmt.size * 2)}"/>`;
    if (fmt.bg) {
      const hl = Object.entries(HIGHLIGHT).find(([, v]) => v === fmt.bg)?.[0];
      p += hl ? `<w:highlight w:val="${hl}"/>` : `<w:shd w:val="clear" w:color="auto" w:fill="${fmt.bg}"/>`;
    }
    if (fmt.u) p += '<w:u w:val="single"/>';
    if (fmt.va) p += `<w:vertAlign w:val="${fmt.va}"/>`;
    if (fmt.link) p += '<w:rStyle w:val="Hyperlink"/>';
    return p ? `<w:rPr>${p}</w:rPr>` : '';
  };

  const textRuns = (text, fmt) => {
    const parts = text.split('\t');
    return parts.map((t, i) => `${i ? `<w:r>${runProps(fmt)}<w:tab/></w:r>` : ''}${t ? `<w:r>${runProps(fmt)}<w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r>` : ''}`).join('');
  };

  // Footnotes and endnotes become real Word notes; index and authority marks become XE / TA fields.
  const notes = { fn: [], en: [] };
  let revId = 1;
  const field = (instr) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${xmlEsc(instr)}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const q = (v) => String(v || '').replace(/"/g, "''");
  const f0 = (fmt) => ({ ...fmt });
  const noteRef = (sup) => {
    const kind = sup.classList.contains('en-ref') ? 'en' : 'fn';
    const target = (sup.querySelector('a')?.getAttribute('href') || '').slice(1);
    const note = target && root.ownerDocument.getElementById(target);
    const body = note ? note.cloneNode(true) : root.ownerDocument.createElement('p');
    body.querySelectorAll('.fn-back').forEach((b) => b.remove());
    const id = notes[kind].length + 1;
    notes[kind].push({ id, runs: inline(body, {}) });
    return kind === 'fn'
      ? `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`
      : `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:endnoteReference w:id="${id}"/></w:r>`;
  };

  const imageRun = (img) => {
    const m = /^data:image\/(png|jpe?g|gif|bmp|webp);base64,(.*)$/i.exec(img.getAttribute('src') || '');
    if (!m) return '';
    const ext = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
    if (ext === 'webp') return ''; // Word can't show WebP
    const bin = atob(m[2].replace(/\s/g, ''));
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    const rid = `rId${++rel}`;
    const name = `image${media.length + 1}.${ext}`;
    media.push({ path: `word/media/${name}`, data, rid, name, ext });
    let w = Number(img.getAttribute('width')) || Number(styleMap(img).width?.replace('px', '')) || 400;
    let h = Number(img.getAttribute('height')) || 0;
    if (!h) { h = Math.round(w * 0.66); try { const dims = pngJpegSize(data, ext); if (dims) h = Math.round((w * dims.h) / dims.w); } catch { /* keep estimate */ } }
    if (w > contentWidthPx) { h = Math.round((h * contentWidthPx) / w); w = Math.round(contentWidthPx); }
    const cx = w * 9525;
    const cy = h * 9525;
    const id = drawingId++;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };

  /** Runs for the inline content of `node`, inheriting `fmt`. */
  const inline = (node, fmt) => {
    let out = '';
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { out += textRuns(n.nodeValue.replace(/\u200B/g, '').replace(/\n/g, ' '), fmt); continue; }
      if (n.nodeType !== 1) continue;
      const t = n.tagName;
      if (t === 'BR') { out += '<w:r><w:br/></w:r>'; continue; }
      if (t === 'IMG') { out += imageRun(n); continue; }
      if (t === 'SUP' && (n.classList.contains('fn-ref') || n.classList.contains('en-ref'))) { out += noteRef(n); continue; }
      if ((t === 'INS' || t === 'DEL') && n.classList.contains(t === 'INS' ? 'rev-ins' : 'rev-del')) {
        const at = Number(n.getAttribute('data-at'));
        const who = `w:id="${revId++}" w:author="${xmlEsc(n.getAttribute('data-author') || 'Author')}"${at ? ` w:date="${new Date(at).toISOString().replace(/\.\d+Z$/, 'Z')}"` : ''}`;
        const runs = inline(n, fmt);
        out += t === 'INS' ? `<w:ins ${who}>${runs}</w:ins>` : `<w:del ${who}>${runs.replace(/<w:t( |>)/g, '<w:delText$1').replace(/<\/w:t>/g, '</w:delText>')}</w:del>`;
        continue;
      }
      if (t === 'SPAN' && n.classList.contains('doc-mf')) {
        const mf = n.getAttribute('data-mf') || '';
        const instr = { '@address': ' ADDRESSBLOCK ', '@greeting': ' GREETINGLINE ', '@rec': ' MERGEREC ', '@seq': ' MERGESEQ ', '@next': ' NEXT ' }[mf]
          || (mf.startsWith('@') ? null : ` MERGEFIELD "${q(mf)}" `);
        const shown = textRuns(mfLabel(mf, n.getAttribute('data-opt') || ''), f0(fmt));
        out += instr ? `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${xmlEsc(instr)}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${shown}<w:r><w:fldChar w:fldCharType="end"/></w:r>` : shown;
        continue;
      }
      if (t === 'SPAN' && n.classList.contains('doc-xe')) { out += field(` XE "${q(n.getAttribute('data-xe'))}" `); continue; }
      if (t === 'SPAN' && n.classList.contains('doc-ta')) {
        const [cat, long, short] = (n.getAttribute('data-ta') || '').split('|');
        out += field(` TA \\l "${q(long)}" \\s "${q(short || long)}" \\c ${Math.max(1, TA_CATS.indexOf(cat) + 1)} `);
        continue;
      }
      const f = { ...fmt };
      if (t === 'B' || t === 'STRONG') f.b = true;
      if (t === 'I' || t === 'EM') f.i = true;
      if (t === 'U' || t === 'INS') f.u = true;
      if (t === 'S') f.s = true;
      if (t === 'SUB') f.va = 'subscript';
      if (t === 'SUP') f.va = 'superscript';
      if (t === 'MARK') f.bg = 'FFFF00';
      if (t === 'CODE') f.font = 'Consolas';
      const s = styleMap(n);
      if (s['font-weight']) f.b = /bold|[6-9]00/.test(s['font-weight']);
      if (s['font-style']) f.i = s['font-style'] === 'italic';
      const deco = s['text-decoration-line'] || s['text-decoration'] || '';
      if (deco.includes('underline')) f.u = true;
      if (deco.includes('line-through')) f.s = true;
      if (s.color && toHex(s.color)) f.color = toHex(s.color);
      if (s['background-color'] && toHex(s['background-color'])) f.bg = toHex(s['background-color']);
      if (s['font-size']) { const pt = toPt(s['font-size'], fmt.size || DEFAULT_SIZE_PT); if (pt) f.size = Math.max(1, Math.min(400, pt)); }
      if (s['font-family']) f.font = s['font-family'].split(',')[0].replace(/['"]/g, '').trim();
      if (s['vertical-align'] === 'super') f.va = 'superscript';
      if (s['vertical-align'] === 'sub') f.va = 'subscript';
      if (s['text-transform'] === 'uppercase') f.caps = true;
      if (t === 'A' && (n.getAttribute('href') || '').startsWith('#')) {
        out += `<w:hyperlink w:anchor="${xmlEsc(n.getAttribute('href').slice(1, 41))}">${inline(n, { ...f, link: true })}</w:hyperlink>`;
        continue;
      }
      if (n.getAttribute('id')) { out += bm(n, inline(n, f)); continue; }
      if (t === 'A' && n.getAttribute('href')) {
        const rid = `rId${++rel}`;
        links.push({ rid, href: n.getAttribute('href') });
        out += `<w:hyperlink r:id="${rid}">${inline(n, { ...f, link: true })}</w:hyperlink>`;
        continue;
      }
      out += inline(n, f);
    }
    return out;
  };

  const paraProps = (el, { style, numId, lvl, inTable } = {}) => {
    const s = styleMap(el);
    let p = '';
    if (style) p += `<w:pStyle w:val="${style}"/>`;
    if (el.classList?.contains('ln-skip')) p += '<w:suppressLineNumbers/>';
    if (numId) p += `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${numId}"/></w:numPr>`;
    const borders = ['top', 'left', 'bottom', 'right'].filter((side) => s[`border-${side}`] && !/none|0px/.test(s[`border-${side}`]));
    if (borders.length) p += `<w:pBdr>${borders.map((side) => `<w:${side} w:val="single" w:sz="6" w:space="1" w:color="${toHex(/#[0-9a-f]{3,6}|rgb\([^)]*\)/i.exec(s[`border-${side}`])?.[0]) || 'auto'}"/>`).join('')}</w:pBdr>`;
    if (s['background-color'] && toHex(s['background-color'])) p += `<w:shd w:val="clear" w:color="auto" w:fill="${toHex(s['background-color'])}"/>`;
    const before = s['margin-top'] != null ? toPt(s['margin-top']) : null;
    const after = s['margin-bottom'] != null ? toPt(s['margin-bottom']) : inTable ? 0 : null;
    const lh = s['line-height'] && /^[\d.]+$/.test(s['line-height']) ? Number(s['line-height']) : null;
    if (before != null || after != null || lh) {
      p += `<w:spacing${before != null ? ` w:before="${twip(before)}"` : ''}${after != null ? ` w:after="${twip(after)}"` : ''}${lh ? ` w:line="${Math.round(lh * 240)}" w:lineRule="auto"` : ''}/>`;
    }
    const left = s['margin-left'] ? toPt(s['margin-left']) : 0;
    const indent = s['text-indent'] ? toPt(s['text-indent']) : 0;
    if (!numId && (left || indent)) p += `<w:ind${left ? ` w:left="${twip(left)}"` : ''}${indent > 0 ? ` w:firstLine="${twip(indent)}"` : indent < 0 ? ` w:hanging="${twip(-indent)}"` : ''}/>`;
    const align = { center: 'center', right: 'right', justify: 'both', left: 'left', start: 'left', end: 'right' }[s['text-align']];
    if (align) p += `<w:jc w:val="${align}"/>`;
    return p ? `<w:pPr>${p}</w:pPr>` : '';
  };

  const STYLE_OF = (el) => {
    const t = el.tagName;
    if (t === 'H1') return 'Heading1';
    if (t === 'H2') return 'Heading2';
    if (/^H[3-6]$/.test(t)) return 'Heading3';
    if (t === 'BLOCKQUOTE') return 'Quote';
    const c = el.classList;
    if (c.contains('doc-title')) return 'Title';
    if (c.contains('doc-subtitle')) return 'Subtitle';
    if (c.contains('doc-quote')) return 'Quote';
    if (c.contains('doc-intense')) return 'IntenseQuote';
    if (c.contains('no-spacing')) return 'NoSpacing';
    if (c.contains('doc-caption')) return 'Caption';
    return null;
  };

  const para = (el, opts = {}) => `<w:p>${paraProps(el, { style: STYLE_OF(el), ...opts })}${bm(el, inline(el, opts.fmt || (el.tagName === 'PRE' ? { font: 'Consolas' } : {})))}</w:p>`;

  const list = (el, lvl, numId) => {
    let out = '';
    for (const li of el.children) {
      if (li.tagName === 'UL' || li.tagName === 'OL') { out += list(li, Math.min(8, lvl + 1), numId); continue; } // a list directly inside a list
      if (li.tagName !== 'LI') continue;
      // The item's own text, then any nested lists one level deeper.
      const own = li.cloneNode(true);
      [...own.children].filter((c) => c.tagName === 'UL' || c.tagName === 'OL').forEach((c) => c.remove());
      out += `<w:p>${paraProps(li, { style: 'ListParagraph', numId, lvl })}${inline(own, {})}</w:p>`;
      for (const sub of li.children) if (sub.tagName === 'UL' || sub.tagName === 'OL') out += list(sub, Math.min(8, lvl + 1), numId);
    }
    return out;
  };
  const newNum = (el) => {
    const type = styleMap(el)['list-style-type'] || (el.tagName === 'OL' ? 'decimal' : 'disc');
    const abstract = Math.max(0, NUM_FORMATS.findIndex((f) => f.key === type)) || (el.tagName === 'OL' ? 3 : 0);
    nums.push({ abstract, start: Number(el.getAttribute('start')) || 1 });
    return nums.length;
  };

  const table = (el) => {
    const rows = [...el.querySelectorAll(':scope > tr, :scope > tbody > tr, :scope > thead > tr, :scope > tfoot > tr')];
    if (el.classList.contains('label-sheet')) {
      const inch = (v) => { const m = /^([\d.]+)in$/.exec(String(v || '').trim()); return m ? Math.round(Number(m[1]) * 1440) : 0; };
      const widths = [...(rows[0]?.children || [])].map((td) => inch(styleMap(td).width) || 2880);
      const none = '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>';
      const trs = rows.map((tr) => {
        const h = inch(styleMap(tr.children[0] || tr).height);
        return `<w:tr>${h ? `<w:trPr><w:trHeight w:val="${h}" w:hRule="exact"/></w:trPr>` : ''}${[...tr.children].map((td, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i] || 2880}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${blocks(td, { inTable: true }) || '<w:p/>'}</w:tc>`).join('')}</w:tr>`;
      }).join('');
      return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>${none}<w:tblCellMar><w:left w:w="173" w:type="dxa"/><w:right w:w="173" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${trs}</w:tbl>`;
    }
    const cols = Math.max(1, ...rows.map((r) => [...r.children].reduce((n, c) => n + (Number(c.getAttribute('colspan')) || 1), 0)));
    const totalTw = Math.round((contentWidthPx / 96) * 1440);
    const colTw = Math.floor(totalTw / cols);
    const body2 = rows.map((tr) => `<w:tr>${[...tr.children].map((td) => {
      const span = Number(td.getAttribute('colspan')) || 1;
      const head = td.tagName === 'TH';
      const s = styleMap(td);
      const shade = s['background-color'] && toHex(s['background-color']);
      const content = blocks(td, { inTable: true, fmt: head ? { b: true } : {} }) || '<w:p/>';
      return `<w:tc><w:tcPr><w:tcW w:w="${colTw * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}</w:tcPr>${content}</w:tc>`;
    }).join('')}</w:tr>`).join('');
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${totalTw}" w:type="dxa"/><w:tblLook w:val="04A0"/></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${colTw}"/>`).join('')}</w:tblGrid>${body2}</w:tbl><w:p/>`;
  };

  /** Block-level content of `node`; loose inline content is gathered into paragraphs. */
  function blocks(node, opts = {}) {
    let out = '';
    let loose = null;
    const flush = () => {
      if (loose && loose.textContent.replace(/\u200B/g, '').trim() || loose?.querySelector?.('img')) out += `<w:p>${opts.inTable ? '<w:pPr><w:spacing w:after="0"/></w:pPr>' : ''}${inline(loose, opts.fmt || {})}</w:p>`;
      loose = null;
    };
    for (const n of [...node.childNodes]) {
      const t = n.nodeType === 1 ? n.tagName : null;
      if (t && /^(P|H[1-6]|BLOCKQUOTE|PRE|UL|OL|TABLE|HR|DIV)$/.test(t)) {
        flush();
        if (t === 'UL' || t === 'OL') out += list(n, 0, newNum(n));
        else if (t === 'TABLE') out += table(n);
        else if (t === 'HR') out += '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>';
        else if (t === 'DIV' && n.classList.contains('page-break')) out += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
        else if (t === 'DIV' && n.classList.contains('doc-notes')) { /* written as Word footnotes / endnotes */ }
        else if (t === 'DIV' && n.classList.contains('col-break')) out += '<w:p><w:r><w:br w:type="column"/></w:r></w:p>';
        else if (t === 'DIV' && n.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,pre,div')) out += blocks(n, opts);
        else out += para(n, opts);
      } else {
        if (!loose) loose = node.ownerDocument.createElement('span');
        loose.appendChild(n.cloneNode(true));
      }
    }
    flush();
    return out;
  }

  const bodyXml = blocks(root) || '<w:p/>';
  const pw = Math.round(pageIn.w * 1440);
  const ph = Math.round(pageIn.h * 1440);
  const [mt, mr, mb, ml] = mar.map((x) => Math.round(x * 1440));
  // Header and footer parts, with {PAGE} / {NUMPAGES} as Word fields.
  const hfParts = [];
  const hfXml = (kind, text, align) => {
    const field = (instr) => `<w:fldSimple w:instr=" ${instr} "><w:r><w:t>1</w:t></w:r></w:fldSimple>`;
    const runs = String(text).split(/(\{PAGE\}|\{NUMPAGES\})/).filter(Boolean)
      .map((part) => (part === '{PAGE}' ? field('PAGE') : part === '{NUMPAGES}' ? field('NUMPAGES') : `<w:r><w:t xml:space="preserve">${xmlEsc(hfFill(part, { title }))}</w:t></w:r>`)).join('');
    const tag = kind === 'header' ? 'hdr' : 'ftr';
    const rid = `rId${++rel}`;
    const wm = kind === 'header' && setup.design.watermark ? watermarkVml(setup.design) : '';
    hfParts.push({ kind, rid, name: `${kind}1.xml`, xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${tag} xmlns:w="${W}" xmlns:r="${R}" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><w:p><w:pPr><w:jc w:val="${align === 'right' ? 'right' : align === 'left' ? 'left' : 'center'}"/></w:pPr>${wm}${runs}</w:p></w:${tag}>` });
    return `<w:${kind}Reference w:type="default" r:id="${rid}"/>`;
  };
  const hfRefs = (setup.header || setup.design.watermark ? hfXml('header', setup.header, setup.headerAlign) : '') + (setup.footer ? hfXml('footer', setup.footer, setup.footerAlign) : '');
  const sect = `<w:sectPr>${hfRefs}<w:pgSz w:w="${pw}" w:h="${ph}"${setup.orient === 'landscape' ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${mt}" w:right="${mr}" w:bottom="${mb}" w:left="${ml}" w:header="720" w:footer="720" w:gutter="0"/>${pageBorders(setup.design)}${setup.lineNumbers !== 'none' ? `<w:lnNumType w:countBy="1" w:restart="${setup.lineNumbers === 'page' ? 'newPage' : 'continuous'}"/>` : ''}${setup.columns.n > 1 ? `<w:cols w:num="${setup.columns.n}" w:space="${Math.round(setup.columns.gap * 1440)}"${setup.columns.line ? ' w:sep="1"' : ''}/>` : ''}</w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">${setup.design.pageColor ? `<w:background w:color="${setup.design.pageColor.slice(1)}"/>` : ''}<w:body>${bodyXml}${sect}</w:body></w:document>`;

  const noteXml = (kind) => {
    const tag = kind === 'fn' ? 'footnote' : 'endnote';
    const sep = `<w:${tag} w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:${tag}><w:${tag} w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:${tag}>`;
    const body = notes[kind].map((nt) => `<w:${tag} w:id="${nt.id}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:${tag}Ref/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>${nt.runs}</w:p></w:${tag}>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${tag}s xmlns:w="${W}" xmlns:r="${R}">${sep}${body}</w:${tag}s>`;
  };
  const noteParts = [
    ...(notes.fn.length ? [{ name: 'footnotes.xml', rid: 'rId4', type: 'footnotes', xml: noteXml('fn') }] : []),
    ...(notes.en.length ? [{ name: 'endnotes.xml', rid: 'rId5', type: 'endnotes', xml: noteXml('en') }] : []),
  ];
  const exts = [...new Set(media.map((m) => m.ext))];
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>${noteParts.map((n) => `<Override PartName="/word/${n.name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${n.type}+xml"/>`).join('')}${hfParts.map((h) => `<Override PartName="/word/${h.name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${h.kind}+xml"/>`).join('')}</Types>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${noteParts.map((n) => `<Relationship Id="${n.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${n.type}" Target="${n.name}"/>`).join('')}${media.map((m) => `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join('')}${hfParts.map((h) => `<Relationship Id="${h.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${h.kind}" Target="${h.name}"/>`).join('')}${links.map((l) => `<Relationship Id="${l.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEsc(l.href)}" TargetMode="External"/>`).join('')}</Relationships>`;
  const blob = makeZip([
    { path: '[Content_Types].xml', data: contentTypes },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { path: 'word/document.xml', data: documentXml },
    { path: 'word/styles.xml', data: stylesXml(setup.design) },
    { path: 'word/settings.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}">${setup.review.track ? '<w:trackRevisions/>' : ''}${setup.review.protect.mode !== 'none' ? `<w:documentProtection w:edit="${{ readonly: 'readOnly', comments: 'comments', tracked: 'trackedChanges' }[setup.review.protect.mode]}" w:enforcement="1"/>` : ''}${setup.design.pageColor ? '<w:displayBackgroundShape/>' : ''}${setup.hyphenate ? '<w:autoHyphenation/>' : ''}${notes.fn.length ? '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>' : ''}${notes.en.length ? '<w:endnotePr><w:endnote w:id="-1"/><w:endnote w:id="0"/></w:endnotePr>' : ''}</w:settings>` },
    ...noteParts.map((n) => ({ path: `word/${n.name}`, data: n.xml })),
    { path: 'word/numbering.xml', data: numberingXml(nums) },
    { path: 'word/_rels/document.xml.rels', data: docRels },
    ...media.map((m) => ({ path: m.path, data: m.data })),
    ...hfParts.map((h) => ({ path: `word/${h.name}`, data: h.xml })),
  ]);
  return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

/** Word page borders (Design → Page Borders). */
function pageBorders(d) {
  const b = BORDERS[d.border];
  if (!b?.css) return '';
  const val = { solid: b.shadow ? 'single' : 'single', double: 'double', dashed: 'dashed', dotted: 'dotted' }[b.css];
  const sz = Math.round(b.w * 8);
  const side = (k) => `<w:${k} w:val="${val}" w:sz="${sz}" w:space="24" w:color="${d.borderColor.slice(1)}"${b.shadow ? ' w:shadow="1"' : ''}/>`;
  return `<w:pgBorders w:offsetFrom="page">${side('top')}${side('left')}${side('bottom')}${side('right')}</w:pgBorders>`;
}

/** Word's watermark: a semi-transparent WordArt text shape anchored in the header. */
function watermarkVml(d) {
  const formulas = ['sum #0 0 10800', 'prod #0 2 1', 'sum 21600 0 @1', 'sum 0 0 @2', 'sum 21600 0 @3', 'if @0 @3 0', 'if @0 21600 @1', 'if @0 0 @2', 'if @0 @4 21600', 'mid @5 @6', 'mid @8 @5', 'mid @7 @8', 'mid @6 @7', 'sum @6 0 @5']
    .map((e) => `<v:f eqn="${e}"/>`).join('');
  const type = `<v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:formulas>${formulas}</v:formulas><v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/><v:textpath on="t" fitshape="t"/><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype>`;
  const rot = d.wmLayout === 'diagonal' ? 'rotation:315;' : '';
  return `<w:r><w:pict>${type}<v:shape id="PowerPlusWaterMarkObject1" o:spid="_x0000_s2049" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:468pt;height:117pt;${rot}z-index:-251655168;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="silver" stroked="f"><v:fill opacity=".5"/><v:textpath style="font-family:&quot;Calibri&quot;;font-size:1pt" string="${xmlEsc(d.watermark)}"/></v:shape></w:pict></w:r>`;
}

/** Pixel size of a PNG / JPEG / GIF from its header bytes. */
function pngJpegSize(d, ext) {
  if (ext === 'png' && d.length > 24) return { w: (d[16] << 24) | (d[17] << 16) | (d[18] << 8) | d[19], h: (d[20] << 24) | (d[21] << 16) | (d[22] << 8) | d[23] };
  if (ext === 'gif' && d.length > 10) return { w: d[6] | (d[7] << 8), h: d[8] | (d[9] << 8) };
  if (ext === 'jpeg') {
    let i = 2;
    while (i + 9 < d.length) {
      if (d[i] !== 0xff) { i++; continue; }
      const mk = d[i + 1];
      if (mk >= 0xc0 && mk <= 0xc3) return { h: (d[i + 5] << 8) | d[i + 6], w: (d[i + 7] << 8) | d[i + 8] };
      i += 2 + ((d[i + 2] << 8) | d[i + 3]);
    }
  }
  return null;
}

/* ---------------- Printing ---------------- */

/** CSS shared by the editor page, the read-only view and printing (the paper's own look, not the app's). */
export const PAGE_CSS = `
.wd-body{font-family:var(--doc-font,'${DEFAULT_FONT}',Calibri,'Segoe UI',Arial,sans-serif);font-size:${DEFAULT_SIZE_PT}pt;line-height:var(--doc-line,1.16);color:#000;word-wrap:break-word;}
.wd-body p,.wd-body h1,.wd-body h2,.wd-body h3,.wd-body h4,.wd-body li,.wd-body blockquote{white-space:pre-wrap;}
.wd-body p{margin:0 0 var(--doc-after,8pt);}
.wd-body p.no-spacing{margin:0;line-height:1;}
.wd-body h1,.wd-body h2,.wd-body h3,.wd-body h4,.wd-body h5,.wd-body h6,.wd-body p.doc-title{font-family:var(--doc-hfont,inherit);}
.wd-body h1{font-size:20pt;font-weight:400;color:var(--doc-h,#0f4761);margin:18pt 0 4pt;}
.wd-body h2{font-size:16pt;font-weight:400;color:var(--doc-h,#0f4761);margin:8pt 0 4pt;}
.wd-body h3,.wd-body h4,.wd-body h5,.wd-body h6{font-size:14pt;font-weight:400;color:var(--doc-h,#0f4761);margin:8pt 0 4pt;}
.wd-body p.doc-title{font-size:28pt;letter-spacing:-0.5pt;line-height:1;margin:0 0 4pt;}
.wd-body p.doc-subtitle{font-size:14pt;color:#595959;letter-spacing:0.75pt;margin:0 0 8pt;}
.wd-body p.doc-quote,.wd-body blockquote{font-style:italic;color:#404040;text-align:center;margin:8pt 43pt;}
.wd-body p.doc-intense{font-style:italic;color:var(--doc-h,#0f4761);text-align:center;border-top:1px solid var(--doc-h,#0f4761);border-bottom:1px solid var(--doc-h,#0f4761);padding:10pt 0;margin:18pt 43pt;}
.wd-body ul,.wd-body ol{margin:0 0 8pt;padding-left:36pt;}
.wd-body li{margin:0;}
.wd-body li>ul,.wd-body li>ol{margin:0;}
.wd-body ul ul{list-style-type:circle;} .wd-body ul ul ul{list-style-type:square;}
.wd-body table{border-collapse:collapse;width:100%;margin:0 0 8pt;table-layout:fixed;}
.wd-body td,.wd-body th{border:1px solid #000;padding:2pt 5pt;vertical-align:top;min-width:24px;}
.wd-body td>p:last-child,.wd-body th>p:last-child{margin-bottom:0;}
.wd-body img{max-width:100%;height:auto;}
.wd-body a{color:#467886;text-decoration:underline;}
.wd-body hr{border:0;border-top:1px solid #000;margin:6pt 0;}
.wd-body pre{font-family:Consolas,'Courier New',monospace;font-size:10.5pt;white-space:pre-wrap;margin:0 0 8pt;}
.wd-body .page-break{break-after:page;page-break-after:always;height:0;}
.wd-body .fx-shadow{text-shadow:1px 1px 2px rgba(0,0,0,.45);}
.wd-body .fx-outline{-webkit-text-stroke:1px currentColor;color:transparent !important;}
.wd-body .fx-glow{text-shadow:0 0 6px rgba(21,101,192,.7);}
.wd-body .doc-cover{min-height:6in;display:flex;flex-direction:column;justify-content:center;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.wd-body .cover-kicker{font-size:11pt;letter-spacing:1pt;text-transform:uppercase;color:#156082;margin:0 0 10pt;}
.wd-body .cover-meta{font-size:12pt;color:#404040;margin:24pt 0 0;}
.wd-body .cover-classic{border-left:6px solid #156082;padding-left:20pt;}
.wd-body .cover-banded{justify-content:flex-start;}
.wd-body .cover-banded .cover-kicker{background:#156082;color:#fff;padding:28pt 20pt;margin:0 0 48pt;font-size:13pt;}
.wd-body .cover-bold{background:#0E2841;color:#fff;padding:40pt 32pt;}
.wd-body .cover-bold .cover-kicker{color:#9cc9e6;} .wd-body .cover-bold .doc-subtitle,.wd-body .cover-bold .cover-meta{color:#c9d6e3;}
.wd-body .doc-textbox{border:1px solid #000;padding:6pt 9pt;margin:0 0 8pt;}
.wd-body .doc-textbox>p:last-child{margin-bottom:0;}
.wd-body .doc-textbox.tb-sidebar{float:right;width:38%;margin:0 0 8pt 12pt;border:0;border-left:4px solid #156082;background:#e8f1f7;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.wd-body .doc-textbox.tb-quote{border:0;border-top:2px solid #156082;border-bottom:2px solid #156082;text-align:center;font-size:15pt;font-style:italic;color:#156082;padding:10pt 18pt;}
.wd-body p.doc-video{border:1px solid #c8d1da;border-radius:6px;padding:10pt 12pt;background:#f5f8fb;}
.wd-body p.doc-video a{text-decoration:none;font-weight:600;}
.wd-body .doc-comment{background:#fdecc8;border-bottom:2px solid #e0a526;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.wd-body .doc-esign{display:inline-block;min-width:1.4in;padding:1pt 6pt;border:1px dashed #b07d00;border-radius:3px;background:#fff4cc;color:#7a5700;font-size:10pt;line-height:1.5;white-space:nowrap;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.wd-body .doc-sigline{width:3.2in;margin:24pt 0 8pt;}
.wd-body .doc-sigline p{margin:0;}
.wd-body .doc-sigline .sig-x{font-size:18pt;padding-top:18pt;border-bottom:1px solid #000;}
.wd-body .doc-sigline .sig-name{margin-top:3pt;}
.wd-body .doc-sigline .sig-title{color:#404040;}
.wd-body p.dc-drop::first-letter,.wd-body p.dc-margin::first-letter{float:left;font-size:3.3em;line-height:0.82;padding:3pt 5pt 0 0;}
.wd-body p.dc-margin::first-letter{margin-left:-0.85em;}
.wd-body .wa-1{color:#156082;font-weight:700;text-shadow:2px 2px 2px rgba(0,0,0,.25);}
.wd-body .wa-2{color:#fff;font-weight:700;-webkit-text-stroke:1.2px #E97132;text-shadow:2px 2px 3px rgba(0,0,0,.3);}
.wd-body .wa-3{font-weight:700;background:linear-gradient(180deg,#5ab3e3,#0E2841);-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.wd-body .wa-4{color:#E97132;font-weight:700;text-shadow:0 0 8px rgba(233,113,50,.55);}
.wd-body .wa-5{color:#000;font-weight:700;text-shadow:3px 3px 0 #bfbfbf;}
.wd-body .wa-6{color:transparent;font-weight:700;-webkit-text-stroke:1.4px #A02B93;}
.wd-body .cover-kicker{color:var(--doc-a,#156082);} .wd-body .cover-classic{border-left-color:var(--doc-a,#156082);}
.wd-body .cover-banded .cover-kicker{background:var(--doc-a,#156082);color:#fff;} .wd-body .cover-bold{background:var(--doc-h,#0E2841);}
.wd-body .doc-textbox.tb-sidebar{border-left-color:var(--doc-a,#156082);} .wd-body .doc-textbox.tb-quote{color:var(--doc-a,#156082);border-color:var(--doc-a,#156082);}
.wd-body.ss-bold h1,.wd-body.ss-bold h2{font-weight:700;} .wd-body.ss-bold p.doc-title{font-weight:700;color:var(--doc-h);}
.wd-body.ss-elegant p.doc-title{text-transform:uppercase;letter-spacing:3pt;font-size:24pt;border-bottom:1px solid var(--doc-h);padding-bottom:4pt;}
.wd-body.ss-elegant h1,.wd-body.ss-elegant h2{text-transform:uppercase;letter-spacing:1.5pt;font-size:13pt;color:#000;}
.wd-body.ss-simple p.doc-title{color:var(--doc-a);} .wd-body.ss-simple h1{color:var(--doc-a);font-size:16pt;} .wd-body.ss-simple h2{color:var(--doc-a);font-size:13pt;}
.wd-body.ss-casual h1,.wd-body.ss-casual h2{text-transform:uppercase;font-weight:700;font-size:12pt;color:#000;letter-spacing:.5pt;}
.wd-body.ss-centered p.doc-title,.wd-body.ss-centered h1,.wd-body.ss-centered h2{text-align:center;} .wd-body.ss-centered p.doc-title{text-transform:uppercase;letter-spacing:1pt;}
.wd-body.ss-distinctive h1{font-weight:700;font-size:15pt;border-bottom:2px solid var(--doc-a);padding-bottom:2pt;} .wd-body.ss-distinctive h2{font-variant:small-caps;font-weight:700;}
.wd-body.ss-lines p.doc-title{border-bottom:1px solid #000;padding-bottom:4pt;} .wd-body.ss-lines h1{border-bottom:1px solid #bfbfbf;padding-bottom:2pt;}
.wd-body.ss-minimalist p.doc-title{color:#404040;font-weight:300;} .wd-body.ss-minimalist h1,.wd-body.ss-minimalist h2{font-variant:small-caps;color:#404040;font-size:14pt;}
.wd-body.ss-shaded h1{background:var(--doc-h);color:#fff;padding:3pt 6pt;font-size:14pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.wd-body.ss-shaded h2{background:color-mix(in srgb,var(--doc-a) 18%,#fff);padding:2pt 6pt;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.wd-body.hyph{-webkit-hyphens:auto;hyphens:auto;}
.wd-body ins.rev-ins{color:#b4009e;text-decoration:underline;text-decoration-color:currentColor;}
.wd-body del.rev-del{color:#d13438;text-decoration:line-through;}
.wd-body.mk-simple del.rev-del,.wd-body.mk-none del.rev-del,.wd-body.mk-original ins.rev-ins{display:none;}
.wd-body.mk-simple ins.rev-ins,.wd-body.mk-none ins.rev-ins,.wd-body.mk-original del.rev-del{color:inherit;text-decoration:none;}
.wd-body.mk-simple :is(p,li,h1,h2,h3,h4,td,th):has(ins.rev-ins,del.rev-del){box-shadow:-14px 0 0 -12px #d13438;}
.wd-body.mk-none .doc-comment,.wd-body.mk-original .doc-comment,.wd-body.mk-nocomments .doc-comment{background:none;border-bottom:0;}
.wd-body .doc-comment[data-resolved="1"]{background:none;border-bottom:1px dotted #b0b0b0;}
.wd-body .doc-toc,.wd-body .doc-tof,.wd-body .doc-toa,.wd-body .doc-index,.wd-body .doc-biblio{margin:0 0 12pt;}
.wd-body .toc-title,.wd-body .biblio-title{font-family:var(--doc-hfont,inherit);font-size:16pt;color:var(--doc-h,#0f4761);margin:12pt 0 6pt;}
.wd-body .toc-1,.wd-body .toc-2,.wd-body .toc-3,.wd-body .tof-entry,.wd-body .toa-entry{display:flex;align-items:baseline;gap:4pt;margin:0 0 3pt;}
.wd-body .toc-1{font-weight:600;} .wd-body .toc-2{padding-left:14pt;} .wd-body .toc-3{padding-left:28pt;}
.wd-body .doc-toc a,.wd-body .doc-tof a{color:inherit;text-decoration:none;}
.wd-body .toc-dots{flex:1;min-width:12pt;border-bottom:1px dotted #000;transform:translateY(-3pt);}
.wd-body .toc-pg{flex:none;}
.wd-body .fn-ref a,.wd-body .en-ref a,.wd-body a.fn-back{color:inherit;text-decoration:none;}
.wd-body .doc-notes{position:relative;margin-top:18pt;padding-top:6pt;}
.wd-body .doc-notes::before{content:'';position:absolute;top:0;left:0;width:2in;border-top:1px solid #000;}
.wd-body .fn-note{font-size:10pt;margin:0 0 3pt;}
.wd-body a.fn-back{vertical-align:super;font-size:.75em;margin-right:3pt;}
.wd-body .doc-caption{font-size:9pt;font-style:italic;color:var(--doc-h,#0f4761);margin:4pt 0 10pt;}
.wd-body .doc-xe,.wd-body .doc-ta{display:none;}
.wd-body .doc-index{column-count:2;column-gap:.4in;}
.wd-body .index-letter{font-weight:700;margin:8pt 0 2pt;break-after:avoid;} .wd-body .index-entry{margin:0;} .wd-body .index-sub{margin:0;padding-left:14pt;}
.wd-body .toa-cat{font-weight:700;margin:10pt 0 4pt;}
.wd-body .biblio-entry{padding-left:.5in;text-indent:-.5in;margin:0 0 6pt;}
.wd-body table.label-sheet{width:auto;margin:0;}
.wd-body table.label-sheet td{border:0;padding:.04in .12in;overflow:hidden;vertical-align:middle;}
.wd-body table.label-sheet td>p{margin:0;}
.wd-body .col-break{break-after:column;height:0;}
.wd-body img.wrap-left{float:left;margin:2pt 10pt 6pt 0;}
.wd-body img.wrap-right{float:right;margin:2pt 0 6pt 10pt;}
.wd-body img.wrap-tb{display:block;margin:6pt auto;}
.wd-body img.wrap-behind{position:absolute;z-index:-1;}
.wd-body img.wrap-front{position:absolute;z-index:3;}
.wd-body img.obj-hidden{visibility:hidden;}
.wd-body.ie-subtle img{box-shadow:0 3px 8px rgba(0,0,0,.3);}
.wd-body.ie-soft img{border-radius:12px;box-shadow:0 0 10px rgba(0,0,0,.18);}
.wd-body.ie-framed img{border:6px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.35);}
.wd-body.ie-outline img{border:2px solid var(--doc-a);padding:2px;}
`;

/** Open the browser's print dialog (also "Save as PDF") for a document. */
export function printDoc(html, title = 'Document') {
  const { setup, body } = splitDoc(html);
  const { w, h } = pageInches(setup);
  const [mt, mr, mb, ml] = marginsOf(setup);
  const docTitle = String(title).replace(/\.[^.]+$/, '');
  // {PAGE} and {NUMPAGES} become the print counters; other text is a quoted CSS string.
  const cssContent = (t) => String(t).split(/(\{PAGE\}|\{NUMPAGES\})/).filter(Boolean)
    .map((part) => (part === '{PAGE}' ? 'counter(page)' : part === '{NUMPAGES}' ? 'counter(pages)' : `"${hfFill(part, { title: docTitle }).replace(/["\\]/g, '\\$&')}"`)).join(' ');
  const box = (where, t, align) => (t ? `@${where}-${align}{content:${cssContent(t)};font:9pt '${DEFAULT_FONT}',Calibri,Arial,sans-serif;color:#444;}` : '');
  const margins = box('top', setup.header, setup.headerAlign) + box('bottom', setup.footer, setup.footerAlign);
  // Design: theme variables, page colour, and a watermark / page border repeated on every printed page (fixed elements).
  const dz = setup.design;
  const pw = w * 96; const ph = h * 96;
  const wm = dz.watermark ? `<div style="position:fixed;left:50%;top:50%;transform:translate(-50%,-50%)${dz.wmLayout === 'diagonal' ? ' rotate(-45deg)' : ''};font:700 ${watermarkSize(dz.watermark, pw, ph, dz.wmLayout)}px '${DEFAULT_FONT}',Calibri,Arial,sans-serif;color:rgba(128,128,128,.32);white-space:nowrap;z-index:-1;">${esc(dz.watermark)}</div>` : '';
  const bd = BORDERS[dz.border];
  const border = bd?.css ? `<div style="position:fixed;top:${0.33 - mt}in;bottom:${0.33 - mb}in;left:${0.33 - ml}in;right:${0.33 - mr}in;border:${bd.w}pt ${bd.css} ${dz.borderColor};${bd.shadow ? `box-shadow:4px 4px 0 ${dz.borderColor};` : ''}z-index:-1;"></div>` : '';
  const pageBg = dz.pageColor ? `html,body{background:${dz.pageColor} !important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}` : '';
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const d = frame.contentDocument;
  d.open();
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${w}in ${h}in;margin:${mt}in ${mr}in ${mb}in ${ml}in;${margins}}html,body{margin:0;background:#fff;}${PAGE_CSS}.wd-body .page-break{border:0;}.wd-body .doc-comment{background:none;border:0;}*{-webkit-print-color-adjust:exact;print-color-adjust:exact;}${pageBg}</style></head><body>${wm}${border}<div class="wd-body ${designClass(dz)}${setup.hyphenate ? ' hyph' : ''}" lang="en" style="${(cssVarText(designVars(dz)) + (setup.columns.n > 1 ? `;column-count:${setup.columns.n};column-gap:${setup.columns.gap}in${setup.columns.line ? ';column-rule:1px solid #000' : ''}` : '')).replace(/"/g, '&quot;')}">${sanitizeHtml(body)}</div></body></html>`);
  d.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.addEventListener('afterprint', done);
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(done, 60000); }, 150);
}
