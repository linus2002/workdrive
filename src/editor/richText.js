// Rich documents: a document's formatted body is kept as sanitized HTML in `item.html`, with a plain-text copy in
// `item.content` (search, compare, card previews and older code keep reading that). This module converts between
// that HTML, plain text and real Word (.docx) files, and decides which HTML is allowed in at all.
//
// The stored HTML is: <div class="wd-doc" data-size=… data-orient=… data-margins=…>…body…</div>
// where the wrapper carries the page setup (Layout tab) and the body holds paragraphs, lists, tables and images.

import { makeZip } from '../utils/exporters';
import { readZip } from '../utils/zip';
import { validSources, CITE_STYLES, toRoman } from './refs';
import { DEFAULT_MERGE, validMerge, mfLabel } from './mail';
import { DEFAULT_DESIGN, validDesign, isDefaultDesign, designVars, designClass, cssVarText, watermarkSize, COLOR_SETS, FONT_SETS, SPACING, BORDERS } from './design';
import { shrinkPicture, dataUrlBytes } from './images';
import { t } from '../i18n/core';
import { isShapeId, shapeColor, shapeFlip, offsetPx, rotationDeg, parseShapeDocName, shapeDocName, holdsText, shapeVAlign, SHAPE_TEXT_INSET, SHAPE_PRST, shapeOfPrst, SHAPE_FILL, SHAPE_LINE, textColorFor } from './shapeAttrs';
import { shapeColors } from './drawingColor';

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
// New documents are A4 (measurements are shown in cm); imported Word files keep their own paper size.
export const DEFAULT_SETUP = { size: 'a4', orient: 'portrait', margins: 'normal', header: '', headerAlign: 'center', footer: '', footerAlign: 'center', design: { ...DEFAULT_DESIGN },
  sizeCustom: { w: 8.27, h: 11.69 }, marginsCustom: [1, 1, 1, 1], columns: { n: 1, gap: 0.5, line: false }, lineNumbers: 'none', hyphenate: false, sources: [], citeStyle: 'apa', merge: { ...DEFAULT_MERGE },
  review: { track: false, lock: null, protect: { mode: 'none', hash: null }, lang: 'en-US', noProof: false }, importNotes: [], text: {}, comments: {} };
export const DEFAULT_FONT = 'Aptos';
export const DEFAULT_SIZE_PT = 12;

/** Page width and height in inches for a setup. */
export function pageInches(setup) {
  const s = setup.size === 'custom' && setup.sizeCustom ? setup.sizeCustom : PAGE_SIZES[setup.size] || PAGE_SIZES[DEFAULT_SETUP.size];
  return setup.orient === 'landscape' ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

const ALIGNS = ['left', 'center', 'right'];
// Control characters never belong in a header/footer (they're also illegal in Word's XML).
// eslint-disable-next-line no-control-regex
const hfText = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\ufffe\uffff]/g, '').slice(0, 300);
/** A quoted CSS string for any text. Quotes, backslashes, markup characters and controls become \hex escapes, so the text can't end the string, the rule or the <style> element. */
// eslint-disable-next-line no-control-regex
export const cssString = (t) => `"${String(t).replace(/[\u0000-\u001f\u007f-\u009f"'\\<>&]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
// Header and footer text may hold the fields {PAGE}, {NUMPAGES}, {DATE} and {TITLE}.
const validSetup = (o = {}) => ({
  size: PAGE_SIZES[o.size] || o.size === 'custom' ? o.size : DEFAULT_SETUP.size,
  orient: o.orient === 'landscape' ? 'landscape' : 'portrait',
  margins: MARGINS[o.margins] || o.margins === 'custom' ? o.margins : DEFAULT_SETUP.margins,
  sizeCustom: { w: num(o.sizeCustom?.w, 1, 22, 8.27), h: num(o.sizeCustom?.h, 1, 22, 11.69) },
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
  // What a .docx import couldn't keep (shown once when the file is opened for editing; never written to Word).
  importNotes: (Array.isArray(o.importNotes) ? o.importNotes : typeof o.importNotes === 'string' ? parseJson(o.importNotes) || [] : []).slice(0, 30).map((x) => String(x).slice(0, 200)),
  text: validText(typeof o.text === 'string' ? parseJson(o.text) : o.text),
  comments: validComments(typeof o.comments === 'string' ? parseJson(o.comments) : o.comments),
});
/**
 * Body text defaults a Word file brought (its Normal style and document defaults), when they differ from the
 * design's: font, size (pt), space before / after (pt), line spacing (multiple) or exact line height (pt).
 */
function validText(t) {
  const o = t && typeof t === 'object' ? t : {};
  const out = {};
  if (typeof o.font === 'string' && /^[\w\s-]{1,60}$/.test(o.font.trim())) out.font = o.font.trim();
  if (Number(o.size) >= 4 && Number(o.size) <= 96) out.size = num(o.size, 4, 96, 12);
  for (const k of ['before', 'after']) if (o[k] != null && Number.isFinite(Number(o[k]))) out[k] = num(o[k], 0, 200, 0);
  if (Number(o.line) > 0) out.line = num(o.line, 0.5, 5, 1);
  else if (Number(o.lineExact) > 0) out.lineExact = num(o.lineExact, 1, 200, 12);
  return out;
}
/**
 * Comment threads, kept with the page setup rather than in the paragraph (so two people replying to one comment,
 * or one resolving it while another replies, both count — see docCollab.js mergeHead): comment id → { r: replies
 * by reply id → { a: author, t: text, at: time }, done: resolved }. The comment itself (its text, author and the
 * text it is on) stays on the highlighted text.
 */
function validComments(c) {
  const out = {};
  if (!c || typeof c !== 'object' || Array.isArray(c)) return out;
  for (const [cid, v] of Object.entries(c).slice(0, 5000)) {
    if (!/^[\w-]{1,40}$/.test(cid) || !v || typeof v !== 'object') continue;
    const r = {};
    for (const [rid, x] of Object.entries(v.r && typeof v.r === 'object' ? v.r : {}).slice(0, 1000)) {
      if (!/^[\w-]{1,40}$/.test(rid) || !x || typeof x !== 'object') continue;
      r[rid] = { a: String(x.a || '').slice(0, 120), t: String(x.t || '').slice(0, COMMENT_MAX), at: Number(x.at) || 0 };
    }
    out[cid] = { r, done: !!v.done };
  }
  return out;
}
/** Longest comment or reply kept (Word has no limit; this only stops a runaway paste). */
export const COMMENT_MAX = 100000;
/** Replies from older documents, kept in the comment's data-replies attribute: in the same shape, with ids. */
export function legacyReplies(json) {
  let arr = [];
  try { arr = JSON.parse(json || '[]'); } catch { return {}; }
  const out = {};
  (Array.isArray(arr) ? arr : []).slice(0, 1000).forEach((x, i) => { if (x && typeof x === 'object') out[`l${i}`] = { a: String(x.a || '').slice(0, 120), t: String(x.t || '').slice(0, COMMENT_MAX), at: Number(x.at) || 0 }; });
  return out;
}
/**
 * A comment's replies (oldest first) and whether it is resolved: from the page setup's threads, or — for comments
 * no one has replied to or resolved since — from the attributes older documents kept on the highlighted text.
 */
export function commentThread(setup, cid, span = null) {
  const own = setup?.comments?.[cid];
  const r = own ? own.r : legacyReplies(span?.getAttribute?.('data-replies'));
  const replies = Object.entries(r).map(([id, x]) => ({ id, ...x })).sort((x, y) => (x.at - y.at) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return { replies, resolved: own ? !!own.done : span?.getAttribute?.('data-resolved') === '1' };
}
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
    return { setup: validSetup({ ...parseJson(unesc(attr('layout')) || 'null'), ...parseJson(unesc(attr('refs')) || 'null'), merge: parseJson(unesc(attr('merge')) || 'null'), review: parseJson(unesc(attr('review')) || 'null'), size: attr('size'), orient: attr('orient'), margins: attr('margins'), header: unesc(attr('header')), headerAlign: attr('header-align'), footer: unesc(attr('footer')), footerAlign: attr('footer-align'), design: unesc(attr('design')), importNotes: unesc(attr('import-notes')), text: unesc(attr('text')), comments: unesc(attr('comments')) }), body: m[2] };
  }
  const doc = parseHtml(html);
  const root = doc.body.firstElementChild;
  if (root && root.classList.contains('wd-doc') && doc.body.children.length === 1) {
    const d = root.dataset;
    return { setup: validSetup({ ...parseJson(d.layout || 'null'), ...parseJson(d.refs || 'null'), merge: parseJson(d.merge || 'null'), review: parseJson(d.review || 'null'), size: d.size, orient: d.orient, margins: d.margins, header: d.header, headerAlign: d.headerAlign, footer: d.footer, footerAlign: d.footerAlign, design: d.design, importNotes: d.importNotes, text: d.text, comments: d.comments }), body: root.innerHTML };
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
  const notes = s.importNotes.length ? ` data-import-notes="${esc(JSON.stringify(s.importNotes))}"` : '';
  const text = Object.keys(s.text).length ? ` data-text="${esc(JSON.stringify(s.text))}"` : '';
  const comments = Object.keys(s.comments).length ? ` data-comments="${esc(JSON.stringify(s.comments))}"` : '';
  return `<div class="wd-doc" data-size="${s.size}" data-orient="${s.orient}" data-margins="${s.margins}"${hf}${design}${layout}${text}${refs}${merge}${review}${comments}${notes}>${body || ''}</div>`;
}

/* ---------------- Sanitizing ---------------- */

// Tags kept as they are. Anything else is unwrapped (its text stays), except DROP tags whose contents go too.
const KEEP = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'span', 'a', 'img', 'div', 'code', 'mark', 'small', 'big']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'head', 'meta', 'link', 'title', 'svg', 'math', 'template', 'noscript', 'canvas', 'audio', 'video', 'form', 'input', 'button', 'select', 'textarea', 'xml']);
const CLASSES = new Set(['no-spacing', 'doc-conflict', 'doc-title', 'doc-subtitle', 'doc-quote', 'doc-intense', 'page-break', 'fx-shadow', 'fx-outline', 'fx-glow',
  // Slides: slide number and date fields (kept live)
  'pp-fld-sn', 'pp-fld-dt',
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
  'rev-ins', 'rev-del', 'rev-block', 'rev-split', 'rev-gone',
  // Presentation tables: table styles and Table Style Options.
  'pp-tbl', 'ts-plain', 'ts-light1', 'ts-light2', 'ts-medium2', 'ts-medium2b', 'ts-medium4', 'ts-dark1', 'ts-themed', 'tb-hdr', 'tb-total', 'tb-band', 'tb-first', 'tb-last', 'tb-bandc']);
// Generated blocks and fields are kept whole; only the References commands change them.
const LOCKED = /(^| )(doc-toc|doc-biblio|doc-tof|doc-index|doc-toa|doc-cite|doc-xe|doc-ta|fn-ref|en-ref|doc-mf)( |$)/;
const SAFE_ID = /^[A-Za-z][\w-]{0,63}$/;
/** Word's own bookmarks (_Toc…, _Ref…, _GoBack) start with "_", which an id here can't: they get a "w" in front. */
const wordName = (nm) => (/^_[\w-]/.test(nm) ? `w${nm}` : nm);
const STYLE_PROPS = new Set(['font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line', 'color', 'background-color',
  'text-align', 'line-height', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'text-indent', 'padding-left', 'vertical-align', 'list-style-type',
  'border-top', 'border-bottom', 'border-left', 'border-right', 'width', 'height', 'padding-top', 'padding-right', 'padding-bottom', 'letter-spacing', 'text-transform', 'white-space']);
// A style value may only hold plain tokens: no url(), expression(), escapes or markup.
const SAFE_VALUE = /^[#\w\s.,%'"()+-]*$/;
const UNSAFE_VALUE = /url\s*\(|expression|javascript|@import|\\/i;
const SAFE_IMG = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;
const SAFE_HREF = /^(https?:|mailto:|tel:|#)/i;

const SIDES = ['top', 'right', 'bottom', 'left'];
const fourWay = (v) => { const p = String(v).trim().split(/\s+(?![^(]*\))/); return [p[0], p[1] ?? p[0], p[2] ?? p[0], p[3] ?? p[1] ?? p[0]]; };
/**
 * The browser writes cell / paragraph borders and padding as shorthands ("border: none", "border-width: …;
 * border-style: …", "padding: 2pt 5pt") when all sides match: they become the per-side properties kept here.
 */
function expandShorthands(style) {
  const decls = [];
  const side = {}; // side → { w, s, c }
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const value = decl.slice(i + 1).trim();
    let m;
    if (prop === 'padding') fourWay(value).forEach((v, k) => decls.push(`padding-${SIDES[k]}: ${v}`));
    else if (prop === 'border' || SIDES.some((s) => prop === `border-${s}`)) {
      const sides = prop === 'border' ? SIDES : [prop.slice(7)];
      const parts = value.split(/\s+(?![^(]*\))/);
      const s = parts.find((x) => /^(none|hidden|solid|double|dashed|dotted|groove|ridge|inset|outset)$/i.test(x));
      const w = parts.find((x) => /^[\d.]+(px|pt|em|in|cm|mm)?$|^(thin|medium|thick)$/i.test(x));
      const c = parts.find((x) => x !== s && x !== w);
      for (const sd of sides) side[sd] = { w, s, c };
    } else if ((m = /^border-(width|style|color)$/.exec(prop))) fourWay(value).forEach((v, k) => { (side[SIDES[k]] ||= {})[m[1][0]] = v; });
    else if ((m = /^border-(top|right|bottom|left)-(width|style|color)$/.exec(prop))) (side[m[1]] ||= {})[m[2][0]] = value;
    else decls.push(`${prop}: ${value}`);
  }
  for (const [sd, b] of Object.entries(side)) {
    if (/^(none|hidden)$/i.test(b.s || '') || b.w === '0' || b.w === '0px') decls.push(`border-${sd}: none`);
    else if (b.s || b.w || b.c) decls.push(`border-${sd}: ${[b.w || '1px', b.s || 'solid', b.c && b.c !== 'currentcolor' ? b.c : '#000000'].join(' ')}`);
  }
  return decls.join(';');
}

/** A picture's own placement (floating pictures and shapes): left / top in px, a turn in degrees. Nothing else. */
function imgPlacement(prop, value) {
  if (prop === 'left' || prop === 'top') { const n = offsetPx(value); return n == null ? null : `${n}px`; }
  if (prop === 'transform') { const n = rotationDeg(value); return n == null ? null : `rotate(${n}deg)`; }
  return null;
}

function cleanStyle(style, tag = '') {
  if (!style) return '';
  if (/(^|;)\s*(padding|border(-(width|style|color))?|border-(top|right|bottom|left)(-(width|style|color))?)\s*:/i.test(style)) style = expandShorthands(style);
  const out = [];
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const value = decl.slice(i + 1).trim().replace(/\s*!important$/i, '');
    if (tag === 'img' && (prop === 'left' || prop === 'top' || prop === 'transform')) { const v = imgPlacement(prop, value); if (v) out.push(`${prop}: ${v}`); continue; }
    if (!STYLE_PROPS.has(prop) || !value || !SAFE_VALUE.test(value) || UNSAFE_VALUE.test(value)) continue;
    if (prop === 'background-color' && /^(transparent|initial|inherit|rgba\(0,\s*0,\s*0,\s*0\))$/i.test(value)) continue;
    out.push(`${prop}: ${value}`);
  }
  return out.join('; ');
}

/*
 * A shape with text in it (Shape Format → Add Text): <span class="wd-shape-box"> holds the shape's picture and its
 * text. The box carries the placement (wrapping class, left / top, turn) so the text moves and turns with the shape;
 * the picture keeps its size and what it is drawn from. The text holds inline content only.
 */
const SHAPE_TEXT_PROPS = new Set(['color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line', 'vertical-align']);
const SHAPE_INLINE = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'span']);
const SHAPE_BLOCKS = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'tr']);
const SHAPE_SKIP = new Set(['img', 'table', 'hr', 'iframe', 'video', 'audio', 'svg', 'object', 'embed', 'del']);
const textStyle = (style, align) => cleanStyle(style).split('; ').filter((d) => {
  const prop = d.split(':')[0];
  return SHAPE_TEXT_PROPS.has(prop) || (align && prop === 'text-align' && /^text-align: (left|center|right|justify)$/.test(d));
}).join('; ');
function cleanShapeText(src, doc, out) {
  let after = null; // the line break put after a paragraph read in (taken out again if nothing follows)
  for (const n of [...src.childNodes]) {
    if (n.nodeType === 3) {
      // Lines typed in the shape (the browser writes Enter there as a new-line character): line breaks.
      n.nodeValue.replace(/\u200B/g, '').split('\n').forEach((x, i) => { if (i) out.appendChild(doc.createElement('br')); if (x) out.appendChild(doc.createTextNode(x)); });
      continue;
    }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName.toLowerCase();
    if (DROP.has(tag) || SHAPE_SKIP.has(tag) || /^(v|w|m):/.test(tag) || n.classList.contains('fn-ref') || n.classList.contains('en-ref')) continue;
    if (tag === 'br') { out.appendChild(doc.createElement('br')); continue; }
    if (SHAPE_BLOCKS.has(tag)) { // a paragraph pasted or read in: its own line
      if (out.lastChild && out.lastChild.nodeName !== 'BR') out.appendChild(doc.createElement('br'));
      cleanShapeText(n, doc, out);
      if (out.lastChild && out.lastChild.nodeName !== 'BR') { after = doc.createElement('br'); out.appendChild(after); }
      continue;
    }
    if (!SHAPE_INLINE.has(tag)) { cleanShapeText(n, doc, out); continue; } // unwrapped: its text stays
    const el = doc.createElement(tag);
    const css = textStyle(n.getAttribute('style'));
    if (css) el.setAttribute('style', css);
    cleanShapeText(n, doc, el);
    if (el.firstChild || css) out.appendChild(el);
  }
  if (after && out.lastChild === after) after.remove();
}
function cleanShapeBox(n, doc, out) {
  const img = [...n.children].find((c) => c.tagName === 'IMG');
  const text = [...n.children].find((c) => c.tagName === 'SPAN' && c.classList.contains('wd-shape-text'));
  const kept = (n.getAttribute('class') || '').split(/\s+/).filter((c) => /^(wrap-(left|right|tb|behind|front)|obj-hidden)$/.test(c));
  const place = [];
  for (const decl of (n.getAttribute('style') || '').split(';')) {
    const i = decl.indexOf(':');
    const prop = decl.slice(0, i).trim().toLowerCase();
    if (i < 0 || !['left', 'top', 'transform'].includes(prop)) continue;
    const v = imgPlacement(prop, decl.slice(i + 1).trim());
    if (v) place.push(`${prop}: ${v}`);
  }
  // Not a shape (or no picture to draw it): its pieces are kept as ordinary content.
  if (!img || !holdsText(img.getAttribute('data-shape')) || !SAFE_IMG.test(img.getAttribute('src') || '')) { cleanNode(n, doc, out); return; }
  const pic = doc.createElement('span');
  const bare = img.cloneNode(false);
  bare.removeAttribute('class');
  bare.removeAttribute('style');
  cleanNode({ childNodes: [bare] }, doc, pic);
  const im = pic.firstChild;
  if (!im) return;
  if (!text) { // no text: the plain shape picture, as shapes without text are kept
    if (kept.length) im.setAttribute('class', kept.join(' '));
    if (place.length) im.setAttribute('style', place.join('; '));
    out.appendChild(im);
    return;
  }
  const box = doc.createElement('span');
  box.setAttribute('class', ['wd-shape-box', ...kept].join(' '));
  if (place.length) box.setAttribute('style', place.join('; '));
  const va = shapeVAlign(n.getAttribute('data-valign'));
  if (va) box.setAttribute('data-valign', va);
  box.setAttribute('contenteditable', 'false');
  box.appendChild(im);
  const ts = doc.createElement('span');
  ts.setAttribute('class', 'wd-shape-text');
  const css = textStyle(text.getAttribute('style'), true);
  if (css) ts.setAttribute('style', css);
  cleanShapeText(text, doc, ts);
  box.appendChild(ts);
  out.appendChild(box);
}

function cleanNode(src, doc, out) {
  for (const n of [...src.childNodes]) {
    if (n.nodeType === 3) { out.appendChild(doc.createTextNode(n.nodeValue.replace(/\u200B/g, ''))); continue; }
    if (n.nodeType !== 1) continue; // comments (Word's <!--[if …]>), processing instructions
    let tag = n.tagName.toLowerCase();
    if (DROP.has(tag) || /^(v|w|m):/.test(tag)) continue; // Word's VML shapes and field markup (o:p is just unwrapped)
    if (tag === 'span' && n.classList.contains('wd-shape-box')) { cleanShapeBox(n, doc, out); continue; }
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
    const css = cleanStyle(n.getAttribute('style'), tag);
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
    // Live co-editing: each top-level paragraph keeps its block id (see src/editor/docCollab.js).
    const bid = n.getAttribute('data-bid');
    if (bid && /^[\w-]{1,40}$/.test(bid)) el.setAttribute('data-bid', bid);
    if (tag === 'span' && el.classList.contains('doc-comment')) {
      const cid = n.getAttribute('data-cid');
      if (/^[\w-]{1,40}$/.test(cid || '')) el.setAttribute('data-cid', cid);
      el.setAttribute('data-comment', (n.getAttribute('data-comment') || '').slice(0, COMMENT_MAX));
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
      // Replies and "resolved" of older documents (newer ones keep them with the page setup: see commentThread).
      const rp = n.getAttribute('data-replies');
      if (rp) { const list = Object.values(legacyReplies(rp)); if (list.length) el.setAttribute('data-replies', JSON.stringify(list)); }
      if (n.getAttribute('data-resolved') === '1') el.setAttribute('data-resolved', '1');
    }
    // Word list numbering: the list (or numbered heading) it belongs to, and how its numbers are written.
    if (/^(ol|ul|h[1-6]|p)$/.test(tag)) {
      const num = n.getAttribute('data-num');
      if (/^[\w-]{1,24}$/.test(num || '')) el.setAttribute('data-num', num);
      const lt = n.getAttribute('data-lt');
      if (lt && LIST_SPEC.test(lt)) el.setAttribute('data-lt', lt);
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
      // A shape keeps what it is drawn from (Insert → Shapes), so it can be drawn again at a new size or colour.
      const shape = n.getAttribute('data-shape');
      if (isShapeId(shape)) {
        el.setAttribute('data-shape', shape);
        for (const a of ['data-fill', 'data-line']) { const c = shapeColor(n.getAttribute(a)); if (c) el.setAttribute(a, c); }
        const flip = shapeFlip(n.getAttribute('data-flip'));
        if (flip) el.setAttribute('data-flip', flip);
      }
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
      if (t === 'SPAN' && n.classList.contains('wd-shape-text')) { nl(); out += htmlToText(n.innerHTML.replace(/\n/g, '<br>')).trim(); nl(); continue; } // text in a shape: its own lines
      if (t === 'TD' || t === 'TH') { if (n.previousElementSibling) out += '\t'; walk(n); continue; }
      if (BLOCKS.has(t)) nl();
      if (t === 'LI') {
        const list = n.parentElement;
        const depth = Math.max(0, ancestors(n, 'LI') );
        const marker = list?.tagName === 'OL' ? `${[...list.children].indexOf(n) + (Number(list.getAttribute('start')) || 1)}. ` : '• ';
        // An item only holding the place of a deeper one (Word lists) shows no number.
        if (!/list-style-type:\s*none/.test(n.getAttribute('style') || '')) out += '  '.repeat(depth) + marker;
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
const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const WPS_URI = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
const wAttr = (el, name) => el?.getAttributeNS?.(W, name) ?? el?.getAttribute?.(`w:${name}`) ?? null;
const kids = (el, local) => [...(el?.childNodes || [])].filter((n) => n.nodeType === 1 && n.localName === local);
const kid = (el, local) => kids(el, local)[0] || null;
const elKids = (el) => [...(el?.childNodes || [])].filter((n) => n.nodeType === 1);
const descendants = (el, local) => [...(el?.getElementsByTagName?.('*') || [])].filter((n) => n.localName === local);
const toggleOn = (el) => !!el && !/^(0|false|off|none)$/i.test(wAttr(el, 'val') || '');
const MAX_IMPORT_IMAGE = 3 * 1024 * 1024; // a picture as kept in the document (after downscaling)
const MAX_SOURCE_IMAGE = 40 * 1024 * 1024; // a picture in the Word file
// Paragraph styles this editor writes (stylesXml): in a file saved here they are its theme's, not the document's own.
const OWN_STYLES = new Set(['ListParagraph', 'FootnoteText', 'CommentText', 'Caption', 'NoSpacing', 'Title', 'Subtitle', 'Quote', 'IntenseQuote']);
const HEX6 = /^[0-9a-f]{6}$/i;
const unq = (s) => String(s || '').replace(/''/g, '"');
// Fields this editor keeps as live fields (Mailings, index and authority marks); other fields keep their result text.
const MF_OF = { ADDRESSBLOCK: '@address', GREETINGLINE: '@greeting', MERGEREC: '@rec', MERGESEQ: '@seq', NEXT: '@next' };
// Bullet characters Word uses for the first three list levels (Symbol / Courier New / Wingdings).
const BULLET_KIND = (t) => (/^(o|◦|○)$/.test(t || '') ? 'circle' : /^(▪|■|§||)$/.test(t || '') ? 'square' : 'disc');
/** The list-style-type a list at `lvl` gets when it has none of its own (the editor's CSS and the .docx export agree). */
export const defaultListType = (ordered, lvl) => (ordered ? ['decimal', 'lower-alpha', 'lower-roman'] : ['disc', 'circle', 'square'])[lvl % 3];

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Closest named size for page dimensions in inches (either orientation), or null. */
function sizeKeyOf(w, h) {
  const a = Math.min(w, h); const b = Math.max(w, h);
  return Object.entries(PAGE_SIZES).find(([, s]) => Math.abs(s.w - a) < 0.04 && Math.abs(s.h - b) < 0.04)?.[0] || null;
}

/**
 * Read a Word (.docx) file into document HTML (with its page setup), keeping what the editor supports: formatting,
 * lists (with their numbering), tables (merged cells, widths, shading, borders), pictures (with alt text), headers
 * and footers, footnotes and endnotes, comments (with replies), tracked insertions and deletions, bookmarks and the
 * page setup. Anything the editor can't keep is listed in the setup's `importNotes`, which the editor shows once.
 */
export async function docxToHtml(blob) {
  const entries = await readZip(blob, {
    maxEntries: 5000,
    only: (p) => /^word\/[^/]+\.xml$/.test(p) || p === 'word/_rels/document.xml.rels' || p === 'word/theme/theme1.xml' || /^word\/media\//.test(p),
  });
  const get = (p) => entries.find((e) => e.path === p);
  const docEntry = get('word/document.xml');
  if (!docEntry) throw new Error(t('This file doesn’t look like a Word document.'));
  // A damaged part parses to a <parsererror> document holding only what came before the damage: opening that (and
  // saving it over the original) would silently lose the rest, so refuse the file with a clear message instead.
  const xml = (e) => {
    if (!e) return null;
    const d = new DOMParser().parseFromString(new TextDecoder().decode(e.data), 'application/xml');
    if (d.getElementsByTagName('parsererror').length || !d.documentElement) {
      const err = new Error(`This Word document is damaged (${e.path.split('/').pop()} can’t be read) and can’t be opened safely. Download it and open it in Word, which may be able to repair it.`);
      err.damaged = true;
      throw err;
    }
    return d;
  };
  const doc = xml(docEntry);
  const relsDoc = xml(get('word/_rels/document.xml.rels'));
  const rels = {};
  for (const r of relsDoc ? [...relsDoc.getElementsByTagName('Relationship')] : []) rels[r.getAttribute('Id')] = { target: r.getAttribute('Target'), mode: r.getAttribute('TargetMode'), type: r.getAttribute('Type') || '' };
  const partOf = (rid) => { const rel = rels[rid]; return rel && rel.mode !== 'External' ? get(`word/${rel.target.replace(/^\.?\//, '').replace(/^word\//, '')}`) : null; };
  const relPart = (kind) => Object.values(rels).find((r) => r.type.endsWith(`/${kind}`) && r.mode !== 'External');
  const partXml = (kind, fallback) => { const r = relPart(kind); return xml(r ? get(`word/${r.target.replace(/^\.?\//, '').replace(/^word\//, '')}`) : get(fallback)); };
  const lost = new Set(); // what couldn't be kept (shown to the user once)
  const usedStyles = new Set(); // the document's own paragraph styles, kept as direct formatting

  // Numbering: numId → per-level { fmt, text, start } (with the instance's start overrides).
  const numDef = {};
  const numDoc = partXml('numbering', 'word/numbering.xml');
  if (numDoc) {
    const abs = {};
    for (const a of numDoc.getElementsByTagNameNS(W, 'abstractNum')) {
      const lv = {};
      for (const l of kids(a, 'lvl')) lv[wAttr(l, 'ilvl')] = { fmt: wAttr(kid(l, 'numFmt'), 'val') || 'decimal', text: wAttr(kid(l, 'lvlText'), 'val') || '', start: Number(wAttr(kid(l, 'start'), 'val') ?? 1) };
      abs[wAttr(a, 'abstractNumId')] = lv;
    }
    for (const n of numDoc.getElementsByTagNameNS(W, 'num')) {
      const lv = {};
      for (const [k, v] of Object.entries(abs[wAttr(kid(n, 'abstractNumId'), 'val')] || {})) lv[k] = { ...v };
      for (const o of kids(n, 'lvlOverride')) {
        const s = kid(o, 'startOverride');
        const il = wAttr(o, 'ilvl');
        if (s && lv[il]) lv[il].start = Number(wAttr(s, 'val') ?? 1);
      }
      numDef[wAttr(n, 'numId')] = lv;
    }
  }
  // Styles: names (headings etc.), list numbering given by a paragraph style, and the default body font.
  const styleName = {};
  const styleNum = {};
  const styleEl = {}; // styleId → its w:style element
  const bodyText = {}; // the page setup's body text (setup.text), from Word's defaults and Normal style
  let normalId = '';
  let ownTheme = false; // saved by this editor: its heading styles are the document theme's
  const stylesDoc = partXml('styles', 'word/styles.xml');
  const themeDoc = xml(get('word/theme/theme1.xml'));
  const themeFont = (minor) => { const f = themeDoc && [...themeDoc.getElementsByTagNameNS(A_NS, minor ? 'minorFont' : 'majorFont')][0]; return kid(f, 'latin')?.getAttribute('typeface') || ''; };
  let bodyFont = '';
  let docLang = ''; // Word's default language for the document's text (Review → Language)
  if (stylesDoc) {
    for (const s of stylesDoc.getElementsByTagNameNS(W, 'style')) {
      const id = wAttr(s, 'styleId');
      styleName[id] = (wAttr(kid(s, 'name'), 'val') || '').toLowerCase();
      const np = kid(kid(s, 'pPr'), 'numPr');
      if (np && wAttr(kid(np, 'numId'), 'val')) styleNum[id] = { numId: wAttr(kid(np, 'numId'), 'val'), lvl: Number(wAttr(kid(np, 'ilvl'), 'val') || 0) };
    }
    const fontsOf = (rPr) => { const f = kid(rPr, 'rFonts'); return f ? wAttr(f, 'ascii') || wAttr(f, 'hAnsi') || (wAttr(f, 'asciiTheme') ? themeFont(/minor/i.test(wAttr(f, 'asciiTheme'))) : '') : ''; };
    const normal = [...stylesDoc.getElementsByTagNameNS(W, 'style')].find((s) => wAttr(s, 'type') === 'paragraph' && wAttr(s, 'default') === '1');
    normalId = normal ? wAttr(normal, 'styleId') : '';
    bodyFont = fontsOf(kid(normal, 'rPr')) || fontsOf(kid(stylesDoc.getElementsByTagNameNS(W, 'rPrDefault')[0], 'rPr'));
    for (const st of stylesDoc.getElementsByTagNameNS(W, 'style')) styleEl[wAttr(st, 'styleId')] = st;
    ownTheme = !!styleEl.WorkDriveTheme;
    // Body text (Word's document defaults and its Normal style): size, spacing and line spacing.
    const dPr = kid(stylesDoc.getElementsByTagNameNS(W, 'pPrDefault')[0], 'pPr');
    const dR = kid(stylesDoc.getElementsByTagNameNS(W, 'rPrDefault')[0], 'rPr');
    const sz = Number(wAttr(kid(kid(normal, 'rPr'), 'sz'), 'val') || wAttr(kid(dR, 'sz'), 'val'));
    docLang = wAttr(kid(kid(normal, 'rPr'), 'lang'), 'val') || wAttr(kid(dR, 'lang'), 'val') || '';
    if (sz && sz / 2 !== DEFAULT_SIZE_PT) bodyText.size = sz / 2;
    for (const spEl of [kid(dPr, 'spacing'), kid(kid(normal, 'pPr'), 'spacing')]) {
      if (!spEl) continue;
      if (wAttr(spEl, 'before') != null) bodyText.before = Number(wAttr(spEl, 'before')) / 20;
      if (wAttr(spEl, 'after') != null) bodyText.after = Number(wAttr(spEl, 'after')) / 20;
      const line = Number(wAttr(spEl, 'line'));
      if (line) {
        delete bodyText.line; delete bodyText.lineExact;
        if ((wAttr(spEl, 'lineRule') || 'auto') === 'auto') bodyText.line = Math.round((line / 240) * 100) / 100; else bodyText.lineExact = line / 20;
      }
    }
  }
  /** A style and the styles it is based on, the most basic first (the document's Normal style is the body text). */
  const styleChain = (id) => {
    const out = [];
    for (let cur = styleEl[id], n = 0; cur && n < 20 && !out.includes(cur); n++) {
      if (wAttr(cur, 'styleId') !== normalId) out.unshift(cur);
      cur = styleEl[wAttr(kid(cur, 'basedOn'), 'val')];
    }
    return out;
  };
  /** Text formatting (Word run properties) as CSS properties; a property switched off is kept, as its plain value. */
  const runCss = (rPr, css = {}) => {
    if (!rPr) return css;
    const b = kid(rPr, 'b'); if (b) css['font-weight'] = toggleOn(b) ? 'bold' : 'normal';
    const i = kid(rPr, 'i'); if (i) css['font-style'] = toggleOn(i) ? 'italic' : 'normal';
    const u = kid(rPr, 'u'); const strike = kid(rPr, 'strike');
    if (u || strike) css['text-decoration'] = [u && wAttr(u, 'val') !== 'none' ? 'underline' : '', strike && toggleOn(strike) ? 'line-through' : ''].filter(Boolean).join(' ') || 'none';
    const color = wAttr(kid(rPr, 'color'), 'val'); if (color && HEX6.test(color)) css.color = `#${color.toUpperCase()}`;
    const sz = Number(wAttr(kid(rPr, 'sz'), 'val')); if (sz) css['font-size'] = `${sz / 2}pt`;
    const fonts = kid(rPr, 'rFonts');
    const face = wAttr(fonts, 'ascii') || wAttr(fonts, 'hAnsi') || (wAttr(fonts, 'asciiTheme') ? themeFont(/minor/i.test(wAttr(fonts, 'asciiTheme'))) : '');
    if (face && /^[\w\s-]+$/.test(face)) css['font-family'] = `'${face}'`;
    const caps = kid(rPr, 'caps'); if (caps) css['text-transform'] = toggleOn(caps) ? 'uppercase' : 'none';
    const shd = wAttr(kid(rPr, 'shd'), 'fill'); if (shd && HEX6.test(shd)) css['background-color'] = `#${shd.toUpperCase()}`;
    return css;
  };
  /** Paragraph formatting (alignment, spacing, indents, shading) of a style's pPr as CSS properties. */
  const paraCss = (pPr, css = {}) => {
    if (!pPr) return css;
    const jc = wAttr(kid(pPr, 'jc'), 'val');
    if (jc) css['text-align'] = { both: 'justify', distribute: 'justify', center: 'center', right: 'right', end: 'right' }[jc] || 'left';
    const sp = kid(pPr, 'spacing');
    if (sp) {
      const line = Number(wAttr(sp, 'line'));
      if (line) css['line-height'] = (wAttr(sp, 'lineRule') || 'auto') === 'auto' ? `${Math.round((line / 240) * 100) / 100}` : `${Math.round((line / 20) * 10) / 10}pt`;
      if (wAttr(sp, 'before') != null) css['margin-top'] = `${Number(wAttr(sp, 'before')) / 20}pt`;
      if (wAttr(sp, 'after') != null) css['margin-bottom'] = `${Number(wAttr(sp, 'after')) / 20}pt`;
    }
    const ind = kid(pPr, 'ind');
    if (ind && !kid(pPr, 'numPr')) {
      const left = Number(wAttr(ind, 'left') || wAttr(ind, 'start')); if (left) css['margin-left'] = `${left / 20}pt`;
      const first = Number(wAttr(ind, 'firstLine')); const hang = Number(wAttr(ind, 'hanging'));
      if (first) css['text-indent'] = `${first / 20}pt`; else if (hang) css['text-indent'] = `-${hang / 20}pt`;
    }
    const shd = wAttr(kid(pPr, 'shd'), 'fill'); if (shd && HEX6.test(shd)) css['background-color'] = `#${shd.toUpperCase()}`;
    return css;
  };
  const cssText = (css) => Object.entries(css).map(([k, v]) => `${k}: ${v}`).join('; ');
  /** CSS for a paragraph style (with the styles it is based on); `look` adds its text formatting. */
  const pStyleCss = {};
  const paraStyleCss = (id) => (pStyleCss[id] ??= styleChain(id).reduce((css, st) => runCss(kid(st, 'rPr'), paraCss(kid(st, 'pPr'), css)), {}));
  const charStyleCss = {};
  const runStyleCss = (id) => (charStyleCss[id] ??= styleChain(id).reduce((css, st) => runCss(kid(st, 'rPr'), css), {}));

  // Comments (with replies and "resolved" from commentsExtended.xml).
  const comments = {};
  const cDoc = partXml('comments', 'word/comments.xml');
  if (cDoc) {
    for (const c of cDoc.getElementsByTagNameNS(W, 'comment')) {
      const ps = [...c.getElementsByTagNameNS(W, 'p')];
      const text = ps.map((p) => [...p.getElementsByTagNameNS(W, 't')].map((t) => t.textContent).join('')).join('\n').trim();
      const last = ps[ps.length - 1];
      comments[wAttr(c, 'id')] = { author: wAttr(c, 'author') || '', at: Date.parse(wAttr(c, 'date') || '') || 0, text, paraId: last?.getAttributeNS(W14, 'paraId') || last?.getAttribute('w14:paraId') || '' };
    }
    const byPara = {};
    for (const [id, c] of Object.entries(comments)) if (c.paraId) byPara[c.paraId] = id;
    const ex = xml(get('word/commentsExtended.xml'));
    for (const e of ex ? [...ex.getElementsByTagNameNS(W15, 'commentEx')] : []) {
      const id = byPara[e.getAttributeNS(W15, 'paraId')];
      if (!id) continue;
      const parent = byPara[e.getAttributeNS(W15, 'paraIdParent') || ''];
      if (parent && parent !== id) comments[id].parent = parent;
      if (e.getAttributeNS(W15, 'done') === '1') comments[id].done = true;
    }
    for (const [id, c] of Object.entries(comments)) if (c.parent && comments[c.parent]) (comments[c.parent].replies ||= {})[`w${id}`] = { a: c.author.slice(0, 120), t: c.text.slice(0, COMMENT_MAX), at: c.at };
  }
  const threads = {}; // the page setup's comment threads (replies and resolved), for the comments placed in the text
  const openComments = new Set();
  const wrapComments = (html) => {
    let out = html;
    for (const id of openComments) {
      const c = comments[id];
      c.used = true;
      if ((c.replies || c.done) && /^[\w-]{1,39}$/.test(id)) threads[`w${id}`] = { r: c.replies || {}, done: !!c.done };
      out = `<span class="doc-comment" data-cid="w${esc(id)}" data-comment="${esc(c.text.slice(0, COMMENT_MAX))}" data-author="${esc(c.author.slice(0, 120))}"${c.at ? ` data-at="${c.at}"` : ''}>${out}</span>`;
    }
    return out;
  };

  // Footnotes and endnotes: their bodies, shown in the editor's notes area at the end.
  const noteBodies = { fn: {}, en: {} };
  for (const [kind, part, tag] of [['fn', 'footnotes', 'footnote'], ['en', 'endnotes', 'endnote']]) {
    const nd = partXml(part, `word/${part}.xml`);
    for (const n of nd ? [...nd.getElementsByTagNameNS(W, tag)] : []) if (!wAttr(n, 'type') || wAttr(n, 'type') === 'normal') noteBodies[kind][wAttr(n, 'id')] = n;
  }
  const noteRefs = { fn: [], en: [] };

  // Pictures are cropped, downscaled and recompressed once the text is read (shrinkPicture is asynchronous): the
  // text holds a placeholder (wdpic:N) for each until then.
  const pics = [];
  const picKey = new Map();
  const imgData = (rid, crop = null) => {
    const rel = rels[rid];
    if (!rel || rel.mode === 'External') { if (rel) lost.add('Linked (not embedded) pictures'); return null; }
    const e = partOf(rid);
    if (!e) return null;
    if (e.data.length > MAX_SOURCE_IMAGE) { lost.add('Pictures larger than 40 MB'); return null; }
    const ext = rel.target.split('.').pop().toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' }[ext];
    if (!mime) { lost.add('Pictures in formats browsers can’t show (EMF, WMF, TIFF…)'); return null; }
    const key = `${rid}|${crop ? [crop.l, crop.t, crop.r, crop.b].join(',') : ''}`;
    if (!picKey.has(key)) { picKey.set(key, pics.length); pics.push({ src: `data:${mime};base64,${bytesToB64(e.data)}`, crop }); }
    return `wdpic:${picKey.get(key)}`;
  };
  /** Word's picture crop as fractions of each side: DrawingML a:srcRect (in 1/1000 %), VML cropleft="…" (1/65536). */
  const cropOf = (c) => {
    const sr = c.getElementsByTagNameNS(A_NS, 'srcRect')[0];
    const vml = descendants(c, 'imagedata')[0];
    const frac = (v, unit) => { if (!v) return 0; const n = /f$/i.test(v) ? parseFloat(v) / 65536 : unit ? Number(v) / unit : parseFloat(v); return Number.isFinite(n) ? Math.min(0.95, Math.max(0, n)) : 0; };
    const crop = sr ? { l: frac(sr.getAttribute('l'), 100000), t: frac(sr.getAttribute('t'), 100000), r: frac(sr.getAttribute('r'), 100000), b: frac(sr.getAttribute('b'), 100000) }
      : vml ? { l: frac(vml.getAttribute('cropleft')), t: frac(vml.getAttribute('croptop')), r: frac(vml.getAttribute('cropright')), b: frac(vml.getAttribute('cropbottom')) } : null;
    return crop && (crop.l || crop.t || crop.r || crop.b) && crop.l + crop.r < 0.98 && crop.t + crop.b < 0.98 ? crop : null;
  };

  // Complex fields (begin … instr … separate … result … end), tracked across runs.
  const fields = [];
  const fieldHtml = (instr) => {
    const s = instr.trim();
    const name = (/^(\w+)/.exec(s)?.[1] || '').toUpperCase();
    if (name === 'XE') return `<span class="doc-xe" data-xe="${esc(unq(/XE\s+"([^"]*)"/i.exec(s)?.[1]))}"></span>`;
    if (name === 'TA') {
      const m = /\\l\s+"([^"]*)"(?:\s+\\s\s+"([^"]*)")?(?:\s+\\c\s+(\d+))?/i.exec(s);
      return m ? `<span class="doc-ta" data-ta="${esc(`${TA_CATS[(Number(m[3]) || 1) - 1] || TA_CATS[0]}|${unq(m[1])}|${unq(m[2] || m[1])}`)}"></span>` : '';
    }
    if (name === 'MERGEFIELD') { const f = /MERGEFIELD\s+(?:"([^"]*)"|(\S+))/i.exec(s); const mf = unq(f?.[1] || f?.[2] || ''); return mf ? `<span class="doc-mf" data-mf="${esc(mf)}"></span>` : ''; }
    if (MF_OF[name]) return `<span class="doc-mf" data-mf="${MF_OF[name]}"></span>`;
    if (!/^(PAGE|NUMPAGES|HYPERLINK|PAGEREF|REF|NOTEREF|SEQ|STYLEREF)$/.test(name) && name) lost.add('Fields such as tables of contents, dates and document properties (kept as their current text)');
    return null;
  };
  let noteLead = false; // a note's text starts after the reference mark and one space

  // Word shapes (wps:wsp) drawn like one of the editor's shapes: drawn here once the text is read, when the file has no
  // picture of them (wdshape:N placeholders until then).
  const shapeJobs = [];
  /**
   * A Word shape (wps:wsp in a drawing) whose preset geometry is one of the editor's shapes: the shape, its colours
   * and turn, and the text in it (with its vertical place). Null for anything else (it is read as before).
   */
  const wpsShape = (c, fallback) => {
    const wsp = c.getElementsByTagNameNS(WPS_URI, 'wsp')[0];
    if (!wsp) return null;
    const spPr = kid(wsp, 'spPr');
    const prst = spPr?.getElementsByTagNameNS(A_NS, 'prstGeom')[0]?.getAttribute('prst');
    let id = shapeOfPrst(prst);
    if (!id) return null;
    const xfrm = kid(spPr, 'xfrm');
    const on = (a) => /^(1|true)$/.test(xfrm?.getAttribute(a) || '');
    const ln = kid(spPr, 'ln');
    if (id === 'line') {
      const end = (n) => { const e = kid(ln, n); return e && e.getAttribute('type') && e.getAttribute('type') !== 'none'; };
      id = end('tailEnd') || end('headEnd') ? 'arrowLine' : on('flipH') !== on('flipV') ? 'lineUp' : 'line';
    }
    // A shape written here names itself exactly (its colours and flip as drawn); others are read from the drawing.
    const named = parseShapeDocName(c.getElementsByTagNameNS(WP_NS, 'docPr')[0]?.getAttribute('name'));
    if (named && SHAPE_PRST[named.shape] === SHAPE_PRST[id]) id = named.shape;
    // Its colours: its own fill / outline (any colour kind, theme colours from the file's theme), else its style's.
    const col = shapeColors(wsp, themeDoc);
    const flipOf = `${on('flipH') ? 'h' : ''}${on('flipV') ? 'v' : ''}`;
    const shape = { shape: id, fill: named ? named.fill : col.fill, line: named ? named.line : col.line, flip: named ? named.flip : shapeFlip(flipOf) };
    if (id.toLowerCase().includes('line')) shape.flip = null;
    // The fallback picture (written by this editor or by Word), else the shape is drawn here.
    const blip = fallback?.getElementsByTagNameNS(A_NS, 'blip')[0];
    const rid = blip?.getAttributeNS(R, 'embed') || blip?.getAttribute('r:embed');
    const src = rid ? imgData(rid, cropOf(fallback)) : null;
    // Its text: the text box's paragraphs as lines, with their formatting; the first paragraph's alignment.
    let text = null;
    const box = holdsText(id) ? descendants(wsp, 'txbxContent')[0] : null;
    if (box) {
      const blocks = parseHtml(renderBlocks(elKids(box)) || '').body;
      const lines = [];
      let align = '';
      for (const b of blocks.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li')) {
        if (b.querySelector('p,li')) continue;
        if (!lines.length) align = /text-align:\s*(left|right|justify)/.exec(b.getAttribute('style') || '')?.[1] || '';
        lines.push(b.innerHTML.replace(/<br>$/, ''));
      }
      const anchor = kid(wsp, 'bodyPr')?.getAttribute('anchor');
      // Text with no colour of its own: the style's font colour, else Word's colour for the fill (white on dark).
      const color = named ? null : col.text || textColorFor(shape.fill);
      if (lines.some((l) => l.replace(/<[^>]*>/g, '').trim())) text = { html: lines.join('<br>'), align, color, valign: anchor === 't' ? 'top' : anchor === 'b' ? 'bottom' : null };
    }
    return { src, shape, text };
  };

  const drawingHtml = (c, pending, ws = null) => {
    // mc:AlternateContent: the Choice (DrawingML) when it has a picture or text box, else the VML fallback.
    const blip = c.getElementsByTagNameNS(A_NS, 'blip')[0];
    const vml = descendants(c, 'imagedata')[0];
    const rid = blip?.getAttributeNS(R, 'embed') || blip?.getAttribute('r:embed') || vml?.getAttributeNS(R, 'id') || vml?.getAttribute('r:id');
    const boxes = ws ? [] : descendants(c, 'txbxContent');
    if (boxes.length) {
      // The DrawingML text box and its VML copy hold the same text: keep one.
      const first = boxes[0];
      pending.push(`<div class="doc-textbox">${renderBlocks(elKids(first)) || '<p><br></p>'}</div>`);
      lost.add('Text boxes and shapes (their text is kept below the paragraph they were in)');
    }
    if (!rid && !ws) {
      if (!boxes.length) lost.add(descendants(c, 'chart').length ? 'Charts' : 'SmartArt, drawn shapes and other objects');
      return '';
    }
    const ext = c.getElementsByTagNameNS(WP_NS, 'extent')[0];
    const w = ext ? Math.round(Number(ext.getAttribute('cx')) / 9525) : 0;
    const h = ext ? Math.round(Number(ext.getAttribute('cy')) / 9525) : 0;
    let src = ws ? ws.src : imgData(rid, cropOf(c));
    if (ws && !src && w > 0 && h > 0) { shapeJobs.push({ ...ws.shape, w: Math.min(w, 1600), h: Math.min(h, 4000) }); src = `wdshape:${shapeJobs.length - 1}`; }
    if (!src) return '';
    const pr = c.getElementsByTagNameNS(WP_NS, 'docPr')[0];
    const alt = pr?.getAttribute('descr') || pr?.getAttribute('title') || '';
    const shape = ws ? ws.shape : parseShapeDocName(pr?.getAttribute('name'));
    const st = [];
    let cls = '';
    const xfrm = c.getElementsByTagNameNS(A_NS, 'xfrm')[0];
    const rot = Number(xfrm?.getAttribute('rot')) / 60000;
    if (rot && Number.isFinite(rot)) { const d = Math.round((((rot % 360) + 360) % 360) * 10) / 10; if (d && d < 360) st.push(`transform: rotate(${d}deg)`); }
    const anchor = c.getElementsByTagNameNS(WP_NS, 'anchor')[0];
    if (anchor) {
      // A floating picture: its text wrapping, and for one in front of or behind the text its place (from its paragraph).
      const has = (n) => anchor.getElementsByTagNameNS(WP_NS, n).length > 0;
      const pos = (n) => {
        const p = anchor.getElementsByTagNameNS(WP_NS, n)[0];
        const off = p?.getElementsByTagNameNS(WP_NS, 'posOffset')[0];
        return { from: p?.getAttribute('relativeFrom') || '', off: off ? Number(off.textContent) / 9525 : null, align: p?.getElementsByTagNameNS(WP_NS, 'align')[0]?.textContent || '' };
      };
      const ph = pos('positionH');
      const pv = pos('positionV');
      const behind = /^(1|true|on)$/i.test(anchor.getAttribute('behindDoc') || '');
      const pgMar = [...doc.getElementsByTagNameNS(W, 'pgMar')].pop();
      const marPx = (side) => (Math.abs(Number(wAttr(pgMar, side)) || 1440) / 1440) * 96;
      let wrap;
      if (has('wrapNone')) wrap = behind ? 'behind' : 'front';
      else if (has('wrapTopAndBottom')) wrap = 'tb';
      else if (has('wrapSquare') || has('wrapTight') || has('wrapThrough')) wrap = ph.align === 'right' || ph.align === 'outside' || (ph.off != null && ph.off > 300) ? 'right' : 'left';
      else wrap = 'front';
      cls = `wrap-${wrap}`;
      if (wrap === 'front' || wrap === 'behind') {
        const left = ph.off == null ? 0 : ph.off - (/^(page|leftMargin|insideMargin)$/.test(ph.from) ? marPx('left') : 0);
        const top = pv.off == null ? 0 : pv.off - (/^(page|topMargin)$/.test(pv.from) ? marPx('top') : 0);
        const clamp = (v) => Math.round(Math.max(-5000, Math.min(5000, v)) * 10) / 10;
        st.unshift(`left: ${clamp(left)}px`, `top: ${clamp(top)}px`);
      }
    }
    const shapeAttrs = shape ? ` data-shape="${shape.shape}"${shape.fill ? ` data-fill="${shape.fill}"` : ''}${shape.line ? ` data-line="${shape.line}"` : ''}${shape.flip ? ` data-flip="${shape.flip}"` : ''}` : '';
    const size = `${w ? ` width="${Math.min(w, 1600)}"` : ''}${w && h && w <= 1600 ? ` height="${Math.min(h, 9999)}"` : ''}`;
    const place = `${cls ? ` class="${cls}"` : ''}${st.length ? ` style="${st.join('; ')}"` : ''}`;
    // A shape with text: its box takes the placement, so the text moves and turns with it.
    if (ws?.text) {
      const t = ws.text;
      return `<span class="wd-shape-box${cls ? ` ${cls}` : ''}"${st.length ? ` style="${st.join('; ')}"` : ''}${t.valign ? ` data-valign="${t.valign}"` : ''}><img src="${src}" alt="${esc(alt.slice(0, 300))}"${size}${shapeAttrs}><span class="wd-shape-text"${t.align || t.color ? ` style="${[t.align && `text-align: ${t.align}`, t.color && `color: ${t.color}`].filter(Boolean).join('; ')}"` : ''}>${t.html}</span></span>`;
    }
    return `<img src="${src}" alt="${esc(alt.slice(0, 300))}"${size}${place}${shapeAttrs}>`;
  };

  const runHtml = (r, pending) => {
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
      if (color && HEX6.test(color)) st.push(`color: #${color.toUpperCase()}`);
      const hl = wAttr(kid(rPr, 'highlight'), 'val');
      const shd = wAttr(kid(rPr, 'shd'), 'fill');
      if (hl && HIGHLIGHT[hl]) st.push(`background-color: #${HIGHLIGHT[hl]}`);
      else if (shd && HEX6.test(shd)) st.push(`background-color: #${shd.toUpperCase()}`);
      const sz = Number(wAttr(kid(rPr, 'sz'), 'val'));
      if (sz) st.push(`font-size: ${sz / 2}pt`);
      const fonts = kid(rPr, 'rFonts');
      const face = wAttr(fonts, 'ascii') || wAttr(fonts, 'hAnsi') || (wAttr(fonts, 'asciiTheme') ? themeFont(/minor/i.test(wAttr(fonts, 'asciiTheme'))) : '');
      if (face && /^[\w\s-]+$/.test(face) && face !== bodyFont) st.push(`font-family: '${face}'`);
      if (toggleOn(kid(rPr, 'caps'))) st.push('text-transform: uppercase');
      if (toggleOn(kid(rPr, 'vanish'))) lost.add('Hidden text (it is shown)');
      // A character style's formatting, under the run's own.
      const rs = wAttr(kid(rPr, 'rStyle'), 'val');
      if (rs && styleEl[rs] && !/^(Hyperlink|CommentReference|FootnoteReference|EndnoteReference|WorkDriveTheme)$/.test(rs)) {
        const base = { ...runStyleCss(rs) };
        if (kid(rPr, 'b')) delete base['font-weight'];
        if (kid(rPr, 'i')) delete base['font-style'];
        if (base['font-family'] === `'${bodyFont}'`) delete base['font-family'];
        const own = new Set(st.map((x) => x.split(':')[0]));
        st.unshift(...Object.entries(base).filter(([k]) => !own.has(k)).map(([k, v]) => `${k}: ${v}`));
      }
    }
    // A run's pieces; page and column breaks stay outside the formatting tags so paragraphs can split there.
    const parts = [];
    let cur = '';
    const push = (marker) => { if (cur) parts.push(cur); cur = ''; parts.push(marker); };
    for (const c of r.childNodes) {
      if (c.nodeType !== 1) continue;
      const top = fields[fields.length - 1];
      const ln = c.localName;
      if (ln === 'fldChar') {
        const t = wAttr(c, 'fldCharType');
        if (t === 'begin') fields.push({ instr: '', phase: 'instr', skip: false, html: null });
        else if (t === 'separate' && top) { top.phase = 'result'; top.html = fieldHtml(top.instr); if (top.html != null) { cur += top.html; top.skip = true; } }
        else if (t === 'end' && top) { fields.pop(); if (top.phase === 'instr') { const h = fieldHtml(top.instr); if (h) cur += h; } }
        continue;
      }
      if (ln === 'instrText') { if (top) top.instr += c.textContent; continue; }
      if (fields.some((f) => f.skip || f.phase === 'instr')) continue; // a field's code, or a result the editor redraws itself
      if (ln === 't' || ln === 'delText') {
        let t = c.textContent;
        if (noteLead) { t = t.replace(/^\s+/, ''); if (t) noteLead = false; }
        cur += esc(t);
      } else if (ln === 'tab' || ln === 'ptab') cur += '\t';
      else if (ln === 'br' || ln === 'cr') {
        const type = wAttr(c, 'type');
        if (type === 'page') push('\u0000PAGE\u0000'); else if (type === 'column') push('\u0000COL\u0000'); else cur += '<br>';
      } else if (ln === 'noBreakHyphen') cur += '‑';
      else if (ln === 'softHyphen') cur += '­';
      else if (ln === 'sym') { const ch = parseInt(wAttr(c, 'char') || '', 16); if (ch) { cur += esc(String.fromCharCode(ch >= 0xF000 ? ch - 0xF000 : ch)); if (ch >= 0xF000) lost.add('Symbol-font characters (shown in the regular font)'); } }
      else if (ln === 'drawing' || ln === 'pict' || ln === 'object') { const ws = ln === 'drawing' ? wpsShape(c, null) : null; cur += drawingHtml(c, pending, ws); if (ln === 'object') lost.add('Embedded objects (only their picture is kept)'); }
      else if (ln === 'AlternateContent') {
        const choice = kid(c, 'Choice');
        const fallback = kid(c, 'Fallback');
        const ws = choice ? wpsShape(choice, fallback) : null;
        const pick = ws ? choice : choice && (choice.getElementsByTagNameNS(A_NS, 'blip').length || descendants(choice, 'txbxContent').length) ? choice : fallback || choice;
        if (pick) cur += drawingHtml(pick, pending, ws);
      } else if (ln === 'footnoteReference' || ln === 'endnoteReference') {
        const kind = ln === 'footnoteReference' ? 'fn' : 'en';
        const id = wAttr(c, 'id');
        const n = noteRefs[kind].length + 1;
        noteRefs[kind].push(id);
        push(`<sup class="${kind}-ref" id="${kind}w${esc(id)}r" contenteditable="false"><a href="#${kind}w${esc(id)}">${kind === 'fn' ? n : toRoman(n)}</a></sup>`);
      } else if (ln === 'commentReference') {
        const cm = comments[wAttr(c, 'id')];
        if (cm && !cm.used && !cm.parent && !cm.ranged) lost.add('Comments that weren’t attached to any text');
      }
    }
    if (cur) parts.push(cur);
    let html = '';
    for (const p of parts) {
      if (p.startsWith('\u0000') || p.startsWith('<sup class="fn-ref"') || p.startsWith('<sup class="en-ref"')) { html += p.startsWith('<sup') ? wrapComments(p) : p; continue; }
      let h = `${open}${p}${close}`;
      if (st.length) h = `<span style="${st.join('; ')}">${h}</span>`;
      html += wrapComments(h);
    }
    return html;
  };

  /** Inline content of a paragraph (or a hyperlink, tracked change, content control…) as HTML. */
  const inlineHtml = (p, pending, link = null) => {
    let html = '';
    for (const c of p.childNodes) {
      if (c.nodeType !== 1) continue;
      const ln = c.localName;
      if (ln === 'r') { const h = runHtml(c, pending); html += link && h ? `<a href="${esc(link)}">${h}</a>` : h; }
      else if (ln === 'hyperlink') {
        const rid = c.getAttributeNS(R, 'id') || c.getAttribute('r:id');
        const anchor = wAttr(c, 'anchor');
        const href = rid && rels[rid]?.mode === 'External' ? rels[rid].target : anchor ? `#${wordName(anchor)}` : null;
        html += inlineHtml(c, pending, href && (SAFE_HREF.test(href) && !href.startsWith('#') || /^#[A-Za-z][\w-]{0,63}$/.test(href)) ? href : null);
      } else if (ln === 'ins' || ln === 'moveTo' || ln === 'del' || ln === 'moveFrom') {
        const tag = ln === 'ins' || ln === 'moveTo' ? 'ins' : 'del';
        const at = Date.parse(wAttr(c, 'date') || '') || 0;
        const inner = inlineHtml(c, pending, link);
        if (inner) html += `<${tag} class="rev-${tag}" data-author="${esc((wAttr(c, 'author') || '').slice(0, 120))}"${at ? ` data-at="${at}"` : ''}>${inner}</${tag}>`;
        if (ln.startsWith('move')) lost.add('Tracked moves (shown as a deletion and an insertion)');
      } else if (ln === 'fldSimple') {
        const h = fieldHtml(wAttr(c, 'instr') || '');
        html += h != null ? h : inlineHtml(c, pending, link);
      } else if (ln === 'smartTag' || ln === 'customXml' || ln === 'dir' || ln === 'bdo') html += inlineHtml(c, pending, link);
      else if (ln === 'sdt') html += inlineHtml(kid(c, 'sdtContent') || c, pending, link);
      else if (ln === 'commentRangeStart') { const id = wAttr(c, 'id'); if (comments[id] && !comments[id].parent) { openComments.add(id); comments[id].ranged = true; } }
      else if (ln === 'commentRangeEnd') openComments.delete(wAttr(c, 'id'));
      else if (ln === 'bookmarkStart') { const raw = wAttr(c, 'name') || ''; const nm = raw === '_GoBack' ? '' : wordName(raw); if (/^[A-Za-z][\w-]{0,63}$/.test(nm)) html += `<span class="doc-bookmark" id="${esc(nm)}"></span>`; }
      else if (ln === 'oMath' || ln === 'oMathPara') {
        const t = [...c.getElementsByTagName('*')].filter((x) => x.localName === 't').map((x) => x.textContent).join('');
        if (t) html += wrapComments(`<span style="font-family: 'Cambria Math'; font-style: italic">${esc(t)}</span>`);
        lost.add('Equations (kept as plain text)');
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
    if (hm) tag = `h${Number(hm[1])}`;
    else if (name === 'title') cls = 'doc-title';
    else if (name === 'subtitle') cls = 'doc-subtitle';
    else if (name === 'quote') cls = 'doc-quote';
    else if (name === 'intense quote') cls = 'doc-intense';
    else if (name === 'no spacing') cls = 'no-spacing';
    else if (name === 'caption') cls = 'doc-caption';
    const st = [];
    const jc = wAttr(kid(pPr, 'jc'), 'val');
    if (jc) st.push(`text-align: ${{ both: 'justify', distribute: 'justify', center: 'center', right: 'right', end: 'right' }[jc] || 'left'}`);
    const sp = kid(pPr, 'spacing');
    if (sp) {
      const line = Number(wAttr(sp, 'line'));
      const rule = wAttr(sp, 'lineRule') || 'auto';
      if (line && rule === 'auto') st.push(`line-height: ${Math.round((line / 240) * 100) / 100}`);
      // Exact and at-least spacing are in twentieths of a point; at-least is drawn as exact (the closest CSS has).
      else if (line) st.push(`line-height: ${Math.round((line / 20) * 10) / 10}pt`);
      const before = wAttr(sp, 'before');
      const after = wAttr(sp, 'after');
      if (before != null) st.push(`margin-top: ${Number(before) / 20}pt`);
      if (after != null) st.push(`margin-bottom: ${Number(after) / 20}pt`);
    }
    const ind = kid(pPr, 'ind');
    const numPr = kid(pPr, 'numPr') || null;
    const sNum = styleNum[sid];
    if (ind && !numPr && !sNum) {
      const left = Number(wAttr(ind, 'left') || wAttr(ind, 'start'));
      if (left) st.push(`margin-left: ${left / 20}pt`);
      const right = Number(wAttr(ind, 'right') || wAttr(ind, 'end'));
      if (right) st.push(`margin-right: ${right / 20}pt`);
      const first = Number(wAttr(ind, 'firstLine'));
      const hang = Number(wAttr(ind, 'hanging'));
      if (first) st.push(`text-indent: ${first / 20}pt`); else if (hang) st.push(`text-indent: -${hang / 20}pt`);
    }
    const shd = wAttr(kid(pPr, 'shd'), 'fill');
    if (shd && HEX6.test(shd)) st.push(`background-color: #${shd.toUpperCase()}`);
    const bdr = kid(pPr, 'pBdr');
    const sides = [];
    if (bdr) for (const side of ['top', 'left', 'bottom', 'right']) { const b = kid(bdr, side); if (b && !/^(none|nil)$/.test(wAttr(b, 'val') || '')) { sides.push(side); st.push(`border-${side}: 1px solid #${HEX6.test(wAttr(b, 'color') || '') ? wAttr(b, 'color').toUpperCase() : '000000'}`); } }
    const list = numPr ? { numId: wAttr(kid(numPr, 'numId'), 'val') ?? sNum?.numId, lvl: Number(wAttr(kid(numPr, 'ilvl'), 'val') ?? sNum?.lvl ?? 0) } : sNum ? { ...sNum } : null;
    // The paragraph style's own look, under the paragraph's: a style of the document's own (and, in a file not saved
    // here, the look of its headings, titles and quotes too, which this editor otherwise draws from its theme).
    let base = {};
    const mapped = tag !== 'p' || cls || (ownTheme && OWN_STYLES.has(sid));
    if (sid && sid !== normalId && styleEl[sid] && (!mapped || !ownTheme)) {
      base = { ...paraStyleCss(sid) };
      if (!mapped) usedStyles.add(sid);
      if (base['font-family'] === `'${bodyFont}'`) delete base['font-family'];
      if (list) for (const k of Object.keys(base)) if (/^(margin|text-indent|line-height)/.test(k)) delete base[k];
    }
    const own = Object.fromEntries(st.map((x) => { const i = x.indexOf(':'); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
    if (kids(kid(pPr, 'tabs'), 'tab').some((t) => wAttr(t, 'val') !== 'clear')) lost.add('Tab stops and dot leaders (tabs are kept, at the standard spacing)');
    if (kid(pPr, 'sectPr')) lost.add('Section breaks (the whole document uses the last section’s page setup)');
    if (kids(kid(pPr, 'rPr'), 'ins').length || kids(kid(pPr, 'rPr'), 'del').length) lost.add('Tracked paragraph-mark changes (the paragraphs are kept as they are)');
    return {
      tag, cls, style: cssText({ ...base, ...own }), list: list && list.numId && list.numId !== '0' && numDef[list.numId] ? list : null,
      rule: tag === 'p' && !cls && sides.length === 1 && sides[0] === 'bottom', breakBefore: toggleOn(kid(pPr, 'pageBreakBefore')),
      sectBreak: kid(pPr, 'sectPr') && !/^(continuous|nextColumn)$/.test(wAttr(kid(kid(pPr, 'sectPr'), 'type'), 'val') || ''),
    };
  };

  const PAGE_DIV = '<div class="page-break" contenteditable="false"></div>';
  const COL_DIV = '<div class="col-break" contenteditable="false"></div>';
  const hasContent = (h) => /<(img|sup|span class="doc-(bookmark|xe|ta|mf)")\b/.test(h) || h.replace(/<[^>]+>/g, '').length > 0;
  /** A paragraph's HTML, split where it has page or column breaks (an empty piece next to a break isn't a paragraph). */
  const paraHtml = (h0, info) => {
    const segs = h0.split(/\u0000(PAGE|COL)\u0000/);
    const attrs = `${info.cls ? ` class="${info.cls}"` : ''}${info.style ? ` style="${info.style}"` : ''}`;
    let out = '';
    for (let i = 0; i < segs.length; i += 2) {
      if (i) out += segs[i - 1] === 'PAGE' ? PAGE_DIV : COL_DIV;
      let h = segs[i];
      if (!hasContent(h) && segs.length > 1) continue;
      if (info.rule && !hasContent(h) && segs.length === 1) { out += '<hr>'; continue; }
      if (/<br>(<\/[a-z]+>)*$/.test(h)) h += '<br>'; // a line break at the very end shows as an empty line in Word
      out += `<${info.tag}${attrs}>${h || '<br>'}</${info.tag}>`;
    }
    return out;
  };

  /** One table (merged cells, widths, alignment, shading, borders and padding). */
  const tableHtml = (tbl) => {
    const tblPr = kid(tbl, 'tblPr');
    const grid = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => Number(wAttr(g, 'w')) || 0);
    const tst = [];
    const tw = kid(tblPr, 'tblW');
    const twv = wAttr(tw, 'w');
    if (wAttr(tw, 'type') === 'dxa' && Number(twv) > 0) tst.push(`width: ${Number(twv) / 20}pt`);
    else if (wAttr(tw, 'type') === 'pct' && twv) tst.push(`width: ${/%$/.test(twv) ? parseFloat(twv) : Math.round(Number(twv) / 50)}%`);
    const jc = wAttr(kid(tblPr, 'jc'), 'val');
    if (jc === 'center') tst.push('margin-left: auto', 'margin-right: auto');
    else if (jc === 'right' || jc === 'end') tst.push('margin-left: auto');
    // A table style (with the styles it is based on): its borders, its shading and that of its header row and banded
    // rows, as Word's table look (tblLook) switches them on.
    const tsChain = styleChain(wAttr(kid(tblPr, 'tblStyle'), 'val') || '');
    const tsPart = (type) => tsChain.flatMap((st) => kids(st, 'tblStylePr').filter((x) => wAttr(x, 'type') === type)).pop() || null;
    const tsFill = (el) => { const f = wAttr(kid(kid(el, 'tcPr'), 'shd'), 'fill'); return f && HEX6.test(f) ? `#${f.toUpperCase()}` : null; };
    const look = kid(tblPr, 'tblLook');
    const lookVal = parseInt(wAttr(look, 'val') || '0', 16) || 0;
    const lookOn = (name, bit, def) => (wAttr(look, name) != null ? !/^(0|false|off)$/i.test(wAttr(look, name)) : look && wAttr(look, 'val') != null ? !!(lookVal & bit) : def);
    const firstRow = lookOn('firstRow', 0x0020, true);
    const banded = !lookOn('noHBand', 0x0200, false);
    const headPart = firstRow ? tsPart('firstRow') : null;
    const bandPart = banded ? tsPart('band1Horz') : null;
    const tsBase = tsChain.map((st) => tsFill(st)).filter(Boolean).pop() || null;
    const headLook = headPart ? runCss(kid(headPart, 'rPr')) : {};
    const tb = kid(tblPr, 'tblBorders') || tsChain.map((st) => kid(kid(st, 'tblPr'), 'tblBorders')).filter(Boolean).pop() || null;
    const noBorders = tb && ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].every((s) => !kid(tb, s) || /^(none|nil)$/.test(wAttr(kid(tb, s), 'val') || ''))
      || (!tb && !kid(tblPr, 'tblStyle'));
    const cellMar = kid(tblPr, 'tblCellMar');
    const marOf = (m, side) => { const e = kid(m, side) || kid(m, side === 'left' ? 'start' : side === 'right' ? 'end' : side); return e && wAttr(e, 'type') !== 'pct' ? Number(wAttr(e, 'w')) : null; };
    const defMar = cellMar && ['top', 'right', 'bottom', 'left'].some((s) => { const v = marOf(cellMar, s); return v != null && v !== (s === 'left' || s === 'right' ? 108 : 0); }) ? cellMar : null;
    const borderCss = (b) => {
      const val = wAttr(b, 'val') || 'single';
      if (/^(none|nil)$/.test(val)) return 'none';
      const sz = Math.max(2, Number(wAttr(b, 'sz')) || 4);
      const style = val === 'double' ? 'double' : /dash/i.test(val) ? 'dashed' : /dot/i.test(val) ? 'dotted' : 'solid';
      const c = wAttr(b, 'color');
      return `${Math.round((sz / 8) * 100) / 100}pt ${style} #${HEX6.test(c || '') ? c.toUpperCase() : '000000'}`;
    };
    const rows = [];
    let headRows = 0;
    const origin = []; // gridCol → { cell, row } of the cell a vertical merge continues
    for (const tr of kids(tbl, 'tr')) {
      if (kid(kid(tr, 'trPr'), 'ins') || kid(kid(tr, 'trPr'), 'del')) lost.add('Tracked row insertions and deletions (the rows are kept)');
      if (rows.length === headRows && toggleOn(kid(kid(tr, 'trPr'), 'tblHeader'))) headRows++;
      const cells = [];
      let col = Number(wAttr(kid(kid(tr, 'trPr'), 'gridBefore'), 'val')) || 0;
      for (const tc of kids(tr, 'tc').concat(kids(tr, 'sdt').flatMap((s) => kids(kid(s, 'sdtContent'), 'tc')))) {
        const tcPr = kid(tc, 'tcPr');
        const span = Number(wAttr(kid(tcPr, 'gridSpan'), 'val')) || 1;
        const vm = kid(tcPr, 'vMerge');
        if (vm && wAttr(vm, 'val') !== 'restart' && origin[col]) { origin[col].cell.rowspan += 1; col += span; continue; }
        const st = [];
        const w = kid(tcPr, 'tcW');
        const wv = Number(wAttr(w, 'w'));
        if (wAttr(w, 'type') === 'dxa' && wv > 0) st.push(`width: ${wv / 20}pt`);
        else if (grid.length >= col + span && grid.slice(col, col + span).every(Boolean)) st.push(`width: ${grid.slice(col, col + span).reduce((a, b) => a + b, 0) / 20}pt`);
        const shd = wAttr(kid(tcPr, 'shd'), 'fill');
        const r = rows.length;
        const styleFill = r === 0 && headPart ? tsFill(headPart) : (bandPart && (r - (headPart ? 1 : 0)) % 2 === 0 ? tsFill(bandPart) : null) || tsBase;
        if (shd && HEX6.test(shd)) st.push(`background-color: #${shd.toUpperCase()}`);
        else if (styleFill) st.push(`background-color: ${styleFill}`);
        if (r === 0 && headPart) for (const k of ['font-weight', 'color', 'font-style']) if (headLook[k]) st.push(`${k}: ${headLook[k]}`);
        const bd = kid(tcPr, 'tcBorders');
        for (const side of ['top', 'left', 'bottom', 'right']) {
          const b = kid(bd, side) || kid(bd, side === 'left' ? 'start' : side === 'right' ? 'end' : side);
          if (b) st.push(`border-${side}: ${borderCss(b)}`);
          else if (noBorders) st.push(`border-${side}: none`);
        }
        const mar = kid(tcPr, 'tcMar') || defMar;
        if (mar) for (const side of ['top', 'right', 'bottom', 'left']) { const v = marOf(mar, side); if (v != null) st.push(`padding-${side}: ${v / 20}pt`); }
        const va = wAttr(kid(tcPr, 'vAlign'), 'val');
        if (va === 'center' || va === 'bottom') st.push(`vertical-align: ${va === 'center' ? 'middle' : 'bottom'}`);
        // One plain paragraph stays inline; several paragraphs, lists or tables keep their structure.
        const blocks = elKids(tc).filter((n) => n.localName !== 'tcPr');
        const ps = blocks.filter((n) => n.localName === 'p');
        let content;
        const one = ps.length === 1 ? paraInfo(ps[0]) : null;
        const plain = !one || (!one.list && one.tag === 'p' && !one.cls && !one.breakBefore && (!one.style || /^(margin-(top|bottom): 0pt(; )?)+$/.test(one.style)));
        if (blocks.length === ps.length && ps.length <= 1 && plain) {
          const pending = [];
          const h = ps[0] ? inlineHtml(ps[0], pending) : '';
          content = (paraHtml(h, { tag: 'p', cls: '', style: '' }).replace(/^<p>([\s\S]*)<\/p>$/, '$1') || '<br>') + pending.join('');
        } else content = renderBlocks(blocks) || '<br>';
        const cell = { span, rowspan: 1, style: st.join('; '), content };
        if (vm && wAttr(vm, 'val') === 'restart') for (let k = 0; k < span; k++) origin[col + k] = { cell };
        else for (let k = 0; k < span; k++) origin[col + k] = null;
        cells.push(cell);
        col += span;
      }
      rows.push(cells);
    }
    const rowHtml = (cells) => `<tr>${cells.map((c) => `<td${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}${c.style ? ` style="${c.style}"` : ''}>${c.content}</td>`).join('')}</tr>`;
    const head = headRows ? `<thead>${rows.slice(0, headRows).map(rowHtml).join('')}</thead>` : '';
    return `<table${tst.length ? ` style="${tst.join('; ')}"` : ''}>${head}<tbody>${rows.slice(headRows).map(rowHtml).join('')}</tbody></table>`;
  };

  /**
   * How a Word list level writes its numbers (data-lt, see parseListSpec) when that isn't the plain "1." the editor
   * draws itself — "1.1", "(a)", "Article 1" — or null. Every numbered level of such a list gets one, so a number can
   * show the levels above it; a numbered heading always gets one (`always`).
   */
  const specCache = {};
  const specOf = (numId, lvl, always = false) => {
    const def = numDef[numId] || {};
    const custom = always || (specCache[numId] ??= Object.entries(def).some(([l, d]) => d.fmt !== 'bullet' && (d.text !== `%${Number(l) + 1}.` || !CSS_OF_FMT[d.fmt] || d.fmt === 'none' || d.fmt === 'decimalZero')));
    if (!custom) return null;
    const fmts = Array.from({ length: lvl + 1 }, (_, l) => CSS_OF_FMT[def[l]?.fmt] || 'decimal');
    const spec = `${fmts.join(',')}|${def[lvl]?.text ?? ''}`;
    if (LIST_SPEC.test(spec)) return spec;
    lost.add('Some list number formats (shown as 1, 2, 3)');
    return null;
  };

  /** Block content (paragraphs, lists, tables, content controls) as HTML; lists are rebuilt from Word's numbering. */
  function renderBlocks(nodes) {
    const out = [];
    const stack = []; // open lists: { numId, tag }
    const counters = {}; // numId → item number per level
    const closeLists = (toDepth) => { while (stack.length > toDepth) out.push(`</li></${stack.pop().tag}>`); };
    const visit = (node) => {
      const ln = node.localName;
      if (ln === 'p') {
        const info = paraInfo(node);
        const pending = [];
        if (info.breakBefore) { closeLists(0); out.push(PAGE_DIV); }
        if (info.list && /^h[1-6]$/.test(info.tag)) {
          // A numbered heading stays a heading; its number ("1.2 Scope") is drawn from the list it belongs to.
          closeLists(0);
          const { numId, lvl } = info.list;
          const lv = (numDef[numId] || {})[lvl];
          const cnt = (counters[numId] ||= []);
          let attrs = '';
          if (lv && lv.fmt !== 'bullet') {
            cnt[lvl] = (cnt[lvl] ?? ((lv.start ?? 1) - 1)) + 1;
            cnt.length = lvl + 1;
            const spec = specOf(numId, lvl, true);
            if (spec) attrs = ` data-num="${esc(numId)}" data-lt="${esc(spec)}"`;
          } else if (lv) lost.add('Bullets on headings');
          const h = paraHtml(inlineHtml(node, pending), info);
          out.push((attrs ? h.replace(new RegExp(`^<${info.tag}`), `<${info.tag}${attrs}`) : h) + pending.join(''));
          return;
        }
        if (info.list) {
          const def = numDef[info.list.numId] || {};
          const lv = def[info.list.lvl] || { fmt: 'bullet', text: '•', start: 1 };
          const ordered = lv.fmt !== 'bullet';
          const tag = ordered ? 'ol' : 'ul';
          const depth = info.list.lvl + 1;
          if (stack.length >= depth && (stack[depth - 1].numId !== info.list.numId || stack[depth - 1].tag !== tag)) closeLists(depth - 1);
          if (stack.length > depth) closeLists(depth);
          if (stack.length === depth) out.push('</li>');
          const cnt = (counters[info.list.numId] ||= []);
          while (stack.length < depth) {
            const lvl = stack.length;
            const l2 = def[lvl] || lv;
            const ord = l2.fmt !== 'bullet';
            const t2 = ord ? 'ol' : 'ul';
            if (ord && !CSS_OF_FMT[l2.fmt]) lost.add('Some list number styles (shown as 1, 2, 3)');
            const type = ord ? CSS_OF_FMT[l2.fmt] || 'decimal' : BULLET_KIND(l2.text);
            // A level opened only to reach a deeper item holds the place of the item above it: no number of its own
            // (list-style-type: none) and the number that item had, so the next item there counts on from it.
            const holder = stack.length + 1 < depth;
            const start = ord ? (cnt[lvl] != null ? cnt[lvl] + (holder ? 0 : 1) : l2.start) : 1;
            const css = type !== defaultListType(ord, lvl) ? ` style="list-style-type: ${type}"` : '';
            const spec = ord ? specOf(info.list.numId, lvl) : null;
            out.push(`<${t2}${css} data-num="${esc(info.list.numId)}"${spec ? ` data-lt="${esc(spec)}"` : ''}${ord && start !== 1 ? ` start="${start}"` : ''}>`);
            stack.push({ numId: info.list.numId, tag: t2 });
            if (holder) out.push('<li style="list-style-type: none">');
          }
          cnt[info.list.lvl] = (cnt[info.list.lvl] ?? (lv.start - 1)) + 1;
          cnt.length = info.list.lvl + 1; // deeper levels start again
          const h = inlineHtml(node, pending);
          const seg = paraHtml(h, { tag: 'x', cls: '', style: '' });
          const own = /^<x>([\s\S]*)<\/x>/.exec(seg)?.[1] ?? '<br>';
          out.push(`<li${info.style ? ` style="${info.style}"` : ''}>${own}${seg.replace(/^<x>[\s\S]*?<\/x>/, '').replace(/<(\/?)x>/g, '<$1p>')}${pending.join('')}`);
          return;
        }
        closeLists(0);
        out.push(paraHtml(inlineHtml(node, pending), info) + pending.join(''));
        if (info.sectBreak) out.push(PAGE_DIV);
      } else if (ln === 'tbl') { closeLists(0); out.push(tableHtml(node)); }
      else if (ln === 'sdt') elKids(kid(node, 'sdtContent')).forEach(visit);
      else if (ln === 'customXml') elKids(node).forEach(visit);
      else if (ln === 'commentRangeStart' || ln === 'commentRangeEnd') inlineHtml({ childNodes: [node] }, []);
      else if (ln === 'altChunk') lost.add('Embedded documents (altChunk)');
    };
    nodes.forEach(visit);
    closeLists(0);
    return out.join('');
  }

  const body = kid(doc.documentElement, 'body');
  let bodyHtml = renderBlocks(elKids(body).filter((n) => n.localName !== 'sectPr'));
  // Footnotes and endnotes go in the editor's notes area at the end of the document.
  for (const kind of ['fn', 'en']) {
    if (!noteRefs[kind].length) continue;
    const notes = noteRefs[kind].map((id, i) => {
      const node = noteBodies[kind][id];
      noteLead = true;
      const pending = [];
      const inner = node ? kids(node, 'p').map((p) => inlineHtml(p, pending)).filter(Boolean).join('<br>') : '';
      noteLead = false;
      if (node && (kids(node, 'tbl').length || pending.length)) lost.add('Tables and text boxes in footnotes and endnotes');
      return `<p class="fn-note" id="${kind}w${esc(id)}"><a class="fn-back" href="#${kind}w${esc(id)}r">${kind === 'fn' ? i + 1 : toRoman(i + 1)}</a> ${inner.replace(/\u0000(PAGE|COL)\u0000/g, '')}</p>`;
    }).join('');
    bodyHtml += `<div class="doc-notes ${kind}-notes">${notes}</div>`;
  }
  for (const [id, c] of Object.entries(comments)) if (!c.used && !c.parent && !c.ranged && id) lost.add('Comments that weren’t attached to any text');

  // Page setup from the last section; headers, footers and the watermark from its default header and footer.
  const sect = kid(body, 'sectPr');
  const setup = { ...DEFAULT_SETUP, design: { ...DEFAULT_DESIGN } };
  const pgSz = kid(sect, 'pgSz');
  if (pgSz) {
    const w = Number(wAttr(pgSz, 'w')) / 1440;
    const h = Number(wAttr(pgSz, 'h')) / 1440;
    if (w > 0 && h > 0) {
      setup.orient = wAttr(pgSz, 'orient') === 'landscape' || w > h ? 'landscape' : 'portrait';
      const key = sizeKeyOf(w, h);
      if (key) setup.size = key;
      else { setup.size = 'custom'; setup.sizeCustom = { w: Math.min(w, h), h: Math.max(w, h) }; }
    }
  }
  const mar = kid(sect, 'pgMar');
  if (mar) {
    const m = ['top', 'right', 'bottom', 'left'].map((s) => Math.round((Math.abs(Number(wAttr(mar, s)) || 0) / 1440) * 1000) / 1000);
    const key = Object.entries(MARGINS).find(([, p]) => p.m.every((v, i) => Math.abs(v - m[i]) < 0.01))?.[0];
    if (key) setup.margins = key; else { setup.margins = 'custom'; setup.marginsCustom = m; }
  }
  const cols = kid(sect, 'cols');
  if (cols && Number(wAttr(cols, 'num')) > 1) setup.columns = { n: Math.min(4, Number(wAttr(cols, 'num'))), gap: (Number(wAttr(cols, 'space')) || 720) / 1440, line: toggleOn(kid(cols, 'sep')) || wAttr(cols, 'sep') === '1' };
  if (cols && Number(wAttr(cols, 'num')) > 4) lost.add('More than four text columns');
  const lnNum = kid(sect, 'lnNumType');
  if (lnNum) setup.lineNumbers = wAttr(lnNum, 'restart') === 'newPage' ? 'page' : 'continuous';
  const pgB = kid(sect, 'pgBorders');
  if (pgB) {
    const top = kid(pgB, 'top');
    const css = { single: 'solid', double: 'double', dashed: 'dashed', dotted: 'dotted' }[wAttr(top, 'val')];
    const sz = Number(wAttr(top, 'sz')) || 0;
    const shadow = /^(1|true|on)$/i.test(wAttr(top, 'shadow') || '');
    const all = Object.entries(BORDERS).filter(([, b]) => b.css === css);
    const key = css && (all.find(([, b]) => Math.round(b.w * 8) === sz && !!b.shadow === shadow) || all.find(([, b]) => !!b.shadow === shadow) || all[0]);
    if (key) { setup.design.border = key[0]; const c = wAttr(top, 'color'); if (HEX6.test(c || '')) setup.design.borderColor = `#${c.toUpperCase()}`; } else lost.add('Art page borders');
  }
  const bg = wAttr(kid(doc.documentElement, 'background'), 'color');
  if (bg && HEX6.test(bg)) setup.design.pageColor = `#${bg.toUpperCase()}`;
  const fontSet = Object.entries(FONT_SETS).find(([, f]) => f.b.toLowerCase() === bodyFont.toLowerCase())?.[0];
  if (fontSet) setup.design.fonts = fontSet;
  else if (bodyFont && /^[\w\s-]{1,60}$/.test(bodyFont)) bodyText.font = bodyFont;
  else if (bodyFont) lost.add(`The document’s default font (${bodyFont.slice(0, 40)}) — the theme font is used for body text`);
  // Body spacing that is one of the theme's spacing choices is that choice.
  const preset = bodyText.before == null && !bodyText.lineExact && Object.entries(SPACING).find(([, v]) => v.after === bodyText.after && v.line === bodyText.line)?.[0];
  if (preset) { setup.design.spacing = preset; delete bodyText.after; delete bodyText.line; }
  setup.text = bodyText;
  if (usedStyles.size) lost.add('Style names (text in the document’s own styles keeps their look as direct formatting)');

  const settings = partXml('settings', 'word/settings.xml');
  const sEl = (n) => (settings ? settings.getElementsByTagNameNS(W, n)[0] : null);
  if (sEl('trackRevisions') && toggleOn(sEl('trackRevisions'))) setup.review = { ...DEFAULT_SETUP.review, track: true };
  if (docLang && docLang !== 'en-US') setup.review = validReview({ ...(setup.review || DEFAULT_SETUP.review), lang: docLang });
  if (sEl('autoHyphenation') && toggleOn(sEl('autoHyphenation'))) setup.hyphenate = true;
  if (sEl('documentProtection') && wAttr(sEl('documentProtection'), 'enforcement') && !/^(0|false)$/.test(wAttr(sEl('documentProtection'), 'enforcement'))) lost.add('Editing restrictions (the file is opened without them)');

  /** Header / footer text with Word's page fields as {PAGE} / {NUMPAGES} / {DATE} / {TITLE}. */
  // Every section, in order (section breaks in paragraphs, then the body's own, the last). A section whose header
  // or footer is "Same as Previous" has no reference of that type: it shows the nearest earlier section's.
  const sects = descendants(body, 'sectPr').filter((s) => s.parentNode?.localName === 'pPr' || s.parentNode === body);
  if (sect && !sects.includes(sect)) sects.push(sect);
  const refId = (r) => r.getAttributeNS(R, 'id') || r.getAttribute('r:id') || '';
  /** The reference of `type` that section `i` shows (its own, or inherited), or null. */
  const refAt = (kind, type, i) => {
    for (let j = i; j >= 0; j--) {
      const r = kids(sects[j], `${kind}Reference`).find((x) => (wAttr(x, 'type') || 'default') === type);
      if (r) return r;
    }
    return null;
  };
  const hfOf = (kind) => {
    const lastAt = sects.length - 1;
    if (refAt(kind, 'first', lastAt) && kid(sect, 'titlePg')) lost.add('A different first-page header or footer');
    if (refAt(kind, 'even', lastAt) && sEl('evenAndOddHeaders')) lost.add('Different odd and even page headers or footers');
    const ref = refAt(kind, 'default', lastAt);
    // One header (footer) for the whole document: earlier sections showing another one lose theirs.
    const shown = new Set(sects.map((_, i) => refAt(kind, 'default', i)).filter(Boolean).map(refId));
    if (shown.size > 1) lost.add(kind === 'header' ? 'Different headers in different sections (the last section’s is used)' : 'Different footers in different sections (the last section’s is used)');
    const part = ref && xml(partOf(refId(ref)));
    const root = part?.documentElement;
    if (!root) return null;
    const tp = descendants(root, 'textpath').find((t) => t.getAttribute('string'));
    if (tp && kind === 'header') {
      setup.design.watermark = tp.getAttribute('string');
      setup.design.wmLayout = /rotation:\s*(315|-45)/.test(tp.parentElement?.getAttribute('style') || '') ? 'diagonal' : 'horizontal';
    }
    if (descendants(root, 'tbl').length || descendants(root, 'blip').length || descendants(root, 'imagedata').length) lost.add(`Pictures and tables in the ${kind} (its text is kept)`);
    const token = (instr) => ({ PAGE: '{PAGE}', NUMPAGES: '{NUMPAGES}', DATE: '{DATE}', TITLE: '{TITLE}' }[(/^\s*(\w+)/.exec(instr)?.[1] || '').toUpperCase()] || null);
    const paras = descendants(root, 'p').filter((p) => !descendants(p, 'txbxContent').length);
    let align = null;
    const texts = paras.map((p) => {
      let s = '';
      const stack = []; // open fields: { instr, phase, skip }
      const hidden = () => stack.some((f) => f.skip || f.phase === 'instr');
      const walk = (el) => {
        for (const c of elKids(el)) {
          const ln = c.localName;
          if (ln === 'fldSimple') { const t = token(wAttr(c, 'instr') || ''); if (t) s += t; else walk(c); continue; }
          if (ln === 'fldChar') {
            const t = wAttr(c, 'fldCharType');
            const f = stack[stack.length - 1];
            if (t === 'begin') stack.push({ instr: '', phase: 'instr', skip: false });
            else if (t === 'separate' && f) { f.phase = 'result'; const tk = token(f.instr); if (tk) { s += tk; f.skip = true; } } // the editor redraws {PAGE} etc.
            else if (t === 'end') { stack.pop(); if (f?.phase === 'instr' && token(f.instr)) s += token(f.instr); }
            continue;
          }
          if (ln === 'instrText') { if (stack.length) stack[stack.length - 1].instr += c.textContent; continue; }
          if (ln === 'pPr' || ln === 'rPr' || ln === 'del' || ln === 'pict' || ln === 'drawing' || ln === 'AlternateContent') continue;
          if (ln === 't') { if (!hidden()) s += c.textContent; } else if (ln === 'tab' || ln === 'ptab') { if (!hidden()) s += '  '; } else walk(c);
        }
      };
      walk(p);
      if (s.trim() && !align) align = wAttr(kid(kid(p, 'pPr'), 'jc'), 'val');
      return s.trim();
    }).filter(Boolean);
    const text = texts.join('  ');
    if (text.length > 300) lost.add(`Long ${kind} text (shortened)`);
    if (texts.length > 1) lost.add(`Line breaks in the ${kind} (its lines are joined)`);
    return { text, align: align === 'right' || align === 'end' ? 'right' : align === 'left' || align === 'start' || align === 'both' ? 'left' : 'center' };
  };
  const hd = hfOf('header');
  if (hd?.text) { setup.header = hd.text; setup.headerAlign = hd.align; }
  const ft = hfOf('footer');
  if (ft?.text) { setup.footer = ft.text; setup.footerAlign = ft.align; }

  for (const t of ['rPrChange', 'pPrChange', 'tblPrChange', 'tcPrChange', 'trPrChange', 'sectPrChange', 'numberingChange']) {
    if (doc.getElementsByTagNameNS(W, t).length) { lost.add('Tracked formatting changes (the new formatting is kept)'); break; }
  }
  // Crop, downscale and recompress the pictures, then put them in place of their placeholders.
  for (const [i, job] of pics.entries()) {
    // eslint-disable-next-line no-await-in-loop -- one picture at a time keeps the memory used low
    let out = await shrinkPicture(job.src, { crop: job.crop }).catch(() => ({ src: job.src }));
    if (dataUrlBytes(out.src) > MAX_IMPORT_IMAGE) { lost.add('Pictures larger than 3 MB that couldn’t be made smaller'); out = null; }
    else if (job.crop && out.src === job.src) lost.add('Picture cropping (pictures show uncropped)');
    bodyHtml = bodyHtml.replace(new RegExp(`<img src="wdpic:${i}"[^>]*>`, 'g'), (m) => (out ? m.replace(`wdpic:${i}`, () => out.src) : ''));
  }
  // Word shapes without a picture of them: drawn as the editor draws its shapes (or left out if that fails).
  if (shapeJobs.length) {
    let draw = null;
    try { draw = (await import('./insertTools')).drawShapePng; } catch { /* can't draw here */ }
    for (const [i, job] of shapeJobs.entries()) {
      let src = null;
      // eslint-disable-next-line no-await-in-loop -- one at a time, as the pictures above
      try { src = draw ? await draw(job) : null; } catch { src = null; }
      if (!src) lost.add('SmartArt, drawn shapes and other objects');
      bodyHtml = bodyHtml.replace(new RegExp(`<img src="wdshape:${i}"[^>]*>`, 'g'), (m) => (src ? m.replace(`wdshape:${i}`, () => src) : ''));
    }
  }
  setup.comments = threads;
  setup.importNotes = [...lost];
  return joinDoc(setup, sanitizeHtml(bodyHtml) || '<p><br></p>');
}

/* ---------------- .docx export ---------------- */

const TA_CATS = ['Cases', 'Statutes', 'Other Authorities', 'Rules', 'Treatises', 'Regulations', 'Constitutional Provisions'];
/** Characters XML 1.0 doesn't allow (controls, U+FFFE/U+FFFF, unpaired surrogates): Word refuses a file holding one. */
// eslint-disable-next-line no-control-regex
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export const xmlEsc = (s) => String(s).replace(XML_ILLEGAL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const twip = (pt) => Math.round(pt * 20);
// Namespaces a Word shape with text needs (declared only when there is one, so other files stay as they were).
const WPS_NS = ' xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"'
  + ' xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"'
  + ' xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" mc:Ignorable="w14 wp14"';

const NUM_FORMATS = [
  { key: 'disc', fmt: 'bullet', text: '•', font: 'Arial' },
  { key: 'circle', fmt: 'bullet', text: 'o', font: 'Courier New' },
  { key: 'square', fmt: 'bullet', text: '', font: 'Wingdings' },
  { key: 'decimal', fmt: 'decimal' },
  { key: 'lower-alpha', fmt: 'lowerLetter' },
  { key: 'upper-alpha', fmt: 'upperLetter' },
  { key: 'lower-roman', fmt: 'lowerRoman' },
  { key: 'upper-roman', fmt: 'upperRoman' },
];

// CSS list-style types ↔ Word number formats (anything else Word has is shown as decimal numbers).
const CSS_OF_FMT = { decimal: 'decimal', decimalZero: 'decimal-leading-zero', lowerLetter: 'lower-alpha', upperLetter: 'upper-alpha', lowerRoman: 'lower-roman', upperRoman: 'upper-roman', none: 'none' };
const FMT_OF_CSS = Object.fromEntries(Object.entries(CSS_OF_FMT).map(([k, v]) => [v, k]));

/**
 * Word numbering for the lists and numbered headings of a document. `abstracts`: per Word list, its levels
 * ({ fmt, text, start, font }); `nums`: { abs, overrides: [{ lvl, start }] }. Every level of a list shares one
 * numbering, so "1.1" / "(a)" / "Article 1" and numbering that continues after a paragraph come out as in Word.
 */
function numberingXml(abstracts, nums) {
  const abstract = abstracts.map((levels, i) => {
    const bullet = levels[0]?.fmt === 'bullet' || (!levels[0] && levels.find(Boolean)?.fmt === 'bullet');
    return `<w:abstractNum w:abstractNumId="${i}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, l) => {
      const def = levels[l] || defaultLevel(!bullet, l);
      const font = def.fmt === 'bullet' ? `<w:rPr><w:rFonts w:ascii="${def.font}" w:hAnsi="${def.font}" w:hint="default"/></w:rPr>` : '';
      return `<w:lvl w:ilvl="${l}"><w:start w:val="${Math.max(0, def.start ?? 1)}"/><w:numFmt w:val="${def.fmt}"/><w:lvlText w:val="${xmlEsc(def.text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (l + 1)}" w:hanging="360"/></w:pPr>${font}</w:lvl>`;
    }).join('')}</w:abstractNum>`;
  }).join('');
  const instances = nums.map((n, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${n.abs}"/>${n.overrides.map((o) => `<w:lvlOverride w:ilvl="${o.lvl}"><w:startOverride w:val="${Math.max(0, o.start)}"/></w:lvlOverride>`).join('')}</w:num>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}">${abstract}${instances}</w:numbering>`;
}
/** A list level's Word definition for a CSS list-style type (and, for numbers, the way they are written). */
function levelOf(cssType, lvl, template = null) {
  const f = NUM_FORMATS.find((x) => x.key === cssType);
  if (f?.fmt === 'bullet') return { fmt: 'bullet', text: f.text, font: f.font };
  if (cssType === 'none') return { fmt: 'none', text: template ?? '' };
  return { fmt: FMT_OF_CSS[cssType] || f?.fmt || 'decimal', text: template ?? `%${lvl + 1}.` };
}
const defaultLevel = (ordered, l) => levelOf(defaultListType(ordered, l), l);

/**
 * How a Word list level's numbers are written, kept on the list (data-lt): the number style of each level up to
 * this one and Word's level text, e.g. "decimal,decimal|%1.%2." (1.1), "decimal,lower-alpha|(%2)" ((a)),
 * "upper-roman|Article %1". The screen draws it with CSS counters (numberingCss); the export writes it back.
 */
export const LIST_SPEC = /^(decimal|decimal-leading-zero|lower-alpha|upper-alpha|lower-roman|upper-roman|none)(,(decimal|decimal-leading-zero|lower-alpha|upper-alpha|lower-roman|upper-roman|none)){0,8}\|[^|<>"\\\u0000-\u001f]{0,60}$/;
export function parseListSpec(spec) {
  if (!spec || !LIST_SPEC.test(spec)) return null;
  const bar = spec.indexOf('|');
  const fmts = spec.slice(0, bar).split(',');
  return { fmts, lvl: fmts.length - 1, text: spec.slice(bar + 1) };
}
/** CSS content for a level text: "%1.%2" → counter(wdn0, decimal) "." counter(wdn1, decimal). */
function markerContent({ fmts, text }) {
  const parts = text.split(/%([1-9])/);
  let out = '';
  parts.forEach((p, i) => {
    if (i % 2) out += ` counter(wdn${Number(p) - 1}, ${fmts[Number(p) - 1] || 'decimal'})`;
    else if (p) out += ` ${cssString(p)}`;
  });
  return out.trim() || '""';
}
/**
 * Numbered lists continued after other paragraphs (pieces of one Word list, same data-num) count on through the
 * document as Word counts: each later piece's start is recomputed from the items before it (headings numbered from
 * the list count too; an item at a level restarts the levels below it). Only the first piece of a level keeps the
 * start it was given. A start frozen at import showed two clause 3s once a clause was added, and the export made a
 * restart of it. Changes `root` in place; returns whether anything changed.
 */
export function renumberLists(root) {
  if (!root?.querySelectorAll) return false;
  const cnt = new Map(); // data-num → numbers counted so far, per level
  const isList = (n) => n.tagName === 'OL' || n.tagName === 'UL';
  const depthOf = (el) => { let l = 0; for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (isList(p)) l++; return Math.min(8, l); };
  const counted = (key) => { let c = cnt.get(key); if (!c) cnt.set(key, (c = [])); return c; };
  /** An item only holding the place of the one above a deeper item (no number, nothing of its own). */
  const holds = (li) => li?.tagName === 'LI' && /list-style-type:\s*none/.test(li.getAttribute('style') || '')
    && [...li.childNodes].every((k) => (k.nodeType === 3 ? !k.nodeValue.replace(/\u200b/g, '').trim() : k.nodeType !== 1 || isList(k) || k.tagName === 'BR'));
  let changed = false;
  for (const el of root.querySelectorAll('ol[data-num], ul[data-num], li, h1[data-num], h2[data-num], h3[data-num], h4[data-num], h5[data-num], h6[data-num], p[data-num]')) {
    if (el.tagName === 'LI') {
      const list = el.parentElement;
      if (!list || !isList(list) || !list.hasAttribute('data-num')) continue;
      const c = counted(list.getAttribute('data-num'));
      const lvl = depthOf(list);
      c[lvl] = (c[lvl] ?? 0) + 1;
      if (!holds(el)) c.length = lvl + 1; // deeper levels start again (not under a place holder: same item)
      continue;
    }
    const key = el.getAttribute('data-num');
    const c = counted(key);
    if (!isList(el)) { // a numbered heading
      const s = parseListSpec(el.getAttribute('data-lt'));
      if (!s) continue;
      c[s.lvl] = (c[s.lvl] ?? 0) + 1;
      c.length = s.lvl + 1;
      continue;
    }
    if (el.tagName !== 'OL') continue;
    const lvl = depthOf(el);
    const given = el.hasAttribute('start') && Number(el.getAttribute('start')) >= 0 ? Number(el.getAttribute('start')) : 1;
    if (c[lvl] == null) { c[lvl] = given - 1; continue; } // the first piece of this level: its own start
    // A piece opened only to reach a deeper item starts with an item holding the place of the one above (no number
    // of its own): it shows that number again, so the next item there counts on from it.
    const holder = holds(el.firstElementChild);
    const start = Math.max(0, c[lvl] + (holder ? 0 : 1));
    c[lvl] = start - 1;
    if (start === given) continue;
    if (start === 1) el.removeAttribute('start'); else el.setAttribute('start', String(start));
    changed = true;
  }
  return changed;
}

/**
 * CSS drawing Word's list and heading numbers ("1.1", "(a)", "Article 1") for the elements carrying a level text
 * (data-lt) under `root` (an element or document): one counter per Word level, so a number can show the numbers of
 * the levels above it, each in its own style. Lists keep their start number (start="…") and any items added later.
 */
export function numberingCss(root) {
  if (!root?.querySelectorAll) return '';
  const rules = new Set();
  for (const el of root.querySelectorAll('[data-lt]')) {
    const spec = el.getAttribute('data-lt');
    const s = parseListSpec(spec);
    if (!s) continue;
    const sel = `[data-lt=${cssString(spec)}]`;
    const content = markerContent(s);
    if (el.tagName === 'OL') {
      const start = Number(el.getAttribute('start'));
      rules.add(`.wd-body ol${sel}{counter-reset:wdn${s.lvl} 0;}`);
      if (el.hasAttribute('start') && Number.isFinite(start)) rules.add(`.wd-body ol${sel}[start="${start}"]{counter-reset:wdn${s.lvl} ${start - 1};}`);
      rules.add(`.wd-body ol${sel}>li{counter-increment:wdn${s.lvl};}`);
      rules.add(`.wd-body ol${sel}>li::marker{content:${content} " ";}`);
    } else if (/^(H[1-6]|P)$/.test(el.tagName)) {
      const deeper = Array.from({ length: 8 - s.lvl }, (_, i) => `wdn${s.lvl + 1 + i} 0`).join(' ');
      rules.add(`.wd-body ${el.tagName.toLowerCase()}${sel}{counter-increment:wdn${s.lvl};${deeper ? `counter-set:${deeper};` : ''}}`);
      rules.add(`.wd-body ${el.tagName.toLowerCase()}${sel}::before{content:${content};margin-right:.6em;}`);
    }
  }
  return [...rules].join('\n');
}

function stylesXml(design = DEFAULT_DESIGN, text = {}, lang = 'en-US') {
  const d = validDesign(design);
  const tx = validText(text);
  const f = FONT_SETS[d.fonts]; const c = COLOR_SETS[d.colors]; const sp = SPACING[d.spacing];
  const hx = (v) => v.replace('#', '').toUpperCase();
  const hf = `<w:rFonts w:ascii="${f.h}" w:hAnsi="${f.h}" w:cs="${f.h}"/>`;
  const caps = ['elegant', 'casual'].includes(d.styleSet) ? '<w:caps/>' : '';
  const bold = ['bold', 'casual', 'distinctive'].includes(d.styleSet) ? '<w:b/>' : '';
  const hColor = ['elegant', 'casual'].includes(d.styleSet) ? '000000' : d.styleSet === 'simple' ? hx(c.a) : d.styleSet === 'minimalist' ? '404040' : d.styleSet === 'shaded' ? 'FFFFFF' : hx(c.h);
  // pPr children must follow the schema order (… pBdr, shd, spacing, ind, jc, outlineLvl): borders and shading
  // go before the spacing, alignment after it.
  const hPara = (['distinctive', 'lines'].includes(d.styleSet) ? `<w:pBdr><w:bottom w:val="single" w:sz="${d.styleSet === 'lines' ? 4 : 12}" w:space="1" w:color="${d.styleSet === 'lines' ? 'BFBFBF' : hx(c.a)}"/></w:pBdr>` : '')
    + (d.styleSet === 'shaded' ? `<w:shd w:val="clear" w:color="auto" w:fill="${hx(c.h)}"/>` : '');
  const hJc = d.styleSet === 'centered' ? '<w:jc w:val="center"/>' : '';
  const titleBdr = ['elegant', 'lines'].includes(d.styleSet) ? '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="000000"/></w:pBdr>' : '';
  const titleJc = d.styleSet === 'centered' ? '<w:jc w:val="center"/>' : '';
  const DEFAULT_FONT = tx.font || f.b; // eslint-disable-line no-shadow -- the theme's (or imported) body font replaces the default below
  const bodySz = Math.round((tx.size || DEFAULT_SIZE_PT) * 2);
  const bodySpacing = `<w:spacing${tx.before != null ? ` w:before="${Math.round(tx.before * 20)}"` : ''} w:after="${Math.round((tx.after ?? sp.after) * 20)}" `
    + (tx.lineExact ? `w:line="${Math.round(tx.lineExact * 20)}" w:lineRule="exact"/>` : `w:line="${Math.round((tx.line || sp.line) * 240)}" w:lineRule="auto"/>`);
  const st =(id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>${extra}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}">`
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${DEFAULT_FONT}" w:hAnsi="${DEFAULT_FONT}" w:eastAsia="${DEFAULT_FONT}" w:cs="${DEFAULT_FONT}"/><w:sz w:val="${bodySz}"/><w:szCs w:val="${bodySz}"/><w:lang w:val="${xmlEsc(lang)}"/></w:rPr></w:rPrDefault>`
    + `<w:pPrDefault><w:pPr>${bodySpacing}</w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + st('Heading1', 'heading 1', `<w:keepNext/>${hPara}<w:spacing w:before="360" w:after="80"/>${hJc}<w:outlineLvl w:val="0"/>`, `${hf}${bold}${caps}<w:color w:val="${hColor}"/><w:sz w:val="${caps ? 26 : 40}"/>`)
    + st('Heading2', 'heading 2', `<w:keepNext/><w:spacing w:before="160" w:after="80"/>${hJc}<w:outlineLvl w:val="1"/>`, `${hf}${bold}${caps}<w:color w:val="${d.styleSet === 'shaded' ? hx(c.h) : hColor}"/><w:sz w:val="${caps ? 24 : 32}"/>`)
    + st('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="2"/>', `${hf}<w:color w:val="${hx(c.h)}"/><w:sz w:val="28"/>`)
    + [4, 5, 6].map((n) => st(`Heading${n}`, `heading ${n}`, `<w:keepNext/><w:spacing w:before="120" w:after="40"/><w:outlineLvl w:val="${n - 1}"/>`, `${hf}${n === 4 ? '<w:i/>' : ''}<w:color w:val="${hx(c.h)}"/><w:sz w:val="${[24, 22, 22][n - 4]}"/>`)).join('')
    + st('Title', 'Title', `${titleBdr}<w:spacing w:after="80" w:line="240" w:lineRule="auto"/>${titleJc}`, `${hf}${d.styleSet === 'bold' ? '<w:b/>' : ''}${d.styleSet === 'elegant' || d.styleSet === 'centered' ? '<w:caps/>' : ''}<w:spacing w:val="-10"/><w:kern w:val="28"/><w:sz w:val="56"/>`)
    + st('Subtitle', 'Subtitle', '', '<w:color w:val="595959"/><w:spacing w:val="15"/><w:sz w:val="28"/>')
    + st('Quote', 'Quote', '<w:spacing w:before="160"/><w:jc w:val="center"/>', '<w:i/><w:color w:val="404040"/>')
    + st('IntenseQuote', 'Intense Quote', `<w:pBdr><w:top w:val="single" w:sz="4" w:space="10" w:color="${hx(c.h)}"/><w:bottom w:val="single" w:sz="4" w:space="10" w:color="${hx(c.h)}"/></w:pBdr><w:spacing w:before="360" w:after="360"/><w:ind w:left="864" w:right="864"/><w:jc w:val="center"/>`, `<w:i/><w:color w:val="${hx(c.h)}"/>`)
    + st('Caption', 'caption', '<w:spacing w:after="200" w:line="240" w:lineRule="auto"/>', `<w:i/><w:iCs/><w:color w:val="${hx(c.h)}"/><w:sz w:val="18"/><w:szCs w:val="18"/>`)
    + st('FootnoteText', 'footnote text', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="20"/><w:szCs w:val="20"/>')
    + st('NoSpacing', 'No Spacing', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '')
    + st('ListParagraph', 'List Paragraph', '<w:ind w:left="720"/><w:contextualSpacing/>', '')
    + st('CommentText', 'annotation text', '<w:spacing w:line="240" w:lineRule="auto"/>', '<w:sz w:val="20"/><w:szCs w:val="20"/>')
    + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="467886"/><w:u w:val="single"/></w:rPr></w:style>'
    + '<w:style w:type="character" w:customStyle="1" w:styleId="WorkDriveTheme"><w:name w:val="WorkDrive theme"/><w:semiHidden/></w:style>'
    + '<w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/><w:rPr><w:sz w:val="16"/><w:szCs w:val="16"/></w:rPr></w:style>'
    + '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>'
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

/**
 * The parts ({ path, data }) of a Word (.docx) package for document HTML. Every part's elements are written in the
 * order the Office Open XML schema requires (Word refuses files that aren't).
 */
export function docxParts(html, { title = '' } = {}) {
  const { setup, body } = splitDoc(html);
  let bmId = 0;
  const bmNames = new Set();
  /** Word bookmark around an element's runs (bookmarks and headings a cross-reference points to); one per name. */
  const bm = (el, runs) => {
    const id = el.getAttribute?.('id');
    if (!id || bmNames.has(id.slice(0, 40))) return runs;
    bmNames.add(id.slice(0, 40));
    const n = bmId++;
    // A point bookmark (links and cross-references only need the place), read back as the editor's bookmark mark.
    return `<w:bookmarkStart w:id="${n}" w:name="${xmlEsc(id.slice(0, 40))}"/><w:bookmarkEnd w:id="${n}"/>${runs}`;
  };
  const root = parseHtml(sanitizeHtml(body)).body;
  renumberLists(root); // continued list pieces count on (an older saved start isn't made a restart)
  // Comments (one comment may highlight several pieces of text); replies become Word replies to it.
  const cmts = new Map();
  root.querySelectorAll('span.doc-comment[data-cid]').forEach((sp) => {
    const cid = sp.getAttribute('data-cid');
    let c = cmts.get(cid);
    if (!c) {
      const th = commentThread(setup, cid, sp);
      c = { n: cmts.size, first: sp, text: sp.getAttribute('data-comment') || '', author: sp.getAttribute('data-author') || 'Author', at: Number(sp.getAttribute('data-at')) || 0, replies: th.replies, resolved: th.resolved };
      cmts.set(cid, c);
    }
    c.last = sp;
  });
  let nextCid = cmts.size;
  for (const c of cmts.values()) c.replyIds = c.replies.map(() => nextCid++);
  const BLOCKISH = /^(P|H[1-6]|LI|TD|TH|DIV|BLOCKQUOTE|PRE|BODY)$/;
  /** A <br> with nothing after it in its paragraph only keeps an empty line open in the browser: Word doesn't need it. */
  const trailingBr = (n) => {
    for (let x = n; x && !BLOCKISH.test(x.tagName || ''); x = x.parentNode) {
      let s = x.nextSibling;
      while (s && s.nodeType === 3 && !s.nodeValue.replace(/\u200B/g, '').length) s = s.nextSibling;
      if (s) return false;
    }
    return true;
  };
  const media = []; // { path, data, rid, ext }
  const links = []; // { rid, href }
  const abstracts = []; // per Word list: its levels { fmt, text, start, font }
  const nums = []; // { abs, overrides: [{ lvl, start }] }
  const groups = new Map(); // a Word list's id (data-num) → { abs, numId, cnt }
  let rel = 10;
  let drawingId = 1;
  const pageIn = pageInches(setup);
  const mar = marginsOf(setup);
  const contentWidthPx = (pageIn.w - mar[1] - mar[3]) * 96;

  // Children of w:rPr in the order the schema requires (Word refuses files with them out of order).
  const runProps = (fmt) => {
    let p = '';
    if (fmt.link) p += '<w:rStyle w:val="Hyperlink"/>';
    if (fmt.font) p += `<w:rFonts w:ascii="${xmlEsc(fmt.font)}" w:hAnsi="${xmlEsc(fmt.font)}" w:cs="${xmlEsc(fmt.font)}"/>`;
    if (fmt.b) p += '<w:b/><w:bCs/>';
    if (fmt.i) p += '<w:i/><w:iCs/>';
    if (fmt.caps) p += '<w:caps/>';
    if (fmt.s) p += '<w:strike/>';
    if (fmt.color) p += `<w:color w:val="${fmt.color}"/>`;
    if (fmt.size) p += `<w:sz w:val="${Math.round(fmt.size * 2)}"/><w:szCs w:val="${Math.round(fmt.size * 2)}"/>`;
    const hl = fmt.bg && Object.entries(HIGHLIGHT).find(([, v]) => v === fmt.bg)?.[0];
    if (hl) p += `<w:highlight w:val="${hl}"/>`;
    if (fmt.u) p += '<w:u w:val="single"/>';
    if (fmt.bg && !hl) p += `<w:shd w:val="clear" w:color="auto" w:fill="${fmt.bg}"/>`;
    if (fmt.va) p += `<w:vertAlign w:val="${fmt.va}"/>`;
    return p ? `<w:rPr>${p}</w:rPr>` : '';
  };

  const textRuns = (text, fmt) => {
    const parts = text.split('\t');
    return parts.map((t, i) => `${i ? `<w:r>${runProps(fmt)}<w:tab/></w:r>` : ''}${t ? `<w:r>${runProps(fmt)}<w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r>` : ''}`).join('');
  };

  // Footnotes and endnotes become real Word notes; index and authority marks become XE / TA fields.
  const notes = { fn: [], en: [] };
  let revId = 1;
  /** w:id, w:author and w:date of a tracked change (<ins class="rev-ins"> / <del class="rev-del">). */
  const revWho = (n) => {
    const at = Number(n.getAttribute('data-at'));
    return `w:id="${revId++}" w:author="${xmlEsc(n.getAttribute('data-author') || 'Author')}"${at ? ` w:date="${new Date(at).toISOString().replace(/\.\d+Z$/, 'Z')}"` : ''}`;
  };
  /** A page / column break's run, inside Word's tracked insertion and/or deletion when Track Changes marked it. */
  const trackedBreak = (n, type) => {
    let run = `<w:r><w:br w:type="${type}"/></w:r>`;
    const del = [...n.children].find((k) => k.matches('del.rev-del'));
    const ins = [...n.children].find((k) => k.matches('ins.rev-ins'));
    if (del) run = `<w:del ${revWho(del)}>${run}</w:del>`;
    if (ins) run = `<w:ins ${revWho(ins)}>${run}</w:ins>`;
    return run;
  };
  const field = (instr) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${xmlEsc(instr)}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const q = (v) => String(v || '').replace(/"/g, "''");
  const f0 = (fmt) => ({ ...fmt });
  const noteRef = (sup) => {
    const kind = sup.classList.contains('en-ref') ? 'en' : 'fn';
    const target = (sup.querySelector('a')?.getAttribute('href') || '').slice(1);
    const note = target && root.ownerDocument.getElementById(target);
    const body = note ? note.cloneNode(true) : root.ownerDocument.createElement('p');
    body.querySelectorAll('.fn-back').forEach((b) => b.remove());
    // The note's text starts after the reference mark and one space (written below), as Word does.
    const tw = body.ownerDocument.createTreeWalker(body, 4);
    for (let tn = tw.nextNode(); tn; tn = tw.nextNode()) { tn.nodeValue = tn.nodeValue.replace(/^\s+/, ''); if (tn.nodeValue) break; }
    const id = notes[kind].length + 1;
    notes[kind].push({ id, runs: inline(body, {}) });
    return kind === 'fn'
      ? `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`
      : `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:endnoteReference w:id="${id}"/></w:r>`;
  };

  /**
   * A picture's drawing: `frame(graphic)` is its wp:inline / wp:anchor holding the given graphic (the same place, size
   * and wrapping for any graphic), `graphic` the picture itself. Null when the picture can't go in a Word file.
   */
  const pictureParts = (img) => {
    const m = /^data:image\/(png|jpe?g|gif|bmp|webp);base64,(.*)$/i.exec(img.getAttribute('src') || '');
    if (!m) return null;
    const ext = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
    if (ext === 'webp') return null; // Word can't show WebP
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
    const st = styleMap(img);
    const deg = rotationDeg(st.transform) || 0;
    const rot = deg ? ` rot="${Math.round(((deg % 360) + 360) % 360 * 60000)}"` : '';
    // A shape keeps what it is drawn from in its name, so it can be drawn again when the file is opened here.
    const shape = isShapeId(img.getAttribute('data-shape')) ? img.getAttribute('data-shape') : '';
    const docName = shape ? xmlEsc(shapeDocName(shape, img.getAttribute('data-fill'), img.getAttribute('data-line'), img.getAttribute('data-flip'))) : `Picture ${id}`;
    const docPr = `<wp:docPr id="${id}" name="${docName}"${img.getAttribute('alt') ? ` descr="${xmlEsc(img.getAttribute('alt').slice(0, 300))}"` : ''}/>`;
    const graphic = `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm${rot}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    const wrap = ['left', 'right', 'tb', 'behind', 'front'].find((x) => img.classList.contains(`wrap-${x}`));
    if (!wrap) return { cx, cy, rot, shape, graphic, frame: (g) => `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>${docPr}${g}</wp:inline>` };
    // Floating: anchored to its paragraph, as Word places a new shape. In front of / behind text: at its offset from
    // the paragraph (left from the column edge, top from the paragraph's top). Square / top and bottom: at the side.
    const free = wrap === 'front' || wrap === 'behind';
    const emu = (px) => Math.round((px || 0) * 9525);
    const posH = free ? `<wp:positionH relativeFrom="column"><wp:posOffset>${emu(offsetPx(st.left))}</wp:posOffset></wp:positionH>`
      : `<wp:positionH relativeFrom="column"><wp:align>${wrap === 'right' ? 'right' : wrap === 'tb' ? 'center' : 'left'}</wp:align></wp:positionH>`;
    const posV = `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${free ? emu(offsetPx(st.top)) : 0}</wp:posOffset></wp:positionV>`;
    const wrapXml = free ? '<wp:wrapNone/>' : wrap === 'tb' ? '<wp:wrapTopAndBottom/>' : `<wp:wrapSquare wrapText="${wrap === 'left' ? 'right' : 'left'}"/>`;
    const dist = free ? 'distT="0" distB="0" distL="114300" distR="114300"' : 'distT="25400" distB="76200" distL="127000" distR="127000"';
    return { cx, cy, rot, shape, graphic, frame: (g) => `<wp:anchor ${dist} simplePos="0" relativeHeight="${251658240 + id}" behindDoc="${wrap === 'behind' ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>${posH}${posV}<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${wrapXml}${docPr}${g}</wp:anchor>` };
  };
  const imageRun = (img) => {
    const p = pictureParts(img);
    return p ? `<w:r><w:drawing>${p.frame(p.graphic)}</w:drawing></w:r>` : '';
  };
  /**
   * A shape with text in it: a Word shape (wps:wsp) holding a text box, its preset geometry, fill, outline and turn,
   * with the picture as the fallback older readers show (mc:AlternateContent). Without text: the picture, as before.
   */
  let usedWps = false;
  const shapeBoxRun = (box) => {
    const img = [...box.children].find((c) => c.tagName === 'IMG');
    const ts = [...box.children].find((c) => c.classList.contains('wd-shape-text'));
    if (!img) return '';
    // The picture takes the box's placement (where the shape is, how it wraps and turns).
    const pic = img.cloneNode(false);
    for (const c of box.classList) if (c !== 'wd-shape-box') pic.classList.add(c);
    if (box.getAttribute('style')) pic.setAttribute('style', box.getAttribute('style'));
    const id = img.getAttribute('data-shape');
    if (!ts || !holdsText(id) || !ts.textContent.replace(/[\s\u200B]/g, '')) return imageRun(pic);
    const p = pictureParts(pic);
    if (!p) return '';
    usedWps = true;
    const hex = (c) => c.slice(1).toUpperCase();
    const paint = (c) => (c === 'none' ? '<a:noFill/>' : `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>`);
    const flip = shapeFlip(img.getAttribute('data-flip')) || '';
    const xf = `<a:xfrm${p.rot}${flip.includes('h') ? ' flipH="1"' : ''}${flip.includes('v') ? ' flipV="1"' : ''}><a:off x="0" y="0"/><a:ext cx="${p.cx}" cy="${p.cy}"/></a:xfrm>`;
    const spPr = `<wps:spPr>${xf}<a:prstGeom prst="${SHAPE_PRST[id]}"><a:avLst/></a:prstGeom>${paint(shapeColor(img.getAttribute('data-fill')) || SHAPE_FILL)}<a:ln w="19050">${paint(shapeColor(img.getAttribute('data-line')) || SHAPE_LINE)}</a:ln></wps:spPr>`;
    // The text: one paragraph (its lines are line breaks), centred unless set otherwise, with no space after.
    const body = ts.cloneNode(true);
    while (body.lastChild && (body.lastChild.nodeName === 'BR' || (body.lastChild.nodeType === 3 && !body.lastChild.nodeValue.trim()))) body.lastChild.remove();
    const jc = { left: 'left', right: 'right', justify: 'both' }[styleMap(ts)['text-align']] || 'center';
    const txt = `<w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="${jc}"/></w:pPr>${inline(body, fmtOf(ts, {}))}</w:p>`;
    const anchor = { top: 't', bottom: 'b' }[shapeVAlign(box.getAttribute('data-valign'))] || 'ctr';
    const wsp = `<wps:wsp><wps:cNvSpPr/>${spPr}<wps:txbx><w:txbxContent>${txt}</w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="${anchor}" anchorCtr="0"><a:noAutofit/></wps:bodyPr></wps:wsp>`;
    const shapeGraphic = `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">${wsp}</a:graphicData></a:graphic>`;
    // (Declared here too, so a shape in a footnote is well-formed in its own part.)
    return `<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" Requires="wps"><w:drawing>${p.frame(shapeGraphic)}</w:drawing></mc:Choice><mc:Fallback><w:drawing>${p.frame(p.graphic)}</w:drawing></mc:Fallback></mc:AlternateContent></w:r>`;
  };

  /** The run formatting inside element `n` (its tag and inline style), on top of `fmt`. */
  const fmtOf = (n, fmt) => {
    const t = n.tagName;
    const block = /^(P|H[1-6]|LI|PRE|BLOCKQUOTE|DIV|TD|TH)$/.test(t); // its shading is the paragraph's, not the runs'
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
    if (!block && s['background-color'] && toHex(s['background-color'])) f.bg = toHex(s['background-color']);
    if (s['font-size']) { const pt = toPt(s['font-size'], fmt.size || DEFAULT_SIZE_PT); if (pt) f.size = Math.max(1, Math.min(400, pt)); }
    if (s['font-family']) f.font = s['font-family'].split(',')[0].replace(/['"]/g, '').trim();
    if (s['vertical-align'] === 'super') f.va = 'superscript';
    if (s['vertical-align'] === 'sub') f.va = 'subscript';
    if (s['text-transform'] === 'uppercase') f.caps = true;
    return f;
  };

  /** Runs for the inline content of `node`, inheriting `fmt`. */
  const inline = (node, fmt) => {
    let out = '';
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { out += textRuns(n.nodeValue.replace(/\u200B/g, '').replace(/\n/g, ' '), fmt); continue; }
      if (n.nodeType !== 1) continue;
      const t = n.tagName;
      if (t === 'BR') { if (!trailingBr(n)) out += '<w:r><w:br/></w:r>'; continue; } // a paragraph's last <br> only keeps it open
      if (t === 'IMG') { out += imageRun(n); continue; }
      if (t === 'SPAN' && n.classList.contains('wd-shape-box')) { out += shapeBoxRun(n); continue; }
      if (t === 'SUP' && (n.classList.contains('fn-ref') || n.classList.contains('en-ref'))) { out += noteRef(n); continue; }
      if ((t === 'INS' || t === 'DEL') && n.classList.contains(t === 'INS' ? 'rev-ins' : 'rev-del')) {
        const who = revWho(n);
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
      const f = fmtOf(n, fmt);
      if (t === 'SPAN' && n.classList.contains('doc-comment') && cmts.has(n.getAttribute('data-cid'))) {
        // A comment's range starts at its first highlighted piece and ends (with the reference mark) after its last.
        const c = cmts.get(n.getAttribute('data-cid'));
        const ids = [c.n, ...c.replyIds];
        const pre = c.first === n ? ids.map((x) => `<w:commentRangeStart w:id="${x}"/>`).join('') : '';
        const post = c.last === n ? ids.map((x) => `<w:commentRangeEnd w:id="${x}"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${x}"/></w:r>`).join('') : '';
        out += pre + (n.getAttribute('id') ? bm(n, inline(n, f)) : inline(n, f)) + post;
        continue;
      }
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
    // Children of w:pPr in schema order: pStyle, numPr, suppressLineNumbers, pBdr, shd, spacing, ind, jc.
    let p = '';
    if (style) p += `<w:pStyle w:val="${style}"/>`;
    if (numId) p += `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${numId}"/></w:numPr>`;
    if (el.classList?.contains('ln-skip')) p += '<w:suppressLineNumbers/>';
    const borders = ['top', 'left', 'bottom', 'right'].filter((side) => s[`border-${side}`] && !/none|0px/.test(s[`border-${side}`]));
    if (borders.length) p += `<w:pBdr>${borders.map((side) => `<w:${side} w:val="single" w:sz="6" w:space="1" w:color="${toHex(/#[0-9a-f]{3,6}|rgb\([^)]*\)/i.exec(s[`border-${side}`])?.[0]) || 'auto'}"/>`).join('')}</w:pBdr>`;
    if (s['background-color'] && toHex(s['background-color'])) p += `<w:shd w:val="clear" w:color="auto" w:fill="${toHex(s['background-color'])}"/>`;
    const before = s['margin-top'] != null ? toPt(s['margin-top']) : null;
    const after = s['margin-bottom'] != null ? toPt(s['margin-bottom']) : inTable ? 0 : null;
    const lh = s['line-height'] && /^[\d.]+$/.test(s['line-height']) ? Number(s['line-height']) : null;
    const lhPt = !lh && /^[\d.]+pt$/.test(s['line-height'] || '') ? parseFloat(s['line-height']) : null;
    const lineAttr = lh ? ` w:line="${Math.round(lh * 240)}" w:lineRule="auto"` : lhPt ? ` w:line="${twip(lhPt)}" w:lineRule="exact"` : '';
    if (before != null || after != null || lineAttr) {
      p += `<w:spacing${before != null ? ` w:before="${twip(before)}"` : ''}${after != null ? ` w:after="${twip(after)}"` : ''}${lineAttr}/>`;
    }
    const left = s['margin-left'] ? toPt(s['margin-left']) || 0 : 0;
    const right = s['margin-right'] ? toPt(s['margin-right']) || 0 : 0;
    const indent = s['text-indent'] ? toPt(s['text-indent']) || 0 : 0;
    if (!numId && (left || right || indent)) p += `<w:ind${left ? ` w:left="${twip(left)}"` : ''}${right ? ` w:right="${twip(right)}"` : ''}${indent > 0 ? ` w:firstLine="${twip(indent)}"` : indent < 0 ? ` w:hanging="${twip(-indent)}"` : ''}/>`;
    const align = { center: 'center', right: 'right', justify: 'both', left: 'left', start: 'left', end: 'right' }[s['text-align']];
    if (align) p += `<w:jc w:val="${align}"/>`;
    return p ? `<w:pPr>${p}</w:pPr>` : '';
  };

  const STYLE_OF = (el) => {
    const t = el.tagName;
    if (/^H[1-6]$/.test(t)) return `Heading${t[1]}`;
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

  // A paragraph's own font settings (a heading in a Word file's own look, a paragraph style read from Word) go on
  // its runs, as Word keeps them.
  const para = (el, opts = {}) => `<w:p>${paraProps(el, { style: STYLE_OF(el), ...headingNum(el), ...opts })}${bm(el, inline(el, fmtOf(el, opts.fmt || (el.tagName === 'PRE' ? { font: 'Consolas' } : {}))))}</w:p>`;

  /*
   * Lists. Each Word list is one numbering with a level per depth: a list read from Word keeps its list's id
   * (data-num), so the parts of a list a paragraph interrupted continue it, and "1.1" can show the level above; a
   * list made here is one numbering with the lists nested in it. Numbers are counted as Word counts them; a list
   * that starts at some other number gets its own numbering starting there.
   */
  const groupFor = (el, lvl, def, parent, spec) => {
    const key = el.getAttribute('data-num');
    let g = key ? groups.get(key) : lvl > 0 ? parent : null;
    if (!g) { g = newGroup(); if (key) groups.set(key, g); }
    if (abstracts[g.abs][lvl] && (abstracts[g.abs][lvl].fmt !== def.fmt || abstracts[g.abs][lvl].text !== def.text)) g = newGroup(); // another kind of list at this level
    const levels = abstracts[g.abs];
    if (!levels[lvl]) levels[lvl] = def;
    if (spec) spec.fmts.forEach((f, j) => { if (j < lvl && !levels[j]) levels[j] = { ...levelOf(f, j), start: 1 }; }); // levels its number shows
    return g;
  };
  const newGroup = () => { abstracts.push([]); nums.push({ abs: abstracts.length - 1, overrides: [] }); return { abs: abstracts.length - 1, numId: nums.length, cnt: [] }; };
  const nextNo = (g, lvl) => (g.cnt[lvl] ?? ((abstracts[g.abs][lvl]?.start ?? 1) - 1)) + 1;
  const count = (g, lvl) => { g.cnt[lvl] = nextNo(g, lvl); g.cnt.length = lvl + 1; }; // deeper levels start again
  const nested = (c) => c.tagName === 'UL' || c.tagName === 'OL';
  /** An item only holding the place of a level above a deeper one (no number, nothing of its own): not a paragraph. */
  const placeholder = (li) => /list-style-type:\s*none/.test(li.getAttribute('style') || '')
    && ![...li.childNodes].some((c) => (c.nodeType === 3 ? c.nodeValue.replace(/\u200b/g, '').trim() : c.nodeType === 1 && !nested(c) && c.tagName !== 'BR' && (c.textContent.trim() || c.querySelector?.('img') || c.tagName === 'IMG')));
  const list = (el, lvl, parent = null) => {
    const ordered = el.tagName === 'OL';
    const spec = ordered ? parseListSpec(el.getAttribute('data-lt')) : null;
    const type = (spec && spec.fmts[spec.lvl]) || styleMap(el)['list-style-type'] || defaultListType(ordered, lvl);
    const items = [...el.children].filter((c) => c.tagName === 'LI');
    let lead = 0;
    while (lead < items.length && placeholder(items[lead])) lead++;
    const first = ordered ? (el.hasAttribute('start') && Number(el.getAttribute('start')) >= 0 ? Number(el.getAttribute('start')) : 1) + lead : 1;
    const g = groupFor(el, lvl, { ...levelOf(type, lvl, spec ? spec.text : null), start: first }, parent, spec);
    let ctr = g;
    if (ordered && items.length > lead && nextNo(g, lvl) !== first) {
      nums.push({ abs: g.abs, overrides: [{ lvl, start: first }] });
      ctr = { abs: g.abs, numId: nums.length, cnt: Object.assign([], { [lvl]: first - 1 }) };
    }
    let out = '';
    for (const li of el.children) {
      if (nested(li)) { out += list(li, Math.min(8, lvl + 1), g); continue; } // a list directly inside a list
      if (li.tagName !== 'LI') continue;
      // The item's own text, then any nested lists one level deeper.
      const own = li.cloneNode(true);
      [...own.children].filter(nested).forEach((c) => c.remove());
      if (!placeholder(li)) {
        const hidden = /list-style-type:\s*none/.test(li.getAttribute('style') || '');
        if (!hidden) count(ctr, lvl);
        out += `<w:p>${paraProps(li, { style: 'ListParagraph', ...(hidden ? {} : { numId: ctr.numId, lvl }) })}${inline(own, fmtOf(li, {}))}</w:p>`;
      }
      for (const sub of li.children) if (nested(sub)) out += list(sub, Math.min(8, lvl + 1), g);
    }
    return out;
  };
  /** A numbered heading's place in its Word list. */
  const headingNum = (el) => {
    const spec = /^(H[1-6]|P)$/.test(el.tagName) ? parseListSpec(el.getAttribute('data-lt')) : null;
    if (!spec) return {};
    const g = groupFor(el, spec.lvl, { ...levelOf(spec.fmts[spec.lvl], spec.lvl, spec.text), start: 1 }, null, spec);
    count(g, spec.lvl);
    return { numId: g.numId, lvl: spec.lvl };
  };

  /** Border CSS ("1pt solid #000000", "none") → a Word border element, or null. */
  const borderXml = (side, css) => {
    if (!css) return null;
    if (/^(none|0(px|pt)?)\b/i.test(css.trim()) || /\bnone\b/i.test(css)) return `<w:${side} w:val="nil"/>`;
    const w = toPt(/(-?[\d.]+(px|pt|in|cm|mm)?)/.exec(css)?.[1] || '1px') || 0.75;
    const style = /double/i.test(css) ? 'double' : /dashed/i.test(css) ? 'dashed' : /dotted/i.test(css) ? 'dotted' : 'single';
    const color = toHex(/#[0-9a-f]{3,6}\b|rgba?\([^)]*\)|\b[a-z]+$/i.exec(css.replace(/\b(solid|double|dashed|dotted)\b/gi, '').trim())?.[0]) || '000000';
    return `<w:${side} w:val="${style}" w:sz="${Math.max(2, Math.min(96, Math.round(w * 8)))}" w:space="0" w:color="${color}"/>`;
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
      return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${none}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="173" w:type="dxa"/><w:right w:w="173" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${trs}</w:tbl>`;
    }
    // The cell grid, with merged cells (colspan → gridSpan, rowspan → vMerge).
    const grid = [];
    rows.forEach((tr, r) => {
      grid[r] ||= [];
      let c = 0;
      for (const td of tr.children) {
        if (td.tagName !== 'TD' && td.tagName !== 'TH') continue;
        while (grid[r][c]) c++;
        const cs = Math.max(1, Number(td.getAttribute('colspan')) || 1);
        const rs = Math.max(1, Math.min(rows.length - r, Number(td.getAttribute('rowspan')) || 1));
        for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) { grid[r + dr] ||= []; grid[r + dr][c + dc] = { td, r0: r, c0: c, cs, rs }; }
        c += cs;
      }
    });
    const cols = Math.max(1, ...grid.map((g) => g.length));
    const ts = styleMap(el);
    const contentTw = Math.round((contentWidthPx / 96) * 1440);
    const pctW = /%$/.test(ts.width || '') ? Math.max(1, Math.min(100, parseFloat(ts.width))) : 0;
    const fixedW = !pctW && ts.width ? Math.round((toPt(ts.width) || 0) * 20) : 0;
    const totalTw = fixedW || Math.round(contentTw * (pctW ? pctW / 100 : 1));
    // Column widths: from cells that set one (Table Properties / Layout → Width), the rest share what's left.
    const widths = Array(cols).fill(0);
    for (const g of grid) for (let c = 0; c < cols; c++) {
      const cell = g[c];
      if (!cell || cell.cs !== 1 || cell.c0 !== c || widths[c]) continue;
      const w = styleMap(cell.td).width;
      if (w && !/%$/.test(w)) widths[c] = Math.round((toPt(w) || 0) * 20);
      else if (w) widths[c] = Math.round((totalTw * parseFloat(w)) / 100);
    }
    const unknown = widths.filter((w) => !w).length;
    // A table with no width of its own whose every column has one is as wide as its columns (Word gives the table's
    // preferred width priority, so writing the text width here would stretch it to the margins).
    const tblTw = !pctW && !fixedW && !unknown ? widths.reduce((a, b) => a + b, 0) : totalTw;
    if (unknown) { const share = Math.max(360, Math.floor((totalTw - widths.reduce((a, b) => a + b, 0)) / unknown)); widths.forEach((w, i) => { if (!w) widths[i] = share; }); }
    const sumW = (c, n) => widths.slice(c, c + n).reduce((a, b) => a + b, 0);
    const pad = (s, side) => (s[`padding-${side}`] != null ? toPt(s[`padding-${side}`]) : null);
    const tcPr = (cell, cont) => {
      const s = styleMap(cell.td);
      const shade = s['background-color'] && toHex(s['background-color']);
      const bds = ['top', 'left', 'bottom', 'right'].map((side) => borderXml(side, s[`border-${side}`])).filter(Boolean).join('');
      const mars = ['top', 'left', 'bottom', 'right'].map((side) => { const v = pad(s, side); return v != null ? `<w:${side} w:w="${twip(v)}" w:type="dxa"/>` : ''; }).join('');
      const va = { middle: 'center', bottom: 'bottom' }[s['vertical-align']];
      // Schema order: tcW, gridSpan, vMerge, tcBorders, shd, tcMar, vAlign.
      return `<w:tcPr><w:tcW w:w="${sumW(cell.c0, cell.cs)}" w:type="dxa"/>${cell.cs > 1 ? `<w:gridSpan w:val="${cell.cs}"/>` : ''}${cell.rs > 1 ? `<w:vMerge${cont ? '' : ' w:val="restart"'}/>` : ''}${bds ? `<w:tcBorders>${bds}</w:tcBorders>` : ''}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}${mars ? `<w:tcMar>${mars}</w:tcMar>` : ''}${va ? `<w:vAlign w:val="${va}"/>` : ''}</w:tcPr>`;
    };
    const body2 = grid.map((g, r) => {
      let tcs = '';
      for (let c = 0; c < cols;) {
        const cell = g[c];
        if (!cell) { tcs += `<w:tc><w:tcPr><w:tcW w:w="${widths[c]}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`; c++; continue; }
        if (cell.r0 !== r) { tcs += `<w:tc>${tcPr(cell, true)}<w:p/></w:tc>`; c += cell.cs; continue; } // a merged cell's lower part
        const head = cell.td.tagName === 'TH';
        let content = blocks(cell.td, { inTable: true, fmt: head ? { b: true } : {} }) || '<w:p/>';
        if (!/(<\/w:p>|<w:p\/>)$/.test(content)) content += '<w:p/>'; // a cell must end with a paragraph
        tcs += `<w:tc>${tcPr(cell, false)}${content}</w:tc>`;
        c += cell.cs;
      }
      const tr = rows[r];
      const header = tr?.parentElement?.tagName === 'THEAD';
      return `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${tcs}</w:tr>`;
    }).join('');
    const jc = ts['margin-left'] === 'auto' ? (ts['margin-right'] === 'auto' ? 'center' : 'right') : null;
    // Schema order in w:tblPr: tblStyle, tblW, jc, …, tblLook.
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${pctW ? pctW * 50 : tblTw}" w:type="${pctW ? 'pct' : 'dxa'}"/>${jc ? `<w:jc w:val="${jc}"/>` : ''}<w:tblLook w:val="04A0"/></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${body2}</w:tbl>`;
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
        if (t === 'UL' || t === 'OL') out += list(n, 0);
        else if (t === 'TABLE') {
          out += table(n);
          // Word needs a paragraph between two tables (else they merge) and after the last one; nowhere else, so a
          // download → upload round trip doesn't add empty paragraphs.
          let nx = n.nextSibling;
          while (nx && ((nx.nodeType !== 1 && !(nx.nodeType === 3 && nx.nodeValue.replace(/\u200B/g, '').trim())) || nx.classList?.contains('doc-notes'))) nx = nx.nextSibling;
          if (!nx || nx.tagName === 'TABLE') out += '<w:p/>';
        }
        else if (t === 'HR') out += '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>';
        else if (t === 'DIV' && n.classList.contains('page-break')) out += `<w:p>${trackedBreak(n, 'page')}</w:p>`;
        else if (t === 'DIV' && n.classList.contains('doc-notes')) { /* written as Word footnotes / endnotes */ }
        else if (t === 'DIV' && n.classList.contains('col-break')) out += `<w:p>${trackedBreak(n, 'column')}</w:p>`;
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

  const bodyXml = (blocks(root) || '<w:p/>').replace(/<w:p><\/w:p>/g, '<w:p/>');
  const pw = Math.round(pageIn.w * 1440);
  const ph = Math.round(pageIn.h * 1440);
  const [mt, mr, mb, ml] = mar.map((x) => Math.round(x * 1440));
  // Header and footer parts, with {PAGE} / {NUMPAGES} as Word fields.
  const hfParts = [];
  const hfXml = (kind, text, align) => {
    // {PAGE}, {NUMPAGES}, {DATE} and {TITLE} become Word fields (read back as the same placeholders).
    const field = (instr, shown) => `<w:fldSimple w:instr=" ${xmlEsc(instr)} "><w:r><w:t xml:space="preserve">${xmlEsc(shown)}</w:t></w:r></w:fldSimple>`;
    const FIELDS = { '{PAGE}': ['PAGE', '1'], '{NUMPAGES}': ['NUMPAGES', '1'], '{DATE}': ['DATE \\@ "M/d/yyyy"', hfFill('{DATE}')], '{TITLE}': ['TITLE', title] };
    const runs = String(text).split(/(\{PAGE\}|\{NUMPAGES\}|\{DATE\}|\{TITLE\})/).filter(Boolean)
      .map((part) => (FIELDS[part] ? field(...FIELDS[part]) : `<w:r><w:t xml:space="preserve">${xmlEsc(part)}</w:t></w:r>`)).join('');
    const tag = kind === 'header' ? 'hdr' : 'ftr';
    const rid = `rId${++rel}`;
    const wm = kind === 'header' && setup.design.watermark ? watermarkVml(setup.design) : '';
    hfParts.push({ kind, rid, name: `${kind}1.xml`, xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${tag} xmlns:w="${W}" xmlns:r="${R}" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><w:p><w:pPr><w:jc w:val="${align === 'right' ? 'right' : align === 'left' ? 'left' : 'center'}"/></w:pPr>${wm}${runs}</w:p></w:${tag}>` });
    return `<w:${kind}Reference w:type="default" r:id="${rid}"/>`;
  };
  const hfRefs = (setup.header || setup.design.watermark ? hfXml('header', setup.header, setup.headerAlign) : '') + (setup.footer ? hfXml('footer', setup.footer, setup.footerAlign) : '');
  const sect = `<w:sectPr>${hfRefs}<w:pgSz w:w="${pw}" w:h="${ph}"${setup.orient === 'landscape' ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${mt}" w:right="${mr}" w:bottom="${mb}" w:left="${ml}" w:header="720" w:footer="720" w:gutter="0"/>${pageBorders(setup.design)}${setup.lineNumbers !== 'none' ? `<w:lnNumType w:countBy="1" w:restart="${setup.lineNumbers === 'page' ? 'newPage' : 'continuous'}"/>` : ''}${setup.columns.n > 1 ? `<w:cols w:num="${setup.columns.n}" w:space="${Math.round(setup.columns.gap * 1440)}"${setup.columns.line ? ' w:sep="1"' : ''}/>` : ''}</w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"${usedWps ? WPS_NS : ''}>${setup.design.pageColor ? `<w:background w:color="${setup.design.pageColor.slice(1)}"/>` : ''}<w:body>${bodyXml}${sect}</w:body></w:document>`;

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
  // Comments (comments.xml) and their replies / resolved state (commentsExtended.xml, Word 2013+).
  const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
  const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';
  const paraId = (n) => (0x10000000 + n).toString(16).toUpperCase();
  const isoDate = (at) => (at ? ` w:date="${new Date(at).toISOString().replace(/\.\d+Z$/, 'Z')}"` : '');
  const initials = (a) => xmlEsc(String(a || '').split(/\s+/).filter(Boolean).map((x) => x[0]).join('').slice(0, 4).toUpperCase() || 'A');
  const commentXml = (id, author, at, text) => {
    const lines = String(text || '').split('\n');
    const paras = lines.map((l, i) => `<w:p${i === lines.length - 1 ? ` w14:paraId="${paraId(id)}" w14:textId="77777777"` : ''}><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>${i === 0 ? '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>' : ''}<w:r><w:t xml:space="preserve">${xmlEsc(l)}</w:t></w:r></w:p>`).join('');
    return `<w:comment w:id="${id}" w:author="${xmlEsc(String(author || 'Author').slice(0, 120))}"${isoDate(at)} w:initials="${initials(author)}">${paras}</w:comment>`;
  };
  const cList = [...cmts.values()];
  const commentParts = cList.length ? [
    { name: 'comments.xml', rid: 'rId6', ct: 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml', type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments',
      xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}" xmlns:w14="${W14}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14">${cList.map((c) => commentXml(c.n, c.author, c.at, c.text) + c.replies.map((rp, i) => commentXml(c.replyIds[i], rp.a, Number(rp.at) || 0, rp.t)).join('')).join('')}</w:comments>` },
    { name: 'commentsExtended.xml', rid: 'rId7', ct: 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml', type: 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended',
      xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="${W15}">${cList.map((c) => `<w15:commentEx w15:paraId="${paraId(c.n)}" w15:done="${c.resolved ? 1 : 0}"/>${c.replyIds.map((r) => `<w15:commentEx w15:paraId="${paraId(r)}" w15:paraIdParent="${paraId(c.n)}" w15:done="${c.resolved ? 1 : 0}"/>`).join('')}`).join('')}</w15:commentsEx>` },
  ] : [];
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const relsXml = (list) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`;
  const mediaRels = media.map((m) => `<Relationship Id="${m.rid}" Type="${REL}/image" Target="media/${m.name}"/>`);
  const linkRels = links.map((l) => `<Relationship Id="${l.rid}" Type="${REL}/hyperlink" Target="${xmlEsc(l.href)}" TargetMode="External"/>`);
  const exts = [...new Set(media.map((m) => m.ext))];
  const WML = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="${WML}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${WML}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${WML}.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="${WML}.settings+xml"/>${noteParts.map((n) => `<Override PartName="/word/${n.name}" ContentType="${WML}.${n.type}+xml"/>`).join('')}${hfParts.map((h) => `<Override PartName="/word/${h.name}" ContentType="${WML}.${h.kind}+xml"/>`).join('')}${commentParts.map((c) => `<Override PartName="/word/${c.name}" ContentType="${c.ct}"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const docRels = relsXml([
    `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>`, `<Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>`, `<Relationship Id="rId3" Type="${REL}/settings" Target="settings.xml"/>`,
    ...noteParts.map((n) => `<Relationship Id="${n.rid}" Type="${REL}/${n.type}" Target="${n.name}"/>`),
    ...commentParts.map((c) => `<Relationship Id="${c.rid}" Type="${c.type}" Target="${c.name}"/>`),
    ...mediaRels, ...hfParts.map((h) => `<Relationship Id="${h.rid}" Type="${REL}/${h.kind}" Target="${h.name}"/>`), ...linkRels,
  ]);
  // Notes may hold pictures and links too: their parts get the same image and hyperlink relationships.
  const noteRels = relsXml([...mediaRels, ...linkRels]);
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  // w:settings children in schema order.
  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}">${setup.design.pageColor ? '<w:displayBackgroundShape/>' : ''}${setup.review.track ? '<w:trackRevisions/>' : ''}${setup.review.protect.mode !== 'none' ? `<w:documentProtection w:edit="${{ readonly: 'readOnly', comments: 'comments', tracked: 'trackedChanges' }[setup.review.protect.mode]}" w:enforcement="1"/>` : ''}<w:defaultTabStop w:val="720"/>${setup.hyphenate ? '<w:autoHyphenation/>' : ''}<w:characterSpacingControl w:val="doNotCompress"/>${notes.fn.length ? '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>' : ''}${notes.en.length ? '<w:endnotePr><w:endnote w:id="-1"/><w:endnote w:id="0"/></w:endnotePr>' : ''}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
  return [
    { path: '[Content_Types].xml', data: contentTypes },
    { path: '_rels/.rels', data: relsXml([`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>`, '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>', `<Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/>`]) },
    { path: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${title ? `<dc:title>${xmlEsc(title)}</dc:title>` : ''}<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>` },
    { path: 'docProps/app.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>WorkDrive</Application></Properties>' },
    { path: 'word/document.xml', data: documentXml },
    { path: 'word/styles.xml', data: stylesXml(setup.design, setup.text, setup.review.lang) },
    { path: 'word/settings.xml', data: settingsXml },
    ...noteParts.map((n) => ({ path: `word/${n.name}`, data: n.xml })),
    ...noteParts.filter(() => media.length || links.length).map((n) => ({ path: `word/_rels/${n.name}.rels`, data: noteRels })),
    ...commentParts.map((c) => ({ path: `word/${c.name}`, data: c.xml })),
    { path: 'word/numbering.xml', data: numberingXml(abstracts, nums) },
    { path: 'word/_rels/document.xml.rels', data: docRels },
    ...media.map((m) => ({ path: m.path, data: m.data })),
    ...hfParts.map((h) => ({ path: `word/${h.name}`, data: h.xml })),
  ];
}

/** Build a real Word (.docx) file from document HTML. */
export function htmlToDocx(html, opts = {}) {
  return new Blob([makeZip(docxParts(html, opts))], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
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
.wd-body{font-family:var(--doc-font,'${DEFAULT_FONT}',Calibri,'Segoe UI',Arial,sans-serif);font-size:var(--doc-size,${DEFAULT_SIZE_PT}pt);line-height:var(--doc-line,1.16);color:#000;word-wrap:break-word;counter-reset:wdn0 wdn1 wdn2 wdn3 wdn4 wdn5 wdn6 wdn7 wdn8;}
.wd-body p,.wd-body h1,.wd-body h2,.wd-body h3,.wd-body h4,.wd-body h5,.wd-body h6,.wd-body li,.wd-body blockquote,.wd-body td,.wd-body th{white-space:pre-wrap;}
.wd-body p{margin:var(--doc-before,0) 0 var(--doc-after,8pt);}
.wd-body p.no-spacing{margin:0;line-height:1;}
.wd-body h1,.wd-body h2,.wd-body h3,.wd-body h4,.wd-body h5,.wd-body h6,.wd-body p.doc-title{font-family:var(--doc-hfont,inherit);}
.wd-body h1{font-size:20pt;font-weight:400;color:var(--doc-h,#0f4761);margin:18pt 0 4pt;}
.wd-body h2{font-size:16pt;font-weight:400;color:var(--doc-h,#0f4761);margin:8pt 0 4pt;}
.wd-body h3{font-size:14pt;font-weight:400;color:var(--doc-h,#0f4761);margin:8pt 0 4pt;}
.wd-body h4,.wd-body h5,.wd-body h6{font-size:11pt;font-weight:400;color:var(--doc-h,#0f4761);margin:6pt 0 2pt;}
.wd-body h4{font-size:12pt;font-style:italic;}
.wd-body p.doc-title{font-size:28pt;letter-spacing:-0.5pt;line-height:1;margin:0 0 4pt;}
.wd-body p.doc-subtitle{font-size:14pt;color:#595959;letter-spacing:0.75pt;margin:0 0 8pt;}
.wd-body p.doc-quote,.wd-body blockquote{font-style:italic;color:#404040;text-align:center;margin:8pt 43pt;}
.wd-body p.doc-intense{font-style:italic;color:var(--doc-h,#0f4761);text-align:center;border-top:1px solid var(--doc-h,#0f4761);border-bottom:1px solid var(--doc-h,#0f4761);padding:10pt 0;margin:18pt 43pt;}
.wd-body ul,.wd-body ol{margin:0 0 8pt;padding-left:36pt;}
.wd-body li{margin:0;}
.wd-body li>ul,.wd-body li>ol{margin:0;}
.wd-body li[style*="list-style-type: none"]::marker{content:none !important;}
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
.wd-body :is(.page-break,.col-break):has(>ins.rev-ins){border-top-color:#b4009e;}
.wd-body :is(.page-break,.col-break):has(>ins.rev-ins)::after{color:#b4009e;text-decoration:underline;}
.wd-body :is(.page-break,.col-break):has(>del.rev-del){border-top-color:#d13438;}
.wd-body :is(.page-break,.col-break):has(>del.rev-del)::after{color:#d13438;text-decoration:line-through;}
.wd-body:is(.mk-simple,.mk-none) :is(.page-break,.col-break):has(>del.rev-del),.wd-body.mk-original :is(.page-break,.col-break):has(>ins.rev-ins){display:none;}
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
.wd-body :is(img,.wd-shape-box).wrap-left{float:left;margin:2pt 10pt 6pt 0;}
.wd-body :is(img,.wd-shape-box).wrap-right{float:right;margin:2pt 0 6pt 10pt;}
.wd-body img.wrap-tb{display:block;margin:6pt auto;}
.wd-body .wd-shape-box.wrap-tb{display:block;width:fit-content;margin:6pt auto;}
.wd-body :is(img,.wd-shape-box).wrap-behind{position:absolute;z-index:-1;}
.wd-body :is(img,.wd-shape-box).wrap-front{position:absolute;z-index:3;}
.wd-body :is(p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,td,th):has(img.wrap-front,img.wrap-behind,.wd-shape-box.wrap-front,.wd-shape-box.wrap-behind){position:relative;}
.wd-body :is(img,.wd-shape-box).obj-hidden{visibility:hidden;}
.wd-body .wd-shape-box{display:inline-block;position:relative;width:max-content;line-height:0;text-indent:0;vertical-align:bottom;}
.wd-body .wd-shape-box>img{display:block;max-width:none;}
.wd-body .wd-shape-box.wrap-front,.wd-body .wd-shape-box.wrap-behind{transform-origin:50% 50%;}
.wd-body .wd-shape-text{position:absolute;inset:0;box-sizing:border-box;padding:.05in .1in;overflow:visible;align-content:center;text-align:center;white-space:pre-wrap;overflow-wrap:break-word;font:normal ${DEFAULT_SIZE_PT}pt/1.16 var(--doc-font,'${DEFAULT_FONT}',Calibri,'Segoe UI',Arial,sans-serif);color:#000;text-transform:none;letter-spacing:normal;}
.wd-body .wd-shape-box[data-valign=top]>.wd-shape-text{align-content:start;}
.wd-body .wd-shape-box[data-valign=bottom]>.wd-shape-text{align-content:end;}
${Object.entries(SHAPE_TEXT_INSET).map(([id, [t, r, b, l]]) => `.wd-body .wd-shape-box>img[data-shape=${id}]+.wd-shape-text{inset:${t}% ${r}% ${b}% ${l}%;}`).join('\n')}
.wd-body.ie-subtle img{box-shadow:0 3px 8px rgba(0,0,0,.3);}
.wd-body.ie-soft img{border-radius:12px;box-shadow:0 0 10px rgba(0,0,0,.18);}
.wd-body.ie-framed img{border:6px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.35);}
.wd-body.ie-outline img{border:2px solid var(--doc-a);padding:2px;}
`;

/** Does this browser print @page margin boxes (headers and footers with page numbers)? Chrome and Edge do. */
function printsMarginBoxes() {
  if (typeof navigator === 'undefined') return true;
  const brands = navigator.userAgentData?.brands;
  if (brands) return brands.some((b) => /Chromium|Chrome|Edge/i.test(b.brand));
  return /Chrome\/|Edg\//.test(navigator.userAgent) && !/Firefox\//.test(navigator.userAgent);
}

/** Open the browser's print dialog (also "Save as PDF") for a document. */
/** opts.markup: the review view to print, as on screen ('all' | 'simple' | 'none' | 'original'); comments: show them. */
export function printDoc(html, title = 'Document', opts = {}) {
  const mk = opts.markup ? ` mk-${opts.markup === 'simple' ? 'none' : opts.markup}${opts.comments === false ? ' mk-nocomments' : ''}` : '';
  const { setup, body } = splitDoc(html);
  const { w, h } = pageInches(setup);
  const [mt, mr, mb, ml] = marginsOf(setup);
  const docTitle = String(title).replace(/\.[^.]+$/, '');
  // {PAGE} and {NUMPAGES} become the print counters; other text is a quoted CSS string.
  const cssContent = (t) => String(t).split(/(\{PAGE\}|\{NUMPAGES\})/).filter(Boolean)
    .map((part) => (part === '{PAGE}' ? 'counter(page)' : part === '{NUMPAGES}' ? 'counter(pages)' : cssString(hfFill(part, { title: docTitle })))).join(' ');
  const box = (where, t, align) => (t ? `@${where}-${align}{content:${cssContent(t)};font:9pt '${DEFAULT_FONT}',Calibri,Arial,sans-serif;color:#444;}` : '');
  // Page margin boxes (@top-center…) are drawn by Chrome and Edge only. Other browsers (Firefox, Safari) repeat
  // fixed elements on every printed page instead: the header and footer go there, without page numbers (they
  // can't count pages), "Page {PAGE} of {NUMPAGES}" left out rather than printed wrong.
  const marginBoxes = printsMarginBoxes();
  const margins = marginBoxes ? box('top', setup.header, setup.headerAlign) + box('bottom', setup.footer, setup.footerAlign) : '';
  const fixedHF = (t, align, top) => {
    const text = hfFill(String(t || '').replace(/(page\s*)?\{PAGE\}(\s*of\s*\{NUMPAGES\})?|\{NUMPAGES\}/gi, ''), { title: docTitle })
      .replace(/(\s*[·|\-–—]\s*)+$|^(\s*[·|\-–—]\s*)+/g, '').trim();
    if (marginBoxes || !text) return '';
    const place = top ? `top:${-mt}in;height:${mt}in` : `bottom:${-mb}in;height:${mb}in`;
    return `<div style="position:fixed;left:0;right:0;${place};display:flex;align-items:center;justify-content:${align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center'};font:9pt '${DEFAULT_FONT}',Calibri,Arial,sans-serif;color:#444;white-space:pre;">${esc(text)}</div>`;
  };
  const hfFixed = fixedHF(setup.header, setup.headerAlign, true) + fixedHF(setup.footer, setup.footerAlign, false);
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
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${w}in ${h}in;margin:${mt}in ${mr}in ${mb}in ${ml}in;${margins}}html,body{margin:0;background:#fff;}${PAGE_CSS}${numberingCss(Object.assign(document.createElement('template'), { innerHTML: sanitizeHtml(body) }).content)}.wd-body .page-break{border:0;}.wd-body .doc-comment{background:none;border:0;}*{-webkit-print-color-adjust:exact;print-color-adjust:exact;}${pageBg}</style></head><body>${wm}${border}${hfFixed}<div class="wd-body ${designClass(dz)}${mk}${setup.hyphenate ? ' hyph' : ''}" lang="${esc(setup.review.lang)}" style="${(cssVarText(designVars(dz, setup.text)) + (setup.columns.n > 1 ? `;column-count:${setup.columns.n};column-gap:${setup.columns.gap}in${setup.columns.line ? ';column-rule:1px solid #000' : ''}` : '')).replace(/"/g, '&quot;')}">${sanitizeHtml(body)}</div></body></html>`);
  d.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.addEventListener('afterprint', done);
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(done, 60000); }, 150);
}
