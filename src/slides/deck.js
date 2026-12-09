// Presentations: the stored deck model, layouts and themes, and .pptx conversion.
//
// item.deck = { size: '16:9' | '4:3', theme, slides: [Slide] }   (item.slides keeps [{ title, body }] text for older code)
// Slide = { id, layout, bg, hidden, notes, transition: { type, dur }, shapes: [Shape], anims: [Anim] (see anim.js) }
// Shape = { id, kind: 'text' | 'shape' | 'image' | 'line', geom, x, y, w, h, rot, flipH, flipV, fill, line: { color, w, dash },
//           shadow, ph: 'title' | 'subtitle' | 'body' | null, html, text: { size, font, color, b, i, u, align, valign }, src, alt }
// Geometry is in CSS pixels on a 96-dpi slide (16:9 = 1280 × 720), so font sizes in pt render at their real size.

import { sanitizeHtml, htmlToText } from '../editor/richText';
import { validAnims } from './anim';
import { applyVariant, validBg, validHf, validSections, validShow, validCustomShows, validComments, onlineVideoSrc, safeMediaSrc, safeLink } from './extras';
import { isMediaRef } from './media';

export const SIZES = {
  '16:9': { w: 1280, h: 720, label: 'Widescreen (16:9)' }, '4:3': { w: 960, h: 720, label: 'Standard (4:3)' },
  '16:10': { w: 1152, h: 720, label: 'On-screen Show (16:10)' }, a4: { w: 1040, h: 720, label: 'A4 Paper (210 × 297 mm)' },
  letter: { w: 960, h: 742, label: 'Letter Paper (8.5 × 11 in)' }, square: { w: 720, h: 720, label: 'Square (1:1)' },
  banner: { w: 1280, h: 320, label: 'Banner (4:1)' },
};
export const EMU = 9525; // per CSS pixel

export const THEMES = {
  office: { name: 'Office Theme', bg: '#FFFFFF', title: '#000000', text: '#000000', accent: '#156082', accent2: '#E97132', heading: 'Aptos Display', body: 'Aptos' },
  slate: { name: 'Slate', bg: '#F3F4F6', title: '#1F2937', text: '#374151', accent: '#4F46E5', accent2: '#0EA5E9', heading: 'Segoe UI Semibold', body: 'Segoe UI', deco: 'band' },
  facet: { name: 'Facet', bg: '#FFFFFF', title: '#1E5E3A', text: '#262626', accent: '#2E8B57', accent2: '#90C226', heading: 'Trebuchet MS', body: 'Trebuchet MS', deco: 'bar' },
  retrospect: { name: 'Retrospect', bg: '#FFF8F0', title: '#7C2D12', text: '#44403C', accent: '#EA580C', accent2: '#A16207', heading: 'Georgia', body: 'Calibri', deco: 'footer' },
  ion: { name: 'Ion', bg: '#0F5257', title: '#FFFFFF', text: '#E6F4F1', accent: '#F2C14E', accent2: '#7FD1AE', heading: 'Century Gothic', body: 'Century Gothic', deco: 'bar' },
  midnight: { name: 'Midnight', bg: '#111827', title: '#FFFFFF', text: '#D1D5DB', accent: '#3B82F6', accent2: '#F59E0B', heading: 'Segoe UI Semibold', body: 'Segoe UI', deco: 'band' },
};
/** The deck's theme with its Design → Variants choice applied. */
export const themeOf = (deck) => {
  const k = THEMES[deck?.theme] ? deck.theme : 'office';
  const t = deck?.variant ? applyVariant(k, THEMES[k], deck.variant) : THEMES[k];
  return deck?.custom ? { ...t, ...deck.custom } : t; // Design → Variants → Colors / Fonts
};
const HEX6 = /^#[0-9a-f]{6}$/i;
/** Customized theme colours and fonts (only known keys and safe values). */
export function validCustom(c) {
  if (!c || typeof c !== 'object') return undefined;
  const out = {};
  for (const k of ['bg', 'title', 'text', 'accent', 'accent2']) if (HEX6.test(c[k] || '')) out[k] = c[k];
  for (const k of ['heading', 'body']) if (typeof c[k] === 'string' && /^[\w .-]{1,40}$/.test(c[k])) out[k] = c[k];
  return Object.keys(out).length ? out : undefined;
}

export { TRANSITIONS } from './transitions';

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

/** A layout of the opened .pptx (a company template): 'file:<layout part path>' (see deck.layers). */
export const FILE_LAYOUT = 'file:';
export const fileLayoutOf = (deck, layout) => (String(layout || '').startsWith(FILE_LAYOUT) && deck?.pkg ? deck.layers?.[layout.slice(FILE_LAYOUT.length)] || null : null);
/** The file's own layouts that new slides can use: [{ key, path, name, type, layer }]. */
export function fileLayouts(deck) {
  if (!deck?.pkg?.ref || !deck.layers) return [];
  return Object.entries(deck.layers).filter(([, l]) => Array.isArray(l?.phs)).map(([path, l]) => ({ key: FILE_LAYOUT + path, path, name: l.name || 'Custom Layout', type: l.type || 'content', layer: l }));
}

/** Placeholder shapes for a layout (positions scaled to the deck's width; a file layout's own boxes and text styles). */
export function layoutShapes(layout, deck, contents = []) {
  const file = fileLayoutOf(deck, layout);
  if (file) {
    return file.phs.map((p, i) => ({
      id: uid('sh'), kind: 'text', ph: p.ph, ...(p.phIdx ? { phIdx: p.phIdx } : {}), x: p.x, y: p.y, w: p.w, h: p.h, rot: 0,
      html: contents[i] || '', text: { ...(p.text || {}) },
    }));
  }
  const k = scaleX(deck);
  return (LAYOUTS[layout] || LAYOUTS.blank).phs.map((p, i) => ({
    id: uid('sh'), kind: 'text', ph: p.ph, x: Math.round(p.x * k), y: p.y, w: Math.round(p.w * k), h: p.h, rot: 0,
    html: contents[i] || '',
    text: { size: p.size, align: p.align || 'left', valign: p.valign || 'top', ...(p.bold ? { b: true } : {}), ...(p.muted ? { muted: true } : {}) },
  }));
}
/** Where a new slide with this layout comes from: a file layout keeps the template's master and layout. */
const layoutFields = (deck, layout) => {
  const file = fileLayoutOf(deck, layout);
  return file ? { layout: file.type || 'content', srcLayout: layout.slice(FILE_LAYOUT.length), srcPkg: deck.pkg.ref } : { layout };
};
export function newSlide(deck, layout = 'content', contents) {
  return { id: uid('sl'), ...layoutFields(deck, layout), bg: null, hidden: false, notes: '', transition: { type: 'none', dur: 0.6 }, shapes: layoutShapes(layout, deck, contents) };
}

/**
 * Apply a different layout: placeholders keep their text in order, other shapes stay. A placeholder that finds a
 * place keeps its id and its own settings (its animations, comments and links stay), taking the new box and text style.
 */
export function applyLayout(slide, layout, deck) {
  const old = slide.shapes.filter((s) => s.ph);
  const fresh = layoutShapes(layout, deck);
  const used = new Set();
  const placed = fresh.map((f) => {
    const match = old.find((o) => !used.has(o) && (o.ph === f.ph || (f.ph !== 'title' && o.ph !== 'title')));
    if (!match) return f;
    used.add(match);
    const rest = { ...match };
    delete rest.phIdx;
    return { ...rest, ph: f.ph, ...(f.phIdx ? { phIdx: f.phIdx } : {}), x: f.x, y: f.y, w: f.w, h: f.h, text: { ...f.text, ...match.text, size: f.text.size, align: f.text.align, valign: f.text.valign } };
  });
  // Placeholder text with nowhere to go becomes an ordinary text box, so nothing is lost.
  const leftovers = old.filter((o) => !used.has(o) && htmlToText(o.html).trim()).map((o) => ({ ...o, ph: null }));
  const out = { ...slide, ...layoutFields(deck, layout), shapes: [...placed, ...leftovers, ...slide.shapes.filter((s) => !s.ph)] };
  if (!fileLayoutOf(deck, layout)) { delete out.srcLayout; delete out.srcPkg; }
  return out;
}

/** Copies of shapes with new ids; shapes grouped together get a new group (the same one within the copy). */
export function freshShapes(shapes) {
  const ids = {}; const groups = {};
  const copies = (shapes || []).map((s) => {
    const c = cloneDeck(s);
    ids[s.id] = uid('sh'); c.id = ids[s.id];
    if (c.group) { groups[c.group] = groups[c.group] || uid('grp'); c.group = groups[c.group]; }
    return c;
  });
  return { copies, ids };
}
/** A slide copied (Duplicate Slide, Paste Slide): new ids; animations and their triggers follow; no comments. */
export function copySlide(slide, animId = () => uid('an')) {
  const c = cloneDeck(slide);
  const { copies, ids } = freshShapes(c.shapes);
  c.id = uid('sl');
  c.shapes = copies;
  c.anims = (c.anims || []).filter((a) => ids[a.shapeId]).map((a) => {
    const n = { ...a, id: animId(), shapeId: ids[a.shapeId] };
    if (a.trigger) { if (ids[a.trigger]) n.trigger = ids[a.trigger]; else delete n.trigger; }
    return n;
  });
  c.comments = [];
  return c;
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

const AUDIO_DATA = /^data:audio\/[\w.+-]+(;[\w=.-]+)*;base64,/;
const PATH = /^[\w./-]{1,200}$/;
/** Transition: the type, duration, direction, sound and advance settings that are valid. */
const validTransition = (t) => ({ type: 'none', dur: 0.6, ...(t && typeof t === 'object' ? t : {}) });
const ID = /^[\w-]{1,80}$/;
/**
 * A stored shape made safe to draw: ids are plain words (they end up in CSS selectors), text is sanitized, and every
 * address is checked — online videos must be a known video player, pictures and media stored or embedded data, links
 * web / mail addresses. Anything else is dropped (the shape stays, without it).
 */
export function validShape(sh, extra = {}) {
  const o = { rot: 0, ...sh, ...extra, id: ID.test(sh?.id || '') ? sh.id : uid('sh') };
  if (o.html) o.html = sanitizeHtml(o.html);
  if (o.kind === 'media' && o.media === 'online') { const u = onlineVideoSrc(o.src); if (u) o.src = u; else delete o.src; } else if ('src' in o) { const u = safeMediaSrc(o.src, { web: o.kind === 'image' }); if (u) o.src = u; else delete o.src; }
  ['poster', 'png', 'preview'].forEach((k) => { if (k in o) { const u = safeMediaSrc(o[k]); if (u) o[k] = u; else delete o[k]; } });
  if ('link' in o) { const l = safeLink(o.link); if (l) o.link = l; else delete o.link; }
  if ('slideId' in o && !ID.test(String(o.slideId || ''))) delete o.slideId;
  return o;
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const boxOf = (b) => ({ x: num(b?.x), y: num(b?.y), w: num(b?.w), h: num(b?.h) });
const TEXT_KEYS = { size: 'n', font: 's', color: 's', align: 's', valign: 's', b: 'b', i: 'b', lh: 'n', padX: 'n', padY: 'n', fit: 's' };
const validText = (t) => {
  const o = {};
  Object.entries(TEXT_KEYS).forEach(([k, type]) => {
    const v = t?.[k];
    if (type === 'n' && Number.isFinite(Number(v)) && Number(v) > 0) o[k] = Number(v);
    if (type === 's' && typeof v === 'string' && /^[#\w .-]{1,60}$/.test(v)) o[k] = v;
    if (type === 'b' && v) o[k] = true;
  });
  if (t?.wrap === false) o.wrap = false;
  return o;
};
const IDX = /^\d{1,9}$/;
const validLayers = (layers) => {
  const out = {};
  Object.entries(layers).slice(0, 200).forEach(([k, v]) => {
    if (!PATH.test(k) || !v || typeof v !== 'object') return;
    out[k] = { ...(v.hideMaster ? { hideMaster: true } : {}), ...(v.bg ? { bg: validBg(v.bg) } : {}),
      master: (Array.isArray(v.master) ? v.master : []).map((sh) => validShape(sh)), layout: (Array.isArray(v.layout) ? v.layout : []).map((sh) => validShape(sh)) };
    // The layout itself (New Slide and Layout menus): its name, kind, placeholder boxes and text styles, footer boxes.
    if (typeof v.name === 'string') out[k].name = v.name.slice(0, 80);
    if (LAYOUTS[v.type]) out[k].type = v.type;
    if (Array.isArray(v.phs)) {
      out[k].phs = v.phs.slice(0, 20).filter((p) => p && ['title', 'subtitle', 'body'].includes(p.ph))
        .map((p) => ({ ph: p.ph, ...(IDX.test(String(p.phIdx || '')) ? { phIdx: String(p.phIdx) } : {}), ...boxOf(p), text: validText(p.text) }));
    }
    if (v.hf && typeof v.hf === 'object') {
      const hf = {};
      ['dt', 'ftr', 'sldNum'].forEach((t) => { if (v.hf[t]) hf[t] = { ...boxOf(v.hf[t]), ...(IDX.test(String(v.hf[t].idx || '')) ? { idx: String(v.hf[t].idx) } : {}), ...(validText(v.hf[t].text).size ? { text: validText(v.hf[t].text) } : {}) }; });
      out[k].hf = hf;
    }
  });
  return out;
};
export function normalizeDeck(d) {
  const deck = { size: SIZES[d?.size] ? d.size : '16:9', theme: THEMES[d?.theme] ? d.theme : 'office', slides: (d?.slides || []).map((s) => ({
    id: ID.test(s.id || '') ? s.id : uid('sl'), layout: s.layout || 'blank', bg: validBg(s.bg), hidden: !!s.hidden, notes: s.notes || '',
    // the speaker notes with their formatting (bold, italic, underline, bullets): used while their words are unchanged
    ...(typeof s.notesHtml === 'string' && s.notesHtml ? { notesHtml: sanitizeHtml(s.notesHtml) } : {}),
    ...(s.hideGraphics ? { hideGraphics: true } : {}), comments: s.comments, ...(s.hf ? { hf: validHf(s.hf) } : {}),
    ...(typeof s.narration === 'string' && (AUDIO_DATA.test(s.narration) || isMediaRef(s.narration)) ? { narration: s.narration } : {}),
    // where the slide came from in an opened .pptx (its layout is kept when saving)
    ...(PATH.test(s.src || '') ? { src: s.src } : {}), ...(PATH.test(s.srcLayout || '') ? { srcLayout: s.srcLayout } : {}), ...(isMediaRef(s.srcPkg) ? { srcPkg: s.srcPkg } : {}),
    transition: validTransition(s.transition),
    shapes: (s.shapes || []).map((sh) => validShape(sh)),
    anims: s.anims,
  })) };
  deck.slides.forEach((sl) => { sl.anims = validAnims(sl.anims, sl.shapes); sl.comments = validComments(sl.comments, sl.shapes); });
  deck.variant = [1, 2, 3].includes(Number(d?.variant)) ? Number(d.variant) : 0;
  deck.custom = validCustom(d?.custom);
  if (d?.final) deck.final = true; // File → Info → Mark as Final
  if (!deck.custom) delete deck.custom;
  // Slide Master: objects shown on every slide (behind the slide's own), and an optional background for all slides.
  deck.master = { shapes: (d?.master?.shapes || []).map((sh) => validShape(sh, { ph: null })), bg: validBg(d?.master?.bg) };
  deck.hf = validHf(d?.hf);
  deck.show = validShow(d?.show);
  deck.sections = validSections(d?.sections, deck.slides);
  deck.customShows = validCustomShows(d?.customShows, deck.slides);
  // An opened .pptx: the original file (kept as media) and its master / layout objects shown behind the slides.
  if (d?.pkg && isMediaRef(d.pkg.ref)) {
    deck.pkg = { ref: d.pkg.ref, size: Number(d.pkg.size) || 0 };
    // How the file's slide area maps onto the deck's (file px × k + offset): saving writes the file's masters and
    // layouts back at their own size, or moved and scaled with the slides after Design → Slide Size.
    const pl = d.pkg.place;
    if (pl && [pl.k, pl.ox, pl.oy].every((v) => Number.isFinite(Number(v))) && Number(pl.k) > 0) deck.pkg.place = { k: Number(pl.k), ox: Number(pl.ox), oy: Number(pl.oy) };
  }
  if (deck.pkg && d?.layers && typeof d.layers === 'object') deck.layers = validLayers(d.layers);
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

/* ---------------- .pptx (see ./pptx.js) ---------------- */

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

/** Decoration shapes a theme puts on every slide (also exported, so the file looks the same). */
export function themeDecor(theme, deck) {
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  if (theme.deco === 'bar') return [{ kind: 'shape', geom: 'rect', x: 0, y: 0, w: 22, h, fill: theme.accent, line: 'none' }];
  if (theme.deco === 'band') return [{ kind: 'shape', geom: 'rect', x: 0, y: h - 14, w, h: 14, fill: theme.accent, line: 'none' }];
  if (theme.deco === 'footer') return [{ kind: 'shape', geom: 'rect', x: 0, y: h - 46, w, h: 46, fill: theme.accent2, line: 'none' }, { kind: 'shape', geom: 'rect', x: 0, y: h - 52, w, h: 6, fill: theme.accent, line: 'none' }];
  return [];
}

export { deckToPptx, pptxToDeck, MAX_PICTURE } from './pptx';
