// Rich documents: a document's formatted body is kept as sanitized HTML in `item.html`, with a plain-text copy in
// `item.content` (search, compare, card previews and older code keep reading that). This module converts between
// that HTML, plain text and real Word (.docx) files, and decides which HTML is allowed in at all.
//
// The stored HTML is: <div class="wd-doc" data-size=… data-orient=… data-margins=…>…body…</div>
// where the wrapper carries the page setup (Layout tab) and the body holds paragraphs, lists, tables and images.

import { makeZip } from '../utils/exporters';
import { readZip } from '../utils/zip';

/* ---------------- Page setup ---------------- */

export const PAGE_SIZES = {
  letter: { label: 'Letter', detail: '8.5" × 11"', w: 8.5, h: 11 },
  a4: { label: 'A4', detail: '21 cm × 29.7 cm', w: 8.27, h: 11.69 },
  legal: { label: 'Legal', detail: '8.5" × 14"', w: 8.5, h: 14 },
};
/** Margins in inches: [top, right, bottom, left]. */
export const MARGINS = {
  normal: { label: 'Normal', detail: 'All sides 1"', m: [1, 1, 1, 1] },
  narrow: { label: 'Narrow', detail: 'All sides 0.5"', m: [0.5, 0.5, 0.5, 0.5] },
  moderate: { label: 'Moderate', detail: 'Top/bottom 1", sides 0.75"', m: [1, 0.75, 1, 0.75] },
  wide: { label: 'Wide', detail: 'Top/bottom 1", sides 2"', m: [1, 2, 1, 2] },
};
export const DEFAULT_SETUP = { size: 'letter', orient: 'portrait', margins: 'normal' };
export const DEFAULT_FONT = 'Aptos';
export const DEFAULT_SIZE_PT = 12;

/** Page width and height in inches for a setup. */
export function pageInches(setup) {
  const s = PAGE_SIZES[setup.size] || PAGE_SIZES.letter;
  return setup.orient === 'landscape' ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

const validSetup = (o = {}) => ({
  size: PAGE_SIZES[o.size] ? o.size : DEFAULT_SETUP.size,
  orient: o.orient === 'landscape' ? 'landscape' : 'portrait',
  margins: MARGINS[o.margins] ? o.margins : DEFAULT_SETUP.margins,
});

const hasDom = () => typeof DOMParser !== 'undefined';
const parseHtml = (html) => new DOMParser().parseFromString(`<!doctype html><body>${html || ''}</body>`, 'text/html');

/** Split stored HTML into its page setup and body HTML. */
export function splitDoc(html) {
  if (!html) return { setup: { ...DEFAULT_SETUP }, body: '' };
  if (!hasDom()) {
    const m = /^<div class="wd-doc"([^>]*)>([\s\S]*)<\/div>$/.exec(html.trim());
    if (!m) return { setup: { ...DEFAULT_SETUP }, body: html };
    const attr = (k) => new RegExp(`data-${k}="([^"]*)"`).exec(m[1])?.[1];
    return { setup: validSetup({ size: attr('size'), orient: attr('orient'), margins: attr('margins') }), body: m[2] };
  }
  const doc = parseHtml(html);
  const root = doc.body.firstElementChild;
  if (root && root.classList.contains('wd-doc') && doc.body.children.length === 1) {
    return { setup: validSetup({ size: root.dataset.size, orient: root.dataset.orient, margins: root.dataset.margins }), body: root.innerHTML };
  }
  return { setup: { ...DEFAULT_SETUP }, body: doc.body.innerHTML };
}

/** Wrap body HTML and its page setup back into the stored form. */
export function joinDoc(setup, body) {
  const s = validSetup(setup);
  return `<div class="wd-doc" data-size="${s.size}" data-orient="${s.orient}" data-margins="${s.margins}">${body || ''}</div>`;
}

/* ---------------- Sanitizing ---------------- */

// Tags kept as they are. Anything else is unwrapped (its text stays), except DROP tags whose contents go too.
const KEEP = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'span', 'a', 'img', 'div', 'code', 'mark', 'small', 'big']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'head', 'meta', 'link', 'title', 'svg', 'math', 'template', 'noscript', 'canvas', 'audio', 'video', 'form', 'input', 'button', 'select', 'textarea', 'xml']);
const CLASSES = new Set(['no-spacing', 'doc-title', 'doc-subtitle', 'doc-quote', 'doc-intense', 'page-break', 'fx-shadow', 'fx-outline', 'fx-glow']);
const STYLE_PROPS = new Set(['font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line', 'color', 'background-color',
  'text-align', 'line-height', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'text-indent', 'padding-left', 'vertical-align', 'list-style-type',
  'border-top', 'border-bottom', 'border-left', 'border-right', 'width', 'letter-spacing', 'text-transform', 'white-space']);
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
    if (tag === 'strike' || tag === 'del') tag = 's';
    const el = doc.createElement(tag);
    const css = cleanStyle(n.getAttribute('style'));
    if (css) el.setAttribute('style', css);
    const cls = (n.getAttribute('class') || '').split(/\s+/).filter((c) => CLASSES.has(c));
    if (cls.length) el.setAttribute('class', cls.join(' '));
    if (tag === 'a') {
      const href = (n.getAttribute('href') || '').trim();
      if (SAFE_HREF.test(href)) { el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
    }
    if (tag === 'img') {
      el.setAttribute('src', n.getAttribute('src'));
      el.setAttribute('alt', (n.getAttribute('alt') || '').slice(0, 300));
      for (const a of ['width', 'height']) { const v = n.getAttribute(a); if (/^\d{1,4}$/.test(v || '')) el.setAttribute(a, v); }
    }
    if (tag === 'td' || tag === 'th') for (const a of ['colspan', 'rowspan']) { const v = n.getAttribute(a); if (/^\d{1,2}$/.test(v || '')) el.setAttribute(a, v); }
    if (tag === 'ol') { const v = n.getAttribute('start'); if (/^\d{1,5}$/.test(v || '')) el.setAttribute('start', v); }
    if (tag === 'div' && el.classList.contains('page-break')) el.setAttribute('contenteditable', 'false');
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

function stylesXml() {
  const st = (id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>${extra}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}">`
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${DEFAULT_FONT}" w:hAnsi="${DEFAULT_FONT}" w:eastAsia="${DEFAULT_FONT}" w:cs="${DEFAULT_FONT}"/><w:sz w:val="${DEFAULT_SIZE_PT * 2}"/><w:szCs w:val="${DEFAULT_SIZE_PT * 2}"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>`
    + '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="278" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + st('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="360" w:after="80"/><w:outlineLvl w:val="0"/>', '<w:color w:val="0F4761"/><w:sz w:val="40"/>')
    + st('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="1"/>', '<w:color w:val="0F4761"/><w:sz w:val="32"/>')
    + st('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="2"/>', '<w:color w:val="0F4761"/><w:sz w:val="28"/>')
    + st('Title', 'Title', '<w:spacing w:after="80" w:line="240" w:lineRule="auto"/>', '<w:spacing w:val="-10"/><w:kern w:val="28"/><w:sz w:val="56"/>')
    + st('Subtitle', 'Subtitle', '', '<w:color w:val="595959"/><w:spacing w:val="15"/><w:sz w:val="28"/>')
    + st('Quote', 'Quote', '<w:spacing w:before="160"/><w:jc w:val="center"/>', '<w:i/><w:color w:val="404040"/>')
    + st('IntenseQuote', 'Intense Quote', '<w:pBdr><w:top w:val="single" w:sz="4" w:space="10" w:color="0F4761"/><w:bottom w:val="single" w:sz="4" w:space="10" w:color="0F4761"/></w:pBdr><w:spacing w:before="360" w:after="360"/><w:ind w:left="864" w:right="864"/><w:jc w:val="center"/>', '<w:i/><w:color w:val="0F4761"/>')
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
export function htmlToDocx(html) {
  const { setup, body } = splitDoc(html);
  const root = parseHtml(sanitizeHtml(body)).body;
  const media = []; // { path, data, rid, ext }
  const links = []; // { rid, href }
  const nums = []; // { abstract, start }
  let rel = 10;
  let drawingId = 1;
  const pageIn = pageInches(setup);
  const mar = (MARGINS[setup.margins] || MARGINS.normal).m;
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
    return null;
  };

  const para = (el, opts = {}) => `<w:p>${paraProps(el, { style: STYLE_OF(el), ...opts })}${inline(el, opts.fmt || (el.tagName === 'PRE' ? { font: 'Consolas' } : {}))}</w:p>`;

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
  const sect = `<w:sectPr><w:pgSz w:w="${pw}" w:h="${ph}"${setup.orient === 'landscape' ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${mt}" w:right="${mr}" w:bottom="${mb}" w:left="${ml}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${bodyXml}${sect}</w:body></w:document>`;

  const exts = [...new Set(media.map((m) => m.ext))];
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${media.map((m) => `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join('')}${links.map((l) => `<Relationship Id="${l.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEsc(l.href)}" TargetMode="External"/>`).join('')}</Relationships>`;
  const blob = makeZip([
    { path: '[Content_Types].xml', data: contentTypes },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { path: 'word/document.xml', data: documentXml },
    { path: 'word/styles.xml', data: stylesXml() },
    { path: 'word/numbering.xml', data: numberingXml(nums) },
    { path: 'word/_rels/document.xml.rels', data: docRels },
    ...media.map((m) => ({ path: m.path, data: m.data })),
  ]);
  return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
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
.wd-body{font-family:'${DEFAULT_FONT}',Calibri,'Segoe UI',Arial,sans-serif;font-size:${DEFAULT_SIZE_PT}pt;line-height:1.16;color:#000;word-wrap:break-word;}
.wd-body p,.wd-body h1,.wd-body h2,.wd-body h3,.wd-body h4,.wd-body li,.wd-body blockquote{white-space:pre-wrap;}
.wd-body p{margin:0 0 8pt;}
.wd-body p.no-spacing{margin:0;line-height:1;}
.wd-body h1{font-size:20pt;font-weight:400;color:#0f4761;margin:18pt 0 4pt;}
.wd-body h2{font-size:16pt;font-weight:400;color:#0f4761;margin:8pt 0 4pt;}
.wd-body h3,.wd-body h4,.wd-body h5,.wd-body h6{font-size:14pt;font-weight:400;color:#0f4761;margin:8pt 0 4pt;}
.wd-body p.doc-title{font-size:28pt;letter-spacing:-0.5pt;line-height:1;margin:0 0 4pt;}
.wd-body p.doc-subtitle{font-size:14pt;color:#595959;letter-spacing:0.75pt;margin:0 0 8pt;}
.wd-body p.doc-quote,.wd-body blockquote{font-style:italic;color:#404040;text-align:center;margin:8pt 43pt;}
.wd-body p.doc-intense{font-style:italic;color:#0f4761;text-align:center;border-top:1px solid #0f4761;border-bottom:1px solid #0f4761;padding:10pt 0;margin:18pt 43pt;}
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
`;

/** Open the browser's print dialog (also "Save as PDF") for a document. */
export function printDoc(html, title = 'Document') {
  const { setup, body } = splitDoc(html);
  const { w, h } = pageInches(setup);
  const [mt, mr, mb, ml] = (MARGINS[setup.margins] || MARGINS.normal).m;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const d = frame.contentDocument;
  d.open();
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${w}in ${h}in;margin:${mt}in ${mr}in ${mb}in ${ml}in;}html,body{margin:0;background:#fff;}${PAGE_CSS}.wd-body .page-break{border:0;}</style></head><body><div class="wd-body">${sanitizeHtml(body)}</div></body></html>`);
  d.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.addEventListener('afterprint', done);
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(done, 60000); }, 150);
}
