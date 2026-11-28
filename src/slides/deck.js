// Presentations: the stored deck model, layouts and themes, and .pptx conversion.
//
// item.deck = { size: '16:9' | '4:3', theme, slides: [Slide] }   (item.slides keeps [{ title, body }] text for older code)
// Slide = { id, layout, bg, hidden, notes, transition: { type, dur }, shapes: [Shape] }
// Shape = { id, kind: 'text' | 'shape' | 'image' | 'line', geom, x, y, w, h, rot, flipH, flipV, fill, line: { color, w, dash },
//           shadow, ph: 'title' | 'subtitle' | 'body' | null, html, text: { size, font, color, b, i, u, align, valign }, src, alt }
// Geometry is in CSS pixels on a 96-dpi slide (16:9 = 1280 × 720), so font sizes in pt render at their real size.

import { sanitizeHtml, htmlToText } from '../editor/richText';
import { makeZip } from '../utils/exporters';
import { readZip } from '../utils/zip';

export const SIZES = { '16:9': { w: 1280, h: 720, label: 'Widescreen (16:9)' }, '4:3': { w: 960, h: 720, label: 'Standard (4:3)' } };
export const EMU = 9525; // per CSS pixel

export const THEMES = {
  office: { name: 'Office Theme', bg: '#FFFFFF', title: '#000000', text: '#000000', accent: '#156082', accent2: '#E97132', heading: 'Aptos Display', body: 'Aptos' },
  slate: { name: 'Slate', bg: '#F3F4F6', title: '#1F2937', text: '#374151', accent: '#4F46E5', accent2: '#0EA5E9', heading: 'Segoe UI Semibold', body: 'Segoe UI', deco: 'band' },
  facet: { name: 'Facet', bg: '#FFFFFF', title: '#1E5E3A', text: '#262626', accent: '#2E8B57', accent2: '#90C226', heading: 'Trebuchet MS', body: 'Trebuchet MS', deco: 'bar' },
  retrospect: { name: 'Retrospect', bg: '#FFF8F0', title: '#7C2D12', text: '#44403C', accent: '#EA580C', accent2: '#A16207', heading: 'Georgia', body: 'Calibri', deco: 'footer' },
  ion: { name: 'Ion', bg: '#0F5257', title: '#FFFFFF', text: '#E6F4F1', accent: '#F2C14E', accent2: '#7FD1AE', heading: 'Century Gothic', body: 'Century Gothic', deco: 'bar' },
  midnight: { name: 'Midnight', bg: '#111827', title: '#FFFFFF', text: '#D1D5DB', accent: '#3B82F6', accent2: '#F59E0B', heading: 'Segoe UI Semibold', body: 'Segoe UI', deco: 'band' },
};
export const themeOf = (deck) => THEMES[deck?.theme] || THEMES.office;

export const TRANSITIONS = [['none', 'None'], ['fade', 'Fade'], ['push', 'Push'], ['wipe', 'Wipe'], ['cover', 'Cover'], ['zoom', 'Zoom']];

export const GEOMS = {
  rect: 'Rectangle', roundRect: 'Rounded Rectangle', ellipse: 'Oval', triangle: 'Isosceles Triangle', rtTriangle: 'Right Triangle',
  diamond: 'Diamond', parallelogram: 'Parallelogram', trapezoid: 'Trapezoid', pentagon: 'Regular Pentagon', hexagon: 'Hexagon',
  star5: 'Star: 5 Points', heart: 'Heart', rightArrow: 'Arrow: Right', leftArrow: 'Arrow: Left', upArrow: 'Arrow: Up', downArrow: 'Arrow: Down', chevron: 'Arrow: Chevron',
};

let seq = 0;
export const uid = (p = 's') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/* ---------------- Layouts ---------------- */

export const LAYOUTS = {
  title: { name: 'Title Slide', phs: [
    { ph: 'title', x: 160, y: 170, w: 960, h: 210, size: 54, align: 'center', valign: 'bottom' },
    { ph: 'subtitle', x: 160, y: 400, w: 960, h: 130, size: 24, align: 'center', valign: 'top' },
  ] },
  content: { name: 'Title and Content', phs: [
    { ph: 'title', x: 88, y: 38, w: 1104, h: 130, size: 40, valign: 'middle' },
    { ph: 'body', x: 88, y: 190, w: 1104, h: 460, size: 24, valign: 'top' },
  ] },
  section: { name: 'Section Header', phs: [
    { ph: 'title', x: 88, y: 180, w: 1104, h: 260, size: 54, valign: 'bottom' },
    { ph: 'subtitle', x: 88, y: 460, w: 1104, h: 120, size: 24, valign: 'top', muted: true },
  ] },
  two: { name: 'Two Content', phs: [
    { ph: 'title', x: 88, y: 38, w: 1104, h: 130, size: 40, valign: 'middle' },
    { ph: 'body', x: 88, y: 190, w: 540, h: 460, size: 24, valign: 'top' },
    { ph: 'body', x: 652, y: 190, w: 540, h: 460, size: 24, valign: 'top' },
  ] },
  comparison: { name: 'Comparison', phs: [
    { ph: 'title', x: 88, y: 38, w: 1104, h: 120, size: 40, valign: 'middle' },
    { ph: 'subtitle', x: 88, y: 176, w: 540, h: 64, size: 24, valign: 'bottom', bold: true },
    { ph: 'body', x: 88, y: 246, w: 540, h: 404, size: 20, valign: 'top' },
    { ph: 'subtitle', x: 652, y: 176, w: 540, h: 64, size: 24, valign: 'bottom', bold: true },
    { ph: 'body', x: 652, y: 246, w: 540, h: 404, size: 20, valign: 'top' },
  ] },
  titleOnly: { name: 'Title Only', phs: [{ ph: 'title', x: 88, y: 38, w: 1104, h: 130, size: 40, valign: 'middle' }] },
  blank: { name: 'Blank', phs: [] },
};
export const PROMPT = { title: 'Click to add title', subtitle: 'Click to add subtitle', body: 'Click to add text' };

const scaleX = (deck) => (SIZES[deck?.size] || SIZES['16:9']).w / 1280;

/** Placeholder shapes for a layout (positions scaled to the deck's width). */
export function layoutShapes(layout, deck, contents = []) {
  const k = scaleX(deck);
  return (LAYOUTS[layout] || LAYOUTS.blank).phs.map((p, i) => ({
    id: uid('sh'), kind: 'text', ph: p.ph, x: Math.round(p.x * k), y: p.y, w: Math.round(p.w * k), h: p.h, rot: 0,
    html: contents[i] || '',
    text: { size: p.size, align: p.align || 'left', valign: p.valign || 'top', ...(p.bold ? { b: true } : {}), ...(p.muted ? { muted: true } : {}) },
  }));
}
export function newSlide(deck, layout = 'content', contents) {
  return { id: uid('sl'), layout, bg: null, hidden: false, notes: '', transition: { type: 'none', dur: 0.6 }, shapes: layoutShapes(layout, deck, contents) };
}

/** Apply a different layout: placeholders keep their text in order, other shapes stay. */
export function applyLayout(slide, layout, deck) {
  const old = slide.shapes.filter((s) => s.ph);
  const fresh = layoutShapes(layout, deck);
  const used = new Set();
  const placed = fresh.map((f) => {
    const match = old.find((o) => !used.has(o) && (o.ph === f.ph || (f.ph !== 'title' && o.ph !== 'title')));
    if (match) used.add(match);
    return match ? { ...f, html: match.html, text: { ...f.text, ...match.text, size: f.text.size, align: f.text.align, valign: f.text.valign } } : f;
  });
  // Placeholder text with nowhere to go becomes an ordinary text box, so nothing is lost.
  const leftovers = old.filter((o) => !used.has(o) && htmlToText(o.html).trim()).map((o) => ({ ...o, ph: null }));
  return { ...slide, layout, shapes: [...placed, ...leftovers, ...slide.shapes.filter((s) => !s.ph)] };
}

/* ---------------- Text helpers ---------------- */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Plain lines → slide HTML ("• " lines become bullets). */
export function linesToHtml(text, bullets = false) {
  const lines = String(text || '').split('\n');
  if (!lines.some((l) => l.trim())) return '';
  const isBullet = (l) => /^\s*[•\-*]\s+/.test(l);
  if (bullets || lines.every((l) => !l.trim() || isBullet(l))) return `<ul>${lines.filter((l) => l.trim()).map((l) => `<li>${esc(l.replace(/^\s*[•\-*]\s+/, ''))}</li>`).join('')}</ul>`;
  return lines.map((l) => `<p>${l ? esc(l) : '<br>'}</p>`).join('');
}
export const shapeText = (s) => (s.kind === 'text' || s.kind === 'shape' ? htmlToText(s.html || '') : '');

/** [{ title, body }] for search, compare and thumbnails. */
export function deckToSlides(deck) {
  return (deck?.slides || []).map((sl) => {
    const title = sl.shapes.find((s) => s.ph === 'title');
    const rest = sl.shapes.filter((s) => s !== title).map(shapeText).filter((t) => t.trim());
    return { title: title ? shapeText(title).replace(/\n/g, ' ') : rest.shift()?.split('\n')[0] || '', body: rest.join('\n') };
  });
}

/** A deck for older [{ title, body }] slides (samples, templates). */
export function deckFromSlides(slides = []) {
  const deck = { size: '16:9', theme: 'office', slides: [] };
  slides.forEach((s, i) => {
    const layout = i === 0 ? 'title' : 'content';
    deck.slides.push(newSlide(deck, layout, [s.title ? `<p>${esc(s.title)}</p>` : '', linesToHtml(s.body || '', i > 0)]));
  });
  if (!deck.slides.length) deck.slides.push(newSlide(deck, 'title'));
  return deck;
}

export function normalizeDeck(d) {
  const deck = { size: SIZES[d?.size] ? d.size : '16:9', theme: THEMES[d?.theme] ? d.theme : 'office', slides: (d?.slides || []).map((s) => ({
    id: s.id || uid('sl'), layout: s.layout || 'blank', bg: s.bg || null, hidden: !!s.hidden, notes: s.notes || '',
    transition: { type: 'none', dur: 0.6, ...(s.transition || {}) },
    shapes: (s.shapes || []).map((sh) => ({ id: sh.id || uid('sh'), rot: 0, ...sh, html: sh.html ? sanitizeHtml(sh.html) : sh.html })),
  })) };
  if (!deck.slides.length) deck.slides.push(newSlide(deck, 'title'));
  return deck;
}
export const cloneDeck = (d) => (typeof structuredClone === 'function' ? structuredClone(d) : JSON.parse(JSON.stringify(d)));

/* ---------------- Shape outlines (SVG paths in a 0..100 box) ---------------- */

export function geomPath(g) {
  switch (g) {
    case 'triangle': return 'M50 0 L100 100 L0 100 Z';
    case 'rtTriangle': return 'M0 0 L100 100 L0 100 Z';
    case 'diamond': return 'M50 0 L100 50 L50 100 L0 50 Z';
    case 'parallelogram': return 'M25 0 L100 0 L75 100 L0 100 Z';
    case 'trapezoid': return 'M25 0 L75 0 L100 100 L0 100 Z';
    case 'pentagon': return 'M50 0 L100 38 L81 100 L19 100 L0 38 Z';
    case 'hexagon': return 'M25 0 L75 0 L100 50 L75 100 L25 100 L0 50 Z';
    case 'star5': return 'M50 0 L61.8 35.4 L100 38.2 L69 60.9 L80.9 100 L50 76.4 L19.1 100 L31 60.9 L0 38.2 L38.2 35.4 Z';
    case 'heart': return 'M50 100 C20 75 0 55 0 30 C0 10 15 0 28 0 C40 0 47 8 50 18 C53 8 60 0 72 0 C85 0 100 10 100 30 C100 55 80 75 50 100 Z';
    case 'rightArrow': return 'M0 25 L60 25 L60 0 L100 50 L60 100 L60 75 L0 75 Z';
    case 'leftArrow': return 'M100 25 L40 25 L40 0 L0 50 L40 100 L40 75 L100 75 Z';
    case 'upArrow': return 'M25 100 L25 40 L0 40 L50 0 L100 40 L75 40 L75 100 Z';
    case 'downArrow': return 'M25 0 L75 0 L75 60 L100 60 L50 100 L0 60 L25 60 Z';
    case 'chevron': return 'M0 0 L75 0 L100 50 L75 100 L0 100 L25 50 Z';
    default: return null; // rect, roundRect and ellipse are drawn with CSS
  }
}

/* ---------------- .pptx export ---------------- */

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const hex = (c) => {
  const s = String(c || '').trim();
  let m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (m) return m[1].toUpperCase();
  m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return m[1].split('').map((x) => x + x).join('').toUpperCase();
  m = /^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(s);
  return m ? [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase() : null;
};
const E = (px) => Math.round(px * EMU);
const ptOf = (v) => { const m = /^([\d.]+)(pt|px)?$/.exec(String(v || '').trim()); return m ? (m[2] === 'px' ? Number(m[1]) * 0.75 : Number(m[1])) : null; };
const PRST = { rect: 'rect', roundRect: 'roundRect', ellipse: 'ellipse', triangle: 'triangle', rtTriangle: 'rtTriangle', diamond: 'diamond', parallelogram: 'parallelogram', trapezoid: 'trapezoid', pentagon: 'pentagon', hexagon: 'hexagon', star5: 'star5', heart: 'heart', rightArrow: 'rightArrow', leftArrow: 'leftArrow', upArrow: 'upArrow', downArrow: 'downArrow', chevron: 'chevron' };

/** Default text formatting of a shape (placeholder sizes, theme fonts and colours). */
export function textDefaults(shape, theme) {
  const t = shape.text || {};
  const isTitle = shape.ph === 'title';
  return {
    size: t.size || (shape.ph ? 24 : 18), font: t.font || (isTitle ? theme.heading : theme.body),
    color: t.color || (t.muted ? `${theme.text}` : isTitle ? theme.title : shape.kind === 'shape' && !shape.ph ? '#FFFFFF' : theme.text),
    b: !!t.b, i: !!t.i, u: !!t.u, align: t.align || (shape.kind === 'shape' ? 'center' : 'left'), valign: t.valign || (shape.kind === 'shape' ? 'middle' : 'top'),
  };
}

function txBodyXml(shape, theme) {
  const d = textDefaults(shape, theme);
  const doc = new DOMParser().parseFromString(`<body>${shape.html || ''}</body>`, 'text/html');
  const paras = [];
  const runProps = (f) => {
    const size = Math.round((f.size || d.size) * 100);
    let x = `<a:rPr lang="en-US" sz="${size}"${f.b ? ' b="1"' : ''}${f.i ? ' i="1"' : ''}${f.u ? ' u="sng"' : ''}${f.s ? ' strike="sngStrike"' : ''} dirty="0">`;
    x += `<a:solidFill><a:srgbClr val="${hex(f.color) || hex(d.color) || '000000'}"/></a:solidFill>`;
    if (f.hl && hex(f.hl)) x += `<a:highlight><a:srgbClr val="${hex(f.hl)}"/></a:highlight>`;
    x += `<a:latin typeface="${xmlEsc(f.font || d.font)}"/></a:rPr>`;
    return x;
  };
  const runs = (node, f) => {
    let out = '';
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { if (n.nodeValue) out += `<a:r>${runProps(f)}<a:t>${xmlEsc(n.nodeValue.replace(/\u200B/g, ''))}</a:t></a:r>`; continue; }
      if (n.nodeType !== 1) continue;
      if (n.tagName === 'BR') { out += `<a:br>${runProps(f)}</a:br>`; continue; }
      if (['UL', 'OL', 'P', 'DIV', 'LI'].includes(n.tagName)) continue; // blocks are handled by the caller
      const g = { ...f };
      if (['B', 'STRONG'].includes(n.tagName)) g.b = true;
      if (['I', 'EM'].includes(n.tagName)) g.i = true;
      if (n.tagName === 'U') g.u = true;
      if (n.tagName === 'S') g.s = true;
      const st = n.style;
      if (st) {
        if (st.fontWeight) g.b = /bold|[6-9]00/.test(st.fontWeight);
        if (st.fontStyle) g.i = st.fontStyle === 'italic';
        if (/underline/.test(st.textDecoration || st.textDecorationLine || '')) g.u = true;
        if (/line-through/.test(st.textDecoration || st.textDecorationLine || '')) g.s = true;
        if (st.color) g.color = st.color;
        if (st.backgroundColor) g.hl = st.backgroundColor;
        if (st.fontSize && ptOf(st.fontSize)) g.size = ptOf(st.fontSize);
        if (st.fontFamily) g.font = st.fontFamily.split(',')[0].replace(/['"]/g, '').trim();
      }
      out += runs(n, g);
    }
    return out;
  };
  const base = { size: d.size, color: d.color, font: d.font, b: d.b, i: d.i, u: d.u };
  const para = (el, { bullet, lvl = 0 } = {}) => {
    const align = { left: 'l', center: 'ctr', right: 'r', justify: 'just' }[el.style?.textAlign || d.align] || 'l';
    const indent = bullet ? ` marL="${342900 + lvl * 457200}" indent="-342900"` : '';
    const bu = bullet === 'ul' ? `<a:buFont typeface="Arial"/><a:buChar char="${lvl % 2 ? '–' : '•'}"/>` : bullet === 'ol' ? '<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>' : '<a:buNone/>';
    const body = runs(el, base);
    paras.push(`<a:p><a:pPr${indent}${lvl ? ` lvl="${Math.min(8, lvl)}"` : ''} algn="${align}">${bu}</a:pPr>${body}<a:endParaRPr lang="en-US" sz="${Math.round(d.size * 100)}" dirty="0"/></a:p>`);
  };
  const walk = (node, lvl = 0) => {
    let loose = null;
    const flush = () => { if (loose) { para(loose); loose = null; } };
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL')) {
        flush();
        for (const li of n.children) {
          if (li.tagName !== 'LI') continue;
          const own = li.cloneNode(true);
          [...own.children].filter((c) => c.tagName === 'UL' || c.tagName === 'OL').forEach((c) => c.remove());
          para(own, { bullet: n.tagName.toLowerCase(), lvl });
          for (const sub of li.children) if (sub.tagName === 'UL' || sub.tagName === 'OL') walk({ childNodes: [sub] }, lvl + 1);
        }
      } else if (n.nodeType === 1 && ['P', 'DIV', 'H1', 'H2', 'H3', 'BLOCKQUOTE'].includes(n.tagName)) { flush(); para(n); } else {
        if (!loose) loose = doc.createElement('p');
        loose.appendChild(n.cloneNode(true));
      }
    }
    flush();
  };
  walk(doc.body);
  if (!paras.length) paras.push(`<a:p><a:endParaRPr lang="en-US" sz="${Math.round(d.size * 100)}" dirty="0"/></a:p>`);
  const anchor = { top: 't', middle: 'ctr', bottom: 'b' }[d.valign] || 't';
  return `<p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="${anchor}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras.join('')}</p:txBody>`;
}

const xfrmXml = (s, tag = 'a:xfrm') => `<${tag}${s.rot ? ` rot="${Math.round(s.rot * 60000)}"` : ''}${s.flipH ? ' flipH="1"' : ''}${s.flipV ? ' flipV="1"' : ''}><a:off x="${E(s.x)}" y="${E(s.y)}"/><a:ext cx="${Math.max(0, E(s.w))}" cy="${Math.max(0, E(s.h))}"/></${tag}>`;
const lineXml = (line, fallback) => {
  if (line === 'none' || (!line && !fallback)) return '<a:ln><a:noFill/></a:ln>';
  const l = line || fallback;
  const dash = l.dash && l.dash !== 'solid' ? `<a:prstDash val="${l.dash === 'dot' ? 'sysDot' : 'dash'}"/>` : '';
  return `<a:ln w="${Math.round((l.w || 1) * 12700)}"><a:solidFill><a:srgbClr val="${hex(l.color) || '000000'}"/></a:solidFill>${dash}</a:ln>`;
};
const shadowXml = (on) => (on ? '<a:effectLst><a:outerShdw blurRad="76200" dist="38100" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw></a:effectLst>' : '');

/** Decoration shapes a theme puts on every slide (also exported, so the file looks the same). */
export function themeDecor(theme, deck) {
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  if (theme.deco === 'bar') return [{ kind: 'shape', geom: 'rect', x: 0, y: 0, w: 22, h, fill: theme.accent, line: 'none' }];
  if (theme.deco === 'band') return [{ kind: 'shape', geom: 'rect', x: 0, y: h - 14, w, h: 14, fill: theme.accent, line: 'none' }];
  if (theme.deco === 'footer') return [{ kind: 'shape', geom: 'rect', x: 0, y: h - 46, w, h: 46, fill: theme.accent2, line: 'none' }, { kind: 'shape', geom: 'rect', x: 0, y: h - 52, w, h: 6, fill: theme.accent, line: 'none' }];
  return [];
}

/** Build a real PowerPoint (.pptx) file. */
export function deckToPptx(deckIn) {
  const deck = normalizeDeck(deckIn);
  const theme = themeOf(deck);
  const { w, h } = SIZES[deck.size];
  const media = [];
  const slideFiles = deck.slides.map((sl, i) => {
    const rels = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'];
    let id = 2;
    const shapes = [];
    const add = (s) => {
      const sid = id++;
      const name = xmlEsc(s.ph === 'title' ? `Title ${sid}` : s.kind === 'image' ? `Picture ${sid}` : s.kind === 'line' ? `Connector ${sid}` : s.kind === 'text' ? `TextBox ${sid}` : `${GEOMS[s.geom] || 'Shape'} ${sid}`);
      if (s.kind === 'image') {
        const m = /^data:image\/(png|jpe?g|gif);base64,(.*)$/i.exec(s.src || '');
        if (!m) return;
        const ext = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
        const bin = atob(m[2]);
        const data = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) data[k] = bin.charCodeAt(k);
        const file = `image${media.length + 1}.${ext}`;
        media.push({ path: `ppt/media/${file}`, data, ext });
        const rid = `rId${rels.length + 1}`;
        rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${file}"/>`);
        shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${sid}" name="${name}" descr="${xmlEsc(s.alt || '')}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(s)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${s.line && s.line !== 'none' ? lineXml(s.line) : ''}${shadowXml(s.shadow)}</p:spPr></p:pic>`);
        return;
      }
      if (s.kind === 'line') {
        const l = s.line && s.line !== 'none' ? s.line : { color: theme.accent, w: 2 };
        const tail = s.geom === 'arrow' ? '<a:tailEnd type="triangle"/>' : '';
        shapes.push(`<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${sid}" name="${name}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrmXml(s)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="${Math.round((l.w || 2) * 12700)}"><a:solidFill><a:srgbClr val="${hex(l.color) || '000000'}"/></a:solidFill>${l.dash && l.dash !== 'solid' ? `<a:prstDash val="${l.dash === 'dot' ? 'sysDot' : 'dash'}"/>` : ''}${tail}</a:ln></p:spPr></p:cxnSp>`);
        return;
      }
      const isText = s.kind === 'text';
      const fill = s.fill && s.fill !== 'none' ? `<a:solidFill><a:srgbClr val="${hex(s.fill) || '156082'}"/></a:solidFill>` : isText || s.fill === 'none' ? '<a:noFill/>' : `<a:solidFill><a:srgbClr val="${hex(theme.accent)}"/></a:solidFill>`;
      const ln = isText ? (s.line && s.line !== 'none' ? lineXml(s.line) : '<a:ln><a:noFill/></a:ln>') : lineXml(s.line, s.line === undefined ? { color: theme.accent, w: 1 } : null);
      shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="${name}"/><p:cNvSpPr${isText ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml(s)}<a:prstGeom prst="${PRST[s.geom] || 'rect'}"><a:avLst/></a:prstGeom>${fill}${ln}${shadowXml(s.shadow)}</p:spPr>${txBodyXml(s, theme)}</p:sp>`);
    };
    themeDecor(theme, deck).forEach(add);
    sl.shapes.forEach((s) => { if (!(s.ph && !htmlToText(s.html || '').trim())) add(s); }); // empty placeholders aren't content
    const bg = sl.bg || theme.bg;
    const bgXml = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(bg) || 'FFFFFF'}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
    const tr = sl.transition?.type && sl.transition.type !== 'none'
      ? `<p:transition spd="${(sl.transition.dur || 0.6) < 0.5 ? 'fast' : (sl.transition.dur || 0.6) > 1 ? 'slow' : 'med'}">${{ fade: '<p:fade/>', push: '<p:push dir="u"/>', wipe: '<p:wipe dir="r"/>', cover: '<p:cover dir="l"/>', zoom: '<p:zoom/>' }[sl.transition.type] || '<p:fade/>'}</p:transition>` : '';
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS}${sl.hidden ? ' show="0"' : ''}><p:cSld>${bgXml}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${tr}</p:sld>`;
    return { path: `ppt/slides/slide${i + 1}.xml`, xml, rels: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>` };
  });

  const n = deck.slides.length;
  const spTreeEmpty = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>';
  const presentation = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${deck.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${E(w)}" cy="${E(h)}"${deck.size === '4:3' ? ' type="screen4x3"' : ''}/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${deck.slides.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/><Relationship Id="rId${n + 3}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/><Relationship Id="rId${n + 4}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/><Relationship Id="rId${n + 5}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/></Relationships>`;
  const master = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${spTreeEmpty}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
  const masterRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>';
  const layout = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${spTreeEmpty}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const layoutRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>';
  const clr = (name, v) => `<a:${name}><a:srgbClr val="${hex(v)}"/></a:${name}>`;
  const ln = (wd) => `<a:ln w="${wd}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${xmlEsc(theme.name)}"><a:themeElements><a:clrScheme name="${xmlEsc(theme.name)}"><a:dk1><a:srgbClr val="${hex(theme.title === '#FFFFFF' ? '#000000' : theme.title)}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>${clr('dk2', '#0E2841')}${clr('lt2', '#E8E8E8')}${clr('accent1', theme.accent)}${clr('accent2', theme.accent2)}${clr('accent3', '#196B24')}${clr('accent4', '#0F9ED5')}${clr('accent5', '#A02B93')}${clr('accent6', '#4EA72E')}${clr('hlink', '#467886')}${clr('folHlink', '#96607D')}</a:clrScheme><a:fontScheme name="${xmlEsc(theme.name)}"><a:majorFont><a:latin typeface="${xmlEsc(theme.heading)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${xmlEsc(theme.body)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst>${ln(6350)}${ln(12700)}${ln(19050)}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
  const exts = [...new Set(media.map((m) => m.ext))];
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('')}<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>${slideFiles.map((f) => `<Override PartName="/${f.path}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const zip = makeZip([
    { path: '[Content_Types].xml', data: types },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>' },
    { path: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(deckToSlides(deck)[0]?.title || 'Presentation')}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>` },
    { path: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>WorkDrive</Application><Slides>${n}</Slides></Properties>` },
    { path: 'ppt/presentation.xml', data: presentation },
    { path: 'ppt/_rels/presentation.xml.rels', data: presRels },
    { path: 'ppt/presProps.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentationPr ${NS}/>` },
    { path: 'ppt/viewProps.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:viewPr ${NS}><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>` },
    { path: 'ppt/tableStyles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>' },
    { path: 'ppt/slideMasters/slideMaster1.xml', data: master },
    { path: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: masterRels },
    { path: 'ppt/slideLayouts/slideLayout1.xml', data: layout },
    { path: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: layoutRels },
    { path: 'ppt/theme/theme1.xml', data: themeXml },
    ...slideFiles.flatMap((f) => [{ path: f.path, data: f.xml }, { path: f.path.replace('slides/', 'slides/_rels/') + '.rels', data: f.rels }]),
    ...media.map((m) => ({ path: m.path, data: m.data })),
  ]);
  return new Blob([zip], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}

/* ---------------- .pptx import ---------------- */

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const kids = (el, local) => [...(el?.childNodes || [])].filter((n) => n.nodeType === 1 && n.localName === local);
const kid = (el, local) => kids(el, local)[0] || null;
const desc = (el, ns, local) => (el ? el.getElementsByTagNameNS(ns, local)[0] || null : null);
const MAX_IMG = 4 * 1024 * 1024;

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const resolve = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
  return parts.join('/');
};

/** Read a PowerPoint (.pptx) file into a deck: slides, text with formatting, shapes, pictures, tables, notes. */
export async function pptxToDeck(blob) {
  const entries = await readZip(blob, { maxEntries: 8000, only: (p) => /^ppt\/(presentation\.xml|_rels\/|slides\/|slideLayouts\/|slideMasters\/|theme\/|notesSlides\/|media\/)/.test(p) });
  const map = new Map(entries.map((e) => [e.path, e]));
  const xml = (p) => { const e = map.get(p); return e ? new DOMParser().parseFromString(new TextDecoder().decode(e.data), 'application/xml') : null; };
  const relsOf = (p) => {
    const rp = p.replace(/([^/]+)$/, '_rels/$1.rels');
    const d = xml(rp);
    const out = {};
    for (const r of d ? [...d.getElementsByTagName('Relationship')] : []) out[r.getAttribute('Id')] = { target: r.getAttribute('TargetMode') === 'External' ? null : resolve(p, r.getAttribute('Target')), type: r.getAttribute('Type') };
    return out;
  };
  const pres = xml('ppt/presentation.xml');
  if (!pres) throw new Error('This file doesn’t look like a PowerPoint presentation.');
  const sz = desc(pres, P, 'sldSz');
  const cx = Number(sz?.getAttribute('cx')) || 12192000;
  const cy = Number(sz?.getAttribute('cy')) || 6858000;
  const size = cx / cy < 1.55 ? '4:3' : '16:9';
  const target = SIZES[size];
  const k = target.w / (cx / EMU); // file pixels → our pixels
  const px = (emu) => (Number(emu) / EMU) * k;
  const presRels = relsOf('ppt/presentation.xml');

  // Theme colours for schemeClr.
  const themePath = Object.values(presRels).find((r) => /theme$/.test(r.type))?.target || 'ppt/theme/theme1.xml';
  const th = xml(themePath);
  const scheme = {};
  const cs = desc(th, A, 'clrScheme');
  for (const c of cs ? [...cs.children] : []) { const v = c.firstElementChild; scheme[c.localName] = (v?.getAttribute('lastClr') || v?.getAttribute('val') || '').toUpperCase(); }
  const fonts = { major: desc(desc(th, A, 'majorFont'), A, 'latin')?.getAttribute('typeface') || 'Aptos Display', minor: desc(desc(th, A, 'minorFont'), A, 'latin')?.getAttribute('typeface') || 'Aptos' };
  const CLRMAP = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
  const mod = (hexv, el) => {
    let [r, g, b] = [0, 2, 4].map((i) => parseInt(hexv.slice(i, i + 2), 16));
    for (const m of el.children) {
      const v = Number(m.getAttribute('val')) / 100000;
      if (m.localName === 'lumMod') [r, g, b] = [r, g, b].map((x) => x * v);
      if (m.localName === 'lumOff') [r, g, b] = [r, g, b].map((x) => x + 255 * v);
      if (m.localName === 'tint') [r, g, b] = [r, g, b].map((x) => 255 - (255 - x) * v);
      if (m.localName === 'shade') [r, g, b] = [r, g, b].map((x) => x * v);
    }
    return `#${[r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  };
  const colorOf = (fillEl) => {
    if (!fillEl) return null;
    const c = fillEl.firstElementChild;
    if (!c) return null;
    if (c.localName === 'srgbClr') return mod(c.getAttribute('val').toUpperCase(), c);
    if (c.localName === 'schemeClr') { const v = scheme[CLRMAP[c.getAttribute('val')] || c.getAttribute('val')]; return v ? mod(v, c) : null; }
    if (c.localName === 'sysClr') return `#${c.getAttribute('lastClr') || '000000'}`;
    if (c.localName === 'prstClr') return { black: '#000000', white: '#FFFFFF', red: '#FF0000', blue: '#0000FF', green: '#008000' }[c.getAttribute('val')] || null;
    return null;
  };
  const fontOf = (t) => (t === '+mj-lt' ? fonts.major : t === '+mn-lt' ? fonts.minor : t);

  const phKey = (sp) => {
    const ph = desc(sp, P, 'ph');
    if (!ph) return null;
    return { type: ph.getAttribute('type') || 'body', idx: ph.getAttribute('idx') };
  };
  const phIndex = (doc) => {
    const out = [];
    for (const sp of doc ? doc.getElementsByTagNameNS(P, 'sp') : []) { const key = phKey(sp); if (key) out.push({ key, sp }); }
    return out;
  };
  const findPh = (list, key) => list.find((x) => key.idx != null && x.key.idx === key.idx) || list.find((x) => x.key.type === key.type)
    || (['body', 'obj'].includes(key.type) ? list.find((x) => ['body', 'obj'].includes(x.key.type)) : null)
    || (['title', 'ctrTitle'].includes(key.type) ? list.find((x) => ['title', 'ctrTitle'].includes(x.key.type)) : null)
    || (key.type === 'subTitle' ? list.find((x) => x.key.type === 'body') : null);
  const defSize = (txStyles, type) => {
    const st = kid(txStyles, ['title', 'ctrTitle'].includes(type) ? 'titleStyle' : ['body', 'obj', 'subTitle'].includes(type) ? 'bodyStyle' : 'otherStyle');
    const sz = desc(desc(st, A, 'lvl1pPr'), A, 'defRPr')?.getAttribute('sz');
    return sz ? Number(sz) / 100 : null;
  };
  const lstSize = (sp) => { const sz = desc(desc(desc(sp, A, 'lstStyle'), A, 'lvl1pPr'), A, 'defRPr')?.getAttribute('sz'); return sz ? Number(sz) / 100 : null; };
  const bgOf = (doc) => { const bg = desc(doc, P, 'bgPr'); return bg ? colorOf(kid(bg, 'solidFill')) : null; };

  const slides = [];
  const ids = [...(desc(pres, P, 'sldIdLst')?.children || [])];
  for (const sid of ids) {
    const slidePath = presRels[sid.getAttributeNS(R, 'id') || sid.getAttribute('r:id')]?.target;
    const doc = slidePath && xml(slidePath);
    if (!doc) continue;
    const rels = relsOf(slidePath);
    const layoutPath = Object.values(rels).find((r) => /slideLayout$/.test(r.type))?.target;
    const layoutDoc = layoutPath && xml(layoutPath);
    const masterPath = layoutPath && Object.values(relsOf(layoutPath)).find((r) => /slideMaster$/.test(r.type))?.target;
    const masterDoc = masterPath && xml(masterPath);
    const layoutPhs = phIndex(layoutDoc);
    const masterPhs = phIndex(masterDoc);
    const txStyles = desc(masterDoc, P, 'txStyles');
    // Default text colour: whatever the master maps "text 1" to (light on dark templates).
    const tx1 = scheme[desc(masterDoc, P, 'clrMap')?.getAttribute('tx1') || 'dk1'];
    const txColor = tx1 ? `#${tx1}` : null;
    const shapes = [];

    const readXfrm = (el) => {
      const x = desc(el, A, 'xfrm');
      const off = kid(x, 'off'); const ext = kid(x, 'ext');
      if (!off || !ext) return null;
      return { x: Number(off.getAttribute('x')), y: Number(off.getAttribute('y')), cx: Number(ext.getAttribute('cx')), cy: Number(ext.getAttribute('cy')), rot: Number(x.getAttribute('rot') || 0) / 60000, flipH: x.getAttribute('flipH') === '1', flipV: x.getAttribute('flipV') === '1' };
    };

    const textHtml = (txBody, phType, scale = 1) => {
      if (!txBody) return { html: '', size: null };
      let firstSize = null;
      let list = null; // currently open <ul>/<ol>
      const out = [];
      const bodyBullets = ['body', 'obj'].includes(phType);
      for (const p of kids(txBody, 'p')) {
        const pPr = kid(p, 'pPr');
        const algn = { ctr: 'center', r: 'right', just: 'justify' }[pPr?.getAttribute('algn')];
        let bullet = bodyBullets ? 'ul' : null;
        if (pPr && kid(pPr, 'buNone')) bullet = null;
        if (pPr && kid(pPr, 'buChar')) bullet = 'ul';
        if (pPr && kid(pPr, 'buAutoNum')) bullet = 'ol';
        let inner = '';
        for (const r of p.childNodes) {
          if (r.nodeType !== 1) continue;
          if (r.localName === 'br') { inner += '<br>'; continue; }
          if (r.localName !== 'r' && r.localName !== 'fld') continue;
          const rPr = kid(r, 'rPr');
          const t = esc(kid(r, 't')?.textContent || '');
          if (!t) continue;
          const st = [];
          const sz = rPr?.getAttribute('sz');
          if (sz) { const pt = Math.round((Number(sz) / 100) * scale * 2) / 2; st.push(`font-size: ${pt}pt`); if (firstSize == null) firstSize = pt; }
          const color = colorOf(kid(rPr, 'solidFill'));
          if (color) st.push(`color: ${color}`);
          const latin = kid(rPr, 'latin')?.getAttribute('typeface');
          if (latin) st.push(`font-family: '${fontOf(latin).replace(/'/g, '')}'`);
          let h = t;
          if (rPr?.getAttribute('b') === '1') h = `<b>${h}</b>`;
          if (rPr?.getAttribute('i') === '1') h = `<i>${h}</i>`;
          if (rPr?.getAttribute('u') && rPr.getAttribute('u') !== 'none') h = `<u>${h}</u>`;
          if (rPr?.getAttribute('strike') && rPr.getAttribute('strike') !== 'noStrike') h = `<s>${h}</s>`;
          inner += st.length ? `<span style="${st.join('; ')}">${h}</span>` : h;
        }
        const style = algn ? ` style="text-align: ${algn}"` : '';
        if (bullet && inner) {
          if (!list || list.tag !== bullet) { if (list) out.push(`</${list.tag}>`); list = { tag: bullet }; out.push(`<${bullet}>`); }
          out.push(`<li${style}>${inner}</li>`);
        } else {
          if (list) { out.push(`</${list.tag}>`); list = null; }
          out.push(`<p${style}>${inner || '<br>'}</p>`);
        }
      }
      if (list) out.push(`</${list.tag}>`);
      const html = out.join('');
      return { html: htmlToText(html).trim() ? sanitizeHtml(html) : '', size: firstSize };
    };

    const geomOf = (spPr) => desc(spPr, A, 'prstGeom')?.getAttribute('prst') || null;

    const walk = (tree, tf) => {
      for (const node of tree.childNodes) {
        if (node.nodeType !== 1) continue;
        const name = node.localName;
        if (name === 'grpSp') {
          const gx = readXfrm(kid(node, 'grpSpPr'));
          const chOff = desc(kid(node, 'grpSpPr'), A, 'chOff'); const chExt = desc(kid(node, 'grpSpPr'), A, 'chExt');
          if (gx && chOff && chExt) {
            const sx = gx.cx / (Number(chExt.getAttribute('cx')) || gx.cx || 1); const sy = gx.cy / (Number(chExt.getAttribute('cy')) || gx.cy || 1);
            const ox = Number(chOff.getAttribute('x')); const oy = Number(chOff.getAttribute('y'));
            walk(node, (x) => tf({ ...x, x: gx.x + (x.x - ox) * sx, y: gx.y + (x.y - oy) * sy, cx: x.cx * sx, cy: x.cy * sy }));
          } else walk(node, tf);
          continue;
        }
        if (name === 'sp' || name === 'cxnSp') {
          const spPr = kid(node, 'spPr');
          const key = phKey(node);
          let xf = readXfrm(spPr);
          let inherited = null;
          if (key) inherited = findPh(layoutPhs, key)?.sp || findPh(masterPhs, key)?.sp;
          if (!xf && inherited) xf = readXfrm(kid(inherited, 'spPr')) || readXfrm(kid(findPh(masterPhs, key)?.sp, 'spPr'));
          if (!xf) continue;
          xf = tf(xf);
          const base = { id: uid('sh'), x: px(xf.x), y: px(xf.y), w: px(xf.cx), h: px(xf.cy), rot: xf.rot || 0, ...(xf.flipH ? { flipH: true } : {}), ...(xf.flipV ? { flipV: true } : {}) };
          const lnEl = kid(spPr, 'ln');
          const line = lnEl ? (kid(lnEl, 'noFill') ? 'none' : { color: colorOf(kid(lnEl, 'solidFill')) || '#000000', w: Math.max(0.5, Number(lnEl.getAttribute('w') || 12700) / 12700) }) : undefined;
          if (name === 'cxnSp' || geomOf(spPr) === 'line' || geomOf(spPr) === 'straightConnector1') {
            const arrow = !!(lnEl && (kid(lnEl, 'tailEnd') || kid(lnEl, 'headEnd')) && (kid(lnEl, 'tailEnd')?.getAttribute('type') || 'none') !== 'none');
            shapes.push({ ...base, kind: 'line', geom: arrow ? 'arrow' : 'line', line: line && line !== 'none' ? line : { color: '#000000', w: 1 } });
            continue;
          }
          const type = key?.type;
          const isTitle = ['title', 'ctrTitle'].includes(type);
          const scale = Number(desc(desc(node, P, 'txBody'), A, 'normAutofit')?.getAttribute('fontScale') || 100000) / 100000;
          const { html, size } = textHtml(kid(node, 'txBody'), type, scale);
          const fillEl = kid(spPr, 'solidFill');
          const noFill = !!kid(spPr, 'noFill');
          const geom = PRST[geomOf(spPr)] ? geomOf(spPr) : 'rect';
          const isTextBox = !!desc(node, P, 'cNvSpPr')?.getAttribute('txBox') || (key && !fillEl) || (!fillEl && !lnEl && !desc(node, P, 'style'));
          const anchor = desc(kid(node, 'txBody'), A, 'bodyPr')?.getAttribute('anchor') || desc(desc(inherited, P, 'txBody'), A, 'bodyPr')?.getAttribute('anchor');
          const valign = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top';
          const defaultSize = (inherited && lstSize(inherited)) || defSize(txStyles, type || 'other') || (isTitle ? 44 : key ? 28 : 18);
          // Paragraph alignment the placeholder inherits (layout, then master placeholder, then master text styles).
          const algnOf = (el) => desc(desc(desc(el, P, 'txBody'), A, 'lstStyle'), A, 'lvl1pPr')?.getAttribute('algn');
          const styleAlgn = key ? desc(kid(txStyles, isTitle ? 'titleStyle' : ['body', 'obj', 'subTitle'].includes(type) ? 'bodyStyle' : 'otherStyle'), A, 'lvl1pPr')?.getAttribute('algn') : null;
          const inhAlgn = key ? algnOf(inherited) || algnOf(findPh(masterPhs, key)?.sp) || styleAlgn : null;
          const align = { ctr: 'center', r: 'right', just: 'justify' }[inhAlgn];
          const text = { size: Math.round((size || defaultSize * scale) * 2) / 2, valign, ...(align ? { align } : {}), ...(isTitle ? { font: fonts.major } : { font: fonts.minor }), ...(txColor && txColor !== '#000000' ? { color: txColor } : {}) };
          if (!html && !key && isTextBox) continue; // empty text box
          if (!html && key) continue; // empty placeholder
          const ph = isTitle ? 'title' : type === 'subTitle' ? 'subtitle' : key ? 'body' : null;
          if (isTextBox) shapes.push({ ...base, kind: 'text', ph, html, text, ...(fillEl ? { fill: colorOf(fillEl) } : {}), ...(line && line !== 'none' ? { line } : {}) });
          else shapes.push({ ...base, kind: 'shape', geom, ph: null, html, text: { ...text, valign: anchor ? valign : 'middle', align: 'center' }, fill: noFill ? 'none' : colorOf(fillEl) || `#${scheme.accent1 || '156082'}`, line: line ?? 'none', ...(desc(spPr, A, 'outerShdw') ? { shadow: true } : {}) });
          continue;
        }
        if (name === 'pic') {
          let xf = readXfrm(kid(node, 'spPr'));
          if (!xf) continue;
          xf = tf(xf);
          const rid = desc(node, A, 'blip')?.getAttributeNS(R, 'embed') || desc(node, A, 'blip')?.getAttribute('r:embed');
          const file = rid && rels[rid]?.target;
          const e = file && map.get(file);
          const ext = file?.split('.').pop().toLowerCase();
          const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' }[ext];
          if (!e || !mime || e.data.length > MAX_IMG) continue;
          shapes.push({ id: uid('sh'), kind: 'image', x: px(xf.x), y: px(xf.y), w: px(xf.cx), h: px(xf.cy), rot: xf.rot || 0, src: `data:${mime};base64,${b64(e.data)}`, alt: desc(node, P, 'cNvPr')?.getAttribute('descr') || '' });
          continue;
        }
        if (name === 'graphicFrame') {
          const tbl = desc(node, A, 'tbl');
          const off = desc(desc(node, P, 'xfrm'), A, 'off'); const ext = desc(desc(node, P, 'xfrm'), A, 'ext');
          if (!tbl || !off || !ext) continue;
          const xf = tf({ x: Number(off.getAttribute('x')), y: Number(off.getAttribute('y')), cx: Number(ext.getAttribute('cx')), cy: Number(ext.getAttribute('cy')) });
          const rows = kids(tbl, 'tr').map((tr, ri) => `<tr>${kids(tr, 'tc').map((tc) => { const t = esc([...tc.getElementsByTagNameNS(A, 'p')].map((p) => [...p.getElementsByTagNameNS(A, 't')].map((x) => x.textContent).join('')).join('\n')); return ri === 0 ? `<th>${t}</th>` : `<td>${t}</td>`; }).join('')}</tr>`).join('');
          shapes.push({ id: uid('sh'), kind: 'text', x: px(xf.x), y: px(xf.y), w: px(xf.cx), h: px(xf.cy), rot: 0, html: sanitizeHtml(`<table><tbody>${rows}</tbody></table>`), text: { size: 16, valign: 'top' } });
        }
      }
    };
    const tree = desc(doc, P, 'spTree');
    if (tree) walk(tree, (x) => x);

    let notes = '';
    const notesPath = Object.values(rels).find((r) => /notesSlide$/.test(r.type))?.target;
    const nd = notesPath && xml(notesPath);
    if (nd) {
      for (const sp of nd.getElementsByTagNameNS(P, 'sp')) {
        const key = phKey(sp);
        if (key?.type === 'body') notes = [...sp.getElementsByTagNameNS(A, 'p')].map((p) => [...p.getElementsByTagNameNS(A, 't')].map((x) => x.textContent).join('')).join('\n').trim();
      }
    }
    const trEl = desc(doc, P, 'transition');
    const trType = trEl?.firstElementChild?.localName;
    slides.push({
      id: uid('sl'), layout: 'blank', bg: bgOf(doc) || bgOf(layoutDoc) || bgOf(masterDoc) || null, hidden: doc.documentElement.getAttribute('show') === '0', notes,
      transition: { type: ['fade', 'push', 'wipe', 'cover', 'zoom'].includes(trType) ? trType : trEl ? 'fade' : 'none', dur: 0.6 },
      shapes,
    });
    if (slides.length >= 300) break;
  }
  return normalizeDeck({ size, theme: 'office', slides });
}
